// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The UI kit — `/?demo=ui`: the design language on one page. Every primitive in every state it has, in either
 * density; the colour tokens with their contrast on the panel surface; the role scales for type, space,
 * radius, elevation and motion; and real surfaces of the app in frames. A theme switch covers dark, light and
 * Phosphor. docs/contribute/design/design-language.md is the
 * text this page illustrates; apps/web/test/visual/run.mjs renders it for review and runs axe on it.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  Advanced,
  Badge,
  Button,
  CallVerifiedBadge,
  Card,
  CommandBlock,
  ConfirmProvider,
  Disclosure,
  EmptyState,
  ErrorState,
  Group,
  Icon,
  ICON_NAMES,
  LicenceBadge,
  LoadMore,
  MinTier,
  Row,
  Stat,
  Switch,
  TierBadge,
  TierChip,
  Receipt,
  ToastProvider,
  useConfirm,
  useToast,
  Segmented,
  Tabs,
  tabPanelId,
  ChipToggle,
  ManualLink,
  InfoTip,
} from "../ui/index.js";
import { FormatContext, loadSettings, makeFormatters } from "../format.js";

type ThemeAttr = "dark" | "light" | "phosphor";

/** The pairs on the swatch board: what the token is for, and the surface it is read on. */
const COLOURS: { group: string; tokens: [name: string, role: string][] }[] = [
  {
    group: "Surfaces and ink",
    tokens: [
      ["--page-bg", "the page behind the map"],
      ["--surface", "panels and sheets"],
      ["--surface-2", "raised controls"],
      ["--field-bg", "inputs"],
      ["--panel-2", "operator side panels"],
      ["--ink", "running text"],
      ["--ink-2", "bright data values"],
      ["--muted", "secondary text"],
      ["--heading", "headings and links"],
      ["--line", "borders"],
      ["--hair", "hairline dividers"],
    ],
  },
  {
    group: "Brand and action",
    tokens: [
      ["--brand", "tints and selection"],
      ["--accent", "the one action colour (fill)"],
      ["--accent-ink", "text on the accent"],
      ["--topbar-bg", "the top bar, heroes and join bands"],
      ["--chrome-ink", "text on chrome"],
      ["--rail-bg", "the nav rail and the footer"],
      ["--terrain", "contour lines on the deep blue"],
      ["--receipt-bg", "the find receipt"],
    ],
  },
  {
    group: "Trust tiers and status",
    tokens: [
      ["--tier-a", "Tier A · Radio-verified"],
      ["--tier-b", "Tier B · Location-verified"],
      ["--tier-c", "Tier C · Logged"],
      ["--ok", "success"],
      ["--warn", "warning"],
      ["--bad", "error, danger"],
      ["--danger-fill", "destructive primary"],
      ["--fav", "favourite"],
      ["--meshcom", "MeshCom"],
    ],
  },
];

const TYPE_ROLES: [role: string, sample: string, font?: string][] = [
  ["--text-display", "Geocaching, on the air."],
  ["--text-title-lg", "Run an instance"],
  ["--text-title", "Schlossberg clock tower"],
  ["--text-heading", "Coordinates"],
  ["--text-input", "Type a callsign"],
  ["--text-body", "A small container with a logbook, verified on the air."],
  ["--text-data", "OE8APR-7 · 47.0763° 15.4378° · JN77rb", "var(--font-mono)"],
  ["--text-label", "Difficulty"],
  ["--text-caption", "Logged 2 h ago"],
  ["--text-micro", "Nearby"],
];

const SPACE = ["2xs", "xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl"];
const RADII = ["tick", "chip", "control", "card", "sheet", "pill"];
const ELEVATIONS = ["raised", "floating", "floating-up", "overlay"];

/** A colour expression (var(), color-mix(), OKLCH) as the browser computes it, through a probe element. */
function resolveColour(css: string): string {
  const probe = document.createElement("span");
  probe.style.color = css;
  document.body.append(probe);
  const out = getComputedStyle(probe).color;
  probe.remove();
  return out;
}

