# Hướng dẫn phát hành InkFolio lên Microsoft Store & WinGet

## 1. Microsoft Store (Khuyên dùng gói `.msix` — miễn phí ký số)

1. Đăng ký tài khoản lập trình viên cá nhân miễn phí tại **Microsoft Partner Center** → **Apps and games** → **New product** → **MSIX or PWA app** → đặt tên sản phẩm `InkFolio`.
2. Vào **Product management → Product identity**, lấy 3 giá trị:
   - `Package/Identity/Name` (ví dụ: `12345Publisher.InkFolio`)
   - `Package/Identity/Publisher` (ví dụ: `CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`)
   - `Package/Properties/PublisherDisplayName`
3. Chạy lệnh đóng gói `.msix`:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/build-msix.ps1 `
     -IdentityName "<Package/Identity/Name>" `
     -Publisher "<Package/Identity/Publisher>" `
     -PublisherDisplayName "<PublisherDisplayName>"
   ```
   *(Thêm `-SkipBuild` nếu đã build sẵn `src-tauri/target/release/inkfolio.exe`.)*
4. Upload file `src-tauri/target/release/bundle/msix/InkFolio_<version>_x64.msix` lên mục **Packages** trên Partner Center.
5. Điền Privacy Policy URL: `https://melowmolly2.github.io/inkfolio/privacy.html` và nhấn **Submit to the Store**.

*(Nếu chọn phát hành dạng **EXE or MSI app** thay vì MSIX: chạy `npm run store:exe` để tạo bộ cài NSIS dùng WebView2 `offlineInstaller`, ký số, upload lên GitHub Releases và điền tham số silent install `/S` trên Partner Center.)*

## 2. WinGet (`microsoft/winget-pkgs`)

1. Đẩy tag phát hành lên GitHub để Actions tự tạo GitHub Release kèm `InkFolio_<version>_x64-setup.exe`:
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
2. Chạy lệnh tạo bộ 4 file manifest chuẩn WinGet v1.10.0:
   ```powershell
   npm run winget:manifests
   ```
   *(Lưu ý: nếu GitHub Actions build file `.exe` mới hơn bản local, tải file `.exe` từ GitHub Release về và truyền `-InstallerPath <đường-dẫn-file>` để SHA-256 khớp 100% với file trên GitHub Release.)*
3. Kiểm tra manifest bằng `winget validate`:
   ```powershell
   winget validate --manifest store\winget\manifests\m\melowmolly2\InkFolio\1.0.1
   ```
4. Fork `microsoft/winget-pkgs`, copy thư mục `store\winget\manifests\m\melowmolly2\InkFolio\1.0.1` vào đúng đường dẫn `manifests/m/melowmolly2/InkFolio/1.0.1` trong fork và mở Pull Request (hoặc cài `winget install Microsoft.WingetCreate` rồi dùng `wingetcreate submit`).
