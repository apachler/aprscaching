# LinBPQ (G8BPQ) — userspace node + BBS speaking NET/ROM and FBB forwarding over its AXIP/AXUDP
# driver. The image installs the native amd64 package from the Hibbian packet repository's pool,
# downloaded at build (never redistributed by this repo) and installed with apt so Debian bookworm
# supplies its dependencies. The package is pinned by version (LINBPQ_URL) and sha256 (LINBPQ_SHA256),
# so the peer under test changes only with this file; a pool file that is gone or a digest that differs
# fails the build, with no fallback. There is no 32-bit build: the author's i386 binary opens its sockets
# through the socketcall syscall, which Docker 29.4.2's default seccomp profile refuses, so its ports
# never come up.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ARG LINBPQ_URL=https://repo.hibbian.org/packetrepo/pool/main/l/linbpq/linbpq_6.0.25.41+repack-1~packetrepo12+1_amd64.deb
ARG LINBPQ_SHA256=4d927c3d655a7dd3f86e6d99976d3c39c171efa8f1bd5ce00b58b015180b2521
RUN set -e; \
  apt-get update; \
  apt-get install -y --no-install-recommends ca-certificates curl telnet; \
  curl -fsSL --connect-timeout 15 --max-time 240 --retry 3 --retry-delay 5 "$LINBPQ_URL" -o /tmp/linbpq.deb; \
  got="$(sha256sum /tmp/linbpq.deb | cut -d' ' -f1)"; \
  [ "$got" = "$LINBPQ_SHA256" ] || { echo "linbpq package digest mismatch: expected LINBPQ_SHA256=$LINBPQ_SHA256, got $got from $LINBPQ_URL"; exit 1; }; \
  apt-get install -y --no-install-recommends /tmp/linbpq.deb; \
  rm -rf /var/lib/apt/lists/* /tmp/linbpq.deb
WORKDIR /opt/bpq
# the binary reads bpq32.cfg from the working directory; the packaged build also looks in /etc
COPY bpq32.cfg /opt/bpq/bpq32.cfg
COPY bpq32.cfg /etc/bpq32.cfg
EXPOSE 8008 8010 10093/udp
CMD ["linbpq"]
