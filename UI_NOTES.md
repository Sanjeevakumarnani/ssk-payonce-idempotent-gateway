# SSK PayOnce — UI notes

Premium polish pass (2026-12-14). Inspiration only — no assets, code, or layouts copied.

## Open references studied
- **shadcn/ui + Tremor patterns** — KPI card conventions, chart-card headers, hairline borders, restrained radius scale.
- **Mercury (public design language)** — dark canvas, editorial calm, disciplined single accent, money shown like a well-set statement.
- **Stripe Dashboard (public patterns)** — financial tables as the primary surface: tabular numerals, muted gridlines, status-only color, drill-down drawer.
- **Linear / Ramp (public patterns)** — dark-first restraint, one electric accent, bento-ish tile hierarchy, fast micro-interactions (120–200 ms), expo-out easing `cubic-bezier(0.16,1,0.3,1)`.
- **Fintech dashboard design-token write-ups** — near-black navy instead of pure black, tabular figures, semantic green/red only for state, 4 px spacing grid.

## SSK identity kept
- Deep navy canvas, teal primary accent, gold reserved for proof/warning moments.
- Shield logo mark with a "1" — one request, one charge.
- Hero line: "One request. One charge. No matter how many retries."

## Motion system
- Tokens: `--dur-micro 140ms`, `--dur-base 240ms`, `--dur-slow 420ms`, expo-out easing.
- Page enter fade+rise, staggered card entrance, animated KPI counters, chart bar draw-in with hover tooltips.
- Retry Simulator: attempts reveal one-by-one with a packet-flow diagram (client → PayOnce → ledger), verdict pop.
- Concurrency Lab: animated 50-request progress bar, counting stats, PASS badge pop.
- Toast slide-up with progress bar, drawer slide-in, button shine/lift, live-dot pulse, brief boot skeleton shimmer.
- All motion disabled under `prefers-reduced-motion`.

## Accessibility
- Focus-visible rings, status pills carry text (not color alone), tabular numerals for money, mobile horizontal-scroll nav with snap.
