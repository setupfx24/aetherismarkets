# Aetheris Markets Design System v3

Classic and clean: a grid-box canvas that fades into a dot field, flat cards with hairline borders, squircle glass
buttons and a vantablack rail. Tokens live in `packages/ui/src/styles.css` (names are historic: `ember` = primary,
`gold` = secondary accent). Brokers (white-label tenants) still override `--k-ember` / `--k-gold` at runtime.

## Product

White-label multi-asset trading platform: Client Area (`apps/crm`), Back Office (`apps/admin`), Aetheris Trader
(`apps/terminal`), marketing site (`apps/landing`), mobile app (`apps/mobile`).

## Logo

- Source art: `brand/DARK AND BRIGHT FULL.png` (wordmark: top half light theme, bottom half dark theme) and
  `brand/DARK N WHITE SYMBOL.png` (symbol: left half light, right half dark).
- `node scripts/brand-assets.mjs` crops both halves, removes the background and writes every file in `assets/brand/`
  (`aetheris-logo-on-light|dark.png`, `aetheris-symbol-*`, `aetheris-glyph*`, `aetheris-mark*`), the email logo, the
  landing logos and the mobile icon. Re-run after replacing the sprites.
- Wordmark ink: `#2B2D42` on light surfaces, white on dark. App icon / favicon: white symbol on a vantablack squircle.
- `Logo` / `LogoMark` in `packages/ui/src/shell/logo.tsx` pick the ink from the theme.

## Colour

### Light — https://coolors.co/palette/2b2d42-8d99ae-edf2f4-ef233c-d90429

| Role | Value |
|---|---|
| Canvas (`bg`) | `#EDF2F4` |
| Surfaces | `#FFFFFF` / `#F5F8F9` / `#E3E9EC` |
| Ink (`fg`, `fg-2`, `fg-3`) | `#2B2D42` / `#4A5068` / `#7D879B` |
| Slate accent (`gold`) | `#8D99AE` family (`#5F6B82` for text) |
| Primary (`ember`) | `#D90429`, hover / highlight `#EF233C` |

### Dark — vantablack + https://coolors.co/palette/006466-065a60-0b525b-144552-1b3a4b-212f45-272640-312244-3e1f47-4d194d

| Role | Value |
|---|---|
| Canvas (`bg`) | `#000000` (vantablack) |
| Surfaces | `#07090C` / `#0D1117` / `#141A22` |
| Ink | `#EDF2F4` / `#9AA6B8` / `#6B7587` |
| Primary fills (`ember-fill`) | `#006466` → `#0B525B` |
| Primary as text / icons (`ember`) | `#14898B` (one readable step lighter on black) |
| Secondary (`gold`) | `#A65AA6` text; `#4D194D`, `#3E1F47`, `#312244` for gradients and glows |
| Ramp for charts / cards | `#006466 #065A60 #0B525B #144552 #1B3A4B #212F45 #272640 #312244 #3E1F47 #4D194D` |

Status colours stay semantic in both themes: up green, down red (`#D90429` / `#EF233C`), warn amber, info blue.
Use `rgba(var(--k-ember-rgb), a)` / `rgba(var(--k-gold-rgb), a)` for translucent brand tints; never hard-code hex.

## Canvas

- `.k-canvas` (shared) / `.k-backdrop` (Client Area): theme glow, **grid boxes** on the top band (96 px cells, 24 px
  minor lines), fading into a **dot field** (22 px) below.
- Building blocks: `.k-grid-bg`, `.k-grid-diagonal`, `.k-dots`.
- Aetheris Trader keeps panels flat; the grid shows faintly behind them (`--t-backdrop`).

## Buttons

- Squircle radius 12 px everywhere (no pills).
- Primary (`variant="ember"` / `.k-ember-btn`): solid primary fill, subtle inner highlight.
- Secondary (`surface`, `ghost`, `outline`, `IconButton`): frosted glass tile (`.k-glass`: translucent fill,
  hairline border, 18 px blur), like floating controls over the canvas.
- Buy / Sell keep the up / down colours.

## Rail

- Vantablack in both themes (`.k-rail` in the Client Area, `.k-rail-black` in the shared `AppShell`), light icons.
- Active item: primary notch bar + glass tile; `.k-notch` gives a tab a curved cut-out into the canvas.

## Cards

Flat surface, 1 px hairline border, radius 16–18 px, soft shadow in light, none in dark. No coloured glows behind
content; colour is reserved for primary actions, P&L and status.

## Type

Geist Sans / Mono (apps), Plus Jakarta Sans for Client Area display text. Tabular numbers for all figures (`.k-num`).

## Trading room access

Aetheris Trader has no login, logout or password form. Every Trade link goes through the Client Area launcher
(`/trade/launch`), which signs the client in with a one-time SSO token. Don't add sign-in UI to the terminal.
