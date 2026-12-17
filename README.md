# InkFolio

**InkFolio** là ứng dụng ghi chú viết tay nhẹ, mượt, offline-first lấy cảm hứng từ **Microsoft Journal**, kết hợp các tính năng hiện đại từ GoodNotes, OneNote và Obsidian. Được xây dựng bằng **React + TypeScript + HTML5 Canvas** và đóng gói thành ứng dụng Windows siêu nhẹ qua **Tauri v2** (~4.8 MB EXE / ~2.8 MB bộ cài NSIS).

## Tính năng chính

- **Viết tay mượt với bút cảm ứng (Stylus):** Hỗ trợ `getCoalescedEvents()`, lực nhấn (`pressure`), độ nghiêng (`tiltX/Y`), nút tẩy trên đuôi bút và **Chống tỳ tay (Palm Rejection)**.
- **4 loại ngòi bút:** Bút bi (`ballpoint`), Bút máy (`fountain`), Bút chì (`pencil`), Dạ quang (`highlighter`).
- **Cử chỉ thông minh kiểu MS Journal:**
  - **Gạch xóa (Scratch-out):** Quệt qua lại ≥ 3 nhịp lên nét chữ để xóa nhanh.
  - **Giữ tay nắn hình (Hold-to-Shape):** Vẽ đường thẳng, mũi tên, tròn, elip, tam giác, chữ nhật rồi giữ ~0.42s để tự động nắn chuẩn hình học.
  - **Khoanh vùng Lasso:** Di chuyển, thu phóng, đổi màu, đổi độ dày, nhân đôi hoặc xóa nhóm đối tượng.
- **Giấy & PDF:** 5 mẫu giấy (Trắng trơn, Kẻ ngang, Ô vuông, Chấm bi, Cornell Notes), cuộn dọc tự thêm trang mới, nhập & ghi chú trực tiếp lên file PDF.
- **Markdown + Toán học KaTeX:** Chèn khung văn bản kết hợp Markdown và công thức LaTeX (`$...$`, `$$...$$`).
- **Smart Dark Mode:** Đảo màu nền giấy tối và tự động điều chỉnh độ sáng mực để luôn rõ nét.
- **Lưu trữ, Nhập & Xuất đa định dạng:**
  - Lưu offline trong IndexedDB; liên kết thư mục local (OneDrive / Obsidian vault) để tự động xuất song song `.inkfolio.json` + `.md`.
  - **Nhập trực tiếp sổ tay viết tay từ app khác:** Microsoft Journal (`.ink` — giải mã nét vector gốc, lực nhấn, màu bút, dạ quang và trang PDF/ảnh đính kèm), Xournal++ (`.xopp`/`.xoj`), Excalidraw (`.excalidraw`), W3C InkML (`.inkml`) và PDF.
  - **Xuất file:** PDF nhiều trang, PNG, SVG Vector, `.inkfolio.json`, Xournal++ (`.xopp`), Excalidraw (`.excalidraw`) và W3C InkML (`.inkml`).

## Cấu trúc Website & Ứng dụng

- `/` (`index.html`): Trang giới thiệu sản phẩm **InkFolio** (Landing Page).
- `/app/` (`app/index.html`): Ứng dụng viết tay InkFolio bản Web / PWA chạy trực tiếp trên trình duyệt.

## CI/CD & GitHub Pages

Dự án đi kèm sẵn 3 workflow GitHub Actions trong `.github/workflows/`:

1. **`ci.yml`**: Tự động chạy `npx vitest run`, `npm run build` và `cargo check` mỗi khi push lên `main` hoặc mở Pull Request.
2. **`pages.yml`**: Tự động build và deploy Website Landing Page + bản Web App (`/app/`) lên **GitHub Pages** khi push lên `main`.
   - Sau khi push repo lên GitHub, vào **Settings → Pages → Build and deployment → Source** và chọn **GitHub Actions**.
3. **`release.yml`**: Tự động biên dịch Tauri v2 trên Windows và đăng file cài đặt `InkFolio_*_x64-setup.exe` lên **GitHub Releases** khi tạo tag phiên bản:
   ```bash
   git tag v1.0.0
   git push --tags
   ```

## Cài đặt & Phát triển

Yêu cầu: **Node.js ≥ 20** và **Rust (`stable-x86_64-pc-windows-msvc`)** nếu build bản desktop Tauri.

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
