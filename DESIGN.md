# API Key Manager — Design System (`DESIGN.md`)

An Obsidian 3D Vault developer secrets-manager interface grounded in `gemini-frontend-design` discipline and live REA browser inspections of **Resend** (`resend.com`), **Linear** (`linear.app`), and **Raycast** (`raycast.com`), built with zero-dependency vanilla CSS custom properties, a lightweight Canvas 3D engine (`js/vault3d.js`), full dark/light theme support, and native EN/FA RTL mirroring.

---

## 1. Design Principles & Reference Benchmarks

| Reference | Principle Adopted | Where It Lives |
|---|---|---|
| **Resend** (`resend.com`) | Deep obsidian canvas (`#07080B`), real-time 3D faceted geometric core reacting to pointer parallax and encryption state | `:root` tokens, `.vault-stage`, `.vault-3d-stage`, `js/vault3d.js` |
| **Linear** (`linear.app`) | Translucent glass sticky header, 1px hairline depth (`rgba(255,255,255,0.08)`), subtle top-edge specular rims, unified recessed telemetry bar | `.top-bar`, `.vault-stage`, `.stats-strip`, `.provider-card` |
| **Raycast** (`raycast.com`) | Tactile 3D beveled keycap icon tiles, recessed segmented filter & layout rails, cursor-following brand spotlight sheen | `.provider-icon-placeholder`, `.filter-chips`, `.layout-switcher`, `.provider-card::before` |
| **1Password** | Calm, centered vault unlock composition featuring an interactive 3D lock core that pulses on password input | `.modal-vault-lock`, `#vaultLock3dCanvas` |

---

## 2. Color Tokens

### Dark Theme (Default — `:root`)
| Token | Value | Role |
|---|---|---|
| `--bg` | `#07080B` | Base obsidian canvas |
| `--bg-glow` | `#101522` | Subtle top radial ambient glow |
| `--surface-1` | `#0E1016` | Primary cards & stage surface |
| `--surface-2` | `#141720` | Elevated modals, toasts & gradients |
| `--surface-3` | `#1C202D` | Secondary buttons & active rail pills |
| `--inset` | `#090B10` | Recessed rails, inputs & secret wells |
| `--line` | `rgba(255, 255, 255, 0.08)` | Subtle architectural hairlines |
| `--line-strong` | `rgba(255, 255, 255, 0.16)` | Active borders & hover outlines |
| `--ink` | `#F4F6FA` | Primary text |
| `--ink-2` | `#9AA3B5` | Secondary labels & metadata |
| `--ink-3` | `#6B758A` | Muted hints & placeholders |
| `--accent` | `#E2B75B` | Primary CTA & active focus ring |
| `--accent-strong` | `#F0C973` | Primary CTA highlight |
| `--on-accent` | `#171205` | Text on primary accent |
| `--ok` | `#10B981` | Active keys, unlocked vault, copy success |
| `--warn` | `#F59E0B` | Locked vault, expiring/revoked warnings |
| `--danger-bg` | `#DC2626` | Destructive CTA background |
| `--danger-text` | `#F87171` | Destructive hover/error text |

### Light Theme (`.theme-light`)
| Token | Value | Role |
|---|---|---|
| `--bg` | `#F3F4F7` | Base stone-light canvas |
| `--surface-1` | `#FFFFFF` | Cards & stage |
| `--surface-2` | `#FFFFFF` | Modals |
| `--surface-3` | `#ECEFF4` | Secondary buttons & active rail pills |
| `--inset` | `#F7F8FA` | Recessed rails, inputs & secret wells |
| `--line` | `rgba(15, 23, 42, 0.09)` | Hairline dividers |
| `--line-strong` | `rgba(15, 23, 42, 0.18)` | Hover/input borders |
| `--ink` | `#0D1117` | Primary text |
| `--ink-2` | `#4B5568` | Secondary text |
| `--ink-3` | `#6B758A` | Muted text |
| `--accent` | `#B8831A` | Primary CTA |
| `--accent-text` | `#8A5E08` | Accessible accent text |
| `--ok` | `#059669` | Success / active |
| `--warn` | `#D97706` | Warning / locked |
| `--danger-bg` | `#DC2626` | Destructive CTA |

### Per-Provider Brand Accents (`--brand`)
Applied via `style="--brand: <hex>"` on `.provider-card` and `.provider-detail-header` (using logical `border-inline-start` for automatic RTL mirroring):
- OpenAI: `#10A37F` · Anthropic: `#D97757` · Google AI: `#4285F4` · Groq: `#F55036` · DeepSeek: `#4D6BFE` · Mistral AI: `#FF7000` · OpenRouter: `#6366F1` · Together AI: `#0F6FFF` · Fireworks AI: `#8B5CF6` · Replicate: `#14B8A6` · Hugging Face: `#F59E0B` · Default: `#6366F1`

---

## 3. Typography & Hierarchy

- **UI Font:** `'Plus Jakarta Sans', 'Vazirmatn', system-ui, -apple-system, sans-serif`
- **Monospace Font:** `'JetBrains Mono', ui-monospace, 'Cascadia Mono', 'SFMono-Regular', monospace` (used for API keys, base URLs, model tags, and stats counters with `font-variant-numeric: tabular-nums`)
- **Strict 3-Step Body Scale:** `--text-sm: 12px` · `--text-base: 13.5px` · `--text-lg: 15px` (page heading `22px` & navbar brand `16.5px` exempt; above-the-fold controls stay `>= 13px`)
- **Sentence-case Discipline:** Section headings, table headers, and UI labels use clean sentence case without `ALL CAPS` kickers or decorative status pills.
- **Radii:** `--radius-sm: 6px` · `--radius: 9px` · `--radius-lg: 13px` · `--radius-xl: 18px`

---

## 4. 3D Subsystem, Motion & Accessibility

- **Real-Time 3D Vault Core (`js/vault3d.js`):** Zero-dependency Canvas 2D perspective-projected 3D octahedron + inner suspended core + dual gyroscopic rings with directional specular facet shading. Reflects encryption state (`plaintext` gold, `unlocked` emerald, `locked` amber), pauses automatically via `IntersectionObserver` and `visibilitychange`, and freezes cleanly to a static isometric render under `prefers-reduced-motion: reduce`.
- **3D Perspective Provider Cards:** Desktop fine-pointer hover smoothly tilts cards (`rotateX`/`rotateY` clamped within `±3.25deg`) with cursor-tracked radial brand spotlight (`--mx`, `--my`) throttled via `requestAnimationFrame`.
- **Card Entrance Stagger:** `cardIn` (`200ms cubic-bezier(0.22, 1, 0.36, 1)`) staggered by `calc(var(--i, 0) * 18ms)`.
- **Explicit Transitions:** All CSS transitions name explicit properties (`border-color`, `transform`, `box-shadow`, `opacity`, `background`, `color`) with zero `transition: all`.
- **Reduced Motion & Touch:** `@media (prefers-reduced-motion: reduce)` collapses transitions/animations and disables 3D tilt; `.key-actions` remain visible on `:focus-within` and coarse pointers; all directional styles use CSS logical properties (`border-inline-start`, `inset-inline-end`, `padding-inline`).
