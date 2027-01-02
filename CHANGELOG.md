# Changelog

All notable changes to **InkFolio** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Time-Synced Ink & Audio Replay**: Records stroke-level timestamps (`audioRecordingId`, `audioOffsetMs`) during lecture/meeting recording, with a 60fps `AudioReplayBar` scrubber, playback speed controls, ink-replay toggle, and `Alt+Click` on any stroke to jump directly to that moment in the audio.
- **Zoom Box (GoodNotes-style)**: Magnified handwriting box with configurable auto-advance margin and automatic carriage-return for neat, comfortable writing on tablets and touch laptops.
- **PDF Outlines / Bookmarks Export**: Exports navigable PDF bookmarks/outlines automatically built from bookmarked pages and Markdown headings (`src/engine/pdfOutline.ts`).
- **Custom Stamps from Lasso**: Save any Lasso-selected ink group as a named custom vector stamp persisted in IndexedDB with live SVG previews in the Stamps popover.
- **Stylus Tilt Shading, Calligraphy Nib & Tail Eraser**: Tilt-angle pencil shading, chisel-nib fountain pen dynamics (`tiltX`/`tiltY`/`twist`), and stylus tail-eraser button support (`src/engine/stylusDynamics.ts`).
- **Custom Paper Templates**: Import any image or PDF page 1 as a reusable custom paper template stored in IndexedDB and rendered across live canvas, PNG, and PDF export.
- **Realtime Collab Permissions, Presenter Mode & Persistent Rooms**:
  - Shareable **Read-only (`role=view`)** invite links that block canvas/note mutations while allowing live viewing.
  - **Follow Presenter** mode syncing presenter page/viewport with a floating status pill.
  - **Cloudflare Durable Object Storage** persistence for `collab-worker` (96 KiB chunked storage, 128-frame / 4 MB ring buffer, `IKF\x01` persistent vs `IKF\x00` ephemeral framing, replay on reconnect, and 7-day inactivity auto-purge alarm).
- **Wikilinks `[[Notebook#Page]]`, Backlinks Panel & 2-Way Obsidian Sync**:
  - `[[` and `#` live autocomplete in CodeMirror 6, clickable `.inkfolio-wikilink` pills, and a **Backlinks** tab in the Outline panel listing incoming and outgoing links.
  - Bidirectional Obsidian Markdown folder sync using `inkfolio_id` frontmatter with automatic focus and periodic `.md` polling.
- **Tablet & Mobile Touch UX Optimizations**:
  - `@media (pointer: coarse)` minimum `44px` touch targets across header, floating toolbar, menus, and dialogs, plus canvas touch-callout/selection suppression.
  - `520ms` stationary single-finger long-press context menu with haptic feedback (`navigator.vibrate`) and clean cancellation on drag (`> 10px`) or pinch.
  - Virtual keyboard avoidance via `visualViewport` (`--inkfolio-kb-inset`) expanding canvas bottom scroll clearance and auto-scrolling the active CodeMirror caret above the keyboard.
- **Non-Destructive Image Crop on Canvas**: 8-handle interactive crop overlay (`ImageBlockOverlay`) supporting nested crops, Reset Crop, Undo/Redo, Collab sync, and cropped rendering across Canvas, Split View, PNG, and PDF export.
- **Auto-Extracted Active Recall Flashcards**: Automatically extracts SM-2 flashcards from Markdown notes (`Q:/A:`, `Hỏi:/Đáp:`, `Term :: Definition`, bold bullet definitions, callouts, and concise heading sections) with a `Tape | Auto Notes | All` source switcher and Markdown + KaTeX rendering in `ActiveRecallModal`.
- **Hyperlinked Annual Planner Templates (13 Pages)**: 1-click 13-page annual planner generator in `NewNotebookModal` (1 Year Overview + 12 Monthly pages) pre-wired with clickable `[[Notebook#Page]]` navigation links and PDF bookmarks.

### Changed & Improved
- **Streamlined TopBar Study Hub**: Grouped Pomodoro Timer, Active Recall, and Audio Recording into a single Study Hub popover (`topbar-study-btn`) to reduce TopBar clutter on narrow viewports.
- **Bundle Splitting & CI Hardening**: Lazy-loaded `TextBlockEditorModal`, `LiveMarkdownEditor`, `ZoomBoxPanel`, and `handwritingOcr`, split `vendor-codemirror`, enforced `oxlint --deny-warnings` and `collab-worker` TypeScript checks in CI.
- **Expanded Automated Test Coverage**: Grown to **48 Vitest unit test suites (435 tests)** and **24 Playwright E2E tests** (adding E2E coverage for Time-Synced Audio Replay, Zoom Box, Custom Stamps, Mobile Touch UX, Wikilinks/Backlinks, and Collab Read-only/Presenter).

## [1.4.0] - 2026

### Highlights
- Offline-first handwriting workspace with 3-layer HTML5 Canvas, `perfect-freehand` ink, Scratch-out, Hold-to-Shape, Smart Palm Rejection, Interactive Ruler, Laser Pointer, and 11 built-in paper templates.
- Multi-format import/export (`.inkfolio.json`, `.ink` Microsoft Journal, `.xopp`/`.xoj`, `.excalidraw`, `.inkml`, `.pdf`, `.png`, `.svg`, `.md`, Anki `.apkg`).
- E2EE GitHub/WebDAV cloud sync, Yjs + AES-256-GCM live collaboration, offline Math OCR (Texify/TrOCR ONNX), Study Tape Active Recall, Pomodoro Timer, Split View, Infinite Canvas, and 16-language localization.
