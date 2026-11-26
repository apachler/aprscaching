#!/usr/bin/env bash
# smoke.sh — deterministic runtime conformance: spin a fresh Node/SQLite gateway on a throwaway DB,
# wait for health, run each runtime-agnostic smoke suite against it (each on its own clean instance so
# there's no cross-suite state), tear down. This automates the start-server / wait / run / kill dance.
#
#   tools/dev/smoke.sh                 # run smoke + geofence
#   tools/dev/smoke.sh smoke           # a single suite
#   tools/dev/smoke.sh federation      # the two-instance federation e2e (publisher + subscriber)
#   SUITES="smoke geofence" tools/dev/smoke.sh
#
# `federation` boots a publisher and a subscriber on free ports with the environment of the CI
# conformance-federation job (signing keys, key history, a signed registry, relay/submit secrets).
set -euo pipefail
cd "$(dirname "$0")/../.."

SUITES="${*:-${SUITES:-smoke geofence}}"
# The gateway refuses to boot on the 'change-me' default secret — generate per-run ingest, operator and
# session secrets (the smoke client needs the first two; the third keeps the gateway from writing a
# session.secret file beside the throwaway database).
SECRET="${INGEST_SECRET:-smoke-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')}"
OPSECRET="${OPERATOR_SECRET:-smoke-op-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')}"
SESSECRET="${SESSION_SECRET:-smoke-sess-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')}"
# Tier A is default-deny: it requires the operator to attest their own receiving sites. The smoke
# suite gates its RF fixes through OE8XXX, so name it here for the conformance run to reach Tier A.
FIRST_PARTY_SITES="${FIRST_PARTY_SITES:-OE8XXX}"
fail=0

# Every gateway this run starts carries SMOKE_RUN in its environment, and so does every process under it,
# whatever group it ends up in: the survivor check finds them by it. STARTED holds the process groups to
# stop, CLEANUP the temporary files to remove. Every temporary file of the run lives under RUN_TMP.
RUN_ID="smoke-$$-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
RUN_TMP="$(mktemp -d)"
STARTED=()
CLEANUP=()
WATCHER=0

# A script killed outright (SIGKILL) runs no trap. This watcher, in a session of its own so that whatever
# kills the script's process group misses it, waits for the script to end and then stops every process
# still carrying the run's marker (SIGTERM, 5 s, SIGKILL) and removes the run's temporary files. The
# script stops the watcher on its way out.
start_watcher() {
  # shellcheck disable=SC2016 # the watcher's own script, expanded by the bash that runs it
  setsid bash -c '
    while kill -0 "$1" 2>/dev/null; do sleep 1; done
    marked() { grep -laF -- "SMOKE_RUN=$2" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3; }
    pids=$(marked "$@")
    if [ -n "$pids" ]; then
      kill -TERM $pids 2>/dev/null
      sleep 5
      pids=$(marked "$@")
      [ -z "$pids" ] || kill -KILL $pids 2>/dev/null
    fi
    rm -rf "$3"
  ' smoke-watcher "$$" "$RUN_ID" "$RUN_TMP" </dev/null >/dev/null 2>&1 &
  WATCHER=$!
}

# The watcher leads its own process group, so this stops it and the sleep it waits in.
# shellcheck disable=SC2329 # called by the EXIT trap and on_signal
stop_watcher() {
  ((WATCHER)) || return 0
  kill -- "-$WATCHER" 2>/dev/null || true
  wait "$WATCHER" 2>/dev/null || true
  WATCHER=0
}

# Start a gateway in its own session and process group (setsid), so the teardown reaches pnpm, tsx and
# the node server under it; the group's id is its leader's pid. Sets GW_PID.
#   start_gateway <log> <VAR=value>...
start_gateway() {
  local log="$1"
  shift
  ((WATCHER)) || start_watcher
  setsid env SMOKE_RUN="$RUN_ID" "$@" pnpm --filter @aprscaching/node-gateway start >"$log" 2>&1 &
  GW_PID=$!
  STARTED+=("$GW_PID")
}

