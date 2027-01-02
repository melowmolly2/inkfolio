<div align="center">

<img src="./public/icon.png" width="112" height="112" alt="InkFolio Logo" />

# InkFolio

**A lightweight, ultra-responsive, offline-first handwriting notebook for Windows, macOS, Linux, and the Web**

Inspired by **Microsoft Journal**, enriched with modern workflows from **GoodNotes**, **OneNote**, and **Obsidian**

<p>
  <b>English</b>
  &nbsp;·&nbsp;
  <a href="./README.vi.md">Tiếng Việt</a>
</p>

[![CI](https://github.com/melowmolly2/inkfolio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/melowmolly2/inkfolio/actions/workflows/ci.yml)
[![Release Desktop App](https://github.com/melowmolly2/inkfolio/actions/workflows/release.yml/badge.svg)](https://github.com/melowmolly2/inkfolio/actions/workflows/release.yml)
[![Deploy Website](https://github.com/melowmolly2/inkfolio/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/melowmolly2/inkfolio/actions/workflows/pages.yml)
[![Version](https://img.shields.io/badge/Version-v1.4.0-2563eb?style=flat-square)](https://github.com/melowmolly2/inkfolio/releases/latest)
[![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-9NSXBKWG69RB-0078D4?style=flat-square&logo=microsoft&logoColor=white)](https://apps.microsoft.com/detail/9NSXBKWG69RB)
[![Platforms](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20Web-0f172a?style=flat-square)](#-download--installation)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

<p>
  <a href="https://melowmolly2.github.io/inkfolio/app/"><b>Launch Web App</b></a>
  &nbsp;·&nbsp;
  <a href="https://melowmolly2.github.io/inkfolio/">Product Website</a>
  &nbsp;·&nbsp;
  <a href="https://apps.microsoft.com/detail/9NSXBKWG69RB"><b>Microsoft Store</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/melowmolly2/inkfolio/releases/latest"><b>Download Desktop</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/melowmolly2/inkfolio/issues">Issues &amp; Feedback</a>
</p>

<br />

<img src="./docs/screenshots/01-banner-handwriting-math.png" alt="InkFolio natural stylus handwriting, Markdown, and LaTeX workspace" width="100%" />

</div>

---

## Why InkFolio?

> **As immediate as opening a paper notebook, as capable as a digital study desk.**  
> No mandatory sign-in, no third-party cloud lock-in, instant startup in a tiny Tauri v2 desktop shell (~5.7 MB Windows installer), and 60+ FPS `Path2D`-cached HTML5 Canvas rendering built to stay fast even on dense multi-page `.ink` notebooks.

| Core Experience | What InkFolio Delivers |
| :--- | :--- |
| **Natural Pen Physics** | Coalesced 240Hz pointer input (`getCoalescedEvents`), stylus pressure, **tilt shading**, calligraphy fountain nib, tail-eraser button, and **Zoom Box** |
| **Zero-Friction Gestures** | **Scratch-out** to erase, **Hold-to-Shape** geometry snapping, **Smart Palm Rejection**, and **Tablet/Mobile Touch UX** (`>= 44px` targets, long-press menu, keyboard avoidance) |
| **Study &amp; Presentation** | **Time-Synced Audio &amp; Ink Replay**, **Interactive Ruler (`R`)**, **Laser Pointer (`K`)**, **Custom Stamps**, **Active Recall** (Study Tape + auto-extracted Markdown cards), **Pomodoro Study Hub** |
| **Local-First Ownership** | Offline IndexedDB persistence, **Wikilinks `[[Notebook#Page]]` &amp; Backlinks**, **2-way Obsidian `.md` sync**, and **E2EE Collab** (Read-only/Edit, Follow Presenter, Durable Object Storage) |

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="./docs/screenshots/02-banner-dark-mode.png" alt="Smart Color Dark Mode" width="100%" /></td>
    <td width="50%"><img src="./docs/screenshots/03-banner-split-view-pdf.png" alt="PDF Annotation & Split View" width="100%" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/screenshots/04-banner-library-organization.png" alt="Organized Study Workspace & Library" width="100%" /></td>
    <td width="50%"><img src="./docs/screenshots/05-banner-cloud-auto-sync.png" alt="Automatic Cloud Sync with GitHub & WebDAV" width="100%" /></td>
  </tr>
</table>

---

## Key Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>1. Stylus Ink, Zoom Box &amp; Smart Gestures</h3>
      <ul>
        <li><b>4 Expressive Pen Tools:</b> Ballpoint, Calligraphy Fountain (tilt/twist nib), Tilt-Shading Pencil, and Highlighter powered by <code>perfect-freehand</code> outlines and <code>Path2D</code> caching, plus stylus tail-eraser support.</li>
        <li><b>Zoom Box (GoodNotes-style):</b> Magnified writing box with auto-advance and carriage-return for neat handwriting on tablets and touchscreens.</li>
        <li><b>Scratch-out &amp; Hold-to-Shape:</b> Scribble back and forth (&ge; 3 passes) to erase without switching tools, or pause ~0.42s to snap clean lines, arrows, circles, ellipses, triangles, and rectangles.</li>
        <li><b>Tablet/Mobile Touch UX &amp; Palm Rejection:</b> Stylus draws with <code>touch-action: none</code> while touch pans/pinches, <code>&ge; 44px</code> coarse-pointer touch targets, <code>520ms</code> long-press context menu, and automatic virtual keyboard avoidance.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>2. Academic, Audio &amp; Study Hub</h3>
      <ul>
        <li><b>Time-Synced Ink &amp; Audio Replay:</b> Record lectures with per-stroke timestamps, scrub at 60fps, or <code>Alt+Click</code> any stroke to jump straight to that audio moment.</li>
        <li><b>Active Recall &amp; Study Hub:</b> Grouped TopBar Study Hub combining Pomodoro Timer, Audio Recording, and SM-2 Flashcards from both <b>Study Tape</b> occlusions (exportable to Anki <code>.apkg</code>) and <b>auto-extracted Markdown notes</b> (<code>Q:/A:</code>, <code>::</code>, callouts, headings).</li>
        <li><b>Custom Stamps &amp; Interactive Ruler (<code>R</code>):</b> Save any Lasso selection as a reusable vector stamp alongside built-in math/geometry stamps, angle-snapping Ruler, and fading Laser Pointer (<code>K</code>).</li>
        <li><b>Non-Destructive Image Crop &amp; Pen Presets:</b> Crop images directly on canvas with 8 handles &amp; instant Reset, plus 1-tap Pen Presets and Highlighter-only eraser mode.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>3. Paper · PDF Outlines · Wikilinks &amp; Planner</h3>
      <ul>
        <li><b>11 Built-in + Custom Paper Templates:</b> Blank, Ruled, Grid, Dot, Cornell, Two-Column, Isometric, Music Staff, Weekly, Hanzi, Engineering, plus <b>custom image / PDF page 1 templates</b> and a 1-click <b>13-page Hyperlinked Annual Planner</b>.</li>
        <li><b>PDF Annotation, Snip &amp; Outlines:</b> Annotate multi-page PDFs, snip regions to clipboard or page below, and export multi-page PDFs with hierarchical <b>PDF Outlines / Bookmarks</b> from bookmarked pages and Markdown headings.</li>
        <li><b>Wikilinks, Backlinks &amp; 2-Way Obsidian Sync:</b> Type <code>[[Notebook#Page]]</code> with live autocomplete, browse incoming/outgoing links in the <b>Backlinks</b> panel, and sync Markdown bidirectionally with Obsidian vaults.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>4. Page Overview, Themes &amp; Live Collab</h3>
      <ul>
        <li><b>Page Overview (<code>Ctrl+G</code>):</b> Miniature vector thumbnail grid to jump between pages, filter bookmarked pages, reorder, duplicate, or delete.</li>
        <li><b>Cursor-Centered Smooth Zoom:</b> <code>Ctrl + Scroll</code> or two-finger trackpad pinch zooms smoothly around the pointer; distraction-free fullscreen via <code>F11</code>.</li>
        <li><b>E2EE Cloud Sync &amp; Persistent Live Collab:</b> GitHub/WebDAV sync and real-time Yjs + AES-256-GCM rooms with <b>Read-only / Edit</b> links, <b>Follow Presenter</b> viewport sync, and Cloudflare Durable Object Storage persistence.</li>
        <li><b>Smart Themes &amp; 16 Languages:</b> <b>Light</b>, <b>Sepia</b>, <b>Dark</b>, <b>AMOLED</b>, <b>Dracula</b>, <b>Monokai</b>, and <b>Nord</b> with automatic ink contrast adaptation across 16 localized interfaces.</li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <img src="./docs/screenshots/06-banner-import-export.png" alt="InkFolio open import and export ecosystem" width="100%" />
</div>

---

## Import &amp; Export Formats

| Format | Extension | Import | Export | Notes |
| :--- | :---: | :---: | :---: | :--- |
| **InkFolio Native** | `.inkfolio.json` | ✅ | ✅ | Lossless backup of strokes, shapes, text blocks, images, bookmarks |
| **Microsoft Journal** | `.ink` | ✅ | — | Decodes raw SQLite ink payloads (`pressure`, colors, highlighter) &amp; embedded PDF/image pages with point thinning |
| **Xournal++** | `.xopp` / `.xoj` | ✅ | ✅ | Reads and writes GZip-compressed XML strokes, text, and paper templates |
| **Excalidraw** | `.excalidraw` | ✅ | ✅ | Bidirectional freehand strokes and basic geometric primitives |
| **W3C InkML** | `.inkml` | ✅ | ✅ | Cross-platform XML digital ink interchange (`X`, `Y`, `F` pressure channels) |
| **PDF Documents** | `.pdf` | ✅ | ✅ | Import as annotatable pages or export multi-page PDFs with **PDF Outlines/Bookmarks** |
| **Raster &amp; Vector** | `.png` / `.svg` | Image insert &amp; crop | ✅ | High-DPI PNG &amp; clean SVG preserving `Sans` / `Mono` / `Serif` fonts and arrowheads |
| **Markdown Folder Sync** | `.md` | 2-way Obsidian sync | Auto-sync | Continuous bidirectional `.md` sync with `inkfolio_id` frontmatter &amp; Wikilinks |

---

<details>
<summary><b>Keyboard Shortcuts Reference (Click to expand)</b></summary>

<br />

| Shortcut | Action | Shortcut | Action |
| :---: | :--- | :---: | :--- |
| `P` | Ballpoint Pen | `R` | Toggle Interactive Ruler |
| `H` | Highlighter | `K` | Laser Pointer |
| `E` | Eraser (Stroke / Partial / Highlighter-only) | `F11` | Toggle Fullscreen Focus Mode |
| `L` | Lasso Selection | `Ctrl + G` | Open Page Overview Grid |
| `T` | Insert Text / Math / Code Block | `Ctrl + K` | Search Across Notebooks |
| `Space + Drag` | Pan Canvas | `Ctrl + Scroll` | Zoom at Cursor Position |
| `Ctrl + Z / Y` | Undo / Redo | `Ctrl + \` | Toggle Sidebar |

</details>

---

## Download &amp; Installation

Download the latest installer from [**GitHub Releases**](https://github.com/melowmolly2/inkfolio/releases/latest) or run InkFolio directly in your browser via [**InkFolio Web App**](https://melowmolly2.github.io/inkfolio/app/):

| Platform | Release Asset | Install Notes |
| :--- | :--- | :--- |
| **Windows (x64)** | `InkFolio_*_x64-setup.exe` | Standard NSIS installer adding Desktop &amp; Start Menu shortcuts |
| **macOS (Apple Silicon &amp; Intel)** | `InkFolio_*_aarch64.dmg` / `_x64.dmg` | Open the `.dmg` and drag **InkFolio** into `Applications` |
| **Linux (x64)** | `.AppImage` / `.deb` | `chmod +x *.AppImage` to run portable, or `sudo apt install ./InkFolio*.deb` |
| **Android (arm64)** | `InkFolio_*_android-arm64.apk` | Download and install the signed APK on Android phones or tablets (enable *Install unknown apps* if prompted) |
| **Web / PWA** | Modern browsers | Open `/app/` and click **Install App** in Chrome or Edge for offline use |

> [!NOTE]
> As an unsigned open-source desktop build:
> - **Windows SmartScreen:** If prompted with *"Windows protected your PC"*, click **More info &rarr; Run anyway**.
> - **macOS Gatekeeper:** On first launch, **Right-click &rarr; Open** (or run `xattr -cr /Applications/InkFolio.app`).

---

## Architecture &amp; Project Structure

```mermaid
flowchart LR
  UI["React 19 UI + 3-Layer HTML5 Canvas"] --> Store["Zustand Store (Structural Sharing, History, Themes, Presets)"]
  Store --> Engine["Canvas Engines (Path2D Cache, Paper, Geometry, Ruler, Stamps, KaTeX)"]
  Store --> LocalDB["IndexedDB (Offline Notebooks & Assets)"]
  Store --> Formats["Import / Export (.ink, .xopp, .excalidraw, .inkml, PDF, SVG, PNG)"]
  Store --> Sync["Local Folder Sync (File System Access API / Tauri v2 Bridge)"]
```

```text
inkfolio/
├── .github/workflows/       # CI checks, GitHub Pages deploy, and multi-platform Tauri releases
├── app/                     # Standalone Web App (/app/) entrypoint
├── launch/                  # Desktop shortcut icon & local sync helper server for Web mode
├── public/                  # Vector/PNG icons, PWA manifest, Service Worker, and showcase images
├── src/
│   ├── components/          # TopBar, Sidebar, PageCanvas, RulerOverlay, FloatingToolbar, Modals
│   ├── engine/              # Stroke/Path2D & paper renderers, shape snap, ruler, stamps, export
│   │   ├── formats/         # Importers & exporters (.ink MS Journal, .xopp, .excalidraw, .inkml)
│   │   └── __tests__/       # Vitest unit tests for core engine & format roundtrips
│   ├── landing/             # Product landing page (/)
│   ├── storage/             # IndexedDB persistence & local directory / Tauri sync bridges
│   └── store/               # Zustand state management with structural-sharing undo/redo history
└── src-tauri/               # Tauri v2 Rust backend & bundle configs for Windows, macOS, and Linux
```

---

## Local Development &amp; CI/CD

### Prerequisites
- **Node.js &ge; 20** (for frontend development and unit tests)
- **Rust (`rustup`)** and platform WebView dependencies (only required to build the Tauri desktop app)

```bash
# 1. Install dependencies
npm install

# 2. Run the Web dev server (Landing at / and App at /app/)
npm run dev

# 3. Run the Tauri v2 Desktop app in dev mode
npm run tauri:dev

# 4. Run lint, unit tests, and production build
npm run lint
npx vitest run
npm run build

# 5. Build the Desktop bundle for your OS
npm run tauri:build
```

### Automated GitHub Actions

| Workflow | Trigger | Purpose |
| :--- | :--- | :--- |
| [`ci.yml`](.github/workflows/ci.yml) | Push / PR to `main` | Runs `tsc`, `oxlint`, `vitest`, `vite build`, `cargo check`/`clippy`/`test`, and Playwright E2E |
| [`pages.yml`](.github/workflows/pages.yml) | Push to `main` | Builds and deploys the landing page &amp; `/app/` to **GitHub Pages** |
| [`release.yml`](.github/workflows/release.yml) | Tag `v*` or manual dispatch | Builds **Windows (`.exe`)**, **macOS (`.dmg`)**, **Linux (`.AppImage` / `.deb`)**, and **Android (`.apk`)** in parallel and publishes **GitHub Releases** |

To publish a new multi-platform release:
```bash
git tag v1.0.1
git push origin v1.0.1
```

#### Persistent Android APK Signing (Recommended for In-Place Upgrades)
If you want Android users to update directly over an existing install without uninstalling first, generate a keystore once and add 4 repository secrets (**Settings &rarr; Secrets and variables &rarr; Actions**):

```bash
keytool -genkeypair -v -keystore inkfolio.keystore -alias inkfolio -keyalg RSA -keysize 2048 -validity 10000
base64 -w 0 inkfolio.keystore
```

| Secret | Value |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | Base64 output of `inkfolio.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Your keystore password |
| `ANDROID_KEY_ALIAS` | `inkfolio` |
| `ANDROID_KEY_PASSWORD` | Your key password |
