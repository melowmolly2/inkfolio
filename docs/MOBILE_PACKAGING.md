# Mobile & Tablet Packaging Guide (iPadOS / Android)

InkFolio supports both **PWA installation** (zero build tools required) and **native mobile packaging** via Tauri v2 Mobile (already wired for Android in `package.json`) or Capacitor.

## 1. Install as a PWA (iPadOS & Android)

### Requirements
- Host the built `dist/` bundle over **HTTPS** (e.g., GitHub Pages, Cloudflare Pages, Vercel, or local HTTPS server).
- `app/index.html` and `public/manifest.webmanifest` ship with standalone display, icons (`192x192`, `512x512`, `SVG`), `viewport-fit=cover`, and Apple/Android web-app meta tags.

### Installation Steps
- **iPadOS (Safari):** Open `/app/` → tap **Share** → **Add to Home Screen** → launch InkFolio from the Home Screen for full-screen workspace.
- **Android (Chrome / Edge):** Open `/app/` → tap menu → **Install app** / **Add to Home Screen**.

### Storage Persistence & Stylus Tips
- On startup, InkFolio calls `navigator.storage?.persist?.()` (best-effort) so IndexedDB notebooks are protected from automatic eviction.
- For best long-term durability on iPadOS Safari, connect **WebDAV (Nextcloud/Synology)** or **GitHub Sync** in Cloud Sync so notebooks are backed up outside browser storage.
- Enable **Palm Rejection** (enabled by default in the Floating Toolbar settings) when writing with Apple Pencil or Samsung S-Pen: stylus draws immediately while fingers scroll and pinch-zoom.

## 2. Native Android APK (Tauri v2)

Prerequisites: Node.js 20+, Rust (`rustup`), Android Studio / Android SDK + NDK (`ANDROID_HOME`, `NDK_HOME`), Java 17+.

```bash
# 1. Initialize Tauri Android project (one-time)
npm run tauri:android:init

# 2. Run on connected device / emulator
npm run tauri:android:dev

# 3. Build release/debug ARM64 APK
npm run tauri:android:build
```

> Note: Keep `src-tauri/` permissions minimal. Local filesystem sync uses native plugins on desktop; on mobile, WebDAV/GitHub Sync and backup JSON export are the recommended cross-device workflows.

## 3. iOS / iPadOS Native App (macOS + Xcode required)

### Option A — Tauri v2 iOS
On macOS with Xcode 15+ and CocoaPods/Homebrew installed:

```bash
npx rustup target add aarch64-apple-ios x86_64-apple-ios aarch64-apple-ios-sim
npx tauri ios init
npx tauri ios dev       # Simulator or paired iPad
npx tauri ios build     # Archive for TestFlight / App Store
```

### Option B — Capacitor Wrapper (alternative for pure Web distribution)
If you only need WebView + native Apple Pencil / file-picker integration without compiling Rust for iOS:

```bash
npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android
npx cap init InkFolio com.inkfolio.app --web-dir=dist
npm run build
npx cap add ios
npx cap sync ios
npx cap open ios
```

## 4. Recommended Pre-Release Mobile Checklist
- Verify `Palm Rejection` and two-finger pinch-zoom on real Apple Pencil / S-Pen hardware.
- Confirm `env(safe-area-inset-top)` padding does not collide with the iOS status bar / Dynamic Island.
- Test offline notebook creation, reload persistence, and WebDAV/GitHub round-trip sync after toggling Airplane Mode.
- Verify `TopBar` overflow menu (`⋯`) gives clean access to `OCR`, `Audio`, `Pin`, `Focus`, `Folder`, and `Cloud Sync` on split-screen iPad / tablet widths (`< 1024px`).
