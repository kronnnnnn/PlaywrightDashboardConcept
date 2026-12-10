# Switchyard dashboard — layout and visual spec

Companion to `DESIGN.md` section 8. That section says what each screen is for; this one says
how it looks and behaves, so it can be reviewed or rebuilt without the code. The implementation
is `assets/dashboard.css` (styles), `assets/dashboard.js` (the app) and `src/diagram.ts` (the
rail diagram). Screenshots are in `docs/screenshots/` (1440 px wide, light unless named `-dark`). The rail
graphics in `docs/graphics/` come in pairs, `NAME.png` and `NAME-dark.png`, and the docs site and
the gallery show the one that matches the reader's theme.

The layout follows [Piwi](https://github.com/PiwiTests/piwi): a sidebar, health first,
failures grouped by cause, every failure explained before its evidence. No Piwi code or
assets are used.

## 1. Principles

1. **Status is never colour alone.** Every status carries an icon and a word:
   ✓ passed · ⚠ broken · ✕ failed · ✕ error · – skipped · ● running · ○ queued.
   Small marks (bars, squares) carry the word in a tooltip and in hidden screen-reader text.
2. **Two failure kinds, two colours.** `broken` (a handoff) is orange; `failed` (a car's own
   action) and `error` (the yard refused the run) are red. They are never merged in a view,
   except in daily charts, where error is counted with failed and the legend says "failed / error".
3. **Colour by role.** Status colours are kept for status only. System colours (web, AWS,
   Salesforce) are for identity only, always with the system name. The purple accent is for
   interface chrome (links, the active nav item, tabs, buttons) and never marks data.
4. **Explain, then show.** A failed run opens with the diagnosis; the evidence comes after it.
5. **One page, no build step.** One HTML file, plain JavaScript, hand-drawn SVG charts, no
   framework, no external requests. The static report works offline and as an email attachment.

## 2. Design tokens

CSS custom properties on `.viz-root`. Dark mode follows the OS unless the user picks a theme
(the choice is saved in `localStorage` as `sy-theme`).

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--plane` | `#f9f9f9` | `#0b0b0b` | page background |
| `--surface-1` | `#ffffff` | `#191919` | cards, inputs |
| `--side` | `#f4f4f5` | `#111111` | sidebar |
| `--text-primary` | `#191919` | `#efefef` | text |
| `--text-secondary` | `#666666` | `#9c9c9c` | labels, meta |
| `--grid` / `--axis` | `#e7e7e7` / `#c2c2c2` | `#303030` / `#474747` | gridlines, rules, axes |
| `--border` | black 10% | white 10% | card and control borders |
| `--good` (+ `--good-text`, `--good-wash`) | `#0aac23` (`#006c10`, `#e6f7e9`) | same (`#53c556`, `#12301a`) | passed |
| `--serious` (+ wash) | `#f18a59` (`#fdeee6`) | same (`#3a2418`) | broken |
| `--critical` (+ wash) | `#dc3c3d` (`#fbe3e3`) | same (`#3a1a1a`) | failed, error |
| `--neutral` (+ wash) | `#9c9c9c` (`#f1f1f1`) | `#6b6b6b` (`#262626`) | skipped, unreported |
| `--series-1` | `#257de0` | `#338ced` | web; running; single-series lines |
| `--series-2` | `#f47230` | `#e76624` | AWS |
| `--series-3` | `#00b894` | `#00a888` | Salesforce |
| `--series-4` | `#6a4ce2` | `#9887ef` | callbacks, signals, flaky; the first connector system in a yard |
| `--series-5` | `#f2a600` | `#d28e05` | the second connector system |
| `--series-6` | `#ee7fac` | `#e24d8b` | the third connector system |
| `--series-0` | `#6f7787` | `#7d8492` | any system past the sixth (neutral; its name and glyph say which) |
| `--accent` (+ wash) | `#6d3fd8` (`#f1ecfd`) | `#a98bf5` (`#241d3a`) | links, active nav, tabs, ghost buttons, logo |

The status and series values come from a data-viz palette that was checked for colour-blind
separation and contrast in both themes. A brand change should replace the token values only.

**Type:** system UI font, 14px / 1.45 base. h1 20px, h2 15px (16px in card headers), h3 13px
uppercase with 0.04em letter spacing in the secondary colour. Meta text 12.5px. Monospace (ids,
errors, paths, YAML) 12px. Numbers use tabular figures.

**Shape:** cards 8px radius with a 1px border and no shadow; buttons and inputs 6px; badges and
tags fully rounded; health bars 2px; history squares 4px. Gaps are 14px between cards and 6px
between feed rows. Card padding is 14×16px; flush cards (tables, lists) have a 12×16px header
with a bottom rule.

## 3. Page frame

```
┌────────────┬──────────────────────────────────────────────────────────┐
│ Sidebar    │ [banner: simulated history, when present]                │
│ 232px      ├──────────────────────────────────────────────────────────┤
│ sticky,    │ Breadcrumb  (Trains › intake-demo › Run #34)             │
│ full       │                                                          │
│ height     │ main: max 1480px, padding 16/24px                        │
│            │                                                          │
└────────────┴──────────────────────────────────────────────────────────┘
```

**Sidebar**, top to bottom: the logo mark (30px, section 9) + "Switchyard" + yard name; search box
(Ctrl/⌘+K focuses it; typing filters the current Runs, Failures or Analytics page, or jumps to Runs from anywhere else); nav items, each with
a drawn 18px line icon, a piece of the railway in the text colour (accent when active; `MENU_ICONS` /
`menuIcon()` in `graphics.ts`, handed to the page as `#sy-icons` and also used on the tabs): Home (a station), Runs (a departures board over the track), Failures (a broken
coupling; red count pill of open clusters), Advisor (a signal; accent pill: recommendations not
dismissed, design checks excluded), Analytics (tally bars), Trains (a train front), Page objects
(stacked cars). Then "Trains (n)", one row
per train with an outline ring and an 18px status tile for its latest run. Pinned to the
bottom: live state ("● Live" / "Connecting…", or "Snapshot · time") and the theme button. The
active item has an accent wash and accent text.

**Breadcrumb:** the last item is in accent and is not a link; separators are `›`.

**Banner:** an orange wash strip across the main column whenever any run was made by
`seed-history`, saying how many and how to remove them.

**Skip link:** the first focusable element is "Skip to content", visible only on focus; it
moves focus to `main`.

**Responsive:** under 1100px the Home and Train headers stack into one column. Under 900px
the sidebar becomes a 62px top bar (logo, yard, ☰ menu button); the menu opens the search,
nav, train list and theme button in place, and closes on navigation or Esc. Feed rows drop
their counts and trigger columns, flaky rows drop their history, score and time lost, the
Why/Do labels stack above their text, and every table scrolls inside its card instead of
widening the page. Under 900px or on a touch screen, nav items, tabs and buttons are at least
40px tall and history squares 20×24px.
`screenshots/mobile-home.png`, `mobile-menu.png`, `mobile-run.png` show it at 390px.

## 4. Screens

### Home (`#/home`, default) — `screenshots/home.png`
1. **Summary bar** (one card, one line): `2 trains · ● 1 failing now · ● 1 flaky · 85% avg pass
   rate · 1 open failure clusters · 16 runs today`. Numbers bold; "failing now" red and "flaky"
   purple, each with a dot.
2. Two columns, `1fr | 360px`:
   - **Train health** (flush card, "View all"). Columns: TRAIN (name in accent + env tags, plus
     an MCP tag if requestable) · LAST 20 RUNS (7×26px bars, 2px apart, oldest left, empty slots
     faded grey; each bar links to its run and has a tooltip) · TENDENCY chip · PASS RATE (bold;
     green ≥ 90%, orange ≥ 60%, red below) · LATEST RUN (badge, time ago, duration). Sorted
     failing → flaky → recovered → stable, then lowest pass rate.
   - **Recent activity** (last 10 runs): a 3px status edge on the left, badge, train name,
     "Run #n · trigger · time ago", and on the right cars passed / cars ("3/3") over the duration.
3. **Open failure clusters** (up to 4, most runs first), same rows as the Failures page.

**Tendency chip** (outlined, tinted): ↘ Failing (latest two runs not passed) · ✱ New failure
(latest not passed, the one before passed) · ⇄ Flaky (3 or more result changes in the last 10) ·
↗ Recovered (latest passed, the one before did not) · → Stable. Red, red, purple, blue, green.

### Runs (`#/runs`) — `screenshots/runs.png`
Filter card, then six KPI tiles (Runs, Pass rate, Broken handoffs, Failed cars, Callbacks,
Median run), then the feed. A feed row is one card in a grid
`4px | 112px | 1.4fr | 1fr | 150px | 90px`:
status edge · badge · train + "#n · env" + a "Cluster #k" tag + one-line summary · car counts
(✓ ⚠ ✕ – ↩) over a **car track** (one 14×10px block per car visit, ↩ where a callback fired) ·
trigger and who over time ago · duration. 50 rows, then "Show 50 more of N".

**Filter card** (Runs, Failures, Analytics): "⚲ Filters" · range buttons (Last 24h / 7d / 30d /
All time, default 30d) · Train, Env, Status and Trigger selects · search · result count ·
"✕ Reset" when anything differs from the defaults. Filters persist while you move between
these three pages.

### Run (`#/run/<id>`) — `screenshots/run-broken.png`, `run-failed.png`, `run-callback.png`
1. Header: large badge, "train #n", the run id in monospace; a facts line (started, duration,
   env, trigger by, reason, params).
2. **Failure headline** (failed, broken and error runs only). A card with a 4px left edge, red
   or orange:
   - top line: badge · `train › car › step` in monospace · car id tag · env tag
   - the error as a 19px semibold headline
   - the streak in secondary text: "New failure: the run before passed (run #33, 25m ago) ·
     passed again later" or "Failing for 3 runs, last passed in run #31"
   - a two-column list (130px labels): **Most likely** (with "Strong · 4 clues agree" and an
     "All clues" disclosure) · **Next** (with a green-tinted YAML block when the fix is a config
     change) · **Cluster** ("Same failure in 3 other runs: cluster #2, resolved, first seen
     10d ago, passed again in run #36") · **History** (the car's last 25 results as 16px
     squares, this run outlined)
   - footer: trigger, duration, attempts, time
   A passed run shows a one-line green verdict instead.
3. **Rail diagram** card (section 5), with "Click a car to open it".
4. Split `300px | 1fr`: the **visit list** (one entry per car visit: system square, alias, ×n
   on a repeat visit, badge, car id, duration, attempts, ↩ signal; the selected one has a blue
   outline) and the **visit detail**: system square + alias + badge; car, system, adapter;
   description; the error box (red, or orange when broken); **Steps** waterfall (190px name ·
   lane · 70px time; bars placed on the real timeline; red when failed, dashed when declared but
   not reported, hidden when an optional step was skipped); **Handoff in** (from → to, badge,
   attempts, waited, reason, carried values); **Signal** (purple ↩ name → returned to X, payload);
   **Inputs / Outputs** (key-value tables); **Artifacts** (220px screenshot thumbnails, trace
   file chips, the `npx playwright show-trace` hint).
   The first broken or failed visit is selected when the page opens.

### Failures (`#/failures`, `#/failures/flaky`) — `screenshots/failures-open.png`, `flaky.png`
Filter card, then underlined tabs **Clusters (n)** (cars shunted together) / **Flaky (n)** (the points), each with its 16px menu icon, then one flush card
with an explanatory line at the top.
- **Cluster row:** ▸/▾ · "Cluster #n" · run-count tag · Open (orange) or Resolved (green) tag ·
  badge + `train › car › step` · "last … · first …" on the right; the error in monospace
  below. Expanded: Most likely / Next / History, then a table of its runs (12, then "…and n
  more") and "Passed again in run #…". Open clusters come first, then by run count. Cluster
  numbers are fixed by first appearance, so #2 is #2 on every page.
- **Flaky row:** grid `24px | 1fr | auto | 70 | 70 | 80`: purple ⇄ · car, car id, train, then
  "cause · flips · retried passes · last flake …" · last 20 results as squares · fail % ·
  score · time lost. The whole row links to the train's Cars tab. Sorted by time lost.

### Trains (`#/trains`) — `screenshots/trains.png`

Each train's strip shows its **latest run**: the engine for its trigger, every car in its status, the
joints held, broken or skipped (past a broken joint the cars stand apart), and the tail cab in the
result. A train with no runs shows the design.
One card per train: name + tendency chip, description, the cars as `■ alias → ■ alias`, and
pass rate / runs / median on the right; the last 40 runs as bars; the latest run drawn on the
rail diagram.

### Train (`#/train/<id>[/tab]`) — `screenshots/train.png`, `train-cars.png`
1. **Header card**, split `1fr | 320–520px`. Left: name (h1), env tags, tendency chip,
   description and owner, then Runs (latest badge + link + time; pass rate over the last 20 in
   the pass-rate colours; median), Failures (open clusters · flaky cars, both links), Requests
   (the MCP policy). Right: **Run trend**, a stacked bar per run for the last 30 runs (cars passed
   / broken / failed / didn't run), labelled by run number, each bar a link.
2. Tabs, each with its 16px menu icon: Runs (n) (departures board) · Cars (n) (one car) · Failures (n) (broken coupling) · Handoffs (a coupling that held) · Design (set square).
   - Runs: Duration history (one dot per run, coloured by result, each a link) beside the 8
     latest runs as compact feed rows.
   - Cars: a table (car · last 20 squares · visits · passed · broken in · failed · median · p95
     · retried passes · flips), then each car's **sub-process card**.
   - Failures: the train's clusters.
   - Handoffs: per coupling, held/total · a hold-rate meter · median and p95 wait · the last break
     (the row opens that run).
   - Design: the rail diagram with no run, the sub-process cards, and the Mermaid source in
     disclosures.

**Sub-process card:** a 4px top border in the system colour; alias, car id, system and adapter;
then a vertical timeline: "in: input ← car.output (wait ≤ n s)", one node per step with its kind
glyph (▸ action · ◇ check · ◷ wait · ⇄ transform · ◆ decision) and description, purple "↩ signal →
callback to X (max n)" under steps that emit, and "handoff: outputs" at the end; a footer with the
description and the generator / page object it came from.

### Analytics (`#/analytics`) — `screenshots/analytics.png`
Filter card; KPI tiles (Runs, Pass rate, Failure clusters, Flaky cars, Time in failed runs,
Median run); three charts in a row (runs per day stacked by result · pass rate per day · median
duration per day); "Handoffs that break most"; three tables, each at least 520px wide: cars
that fail most, slowest cars (p95), costliest cars (time lost in runs they did not pass). Table
rows open the train's Cars tab.

### Advisor (`#/advisor[/fix|stabilise|maintain|design|dismissed]`) — `screenshots/advisor.png`
Everything the yard can tell you to change, in one list ranked by urgency. Rules over the data
in the report, not a model; each card says what it saw. Tabs: All, the four categories with
counts, and Dismissed (only when something is). A card: category label with icon (✕ Fix now
red, ! Stabilise orange, ↻ Maintain grey, ◇ Design accent) and a matching 4px left border;
the title; train and diagnosis-strength tags; **Why** and **Do**; a YAML or shell snippet with
Copy when the change is a config edit; the evidence as a short list; links to where it came
from; "Dismiss for 7 days" (stored in the browser; Restore on the Dismissed tab).

| Category | Card | Comes from |
|---|---|---|
| Fix now | each open failure cluster | the run page's diagnosis (likely cause, next step, fix) |
| Stabilise | a handoff close to its wait window | p95 wait ≥ 60% of `timeout_s` over 30 days, 3+ holds, not already broken; proposes 2 × p95 |
| Stabilise | a flaky car | the Flaky cars rule; `retries: 1` when the cause is the action |
| Maintain | a page object to regenerate | Stale or Ageing (Page objects, below) |
| Maintain | a train idle 7+ days, or never run | its latest run |
| Maintain | a step the adapter never reports | unreported in 3+ visits over 30 days |
| Design | a signal no callback listens for | the car's `signals` against the train's `callbacks` |
| Design | a coupling that carries nothing | `couple.carry` empty |
| Design | a cross-system handoff with no wait | systems differ, `couple.wait` missing |

Empty: "Nothing to change here. ✓".

### Page objects (`#/pages`) — `screenshots/pages.png`
For yards whose web cars are generated by a crawler: each car's `source.page_object` (the
part before `#`) groups the cars. Summary bar (page objects, generated cars, stale, hand-written
cars); a table per page object: name and methods, state chip, the train › car pairs that use it,
the last 20 visits as squares, pass rate, age, generator. A "Hand-written cars" list follows
(edited by hand, not regenerated). State: **Stale** (↻, red) when any of the last 20 visits
failed with a locator-shaped error (timeout, not found, detached, strict mode…) or it is over
30 days old; **Ageing** (◷, orange) over 14 days; else **Fresh** (✓). Empty: a line saying how
the crawler marks its cars.

### Page object (`#/page/<path>`) — `screenshots/page-object.png`
Header: path, state chip and its reason; facts (generator, generated, crawl URL, snapshot
hash, methods). Two cards: the cars built from it (history squares and pass rate each) and
where it fails (step, failures, how many were locator-shaped, last error; rows open the run).
"Regenerate": the steps with the exact car files to check, with Copy. Unknown path: a message
and a link back.

### Empty and edge states

| State | What shows |
|---|---|
| No runs (trains defined) | Home is an onboarding card: run a train (with the real train and env filled in), put it on the timetable, `switchyard serve`, each with Copy |
| Empty yard (no trains) | The same card on Home and Trains, for describing a car, coupling a train, validating |
| A run still going | Status "running", the duration reads "running", the live dot in the sidebar |
| A refused run (error) | The headline names preflight and the yard's message |
| Unknown run, train or page object | A card with the id and a link back to its list |
| Seeded history | The orange banner (section 3) |

## 5. Rail diagram (`src/diagram.ts`)

The train drawn as rail cars on a track, as SVG. It appears on the run page (coloured by that
run), the train's Design tab (uncoloured) and the Trains page (the latest run).

- **Car:** 236px wide, 46px header, 22px per step, 6px corners, a 5px system-colour stripe on top.
  Header: the system's car drawing at 56px (section 9; faded when skipped), alias (13px bold), "system · car id", and the status ("✓ passed", "×2" on a repeat
  visit) at the right. Each step is a row with a status icon, its name and its duration; failed
  steps are red-tinted and passed ones green-tinted. Border: green 2px when passed, orange or
  red 2.5px when broken or failed, dashed when skipped.
- **Coupling** between neighbours: a 96px gap with a bar and a round knuckle holding the status
  icon; the carried keys above ("reference +1") and the wait below ("≤ 8s"). Dashed orange when
  broken, dotted when not reached.
- **Long handoff** (to a car that is not the next one): drawn under the train as a dashed
  bracket labelled "submit → document: reference".
- **Parallel group:** its cars stack in one column inside a dashed bracket labelled
  "⇉ parallel · confirm"; couplings curve out of the car before (fork) and into the car after
  (join). The ends of a fork or join are spread apart so no two knuckles meet; on a curve the
  knuckle sits on the curve just short of the car it feeds, the carried keys above it, the wait
  below.
- **Order-only coupling:** a car that takes nothing from the column before it (escalate after
  notice, a cleanup car after the main line) is still coupled to it: a dashed bar with a
  knuckle labelled "then", ✓ once the car ran, – when it was skipped.
- **Junction:** where a parallel group follows a parallel group, the first group's cars run
  into one "then" knuckle just past their bracket, and it forks into the next group (✓ once that
  group set off). A handoff from one group into the next (stock → pick) keeps its own knuckle,
  next to the car it feeds; the gap there is 60 px wider so the two never meet.
- **Optional car:** dashed outline and an "optional" chip at the bottom of the car.
- **Condition:** a purple-edged chip, "if params.priority is "high"". When it did not hold, the
  chip is replaced by the reason, in italics ("– condition not met: …").
- **Cleanup cars** stand after a dotted "finally · always runs" divider, before the tail cab,
  on a tinted body with a "cleanup" chip; the line into them is dotted.
- **Callback:** a purple dashed arc above the train back to the target car, labelled
  "↩ needs_more_info"; faded when it did not fire.
- **Locomotive / tail cab:** at both ends of the dotted track, 96px wide (section 9). The
  locomotive shows the trigger (label: kind, then "kind · by"); the tail cab shows the verdict
  on its plate and light bar.
- Every car, coupling and callback has a tooltip; on a run page clicking a car selects its visit.
- **Connections are always drawn whole.** The engine couples to the first car(s) and the last car(s)
  to the tail cab with a line and a head, in the colour of what happened: green once the first car
  set off, the run's result into the tail cab (dashed for broken or failed, dotted when skipped).
  The small car on each card shows its real status (its skirt light), never just the design.
- **Motion** (`assets/motion.css`, inlined with `dashboard.css`). When a view opens, a light runs
  along each connection that held, left to right in run order (`--d` on each coupling); a broken
  connection's light stops halfway and its knuckle jolts twice; a failed card's border blinks
  twice. While a run is going, the connection being waited on marches toward the car it feeds. A
  click or a live refresh redraws still (`.sy-still`), and nothing moves under
  `prefers-reduced-motion`.
  Each is also focusable (Tab), named for screen readers from its tooltip, and on a run page
  a car is a button: Enter or Space selects it.

## 6. Interaction

| Behaviour | Detail |
|---|---|
| Routing | Hash routes (`#/home`, `#/runs`, `#/run/<id>`, `#/failures[/flaky]`, `#/advisor[/<category>]`, `#/trains`, `#/train/<id>/<tab>`, `#/analytics`, `#/pages`, `#/page/<path>`; `#/insights` still works). Back and forward work; a route change scrolls to the top. |
| Page title | Every route sets `document.title`: "Run #23 · Switchyard · demo", "Advisor · Switchyard · demo". |
| Current page | The lit nav item, train and tab carry `aria-current="page"`. |
| Tooltips | One floating tooltip for anything with `data-tip`: bars, squares, chart columns, waterfall lanes, SVG parts. It follows the pointer and flips at the window edge. Keyboard focus shows the same tooltip under the focused element. |
| Hit targets | Chart columns are full-height invisible rectangles, so you don't have to hit a 4px dot. A link with no text (squares, bars, chart columns) is named from its tooltip. |
| Keyboard | Ctrl/⌘+K focuses search; Skip to content; visit entries, flaky rows and rail cars are focusable (Enter opens them); the cluster header is a button; Esc closes the phone menu. |
| Copy | Every snippet (fixes, advisor, regenerate, onboarding) has a Copy button; the run page has Copy id and Copy link. The button reads "Copied ✓" for a moment; it falls back to a hidden textarea where the clipboard API is not allowed. |
| Dismiss | Advisor cards: dismissed for 7 days in `localStorage` (`sy-dismissed`); the Dismissed tab restores them. |
| Live mode | `switchyard serve` polls `api/data` with an ETag every 2 s while a run is going and every 6 s otherwise, redraws only on change and keeps the scroll position. |
| Run numbers | `#n` is the run's position in its train's history (oldest is #1), computed in the browser; the run id stays the real key. |
| Theme | The Theme button (half-filled circle icon) toggles light/dark and is remembered; otherwise the OS setting is followed. |
| Forced colours | Bars, squares, badges, tiles and chips get a `CanvasText` border so they survive Windows high-contrast mode. |

## 7. Derived numbers (what the screens compute)

| Number | Rule |
|---|---|
| Pass rate (health, train) | passed ÷ finished, over the last 20 finished runs |
| Tendency | section 4, Home |
| Cluster key | train + kind (broken / failed / error) + car + step + the error with ids, numbers and quoted values replaced |
| Cluster open | no run of that train passed after its latest occurrence |
| Flaky car | passed and failed at least once each with 2 or more result changes, or passed only after a retry |
| Flaky score | 100 × min(1, changes ÷ (visits − 1) + retried passes ÷ visits) |
| Flaky cause | Timing (handoff) if more broken than failed; Action if any failed; else Transient |
| Time lost | the total duration of runs in which the car did not pass |
| "Slow, not lost" | a broken handoff whose earlier holds have a p95 wait above 60% of its wait window; proposes `timeout_s` = 2 × p95 |
| Diagnosis strength | Strong at 3+ agreeing clues, Fair at 2, Weak at 1 |
| Page object state | Stale: a locator-shaped failure in the last 20 visits, or older than 30 days; Ageing: older than 14 days; else Fresh |
| Advisor order | Fix now (by cluster size), then close-to-window handoffs, flaky cars (by score), stale page objects, unreported steps, idle trains, ageing page objects, design checks |
| Advisor count (nav pill) | cards not dismissed, excluding Design |

## 8. Open points for review

1. **Accent colour.** Purple was chosen to sit apart from the status colours, but it is close
   to the callback/flaky colour (`--series-4`). A different accent would keep "interface" and
   "data" fully separate.
2. **Density.** Rows are roomy (10px vertical padding). Teams with hundreds of runs a day may
   want a compact mode.
3. **Run numbers** are computed per report, so a report with a `--limit` numbers from the oldest
   run it contains. Storing a number in the manifest would make them stable.
4. **Brand.** The logo and rolling stock (section 9) take their colours from the tokens, so a
   company theme still only changes section 2 and the `--g-*` row of section 9.
5. **Coupler drawings** are in the set but the rail diagram still uses the round knuckle,
   which is easier to read at 18px. Swap if the drawing reads well at that size.

## 9. Graphics: logo and rolling stock (`src/graphics.ts`)

**Motion per outcome** (the classes the drawings carry, animated by `assets/motion.css`):

| Outcome | What plays |
|---|---|
| Running | the wheels turn, the headlight breathes, the running car's skirt light and the tail light pulse, until the run ends |
| Passed | the train rolls in and stops, each badge pops in order, the tail light glows three times |
| Broken | past the break the train rolls apart (6 px, also in a still image), the break flickers, the badge and tail blink |
| Failed, error | the car jolts once and its badge blinks three times; the tail light blinks |
| Skipped, cancelled | parked: grey, dashed, still |
| Idle (every train not parked) | the body hums on its springs, under a pixel, while the wheels stay on the rail; each unit a beat behind the one ahead, twice as fast while running. Continuous, so a refresh does not stop it |

Static upgrades in every drawing: a status light along each car's skirt, a roof sheen, a spoke on
each wheel, a headlight glow and a tail light glow.

Every drawing is generated from code, so the dashboard, the docs and the exported files are
the same drawing. `node tools/export-graphics.mjs` writes the SVGs (light and dark) to
`assets/graphics/` (the twelve menu icons, in currentColor, to `assets/graphics/menu/`); `node tools/gallery.mjs OUT.html` builds the gallery page (every drawing,
a Copy SVG button on each).

A car's **shape and glyph** come from its system's category (`src/systems.ts`); its **panel
colour** from the system's slot in the yard: web, AWS and Salesforce keep slots 1-3, slots 4-6
go to the systems the most trains use (ties: first appearance in the trains), and the rest are
neutral. So a new train that brings systems of its own does not take the colours of the systems
the other trains share; its own systems draw neutral until more trains use them. The report sends
`systems` (name, category, car, slot) in its data, so the dashboard's dots, headers and rail
cars all agree.

| Piece | Means | Drawing |
|---|---|---|
| Boxcar | a **web** car (Playwright) | seamed body, stripe and door tile in `--series-1`, browser-window glyph |
| Mail car | an **email** car (Mailsac, Outlook, Gmail, Mailosaur, SendGrid...) | rounder roof, small end windows; envelope |
| Coach | a **messaging** car (Slack, Teams, Twilio) | one long tinted window band; speech bubble |
| Tank car | a **storage** car (S3, DynamoDB, Azure Blob, Cloud Storage, SharePoint) | rounded tank on a low frame, stripe in `--series-2` for AWS, bucket glyph |
| Hopper | a **CRM** car (Salesforce, HubSpot) | covered hopper with two chutes, `--series-3` for Salesforce, cloud glyph |
| Gondola | a **work tracking** car (Jira, ServiceNow, Zendesk, GitHub, Azure DevOps) | low open car, the load over the top; ticket |
| Reefer | a **docs and e-signature** car (Confluence, DocuSign) | cooling unit grille at one end, framed plug door; page |
| Armoured car | a **payments** car (Stripe) | darker roof, slit windows, double stripe, framed vault door; card |
| Well car | an **identity** car (Okta) | a container low between two end platforms; key |
| Flatcar | logs (Datadog), and any other system (http, module) | pulse, or a crate |
| Locomotive | the **trigger**, at the head; one engine per trigger | high-speed nose + clock (schedule), the same with a pantograph + branch (CI), flat-fronted shunter + `>_` (CLI), long raked nose + chat bubble (MCP); accent livery sweeping back from the nose |
| Tail cab | the **result**, at the tail | a cab car facing back: a plate with the result's icon, a light bar in its colour |
| Coupler | a **handoff** | held (joined), waiting (gap, dotted), broken (gap, zig-zag), skipped (faded) |
| Points | a **callback** | diverging rail, lever, dashed purple arrow back |
| Logo | the mark (2.1, locked) | two coupler knuckles: a blue L and an orange L kept 6 apart, joined by the purple bar, a white pin in each outer corner. Mono, app icon (on a tile), horizontal and stacked lockups, favicon (the mark at 32) |

Rules:

1. **Shape says system, badge says status.** Bodies are steel grey; the system colour is only
   a door, band or panel, so AWS orange is never read as "broken" orange.
2. **Status is a badge with an icon** at the top right: ✓ passed, ● running, ! broken,
   ✕ failed, ✕ in a diamond for error (the yard's fault, not the car's), – skipped. Skipped
   also fades the car and dashes its outline. Design has no badge.
3. **One box.** Every drawing is 128 × 72 with the rail at y 66 and couplers at the same
   height at both ends, so any two put side by side couple up. Couplers are 96 × 40.
4. **Dark is its own palette**: bodies go to slate, frames and wheels lighten so they stay
   visible on a dark surface, system and status colours use their dark steps.

Graphics tokens (in the dashboard these are CSS variables; the others are section 2's):

| Token | Light | Dark |
|---|---|---|
| `--g-body` | `#e6e9ef` | `#3a3f4a` |
| `--g-shade` | `#c9ced8` | `#2a2e37` |
| `--g-line` | `#4a5160` | `#9aa3b2` |
| `--g-dark` (frame, couplers) | `#2b2f38` | `#5d6470` |
| `--g-glass` | `#bcd7f5` | `#5e7fa8` |
| `--g-window` | `#2b2f38` | `#14161b` |
| `--g-wheel` | `#3a3f4a` | `#4a505b` |
| `--g-rail` | `#9aa1ad` | `#5a606b` |
| `--g-on-accent` | `#ffffff` | `#14101f` |
| `--g-error` | `#8a1f20` | `#b8393a` |
| lamp | `#ffd76a` | `#ffd76a` |

Where they appear: the sidebar logo, the favicon, the rail diagram (car icons, locomotive,
caboose), and a train strip under each train's name on the Trains page and the train header.
