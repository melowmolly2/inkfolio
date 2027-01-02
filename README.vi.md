<div align="center">

<img src="./public/icon.png" width="112" height="112" alt="InkFolio Logo" />

# InkFolio

**Ứng dụng ghi chú viết tay nhẹ, mượt và thông minh — chạy offline trên Windows, macOS, Linux và Trình duyệt**

Lấy cảm hứng từ **Microsoft Journal**, kết hợp sức mạnh của **GoodNotes**, **OneNote** và **Obsidian**

<p>
  <a href="./README.md">English</a>
  &nbsp;·&nbsp;
  <b>Tiếng Việt</b>
</p>

[![CI](https://github.com/melowmolly2/inkfolio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/melowmolly2/inkfolio/actions/workflows/ci.yml)
[![Release Desktop App](https://github.com/melowmolly2/inkfolio/actions/workflows/release.yml/badge.svg)](https://github.com/melowmolly2/inkfolio/actions/workflows/release.yml)
[![Deploy Website](https://github.com/melowmolly2/inkfolio/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/melowmolly2/inkfolio/actions/workflows/pages.yml)
[![Version](https://img.shields.io/badge/Version-v1.4.0-2563eb?style=flat-square)](https://github.com/melowmolly2/inkfolio/releases/latest)
[![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-9NSXBKWG69RB-0078D4?style=flat-square&logo=microsoft&logoColor=white)](https://apps.microsoft.com/detail/9NSXBKWG69RB)
[![Platforms](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20Web-0f172a?style=flat-square)](#-t%E1%BA%A3i-v%E1%BB%81--c%C3%A0i-%C4%91%E1%BA%B7t)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

<p>
  <a href="https://melowmolly2.github.io/inkfolio/app/"><b>Mở bản Web</b></a>
  &nbsp;·&nbsp;
  <a href="https://melowmolly2.github.io/inkfolio/">Trang giới thiệu</a>
  &nbsp;·&nbsp;
  <a href="https://apps.microsoft.com/detail/9NSXBKWG69RB"><b>Microsoft Store</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/melowmolly2/inkfolio/releases/latest"><b>Tải bản Desktop</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/melowmolly2/inkfolio/issues">Báo lỗi &amp; Đề xuất</a>
</p>

<br />

<img src="./docs/screenshots/01-banner-handwriting-math.png" alt="Không gian viết tay Stylus, Markdown và Toán LaTeX trên InkFolio" width="100%" />

</div>

---

## Tại sao chọn InkFolio?

> **Nhanh như mở sổ giấy, thông minh như không gian học tập số.**  
> InkFolio không yêu cầu tài khoản, không đẩy ghi chú lên đám mây lạ, khởi động tức thì với bộ cài Tauri v2 siêu nhẹ (~5.7 MB trên Windows) và render nét mực 60+ FPS qua HTML5 Canvas.

| Trải nghiệm cốt lõi | InkFolio mang lại |
| :--- | :--- |
| **Cảm giác viết tự nhiên** | `getCoalescedEvents()`, lực nhấn, **tô bóng nghiêng bút chì**, ngòi thư pháp, nút tẩy đuôi bút và **Zoom Box** |
| **Cử chỉ &amp; Cảm ứng** | **Gạch xóa (Scratch-out)**, **Giữ tay nắn hình**, **Chống tỳ tay**, tối ưu **Tablet/Mobile** (nút `>= 44px`, giữ lâu mở menu, tự cuộn tránh bàn phím ảo) |
| **Học tập &amp; Giảng dạy** | **Ghi âm đồng bộ từng nét vẽ**, **Thước kẻ (`R`)**, **Bút Laser (`K`)**, **Tem tùy chỉnh**, **Active Recall** (Study Tape + tự trích xuất thẻ từ ghi chú), **Study Hub** |
| **Dữ liệu là của bạn** | 100% Offline-first qua IndexedDB, **Wikilinks `[[Tên sổ#Trang]]` &amp; Backlinks**, **đồng bộ Obsidian `.md` 2 chiều**, **Cộng tác E2EE** (Chỉ đọc/Sửa, Theo dõi người trình chiếu, lưu phòng DO Storage) |

---

## Ảnh chụp giao diện

<table>
  <tr>
    <td width="50%"><img src="./docs/screenshots/02-banner-dark-mode.png" alt="Chế độ tối với Smart Color tự thích ứng màu mực" width="100%" /></td>
    <td width="50%"><img src="./docs/screenshots/03-banner-split-view-pdf.png" alt="Chia đôi màn hình và ghi chú trực tiếp lên PDF" width="100%" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/screenshots/04-banner-library-organization.png" alt="Quản lý thư viện sổ tay, thư mục và thẻ" width="100%" /></td>
    <td width="50%"><img src="./docs/screenshots/05-banner-cloud-auto-sync.png" alt="Tự động đồng bộ qua GitHub, WebDAV hoặc thư mục cục bộ" width="100%" /></td>
  </tr>
</table>

---

## Tính năng nổi bật

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>1. Viết tay Stylus, Zoom Box &amp; Cảm ứng</h3>
      <ul>
        <li><b>4 loại ngòi bút:</b> Bút bi, Bút máy thư pháp (độ nghiêng/xoay ngòi), Bút chì tô bóng nghiêng, Dạ quang với <code>perfect-freehand</code> và nút tẩy đuôi bút cảm ứng.</li>
        <li><b>Zoom Box (kiểu GoodNotes):</b> Khung phóng to viết tay tự trượt sang phải và tự xuống dòng giúp viết gọn đẹp trên tablet/màn hình cảm ứng.</li>
        <li><b>Gạch xóa &amp; Giữ tay nắn hình:</b> Quệt qua lại &ge; 3 nhịp để xóa tức thì, hoặc giữ nhẹ ~0.42s để tự nắn thẳng đường, mũi tên, tròn, elip, tam giác, chữ nhật.</li>
        <li><b>Tối ưu Tablet/Mobile &amp; Chống tỳ tay:</b> Nút chạm tối thiểu <code>&ge; 44px</code> trên màn cảm ứng, nhấn giữ <code>520ms</code> mở menu ngữ cảnh, tự cuộn tránh bàn phím ảo và chống tỳ tay thông minh.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>2. Học tập, Ghi âm đồng bộ &amp; Study Hub</h3>
      <ul>
        <li><b>Ghi âm đồng bộ nét vẽ:</b> Gắn dấu thời gian từng nét, phát lại 60fps với thanh tua và <code>Alt+Click</code> lên nét mực để nhảy thẳng tới đúng giây bài giảng.</li>
        <li><b>Active Recall &amp; Study Hub:</b> Gom gọn Pomodoro, Ghi âm và Thẻ ôn tập SM-2 (hỗ trợ cả <b>Study Tape</b> xuất Anki <code>.apkg</code> lẫn <b>tự trích xuất thẻ từ ghi chú Markdown</b>).</li>
        <li><b>Tem tùy chỉnh &amp; Thước kẻ (<code>R</code>):</b> Tự lưu vùng chọn Lasso thành Tem tái sử dụng bên cạnh bộ tem hình học, thước kẻ bắt góc và bút Laser (<code>K</code>).</li>
        <li><b>Cắt ảnh trực tiếp &amp; Pen Presets:</b> Cắt ảnh không phá hủy 8 tay cầm ngay trên canvas kèm khôi phục ảnh gốc, dải Pen Presets 1 chạm và chế độ chỉ tẩy dạ quang.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>3. Giấy tùy chỉnh · Mục lục PDF · Wikilinks</h3>
      <ul>
        <li><b>11 mẫu giấy + Mẫu giấy tự nhập &amp; Planner:</b> Tải ảnh hoặc trang 1 PDF làm mẫu giấy riêng, cùng tính năng tạo nhanh <b>Sổ kế hoạch liên kết 13 trang</b> (Tổng quan năm + 12 tháng).</li>
        <li><b>Ghi chú PDF, Snip &amp; Mục lục PDF:</b> Chú thích PDF nhiều trang, cắt vùng ảnh dán xuống trang dưới, và xuất PDF kèm <b>Mục lục (PDF Outlines/Bookmarks)</b> từ trang đánh dấu &amp; tiêu đề Markdown.</li>
        <li><b>Wikilinks, Backlinks &amp; Obsidian 2 chiều:</b> Gõ <code>[[Tên sổ#Trang]]</code> tự gợi ý, xem liên kết đến/đi trong bảng <b>Backlinks</b> và đồng bộ file <code>.md</code> 2 chiều với vault Obsidian.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>4. Quản lý trang, Theme &amp; Cộng tác E2EE</h3>
      <ul>
        <li><b>Tổng quan trang (<code>Ctrl+G</code>):</b> Xem lưới thu nhỏ vector toàn bộ trang, đánh dấu sao (Bookmark), sắp xếp thứ tự, nhân đôi hoặc nhảy trang nhanh.</li>
        <li><b>Zoom mượt theo con trỏ:</b> Giữ <code>Ctrl + Scroll</code> hoặc chụm 2 ngón trên trackpad, hỗ trợ toàn màn hình (<code>F11</code>).</li>
        <li><b>Đồng bộ đám mây &amp; Cộng tác thời gian thực:</b> GitHub/WebDAV E2EE và phòng cộng tác Yjs + AES-256-GCM có quyền <b>Chỉ đọc / Sửa</b>, <b>Theo dõi người trình chiếu</b> và lưu bền vững qua Cloudflare Durable Object Storage.</li>
        <li><b>Giao diện thông minh &amp; 16 ngôn ngữ:</b> <b>Light</b>, <b>Sepia</b>, <b>Dark</b>, <b>AMOLED</b>, <b>Dracula</b>, <b>Monokai</b>, <b>Nord</b> với màu mực tự thích ứng.</li>
      </ul>
    </td>
  </tr>
</table>

<div align="center">
  <img src="./docs/screenshots/06-banner-import-export.png" alt="Hệ sinh thái nhập và xuất đa định dạng mở của InkFolio" width="100%" />
</div>

---

## Định dạng Nhập &amp; Xuất hỗ trợ

| Định dạng | Phần mở rộng | Nhập (Import) | Xuất (Export) | Ghi chú |
| :--- | :---: | :---: | :---: | :--- |
| **InkFolio Native** | `.inkfolio.json` | ✅ | ✅ | Bảo toàn toàn bộ nét, hình khối, văn bản, ảnh, bookmark |
| **Microsoft Journal** | `.ink` | ✅ | — | Giải mã SQLite vector gốc, lực nhấn, màu bút, dạ quang, trang PDF/ảnh đính kèm |
| **Xournal++** | `.xopp` / `.xoj` | ✅ | ✅ | Đọc/ghi XML nén GZip gồm nét mực, chữ và nền trang |
| **Excalidraw** | `.excalidraw` | ✅ | ✅ | Chuyển đổi nét tự do &amp; hình học cơ bản hai chiều |
| **W3C InkML** | `.inkml` | ✅ | ✅ | Chuẩn mực số XML đa nền tảng (`pressure`, tọa độ chuẩn hóa) |
| **PDF tài liệu** | `.pdf` | ✅ | ✅ | Nhập để chú thích hoặc xuất toàn bộ sổ thành PDF nhiều trang kèm **Mục lục PDF** |
| **Hình ảnh &amp; Vector** | `.png` / `.svg` | Chèn &amp; cắt ảnh | ✅ | Hỗ trợ SVG giữ nguyên font `Sans` / `Mono` / `Serif` và mũi tên |
| **Markdown Sync** | `.md` | Đồng bộ Obsidian 2 chiều | Tự động | Đồng bộ `.md` hai chiều qua frontmatter `inkfolio_id` &amp; Wikilinks |

---

<details>
<summary><b>Bảng phím tắt nhanh (Nhấp để mở rộng)</b></summary>

<br />

| Phím tắt | Chức năng | Phím tắt | Chức năng |
| :---: | :--- | :---: | :--- |
| `P` | Bút bi | `R` | Bật / Ẩn Thước kẻ thẳng |
| `H` | Bút Dạ quang | `K` | Bút Laser trình chiếu |
| `E` | Tẩy (Nét / Vùng / Chỉ dạ quang) | `F11` | Chế độ Toàn màn hình |
| `L` | Khoanh vùng Lasso | `Ctrl + G` | Mở Tổng quan trang |
| `T` | Tạo khung Văn bản / Toán / Code | `Ctrl + K` | Tìm kiếm toàn sổ |
| `Space + Kéo` | Kéo di chuyển trang | `Ctrl + Scroll` | Zoom tại vị trí con trỏ |
| `Ctrl + Z / Y` | Hoàn tác / Làm lại | `Ctrl + \` | Ẩn / Hiện thanh bên |

</details>

---

## Tải về &amp; Cài đặt

Tải bản cài đặt mới nhất tại [**GitHub Releases**](https://github.com/melowmolly2/inkfolio/releases/latest) hoặc dùng trực tiếp trên trình duyệt tại [**InkFolio Web App**](https://melowmolly2.github.io/inkfolio/app/):

| Nền tảng | Tệp phát hành | Cách sử dụng |
| :--- | :--- | :--- |
| **Windows (x64)** | `InkFolio_*_x64-setup.exe` | Chạy file cài đặt NSIS để thêm shortcut Start Menu &amp; Desktop |
| **macOS (Apple Silicon / Intel)** | `InkFolio_*_aarch64.dmg` / `_x64.dmg` | Mở `.dmg` và kéo **InkFolio** vào thư mục `Applications` |
| **Linux (x64)** | `.AppImage` / `.deb` | Cấp quyền chạy (`chmod +x *.AppImage`) hoặc cài qua `sudo apt install ./InkFolio*.deb` |
| **Android (arm64)** | `InkFolio_*_android-arm64.apk` | Tải APK đã ký và cài trực tiếp trên điện thoại / máy tính bảng Android |
| **Web / PWA** | Trình duyệt hiện đại | Truy cập `/app/` và chọn **Install App** trên Chrome/Edge để dùng offline |

> [!NOTE]
> Vì đây là dự án mã nguồn mở chưa mua chứng chỉ ký số thương mại:
> - **Windows SmartScreen:** Nếu thấy cảnh báo *"Windows protected your PC"*, chọn **More info &rarr; Run anyway**.
> - **macOS Gatekeeper:** Lần mở đầu tiên bấm **chuột phải &rarr; Open** (hoặc chạy `xattr -cr /Applications/InkFolio.app`).

---

## Kiến trúc &amp; Cấu trúc mã nguồn

```mermaid
flowchart LR
  UI["React 19 UI + HTML5 Canvas (3 Layers)"] --> Store["Zustand Store (History, Themes, Presets)"]
  Store --> Engine["Canvas Engines (Paper, Stroke, Geometry, Ruler, Stamps, KaTeX)"]
  Store --> LocalDB["IndexedDB (Offline Notebooks & Assets)"]
  Store --> Formats["Import / Export (.ink, .xopp, .excalidraw, .inkml, PDF, SVG, PNG)"]
  Store --> Sync["Local Folder Sync (File System Access API / Tauri v2 Bridge)"]
```

```text
inkfolio/
├── .github/workflows/       # CI check, deploy GitHub Pages & Release đa nền tảng
├── app/                     # Entrypoint cho bản Web App (/app/)
├── launch/                  # Icon launcher & local sync helper cho bản Web standalone
├── public/                  # Logo vector/PNG, manifest PWA, Service Worker & ảnh showcase
├── src/
│   ├── components/          # TopBar, Sidebar, PageCanvas, RulerOverlay, FloatingToolbar, Modals...
│   ├── engine/              # Render nét bút, giấy, nhận diện hình học, thước, tem, xuất file
│   │   ├── formats/         # Bộ chuyển đổi .ink (MS Journal), .xopp, .excalidraw, .inkml
│   │   └── __tests__/       # Unit tests Vitest cho engine & bộ chuyển đổi định dạng
│   ├── landing/             # Trang Landing Page giới thiệu sản phẩm (/)
│   ├── storage/             # Lưu trữ IndexedDB & đồng bộ thư mục local / Tauri
│   └── store/               # Zustand state management & undo/redo history
└── src-tauri/               # Vỏ Desktop Rust (Tauri v2), cấu hình bundle Windows/macOS/Linux
```

---

## Phát triển cục bộ &amp; CI/CD

### Yêu cầu môi trường
- **Node.js &ge; 20** (bắt buộc cho frontend &amp; test)
- **Rust (`rustup`)** và WebView2 / GTK tương ứng hệ điều hành (chỉ cần khi build bản Desktop Tauri)

```bash
# 1. Cài đặt thư viện
npm install

# 2. Chạy bản Web dev (Landing tại / và App tại /app/)
npm run dev

# 3. Chạy bản Desktop Tauri v2 dev
npm run tauri:dev

# 4. Kiểm tra chất lượng mã nguồn (Lint + Typecheck + Unit tests)
npm run lint
npx vitest run
npm run build

# 5. Đóng gói bản Desktop cho máy hiện tại
npm run tauri:build
```

### Quy trình GitHub Actions tự động

| Workflow | Trigger | Nhiệm vụ |
| :--- | :--- | :--- |
| [`ci.yml`](.github/workflows/ci.yml) | Push / PR vào `main` | Chạy `tsc`, `oxlint`, `vitest`, `vite build`, `cargo check`/`clippy`/`test` và Playwright E2E |
| [`pages.yml`](.github/workflows/pages.yml) | Push vào `main` | Build &amp; deploy Landing Page + Web App lên **GitHub Pages** |
| [`release.yml`](.github/workflows/release.yml) | Push tag `v*` hoặc chạy tay | Build song song **Windows (`.exe`)**, **macOS (`.dmg`)**, **Linux (`.AppImage` / `.deb`)**, **Android (`.apk`)** và đăng lên **Releases** |

Để tạo bản phát hành mới:
```bash
git tag v1.0.1
git push origin v1.0.1
```

#### Ký APK cố định trên Android (Khuyên dùng để cài đè nâng cấp)
Để cập nhật trực tiếp bản `.apk` mới đè lên bản cũ mà không mất sổ tay trên máy, bạn chỉ cần tạo keystore 1 lần rồi thêm 4 biến vào **Settings &rarr; Secrets and variables &rarr; Actions**:

```bash
keytool -genkeypair -v -keystore inkfolio.keystore -alias inkfolio -keyalg RSA -keysize 2048 -validity 10000
base64 -w 0 inkfolio.keystore
```

| Secret | Giá trị |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | Chuỗi Base64 của file `inkfolio.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Mật khẩu keystore |
| `ANDROID_KEY_ALIAS` | `inkfolio` |
| `ANDROID_KEY_PASSWORD` | Mật khẩu key |
