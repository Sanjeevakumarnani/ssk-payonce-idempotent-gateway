# SSK PayOnce — UI notes (v2, "The Ledger Edition", 2026-12-14)

User rejected v1 as generic AI-SaaS (dark navy glass, teal/gold gradients, rounded cards).
v2 is a complete redesign. Inspiration only — no assets or code copied from any source;
every component below is an original implementation adapted to this identity.

## Design concept
A payments product typeset like a broadsheet ledger: warm paper (#F4F1E8), ink black,
one signal colour (international orange #FF4D00), hairline/double rules doing all the
structure, huge grotesque display type interrupted by serif italic, mono index numbers,
receipt motifs and a rotated "CHARGED ONCE ✓" stamp. Square corners everywhere,
hard offset shadows, tabular figures. System font stacks only (Helvetica/Arial +
Georgia + ui-monospace) — zero external font requests.

## Superdesign library references (superdesign.dev/library)
- **Swiss Style** — grid as law, grotesque type as the interface, one signal colour,
  numbered section labels (01–08 index rail + outlined section numerals).
- **News Print** — off-white paper, zero border radius, double rules, drop caps,
  marquee ticker, edition/dateline metadata, justified editorial hierarchy.
- **Architectural Blueprint** — graph-paper hero, dashed figure frames with
  "FIG. 01 — REQUEST PATH · SCALE 1:1" annotations, measurement-style mono labels.
- **Bold Editorial / Tech Editorial** — masthead wordmark, standfirst, colophon.
- **Kinetic Orange** — the single electric orange accent + motion energy.

## Free component-library patterns adapted (own implementations)
- **21st.dev** (component library) — overall component-rich animated standard;
  shimmer-button and number-ticker patterns seen there.
- **Magic UI** (magicui.design) patterns:
  - *Marquee* → ink ticker strip under the masthead (live stats, pause on hover).
  - *Number Ticker* → animated KPI/proof counters (spring-eased count-up).
  - *Animated Beam* → packet diamonds travelling dashed blueprint wires
    (hero flow + retry simulator), blinking packet squares.
  - *Border Beam* → orange segment travelling the hero frame (conic-gradient mask).
  - *Shimmer Button* → orange shimmer sweep across primary CTAs.
  - *Blur Fade / Text Animate* → hero headline blur-rise reveal, page transitions.
  - *Animated List* → staggered table-row entrances.
  - *Grid Pattern* → graph-paper hero background.
- **Aceternity UI** (ui.aceternity.com) patterns:
  - *Card Spotlight* → pointer-tracked warm highlight on panels/KPIs (CSS vars).
  - *Flip Words* → hero kicker rotates retries / double-clicks / timeouts / refreshes.
  - *Text Generate Effect* → staggered blur-in hero copy.
- **shadcn/ui conventions** — focus-visible rings, status carried by text + colour,
  keyboard-dismissable drawer (Esc), aria labels on progress/chart.

## Structural changes (not a recolor)
- Newspaper masthead: edition bar, huge SSK PAYONCE® wordmark, live badge, author, reset.
- Live-stats marquee ticker; left numbered index rail with proof counter + stamp + colophon.
- Section heads as editorial spreads: outlined numeral, eyebrow, uppercase title, standfirst.
- Hero = typographic statement "ONE REQUEST. *One charge.*" + blueprint figure + stamp.
- KPIs = ledger strip divided by rules (no cards); chart = ledger columns; wallets = ruled rows.
- Tables: Swiss rules, mono headers, hover-invert rows; status = stamped marks, not candy pills.
- Payment drawer = official receipt (dashed rules, ruled paper, PAID ONCE stamp).
- Simulator verdict + lab PASS = slam-in rubber stamps; toast = ink bar with orange offset.
- New logo/favicon: ink square, paper "1", orange full stop, perforated base line.
- Mobile: masthead collapses, index becomes scrollable ruled nav, hero stacks,
  flow diagram goes vertical, KPIs 2×2, zero horizontal overflow (verified 390px).

## Motion
Marquee, flip-words, text-generate reveal, border beam, animated beams/packets,
number tickers, chart draw-in, stamp slam, shimmer CTAs, spotlight hover,
nav ink-fill sweep, row stagger, receipt slide-in, toast countdown.
All disabled under `prefers-reduced-motion`.

## Verification
- `npm test` 10/10, `npm run build` passes (JS ~199 kB / gzip ~62 kB, CSS ~37 kB / gzip ~8 kB).
- Headless Chromium screenshots in `screenshots/v2/` (1440 + 390), visually inspected;
  horizontal overflow measured 0 px desktop and mobile.
- No GitHub push / deploy / video / posting — awaiting user UI approval.
