# Design language

How APRScaching looks, reads and behaves, as one set of decisions that every surface follows: the app, an
instance's landing page, this manual and the project's own sites (`aprscaching.com`, `aprscaching.org`). It is for
people who build or review them; the operator and player guides never need it. The tokens live in
`apps/web/src/styles/tokens.css`, and `/?demo=ui` (the UI kit) shows every one of them live, in each theme,
beside the primitives that use them.

## Principles

1. **Field first.** People use the app outdoors, on a phone, often with one hand and in sunlight. Large targets,
   high contrast, short words.
2. **Power without overwhelm.** The default view is simple; depth is one clear step away (`ui-ux.md` §0).
3. **One way to do a thing.** One component per pattern, one token per role, one icon set.
4. **Honest.** Real data or nothing: a skeleton while loading, a clear empty state, never invented numbers.
5. **Calm.** Colour and motion carry meaning, never decoration. The map is the hero; the chrome stays out of its
   way.

## One terrain, four surfaces

The surfaces share five things, so a visitor moving between them stays in one place:

- **The header**: a deep-blue bar with the white wordmark and the same four links, **Play**, **The Shack**,
  **Live map** and **Manual**. The current one has a green line under it. On a phone the links take a second row. In
  the app the same bar is the top bar, the rail and the tab bar, with the same green line at the current item.
- **The terrain**: contour lines on the deep blue, behind a hero and the band that asks a visitor to join. The
  lines are one file (`brand/contours.svg`), drawn as a mask and coloured by `--terrain`.
- **The type**: IBM Plex Sans for words, IBM Plex Mono for data. The rounded face appears in the wordmark only.
- **The find receipt**: a find as the instance recorded it, on its own dark ground in every theme (`Receipt`).
- **The trust letters**: A, B and C as square chips, always beside their names.

Only the ground changes: white for the game and this manual, night blue for the Shack, the landing page and the app.

## Themes

| Theme | What it is | Who picks it |
|---|---|---|
| **Dark** | The default for everyone: night blue panels and deep-blue chrome around the map. | Default; Settings → Display → Appearance |
| **Light** | The same deep-blue chrome with white panels, for bright sunlight and people who prefer it. | Appearance |
| **Auto** | Dark or light, following the system, and switching live when it changes. | Appearance |
| **Phosphor** | A late-90s green-phosphor terminal: mono type, sharp corners, a glow instead of shadows, CP437 glyphs. | Appearance |

A theme is a token set on the root (`data-theme`), never a per-component rebuild. Phosphor stays itself: it
keeps its own palette, type and shapes, and the role scales below apply to it with sharp corners and glow.

## Colour

Colours are OKLCH, so brightness stays even across hues. A tint is derived with `color-mix()` at the point of use,
never kept as a second hand-made colour. Every colour has one role:

| Role | Token | Used for |
|---|---|---|
| Page | `--page-bg` | Behind the map and full pages |
| Surface | `--surface`, `--surface-2`, `--panel-2`, `--field-bg` | Panels and sheets; raised controls; operator side panels; inputs |
| Text | `--ink`, `--ink-2`, `--muted`, `--heading` | Running text; bright data values; secondary text; headings and links |
| Lines | `--line`, `--hair` | Borders of controls; hairline dividers |
| Brand | `--brand`, `--topbar-bg`, `--rail-bg`, `--chrome-ink` | The chrome: top bar, rail, and text on them |
| Action | `--accent` (fill), `--accent-text` (text, links, icons), `--accent-ink` (text on the fill) | The one primary action per screen |
| Chrome text | `--chrome-ink-muted`, `--chrome-field-bg`, `--chrome-hover-bg`, `--chrome-line` | Secondary text on the chrome; fields in the top bar; their hover; the outline of a control on it |
| Selection | `--selected-bg`; `--segment-on-bg`, `--segment-on-ink`; `--chrome-on-bg` | A selected row or chip under `--heading` text; the picked segment, deep blue; the current item on the chrome |
| Trust | `--tier-a`, `--tier-b`, `--tier-c` (fills); `--tier-a-text`, `--tier-b-text`, `--tier-c-text` | Tier A Radio-verified, Tier B Location-verified, Tier C Logged |
| Status | `--ok`, `--warn`, `--bad` (fills); `--ok-text`, `--warn-text`, `--bad-text` | Success, warning, error and danger |
| Destructive action | `--danger-fill` (fill), `--danger-ink` (text on the fill) | The confirm button of a delete, archive or remove |
| Map controls | `--map-control-ink`, `--map-control-bad` | Glyphs on MapLibre's white control stack (Phosphor draws its own); a blocked control |
| Terrain | `--terrain` | The contour lines on the deep blue |
| Find receipt | `--receipt-*` | The receipt: the same dark ground in every theme |