# The pid and command line of each live process carrying this run's marker. Reads /proc: grep skips,
# silently, a process whose environ it cannot read (another user's, so not one this run started) or that
# ended while it read; stop_gateways proves the scan sees the gateways before it trusts an empty one.
run_processes() {
  local f pid
  while read -r f; do
    pid=${f#/proc/}
    pid=${pid%/environ}
    printf '%s %s\n' "$pid" "$(tr '\0' ' ' <"/proc/$pid/cmdline" 2>/dev/null | cut -c1-160)"
  done < <(grep -laF -- "SMOKE_RUN=$RUN_ID" /proc/[0-9]*/environ 2>/dev/null)
}

# True while a process runs; a zombie has ended and only waits for its parent to collect it.
alive() {
  local st
  st=$(<"/proc/$1/stat") 2>/dev/null || return 1
  st=${st##*) }
  [[ ${st%% *} != Z ]]
}

# Stop every gateway this run started: SIGTERM to each process group, up to 10 s for the gateways to
# close their databases, then SIGKILL to what is left. Then look for any process carrying the run's
# marker, a group's or one that left its group, and fail naming each one (it is killed by its pid, so
# the run leaves nothing behind either way).
stop_gateways() {
  local pg pid line rc=0 seen running survivors
  ((${#STARTED[@]})) || {
    rm -rf "${CLEANUP[@]}"
    CLEANUP=()
    return 0
  }
  # The survivor check must see the gateways while they run, or an empty result after the teardown
  # would mean nothing.
  seen=$(run_processes)
  for pg in "${STARTED[@]}"; do
    if alive "$pg" && ! grep -q "^$pg " <<<"$seen"; then
      echo "✗ teardown: cannot see the run's processes in /proc (gateway $pg is running); the survivor check is blind"
      rc=1
    fi
  done
  for pg in "${STARTED[@]}"; do kill -TERM -- "-$pg" 2>/dev/null || true; done
  for _ in $(seq 1 50); do
    running=0
    for pg in "${STARTED[@]}"; do kill -0 -- "-$pg" 2>/dev/null && running=1; done
    ((running)) || break
    sleep 0.2
  done
  for pg in "${STARTED[@]}"; do kill -KILL -- "-$pg" 2>/dev/null || true; done
  for pg in "${STARTED[@]}"; do wait "$pg" 2>/dev/null || true; done
  # a process killed with SIGKILL is gone once its parent or init reaps it
  for _ in $(seq 1 10); do
    survivors=$(run_processes)
    [[ -z $survivors ]] && break
    sleep 0.2
  done
  if [[ -n $survivors ]]; then
    rc=1
    while read -r pid line; do
      echo "✗ teardown: pid ${pid} is still running after the teardown: ${line}"
      kill -KILL "$pid" 2>/dev/null || true
    done <<<"$survivors"
  fi
  STARTED=()
  rm -rf "${CLEANUP[@]}"
  CLEANUP=()
  return $rc
}

# A run that ends early, an error or an interrupt, stops its gateways first; a second interrupt during
# that teardown is ignored so it cannot leave them half-stopped. The signal is then passed on, so whoever
# sent it sees the script end by it.
# shellcheck disable=SC2329 # called by the traps below
on_signal() {
  local sig="$1"
  trap '' INT TERM HUP
  trap - EXIT
  echo "✗ smoke interrupted (SIG${sig}); stopping its gateways"
  stop_gateways || true
  stop_watcher
  rm -rf "$RUN_TMP"
  trap - "$sig"
  kill -"$sig" "$$"
}
# Every other end, a pass, a failure or an error under set -e, runs the same teardown; a process that
# survives it fails the run.
# shellcheck disable=SC2329 # called by the EXIT trap
on_exit() {
  local rc=0
  stop_gateways || rc=1
  stop_watcher
  rm -rf "$RUN_TMP"
  ((rc == 0)) || exit 1
}
trap on_exit EXIT
trap 'on_signal INT' INT
trap 'on_signal TERM' TERM
trap 'on_signal HUP' HUP

# A free TCP port on 127.0.0.1 (the kernel picks one; nothing holds it once this returns).
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{process.stdout.write(String(s.address().port));s.close()})'; }

# Wait for a gateway's /health; fail early if its process died.
wait_health() {
  local port="$1" pid="$2" log="$3"
  for _ in $(seq 1 60); do
    if curl -sf "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then echo "✗ gateway on :${port} died on boot"; tail -5 "$log"; return 1; fi
    sleep 0.5
  done
  echo "✗ gateway on :${port} never became healthy"; tail -5 "$log"; return 1
}

run_federation() {
  local pubport subport tmp key subkey pubpub pubfp pub2 pub3 hist reg registry registry_key ppid spid rc=0
  pubport=$(free_port); subport=$(free_port)
  while [[ "$subport" == "$pubport" ]]; do subport=$(free_port); done
  tmp="$(mktemp -d -p "$RUN_TMP")"
  CLEANUP+=("$tmp")
  pubkey() { node -e "process.stdout.write(JSON.parse(Buffer.from(process.argv[1],'base64')).pub)" "$1"; }
  key=$(node tools/fedkey/genkey.mjs --raw)
  subkey=$(node tools/fedkey/genkey.mjs --raw) # corroboration questions are signed
  pubpub=$(pubkey "$key")
  # the subscriber pins the publisher's key fingerprint in FED_PEERS, so the publisher starts trusted there
  pubfp=$(node tools/fedkey/fingerprint.mjs "$pubpub" --raw)
  pub2=$(pubkey "$(node tools/fedkey/genkey.mjs --raw)")
  pub3=$(pubkey "$(node tools/fedkey/genkey.mjs --raw)")
  hist="[{\"x\":\"$pub2\",\"since\":1},{\"x\":\"$pub3\",\"since\":1,\"revoked\":true}]"
  reg=$(node tools/fedkey/signregistry.mjs "[{\"instance\":\"oe.pub\",\"url\":\"http://127.0.0.1:${pubport}\",\"key\":\"$pubpub\",\"operator\":\"OE8APR\"}]" --raw)
  registry=$(node -e "process.stdout.write(JSON.parse(process.argv[1]).FED_REGISTRY)" "$reg")
  registry_key=$(node -e "process.stdout.write(JSON.parse(process.argv[1]).FED_REGISTRY_KEY)" "$reg")
  local common=(INGEST_SECRET="$SECRET" OPERATOR_SECRET="$OPSECRET" SESSION_SECRET="$SESSECRET" ALLOW_DEV_TOKENS=1 UPDATE_CHECK=0 DEVICEID_URL=)
  # The publisher attests OE8XXX, the IGate its RF fix comes through, so it may corroborate for peers, and
  # FED_ALLOW_PRIVATE lets it add the subscriber, on loopback, by address.
  start_gateway "$tmp/pub.log" "${common[@]}" DB_PATH="$tmp/pub.db" PORT="$pubport" INSTANCE=oe.pub \
    FED_PRIVATE_KEY="$key" FED_KEY_HISTORY="$hist" FIRST_PARTY_SITES=OE8XXX FED_OPERATOR=OE8APR \
    SERVICE_CALL=OE8APR-12 FED_RELAY_SECRET=relaysecret FED_ALLOW_PRIVATE=1 \
    FED_ENDPOINTS="[{\"transport\":\"https\",\"address\":\"http://127.0.0.1:${pubport}\",\"priority\":10}]"
  ppid=$GW_PID
  # A two-instance network has one corroborating peer, so the subscriber accepts a quorum of one.
  start_gateway "$tmp/sub.log" "${common[@]}" DB_PATH="$tmp/sub.db" PORT="$subport" INSTANCE=oe.sub \
    FED_PRIVATE_KEY="$subkey" FED_PEERS="http://127.0.0.1:${pubport}#${pubfp}" FED_CORROBORATION_QUORUM=1 \
    FED_SUBMIT_SECRET=submitsecret FED_RELAY_SECRET=relaysecret FED_REGISTRY="$registry" \
    FED_REGISTRY_KEY="$registry_key"
  spid=$GW_PID
  if wait_health "$pubport" "$ppid" "$tmp/pub.log" && wait_health "$subport" "$spid" "$tmp/sub.log"; then
    echo "== federation (pub :${pubport}, sub :${subport}) =="
    if ! PUB="http://127.0.0.1:${pubport}" SUB="http://127.0.0.1:${subport}" RELAY_SECRET=relaysecret \
      INGEST_SECRET="$SECRET" OPERATOR_SECRET="$OPSECRET" node tools/smoke/federation.mjs; then
      rc=1; echo "--- publisher log tail ---"; tail -8 "$tmp/pub.log"; echo "--- subscriber log tail ---"; tail -8 "$tmp/sub.log"
    fi
  else
    rc=1
  fi
  stop_gateways || rc=1
  return $rc
}

run_suite() {
  local suite="$1" port tmp db log pid rc=0
  port=$(free_port)
  tmp="$(mktemp -d -p "$RUN_TMP")"
  CLEANUP+=("$tmp")
  db="$tmp/${suite}.db"
  log="$tmp/gateway.log"
  start_gateway "$log" DB_PATH="$db" INGEST_SECRET="$SECRET" OPERATOR_SECRET="$OPSECRET" \
    SESSION_SECRET="$SESSECRET" PORT="$port" ALLOW_DEV_TOKENS=1 UPDATE_CHECK=0 DEVICEID_URL= \
    FIRST_PARTY_SITES="$FIRST_PARTY_SITES"
  pid=$GW_PID
  if ! wait_health "$port" "$pid" "$log"; then
    echo "✗ ${suite}: gateway did not come up"
    stop_gateways || true
    return 1
  fi
  echo "== ${suite} (:${port}) =="
  if BASE="http://127.0.0.1:${port}" INGEST_SECRET="$SECRET" OPERATOR_SECRET="$OPSECRET" node "tools/smoke/${suite}.mjs"; then
    rc=0
  else
    rc=1; echo "--- server log tail ---"; tail -8 "$log"
  fi
  stop_gateways || rc=1
  return $rc
}

for s in $SUITES; do
  if [[ "$s" == federation ]]; then run_federation || fail=1; continue; fi
  if [[ ! -f "tools/smoke/${s}.mjs" ]]; then echo "✗ unknown suite '${s}'"; fail=1; continue; fi
  run_suite "$s" || fail=1
done

if [[ $fail -eq 0 ]]; then echo "✓ smoke passed ($SUITES)"; else echo "✗ smoke FAILED"; fi
exit $fail
