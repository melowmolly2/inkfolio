# InkFolio

**InkFolio** là ứng dụng ghi chú viết tay nhẹ, mượt, offline-first lấy cảm hứng từ **Microsoft Journal**, kết hợp các tính năng hiện đại từ GoodNotes, OneNote và Obsidian. Được xây dựng bằng **React + TypeScript + HTML5 Canvas** và đóng gói thành ứng dụng Desktop đa nền tảng (**Windows, macOS, Linux**) qua **Tauri v2**.

## Tính năng chính

- **Viết tay mượt với bút cảm ứng (Stylus):** Hỗ trợ `getCoalescedEvents()`, lực nhấn (`pressure`), độ nghiêng (`tiltX/Y`), nút tẩy trên đuôi bút và **Chống tỳ tay (Palm Rejection)**.
- **4 loại ngòi bút:** Bút bi (`ballpoint`), Bút máy (`fountain`), Bút chì (`pencil`), Dạ quang (`highlighter`).
- **Cử chỉ thông minh kiểu MS Journal:**
  - **Gạch xóa (Scratch-out):** Quệt qua lại ≥ 3 nhịp lên nét chữ để xóa nhanh.
  - **Giữ tay nắn hình (Hold-to-Shape):** Vẽ đường thẳng, mũi tên, tròn, elip, tam giác, chữ nhật rồi giữ ~0.42s để tự động nắn chuẩn hình học.
  - **Khoanh vùng Lasso:** Di chuyển, thu phóng, đổi màu, đổi độ dày, nhân đôi hoặc xóa nhóm đối tượng.
- **Giấy & PDF:** 5 mẫu giấy (Trắng trơn, Kẻ ngang, Ô vuông, Chấm bi, Cornell Notes), cuộn dọc tự thêm trang mới, nhập & ghi chú trực tiếp lên file PDF.
- **Thước kẻ thẳng & Bút Laser trình chiếu:** Kẻ đường thẳng áp mép thước (`R`), xoay góc tự bắt chuẩn, cộng thêm bút Laser (`K`) tự mờ khi thuyết trình.
- **Markdown + Toán học KaTeX + Monospace/Code:** Chèn khung văn bản kết hợp Markdown, công thức LaTeX (`$...$`, `$$...$$`) và chuyển phông `Sans` / `Mono` / `Serif` kèm khối code.
- **Tem hình học nhanh & Dải bút 1-chạm:** Chèn nhanh hệ trục `Oxy`, `Oxyz`, trục số, đường tròn lượng giác; lưu và chuyển nhanh cấu hình bút yêu thích; tẩy chuyên dụng `Chỉ dạ quang` và **Tổng quan trang (`Ctrl+G`)**.
- **Giao diện tùy biến (Smart Themes):** Hỗ trợ nhiều theme giấy và mực thông minh (Light, Sepia, Dark, Dracula, Monokai, Nord).
- **Lưu trữ, Nhập & Xuất đa định dạng:**
  - Lưu offline trong IndexedDB; liên kết thư mục local (OneDrive / Obsidian vault) để tự động xuất song song `.inkfolio.json` + `.md`.
  - **Nhập trực tiếp sổ tay viết tay từ app khác:** Microsoft Journal (`.ink` — giải mã nét vector gốc, lực nhấn, màu bút, dạ quang và trang PDF/ảnh đính kèm), Xournal++ (`.xopp`/`.xoj`), Excalidraw (`.excalidraw`), W3C InkML (`.inkml`) và PDF.
  - **Xuất file:** PDF nhiều trang, PNG, SVG Vector, `.inkfolio.json`, Xournal++ (`.xopp`), Excalidraw (`.excalidraw`) và W3C InkML (`.inkml`).

## Cấu trúc Website & Ứng dụng

- `/` (`index.html`): Trang giới thiệu sản phẩm **InkFolio** (Landing Page).
- `/app/` (`app/index.html`): Ứng dụng viết tay InkFolio bản Web / PWA chạy trực tiếp trên trình duyệt.

## CI/CD & GitHub Pages

Dự án đi kèm sẵn 3 workflow GitHub Actions trong `.github/workflows/`:

1. **`ci.yml`**: Tự động chạy `npm run lint`, `npx vitest run`, `npm run build` và `cargo check` mỗi khi push lên `main` hoặc mở Pull Request.
2. **`pages.yml`**: Tự động build và deploy Website Landing Page + bản Web App (`/app/`) lên **GitHub Pages** khi push lên `main`.
   - Sau khi push repo lên GitHub, vào **Settings → Pages → Build and deployment → Source** và chọn **GitHub Actions**.
3. **`release.yml`**: Tự động biên dịch Tauri v2 đa nền tảng (Windows `.exe` NSIS, macOS `.dmg` cho Apple Silicon & Intel, Linux `.AppImage` / `.deb`) và đăng lên **GitHub Releases** khi tạo tag phiên bản:
   ```bash
   git tag v1.0.0
   git push --tags
   ```
   *(Hoặc kích hoạt thủ công trong tab **Actions → Release Desktop App → Run workflow**.)*

## Cài đặt & Phát triển

Yêu cầu: **Node.js ≥ 20** và **Rust** (nếu build bản desktop Tauri).

```bash
# Cài dependencies
npm install

# Chạy bản Web / PWA (dev) — Landing tại / và App tại /app/
npm run dev

# Chạy bản Desktop Tauri v2 (dev)
npm run tauri:dev

# Chạy unit tests
npx vitest run

# Build Web production (dist/)
npm run build

# Build Desktop EXE & bộ cài Windows NSIS
npm run tauri:build
```