/** sRGB of a CSS colour as the browser paints it, through a 1×1 canvas. */
function paint(css: string, under = "#000"): [number, number, number] {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return [0, 0, 0];
  g.fillStyle = under;
  g.fillRect(0, 0, 1, 1);
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0];
}
const lin = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: [number, number, number]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function ratio(fg: string, bg: string): number {
  const back = paint(resolveColour(bg));
  const front = paint(resolveColour(fg), `rgb(${back.join(",")})`);
  const [a, b] = [lum(front), lum(back)].sort((x, y) => y - x);
  return ((a ?? 0) + 0.05) / ((b ?? 0) + 0.05);
}
const tokenValue = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function Section(props: { id: string; title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <section className="uikit-sec" aria-labelledby={`uk-${props.id}`}>
      <h2 id={`uk-${props.id}`}>{props.title}</h2>
      {props.lede && <p className="muted">{props.lede}</p>}
      {props.children}
    </section>
  );
}

function Seg<T extends string>(props: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="uikit-ctl">
      <span className="ulabel" aria-hidden="true">
        {props.label}
      </span>
      <Segmented
        label={props.label}
        value={props.value}
        onChange={props.onChange}
        options={props.options.map(([value, label]) => ({ value, label }))}
      />
    </div>
  );
}

function Swatches(props: { theme: string }) {
  const [rows, setRows] = useState<{ name: string; role: string; value: string; text: number }[][]>([]);
  useEffect(() => {
    // measured after the theme attribute applies, so the numbers are this theme's
    const id = requestAnimationFrame(() =>
      setRows(
        COLOURS.map((g) =>
          g.tokens.map(([name, role]) => ({
            name,
            role,
            value: tokenValue(name),
            text: ratio(`var(${name})`, tokenValue("--surface")),
          })),
        ),
      ),
    );
    return () => cancelAnimationFrame(id);
  }, [props.theme]);
  return (
    <>
      {COLOURS.map((g, i) => (
        <div key={g.group}>
          <h3>{g.group}</h3>
          <ul className="uikit-swatches">
            {(rows[i] ?? []).map((r) => (
              <li key={r.name}>
                <span className="uikit-chip" style={{ "--c": `var(${r.name})` } as CSSProperties} aria-hidden="true" />
                <span>
                  <code>{r.name}</code>
                  <br />
                  <span className="muted">{r.role}</span>
                </span>
                <span className={`mono ${r.text >= 4.5 ? "" : r.text >= 3 ? "uikit-mid" : "uikit-low"}`}>
                  {r.text.toFixed(2)}:1
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="muted">
        The ratio is each colour as text on <code>--surface</code>: 4.5:1 for text, 3:1 for large text, icons and
        borders. <code>apps/web/test/contrast.test.ts</code> checks the pairs the stylesheets actually use.
      </p>
    </>
  );
}

function Primitives() {
  const toast = useToast();
  const confirm = useConfirm();
  const [sw, setSw] = useState(true);
  const [master, setMaster] = useState(true);
  const [seg, setSeg] = useState("all");
  const [bands, setBands] = useState<string[]>(["2m"]);
  const [tab, setTab] = useState("inbox");
  const [chans, setChans] = useState(["OE6XGR-10", "OE8KUR"]);
  const [chan, setChan] = useState("mon");
  return (
    <>
      <h3>Buttons</h3>
      <div className="uikit-row">
        <Button variant="primary">Log a find</Button>
        <Button>Navigate</Button>
        <Button variant="danger">Delete</Button>
        <Button variant="quiet">Show the logbook</Button>
        <Button variant="inline">remove</Button>
        <Button variant="inline-danger">delete row</Button>
        <Button variant="icon" aria-label="Close">
          <Icon name="close" />
        </Button>
        <Button variant="icon-subtle" aria-label="Copy the coordinates">
          <Icon name="copy" size={16} />
        </Button>
      </div>
      <div className="uikit-row">
        <Button variant="primary" disabled>
          Log a find
        </Button>
        <Button disabled>Navigate</Button>
        <Button variant="danger" disabled>
          Delete
        </Button>
        <Button variant="primary" aria-busy="true" disabled>
          Logging…
        </Button>
      </div>
      <p className="muted">Hover, press and keyboard focus (Tab) show their states on the buttons above.</p>

      <h3>Badges and chips</h3>
      <div className="uikit-row">
        <TierBadge tier="A" />
        <TierBadge tier="B" />
        <TierBadge tier="C" />
        <Badge kind="found">found</Badge>
        <Badge kind="dnf">DNF</Badge>
        <Badge kind="warn">needs maintenance</Badge>
        <Badge>Traditional</Badge>
        <CallVerifiedBadge />
        <LicenceBadge licence={{ status: "licensed", sourceName: "AT" }} />
        <LicenceBadge licence={{ status: "unconfirmed" }} />
      </div>
      <div className="uikit-row">
        <TierChip tier="A" />
        <TierChip tier="B" />
        <TierChip tier="C" />
        <TierChip tier="A" lg />
      </div>
      <div className="uikit-grid2">
        <MinTier tier="B" />
        <div className="uikit-row">
          <Stat label="Finds">97</Stat>
          <Stat label="Points">355</Stat>
        </div>
      </div>

      <h3>Find receipt</h3>
      <div className="uikit-grid2">
        <Receipt heard="RF · 144.800 MHz" when="10:42Z" tier="A" label="A radio-verified find">
          <p>
            <b>OE8APR-7</b>&gt;APZACG,WIDE1-1:
          </p>
          <p>:OE8APR-15:FOUND AC0001</p>
          <p>
            <i>heard direct by OE8XBM-10 · 18 m from the cache</i>
          </p>
        </Receipt>
      </div>

      <h3>Switches and segmented controls</h3>
      <div className="uikit-grid2">
        <Card className="uikit-card">
          <Row label="Geofence prompts" help="Notify me when I walk into a cache's area.">
            <Switch checked={sw} onChange={setSw} label="Geofence prompts" />
          </Row>
          <Row label="Transmit" help="Verify your callsign to enable transmit.">
            <Switch checked={false} disabled label="Transmit" />
          </Row>
        </Card>
        <div>
          <Segmented
            label="Show"
            value={seg}
            onChange={setSeg}
            options={[
              { value: "all", label: "All" },
              { value: "caches", label: "Caches" },
              { value: "stations", label: "Stations" },
            ]}
          />
          <Segmented
            label="Show as chips"
            look="chips"
            className="mt-3"
            value={seg}
            onChange={setSeg}
            options={[
              { value: "all", label: "All" },
              { value: "caches", label: "Caches" },
              { value: "stations", label: "Stations" },
            ]}
          />
          <div className="badges mt-3">
            {["2m", "70cm", "HF"].map((b) => (
              <ChipToggle
                key={b}
                pressed={bands.includes(b)}
                onChange={(on) => setBands(on ? [...bands, b] : bands.filter((x) => x !== b))}
              >
                {b}
              </ChipToggle>
            ))}
          </div>
        </div>
      </div>

      <h3>Tabs</h3>
      <Tabs
        label="Mail"
        idBase="uk-mail"
        value={tab}
        onChange={setTab}
        items={[
          { key: "inbox", label: "Inbox" },
          { key: "sent", label: "Sent" },
          { key: "bulletins", label: "Bulletins" },
        ]}
      />
      <div role="tabpanel" id={tabPanelId("uk-mail", tab)} className="muted">
        The {tab} view. Arrow keys move between the tabs.
      </div>
      <div className="pt-chanbar-row mt-3">
        <Tabs
          label="Channels"
          idBase="uk-ch"
          look="channel"
          panels={false}
          value={chan}
          onChange={setChan}
          onClose={(k) => setChans(chans.filter((c) => c !== k))}
          items={[
            { key: "mon", label: "0 Monitor", closable: false, className: "pt-cbtn" },
            ...chans.map((c, i) => ({ key: c, label: `${i + 1} ${c}`, className: "pt-cbtn" })),
          ]}
        />
      </div>
      <p className="muted">A channel closes by its × or, with the tab focused, the Delete key.</p>

      <h3>Groups, rows and disclosure</h3>
      <div className="uikit-grid2">
        <Group
          title="Notifications"
          status={master ? "active" : "inactive"}
          master={{ on: master, set: setMaster }}
          defaultOpen
        >
          <Row label="Find confirmations" help="A toast when a find is verified.">
            <Switch checked={true} label="Find confirmations" />
          </Row>
          <Advanced label="Advanced (sound, throttling)">
            <Row label="Sound">
              <Switch checked={false} label="Sound" />
            </Row>
          </Advanced>
        </Group>
        <Group
          title="APRS-IS announce"
          status="needs verification"
          master={{ on: false, set: () => {}, disabled: true }}
          reason="Verify your callsign to enable announce."
        />
      </div>
      <Disclosure label="Hint">Look behind the third stone from the gate.</Disclosure>
      <Disclosure label="Verification · Location-verified or better" variant="section">
        A find counts from Tier B: the app's location check, or a receiving station that heard you.
      </Disclosure>
      <p className="row gap-2">
        <Button variant="icon" hint="Copy the coordinates">
          <Icon name="copy" size={16} />
        </Button>
        Attested site{" "}
        <InfoTip text="A receiving station the sysop vouches for as their own." label="What is an attested site?" />
        <ManualLink page="glossary" anchor="attested-site">
          Glossary
        </ManualLink>
      </p>

      <h3>States</h3>
      <div className="uikit-grid2">
        <Card className="uikit-card">
          <EmptyState action={<Button variant="primary">Make an offline pack</Button>}>
            No offline packs yet. Make one before you leave coverage.
          </EmptyState>
        </Card>
        <Card className="uikit-card">
          <ErrorState onRetry={() => toast("Retrying…")}>The logbook did not load.</ErrorState>
        </Card>
        <Card className="uikit-card">
          <LoadMore hasMore={true} loading={false} onClick={() => {}} />
          <LoadMore hasMore={true} loading={true} onClick={() => {}} />
        </Card>
        <Card className="uikit-card">
          <CommandBlock label="Bring the tunnel up" command="sudo deploy/aprscaching net44 setup wg44.conf" />
        </Card>
      </div>

      <h3>Feedback</h3>
      <div className="uikit-row">
        <Button onClick={() => toast("Logged ✓ — Tier B, location-verified")}>Show a toast</Button>
        <Button
          variant="danger"
          onClick={() =>
            void confirm({
              title: "Delete this cache?",
              message: "Its logbook stays; the cache leaves the map.",
              confirmLabel: "Delete",
              danger: true,
            })
          }
        >
          Ask to confirm
        </Button>
      </div>

      <h3>Icons</h3>
      <ul className="uikit-icons">
        {ICON_NAMES.map((n) => (
          <li key={n}>
            <Icon name={n} size={22} />
            <code>{n}</code>
          </li>
        ))}
      </ul>
      <p className="muted">
        One set for every surface. In Phosphor an icon given a CP437 glyph shows the glyph instead (the tab bar, panel
        titles), through the same component.
      </p>
    </>
  );
}

/** A real surface of the app in a frame, at phone size, in the theme of the page. */
function Frame(props: { title: string; query: string; theme: ThemeAttr }) {
  const src = `/${props.query}${props.query ? "&" : "?"}demo=app&as=user&theme=${props.theme}#14/47.0725/15.4380`;
  return (
    <figure className="uikit-frame">
      <iframe title={props.title} src={src} width={390} height={720} />
      <figcaption>{props.title}</figcaption>
    </figure>
  );
}

function Kit() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const [theme, setTheme] = useState<ThemeAttr>((params.get("theme") as ThemeAttr) || "dark");
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const fmt = useMemo(() => makeFormatters({ ...loadSettings(), theme }), [theme]);

  return (
    <FormatContext.Provider value={fmt}>
      <ToastProvider>
        <ConfirmProvider>
          <main className="uikit" data-density={density === "compact" ? "compact" : undefined}>
            <header className="uikit-head">
              <h1>UI kit</h1>
              <p className="muted">
                The design language of APRScaching, live: tokens, scales and every primitive. The text is in{" "}
                <ManualLink page="contribute/design/design-language">Design language</ManualLink>.
              </p>
              <div className="uikit-row">
                <Seg
                  label="Theme"
                  value={theme}
                  onChange={setTheme}
                  options={[
                    ["dark", "Dark"],
                    ["light", "Light"],
                    ["phosphor", "Phosphor"],
                  ]}
                />
                <Seg
                  label="Density"
                  value={density}
                  onChange={setDensity}
                  options={[
                    ["comfortable", "Comfortable"],
                    ["compact", "Compact"],
                  ]}
                />
              </div>
            </header>

            <Section
              id="colour"
              title="Colour"
              lede="Colour carries a role, never decoration. Every pair a stylesheet uses meets WCAG 2.2 AA in every theme."
            >
              <Swatches theme={theme} />
            </Section>

            <Section id="type" title="Type" lede="Ten roles on a 1.2 ratio around the 14 px body.">
              <table className="uikit-table">
                <thead>
                  <tr>
                    <th scope="col">Role</th>
                    <th scope="col">Sample</th>
                  </tr>
                </thead>
                <tbody>
                  {TYPE_ROLES.map(([role, sample, font]) => (
                    <tr key={role}>
                      <th scope="row">
                        <code>{role}</code>
                      </th>
                      <td
                        className="uikit-sample"
                        style={{ "--fs": `var(${role})`, "--ff": font ?? "inherit" } as CSSProperties}
                      >
                        {sample}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>

            <Section
              id="space"
              title="Space, radius and elevation"
              lede="A 4 px rhythm; radius and elevation by what a thing is, not by how big."
            >
              <h3>Space</h3>
              <div className="uikit-scale">
                {SPACE.map((s) => (
                  <div key={s}>
                    <span className="uikit-bar" style={{ "--w": `var(--space-${s})` } as CSSProperties} />
                    <code>--space-{s}</code>
                  </div>
                ))}
              </div>
              <h3>Radius</h3>
              <div className="uikit-row">
                {RADII.map((r) => (
                  <div key={r} className="uikit-shape" style={{ "--rad": `var(--radius-${r})` } as CSSProperties}>
                    <code>{r}</code>
                  </div>
                ))}
              </div>
              <h3>Elevation</h3>
              <div className="uikit-row">
                {ELEVATIONS.map((e) => (
                  <div key={e} className="uikit-shape" style={{ "--sh": `var(--elevation-${e})` } as CSSProperties}>
                    <code>{e}</code>
                  </div>
                ))}
              </div>
              <h3>Motion</h3>
              <p className="muted">
                <code>--motion-fast</code> 120 ms (hover, press, toggles) · <code>--motion-base</code> 200 ms (sheets,
                panels, disclosures) · <code>--motion-slow</code> 320 ms (the landing page's one entrance). All three
                are zero when the system asks for reduced motion.
              </p>
            </Section>

            <Section
              id="primitives"
              title="Primitives"
              lede="One component per pattern (ui-ux.md §3), in every state it has. Switch the density to see the compact set."
            >
              <Primitives />
            </Section>

            <Section
              id="surfaces"
              title="Real surfaces"
              lede="The app itself, on the demo fixtures, in the theme above."
            >
              <div className="uikit-pair">
                {[
                  ["Map home", ""],
                  ["Cache sheet", "?v=demo"],
                  ["Settings", "?view=settings"],
                  ["BBS (a Shack app)", "?view=bbs"],
                ].map(([title, query]) => (
                  <Frame key={title} title={title as string} query={query as string} theme={theme} />
                ))}
              </div>
            </Section>
          </main>
        </ConfirmProvider>
      </ToastProvider>
    </FormatContext.Provider>
  );
}

export function UiKit() {
  return <Kit />;
}