**One green per view.** The green fill marks the one main action. Every other button is outlined, and a picked
segment is deep blue, so the green never competes with itself.

**The accent has two roles.** The brand green fills the primary button, with dark ink on it. As text, a link or an
icon on a light surface, the same green is too light to read, so text uses `--accent-text`: a darker green in
the light theme and the same green in dark. A colour that plays two roles gets two tokens.

**Hues as text.** A tier or status colour used as text, an icon or a badge's lettering is its `-text` token: the
base mixed toward `--ink` by `--hue-text`. On a dark surface that lifts it, on a light one it deepens it, from one
formula; Phosphor keeps its own ramp. A per-item colour (a cache type) is mixed the same way where it is set.

**Contrast.** Every foreground/background pair a stylesheet uses meets WCAG 2.2 AA in every theme: 4.5:1 for
text, 3:1 for large text, icons, borders that identify a control, and focus indicators.
`apps/web/test/contrast.test.ts` measures the declared pairs in CI.

**Never colour alone.** A tier, a status or a state also has a word, a letter or an icon: the tier badge says
"Radio-verified", the chip says "A", a blocked locate button is struck through.

## Type

Two faces: **IBM Plex Sans** for headings and running text, **IBM Plex Mono** for data (callsigns, coordinates,
packets). They are drawn as one family. Phosphor uses its VGA face for both. Sizes are named by role:

| Role | Token | Size | Face, weight | Line height |
|---|---|---|---|---|
| Display | `--text-display` | 38–66 px, fluid | Sans 600, tracking −0.025em | 1.05 |
| Section title (landing page) | `--text-section` | fluid | Sans 600 | 1.15 |
| Lede (landing page) | `--text-lede` | fluid | Sans 400 | 1.5 |
| Page title | `--text-title-lg` | 24 px | Sans 600 | 1.15 |
| Panel title | `--text-title` | 20 px | Sans 600 | 1.15 |
| Heading | `--text-heading` | 17 px | Sans 600 | 1.3 |
| Input (touch) | `--text-input` | 16 px | Sans 400 | 1.3 |
| Body | `--text-body` | 14 px | Sans 400 | 1.5 |
| Data | `--text-data` | 13 px | Mono 400–600 | 1.3 |
| Label | `--text-label` | 12 px | Sans 600 | 1.3 |
| Caption | `--text-caption` | 11 px | Sans 400 | 1.3 |
| Micro | `--text-micro` | 10 px | Sans 400 | 1.3 |

Micro is only for the labels under rail and tab-bar icons. Labels are in sentence case; only Phosphor sets them in
uppercase, as its terminal does. A heading has no small line above it. The compact density (Shack apps, instance admin) sets body to 13 px.

## Space

A 4 px rhythm, with 2 px only for optical nudges:

| Token | `--space-2xs` | `--space-xs` | `--space-sm` | `--space-md` | `--space-lg` | `--space-xl` | `--space-2xl` | `--space-3xl` | `--space-4xl` |
|---|---|---|---|---|---|---|---|---|---|
| px | 2 | 4 | 8 | 12 | 16 | 24 | 32 | 48 | 64 |

Spacing is picked by role, and the roles follow the density:

| Role | Token | Comfortable | Compact |
|---|---|---|---|
| Between an icon and its label, buttons in a row | `--gap-inline` | 8 | 8 |
| Between rows of a list or a form | `--gap-stack` | 12 | 8 |
| Inside a card | `--pad-card` | 16 | 12 |

## Shape and depth

