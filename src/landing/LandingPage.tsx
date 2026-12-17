import {
  ArrowRight,
  CompassTool,
  DownloadSimple,
  Eraser,
  Feather,
  FilePdf,
  FolderSimple,
  GithubLogo,
  MathOperations,
  Moon,
  PenNib,
  ShieldCheck,
} from '@phosphor-icons/react';

function getRepoLinks() {
  const defaultRepo = 'https://github.com/melowmolly/inkfolio';
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    const owner = window.location.hostname.split('.')[0];
    const seg = window.location.pathname.split('/').filter(Boolean)[0] || 'inkfolio';
    const repoUrl = `https://github.com/${owner}/${seg}`;
    return {
      repoUrl,
      releasesUrl: `${repoUrl}/releases/latest`,
    };
  }
  return {
    repoUrl: defaultRepo,
    releasesUrl: `${defaultRepo}/releases/latest`,
  };
}

export function LandingPage() {
  const base = import.meta.env.BASE_URL;
  const appUrl = `${base}app/`;
  const { repoUrl, releasesUrl } = getRepoLinks();

  return (
    <div className="min-h-[100dvh] bg-zinc-50 text-zinc-900">
      {/* Navigation */}
      <header className="sticky top-0 z-30 h-16 border-b border-zinc-200/80 bg-zinc-50/90 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <a href={base} className="flex items-center gap-2.5 text-zinc-900">
            <img src={`${base}icon.svg`} alt="InkFolio" className="h-8 w-8 rounded-lg" />
            <span className="text-base font-bold tracking-tight">InkFolio</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
            <a href="#tinh-nang" className="hover:text-zinc-900 transition-colors">
              Tính năng
            </a>
            <a href="#cu-chi" className="hover:text-zinc-900 transition-colors">
              Cử chỉ thông minh
            </a>
            <a href="#luu-tru" className="hover:text-zinc-900 transition-colors">
              Lưu trữ & Đồng bộ
            </a>
            <a href="#tai-ve" className="hover:text-zinc-900 transition-colors">
              Tải về
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Mã nguồn GitHub"
              className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:text-zinc-900 transition-colors"
            >
              <GithubLogo size={18} />
            </a>
            <a
              href={appUrl}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <span>Mở bản Web</span>
              <ArrowRight size={15} weight="bold" />
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* Hero: Asymmetric Split */}
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-10 pb-16 lg:pt-14 lg:pb-20">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5 space-y-6">
              <h1 className="text-4xl font-bold tracking-tight text-zinc-900 sm:text-5xl leading-[1.1]">
                Viết tay tự nhiên, siêu nhẹ trên mọi trang giấy.
              </h1>

              <p className="max-w-[46ch] text-base leading-relaxed text-zinc-600">
                Ghi chú bằng bút stylus mượt mà như Microsoft Journal, kết hợp nhận diện hình học,
                PDF, Markdown và công thức toán học.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <DownloadSimple size={18} weight="bold" />
                  <span>Tải bản Desktop</span>
                </a>
                <a
                  href={appUrl}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-300 bg-white px-5 text-sm font-semibold text-zinc-900 hover:border-zinc-400 hover:bg-zinc-100/70 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <span>Mở bản Web</span>
                  <ArrowRight size={16} />
                </a>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-[0_20px_50px_-15px_rgba(24,24,27,0.12)]">
                <img
                  src={`${base}images/hero-stylus.png`}
                  alt="Không gian viết tay trên máy tính bảng với bút stylus của InkFolio"
                  className="block w-full h-auto object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Bento Feature Grid (4 cells, asymmetric 7+5 / 5+7) */}
        <section id="tinh-nang" className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t border-zinc-200/80">
          <div className="max-w-2xl space-y-3 mb-10">
            <h2 className="text-3xl font-bold tracking-tight text-zinc-900">
              Gọn nhẹ như sổ giấy, mạnh mẽ cho học tập và công việc
            </h2>
            <p className="text-base text-zinc-600 leading-relaxed">
              Mọi công cụ cần thiết cho ghi chú hằng ngày được gói gọn trong một giao diện yên tĩnh,
              không quảng cáo và không độ trễ.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Cell 1: Dot-grid paper texture */}
            <div
              className="md:col-span-7 rounded-2xl border border-zinc-200 bg-white p-7 flex flex-col justify-between min-h-[240px]"
              style={{
                backgroundImage: 'radial-gradient(rgba(24, 24, 27, 0.14) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            >
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-white">
                <PenNib size={22} />
              </div>
              <div className="mt-8 rounded-xl bg-white/95 p-4 border border-zinc-100">
                <h3 className="text-lg font-semibold text-zinc-900">
                  4 ngòi bút phản hồi lực nhấn và độ nghiêng
                </h3>
                <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
                  Bút bi, bút máy thanh đậm, bút chì nghiêng nét và dạ quang hòa trộn tự nhiên.
                  Hỗ trợ nút tẩy trên đuôi bút và chống tỳ tay khi viết bằng stylus.
                </p>
              </div>
            </div>

            {/* Cell 2: Soft Cobalt tint */}
            <div className="md:col-span-5 rounded-2xl border border-blue-200/80 bg-blue-50/70 p-7 flex flex-col justify-between min-h-[240px]">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Feather size={22} />
              </div>
              <div className="mt-8">
                <h3 className="text-lg font-semibold text-zinc-900">
                  Bộ cài Windows dưới 3 MB
                </h3>
                <p className="mt-1.5 text-sm text-zinc-600 leading-relaxed">
                  Đóng gói bằng Tauri v2 và WebView2 có sẵn trên Windows 10/11. Khởi động tức thì,
                  tiêu tốn ít RAM và chạy mượt ngay cả khi sổ tay dài hàng chục trang.
                </p>
              </div>
            </div>

            {/* Cell 3: Crisp white bordered */}
            <div className="md:col-span-5 rounded-2xl border border-zinc-200 bg-white p-7 flex flex-col justify-between min-h-[260px]">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-100 text-zinc-900">
                <MathOperations size={22} />
              </div>
              <div className="mt-8 space-y-3">
                <h3 className="text-lg font-semibold text-zinc-900">
                  Kết hợp Markdown và công thức KaTeX
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Đặt khung ghi chú gõ phím song song với nét viết tay. Hỗ trợ đầy đủ cú pháp
                  Markdown và biểu thức toán học LaTeX trực quan.
                </p>
              </div>
            </div>

            {/* Cell 4: Real PDF showcase photography */}
            <div className="md:col-span-7 rounded-2xl border border-zinc-200 bg-white overflow-hidden flex flex-col">
              <img
                src={`${base}images/pdf-math-showcase.png`}
                alt="Ghi chú và đánh dấu trực tiếp trên tài liệu PDF bằng InkFolio"
                className="h-56 w-full object-cover"
              />
              <div className="p-6 flex items-start gap-4">
                <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-900">
                  <FilePdf size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-zinc-900">
                    Chú thích PDF và xuất file sắc nét
                  </h3>
                  <p className="mt-1 text-sm text-zinc-600 leading-relaxed">
                    Nhập tài liệu PDF để viết tay và highlight trực tiếp lên từng trang. Xuất ra
                    PDF nhiều trang, ảnh PNG độ phân giải cao hoặc file SVG vector.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Smart Gestures Strip: open typographic columns without card boxes */}
        <section id="cu-chi" className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t border-zinc-200/80">
          <div className="max-w-2xl space-y-3 mb-12">
            <h2 className="text-3xl font-bold tracking-tight text-zinc-900">
              Cử chỉ thông minh giúp viết liền mạch
            </h2>
            <p className="text-base text-zinc-600 leading-relaxed">
              Giảm thao tác đổi công cụ liên tục nhờ nhận diện cử chỉ trực tiếp ngay trên nét vẽ.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
            <div className="space-y-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600">
                <Eraser size={22} />
              </div>
              <h3 className="text-base font-semibold text-zinc-900">
                Gạch xóa tức thì (Scratch-out)
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">
                Quệt qua lại ba nhịp trực tiếp lên nét chữ viết sai để xóa ngay lập tức mà không cần
                chuyển sang công cụ tẩy.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600">
                <CompassTool size={22} />
              </div>
              <h3 className="text-base font-semibold text-zinc-900">
                Giữ tay nắn hình (Hold-to-Shape)
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">
                Vẽ đường thẳng, mũi tên, hình tròn, tam giác hay chữ nhật rồi giữ bút khoảng nửa
                giây để nét tự động nắn thẳng và vuông vắn.
              </p>
            </div>

            <div className="space-y-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600">
                <Moon size={22} />
              </div>
              <h3 className="text-base font-semibold text-zinc-900">
                Dark Mode đảo màu mực thông minh
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">
                Chuyển sang giấy tối dịu mắt vào ban đêm và tự động nâng sáng các nét mực đen để nội
                dung luôn rõ ràng, khi xuất in vẫn giữ nền sáng chuẩn.
              </p>
            </div>
          </div>
        </section>

        {/* Storage & Sync Architecture */}
        <section id="luu-tru" className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t border-zinc-200/80">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 bg-white p-7 space-y-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-900">
                <FolderSimple size={20} />
              </div>
              <h3 className="text-lg font-semibold text-zinc-900">
                Đồng bộ thư mục cho OneDrive và Obsidian
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">
                Chọn bất kỳ thư mục nào trên máy tính. InkFolio tự động lưu đồng thời file dữ liệu
                gốc <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs">.inkfolio.json</code>{' '}
                và ghi chú <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs">.md</code> có
                thẻ YAML frontmatter.
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-7 space-y-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-900">
                <ShieldCheck size={20} />
              </div>
              <h3 className="text-lg font-semibold text-zinc-900">
                Dữ liệu nằm hoàn toàn trên thiết bị của bạn
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">
                Không yêu cầu đăng nhập tài khoản, không đẩy ghi chú lên máy chủ bên thứ ba. Mọi sổ
                tay hoạt động offline qua IndexedDB và sao lưu một chạm.
              </p>
            </div>
          </div>
        </section>

        {/* Download & Web Try CTA */}
        <section id="tai-ve" className="mx-auto max-w-6xl px-4 sm:px-6 py-16 border-t border-zinc-200/80">
          <div className="rounded-2xl bg-zinc-900 px-6 py-12 text-white sm:px-12">
            <div className="max-w-2xl space-y-4">
              <h2 className="text-3xl font-bold tracking-tight">
                Sẵn sàng trải nghiệm InkFolio ngay hôm nay
              </h2>
              <p className="text-base text-zinc-300 leading-relaxed">
                Cài đặt bản ứng dụng siêu nhẹ cho Windows, macOS, Linux và Android (Tauri v2) hoặc
                mở trực tiếp phiên bản Web ngay trên trình duyệt của bạn.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-500 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <DownloadSimple size={18} weight="bold" />
                  <span>Tải bản Desktop</span>
                </a>
                <a
                  href={appUrl}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-5 text-sm font-semibold text-white hover:bg-zinc-700 active:scale-[0.98] transition-all whitespace-nowrap"
                >
                  <span>Mở bản Web</span>
                  <ArrowRight size={16} />
                </a>
                <a
                  href={repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap"
                >
                  <GithubLogo size={18} />
                  <span>Xem mã nguồn</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200/80 bg-zinc-50 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6 text-sm text-zinc-500">
          <div className="flex items-center gap-2 text-zinc-700 font-medium">
            <img src={`${base}icon.svg`} alt="InkFolio" className="h-5 w-5 rounded" />
            <span>InkFolio</span>
          </div>
          <div className="flex items-center gap-6">
            <a href={appUrl} className="hover:text-zinc-900 transition-colors">
              Ứng dụng Web
            </a>
            <a
              href={releasesUrl}
              target="_blank"
              rel="noreferrer"
              className="hover:text-zinc-900 transition-colors"
            >
              GitHub Releases
            </a>
            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              className="hover:text-zinc-900 transition-colors"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
