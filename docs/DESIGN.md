# Phase 3 — Brand & design system

> **SHUJORA Research & Technologies** and **SHUJORA Labs** are a *proposed* brand pending your confirmation and a legal name-clearance check (trademark search in Pakistan/IPO-Pakistan and the countries you target, domain availability, company registry). The site states this in the footer and never claims registration or international operations.

## Concept
**"Ridgeline graph."** The mark draws the peaks of Hunza as a connected graph: five nodes, three peaks, two highlighted in emerald. It reads as mountains *and* as a knowledge graph — where you come from and what you work on. The hero animation extends the mark into a living network of ridgelines that gently reacts to the pointer.

## Logo
- Mark: `public/img/logo.svg` (uses `currentColor`, so it works on dark and light).
- App icon / favicon: `public/img/favicon.svg`.
- Wordmark: "SHUJORA" in Inter 600, tracking 0.22em, with a small spaced sub-line ("LABS · SHUJAAT KARIM" / "RESEARCH & TECHNOLOGIES").
- Clear space: the height of one node circle around the mark. Minimum size 20 px.

## Colour (theme: cream & emerald)
| Token | Hex | Use |
|---|---|---|
| Emerald (`--accent`) | `#15803d` | Primary buttons, links, highlights |
| Emerald deep / darker | `#166534` / `#14532d` | Hover states, gradient sections |
| Emerald bright | `#4ade80` | Accents on dark backgrounds, logo nodes `#22c55e` |
| Emerald soft / 50 | `#dcfce7` / `#f0fdf4` | Pills, tags, soft gradients |
| Cream (`--paper`) | `#fdfbf7` | Page background |
| Charcoal (`--ink`, `--text`) | `#262626` | Headings, text, footer |
| Muted | `#4f4f4f` | Secondary text |

Backgrounds: light mesh gradient (emerald-50 → cream → emerald-100) with drifting soft blobs in the hero; charcoal → emerald gradient for highlight sections; emerald gradient for inner page headers; charcoal → black footer.

## Typography
- Headings: **Playfair Display** 700–800 (italic for emphasis).
- Text, UI and labels: **Inter**.
- Code only: system monospace.

## Buttons
Solid emerald with 10.5 px corners and a soft emerald shadow (lifts on hover); white with a 2 px emerald outline; white on dark/green backgrounds; pill-shaped labels with a soft emerald gradient.

## Layout & components
Editorial grids with generous whitespace; section heads in two columns (headline / supporting text); sticky "facts" panels on detail pages; pipeline strips that show each project's actual processing steps; research-area index lists; timeline for experience; status badges with exact wording. App shell for portal/admin: deep emerald-to-charcoal sidebar, light content, panels, KPI tiles, tables, kanban for tasks.

## Motion
- GSAP intro stagger for the hero, ScrollTrigger parallax on diagrams, staggered pipeline reveal.
- IntersectionObserver reveal for sections; animated dashed flow lines in the ACRC diagram; hover micro-interactions on cards (lift, arrow rotation, mini-pipeline colouring).
- Cross-document View Transitions on public pages.
- `prefers-reduced-motion`: all animation and transitions disabled; the canvas renders one static frame.

## Accessibility
Skip link, visible focus rings, semantic landmarks, labelled forms with `aria-invalid` and described errors, `aria-current` in navigation, Escape closes menus, native `<dialog>` for confirmations (focus starts on Cancel), alt text on every screenshot, colour never the only signal.

## Imagery
Only real project outputs are used as screenshots (from the repositories). Add your professional portrait by signing in and uploading a profile photo — it replaces the "SK" monogram on the home page.