| Radius role | Token | Modern | Phosphor |
|---|---|---|---|
| Marks: bars and meters | `--radius-tick` | 2 px | 0 |
| Chips, badges, tags | `--radius-chip` | 6 px | 0 |
| Controls: buttons, inputs, segments | `--radius-control` | 6 px | 0 |
| Cards, groups, list cards | `--radius-card` | 6 px | 1 px |
| Panels, sheets, dialogs | `--radius-sheet` | 6 px | 1 px |
| Pills | `--radius-pill` | round | 2 px |

A list is ruled, not boxed: a line between rows (`--hair`), running to the edges of its panel. A card is for a block
that acts as one thing, such as the log form.

| Elevation role | Token | Used for |
|---|---|---|
| Raised | `--elevation-raised` | Map pins, a card that lifts off its panel |
| Floating | `--elevation-floating`, `--elevation-floating-up` | Panels and sheets over the map, toasts, map cards; the tab bar casts upward |
| Overlay | `--elevation-overlay` | Dialogs, popovers, the tour |

Shadows use the theme's `--shadow` colour, which Phosphor turns into a green glow.

## Iconography

One icon set: **line icons** (`Icon`), 24 px grid, 2 px stroke, round caps, coloured by `currentColor`. They are
used everywhere in Modern, including the tab bar, panel titles and the cache types on the map. Phosphor draws the same places with CP437
glyphs, through the same component, so no surface chooses between two systems. Emoji are never UI: a test
(`apps/web/test/no-emoji.mjs`) keeps them out of rendered text. A button that shows only an icon has an accessible
name.

## Motion

Motion explains a change; it never decorates.

| Token | Duration | For |
|---|---|---|
| `--motion-fast` | 120 ms | Hover, press, toggles |
| `--motion-base` | 200 ms | Sheets, panels, disclosures |
| `--motion-slow` | 320 ms | The slowest one-shot change |

Easing is `--ease-standard`. Every transition and one-shot animation takes these tokens; only an ambient loop (a
spinner, a pulse) keeps its own timing. Only `transform` and `opacity` animate over the
map (`css.md`). When the system asks for reduced motion, every duration is zero. The landing page has a budget:
the find receipt's short sequence, played once, nothing on scroll.

## Imagery

Screenshots are real surfaces of the app with the demo fixtures, framed as a phone or a desktop, and large
enough to read. Photos are the operator's own, or licensed and credited. The map in imagery is the same basemap
in every theme.

## Words

- **Sentence case** for headings, buttons and labels: "Log a find", not "Log A Find".
- **Plain verbs** on buttons: Log a find, Navigate, Hide a cache, Sign in.
- **The glossary's names**, the same in the app, the landing page and the manual: Tier A **Radio-verified**,
  Tier B **Location-verified**, Tier C **Logged**; RF, IS (APRS-IS), IGate, the Shack, sysop.
- **An error says what happened and how to fix it**: "The logbook did not load. Try again."
- **Disabled controls say why** when it is not obvious: "Verify your callsign to enable transmit."
- Callsigns, coordinates and grid locators are in the data face.

## Accessibility commitments

- WCAG 2.2 AA in every theme, measured: the contrast test in CI and axe on the UI kit and the main surfaces.
- Real elements first (`button`, `a`, `dialog`, `nav`, lists), ARIA only to fill a gap.
- Every control works with a keyboard. Focus is always visible and never hidden behind a sheet or the top bar.
- Touch targets are at least 44 px, and never under 24 px with spacing. On a coarse pointer every button, field
  and select is at least `--ctl-min-h` (44 px) tall; a control drawn smaller extends its hit area instead, and map
  pins stay as drawn.
- The map is never the only way to reach something: Nearby, search and the zoom buttons work without dragging.
- Help is one step away everywhere: a control shows a one-line hint on hover and keyboard focus, the small
  **i** explains a term on a tap, and **Manual** in the nav opens the published manual in a new tab.
- Status messages (toasts, an incoming message) are announced politely. A toast stays at least five seconds, longer
  for a long one, and holds while the pointer or focus is on it; an error is announced at once and stays until it is
  dismissed. Every toast has a **Dismiss** button.
- Escape closes the innermost dialog or sheet only; on a search field with its list open, it closes the list.

## Next

- `/?demo=ui` in a running app: the tokens and primitives, live.
- [Testing & verification](../testing.md): the contrast test, the UI kit and the visual harness.
