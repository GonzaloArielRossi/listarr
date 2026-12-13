# Listarr Design System — Master Specification

**Style:** Dark Mode (OLED) Cinema Editorial (via `ui-ux-pro-max`)  
**Typography:** Inter Variable (UI & Display) + JetBrains Mono Variable (IMDb/TMDB IDs, file sizes, peers, years) — self-hosted locally via `@fontsource-variable` for zero external font requests and strict CSP.

## Semantic Color Tokens

| Role | Token | Value | Notes |
|---|---|---|---|
| Canvas | `--color-canvas` | `#08090c` | Deep OLED cinema obsidian |
| Surface | `--color-surface` | `#111318` | Card & modal base surface |
| Elevated | `--color-surface-elevated` | `#171a22` | Controls, table headers, popovers |
| Hover | `--color-surface-hover` | `#1f232e` | Interactive hover surface |
| Primary Text | `--color-ink` | `#f8fafc` | >= 15:1 contrast on canvas |
| Secondary Text | `--color-ink-secondary` | `#cbd5e1` | >= 11:1 contrast on canvas |
| Muted Text | `--color-ink-muted` | `#94a3b8` | >= 6.5:1 contrast on canvas |
| Primary Accent | `--color-accent` | `#f5cf72` | Warm cinema marquee gold |
| Accent Hover | `--color-accent-hover` | `#ffe196` | Highlighted CTA hover |
| Accent Ink | `--color-accent-ink` | `#171204` | High contrast dark ink on gold |
| Released Badge | `--color-released-bg` / `-ink` | `#0f291e` / `#86efac` | Streaming / active availability |
| Theatrical Badge | `--color-theatrical-bg` / `-ink` | `#11233e` / `#93c5fd` | Theatrical release |
| Upcoming Badge | `--color-upcoming-bg` / `-ink` | `#2c220e` / `#fde68a` | Future release |
| Destructive | `--color-danger-bg` / `-ink` | `#351518` / `#fca5a5` | Delete & error notices |

## Accessibility & UX Standards
- Zero emojis as structural UI icons — all icons from `lucide-react` + official brand SVGs (`imdb.svg`, `tmdb.svg`, `tvdb.svg`, `filmaffinity.svg`).
- All interactive elements meet minimum 40–44px tap/click height with visible 2px gold focus rings (`:focus-visible`).
- Modals use native `<dialog>` with `showModal()`, focus trap, Escape dismiss, and opener focus restoration.
- All poster and portrait frames reserve explicit aspect ratios (`aspect-[2/3]`, `aspect-[4/5]`) for zero CLS.
- `prefers-reduced-motion` disables transitions and status pulse animations.
