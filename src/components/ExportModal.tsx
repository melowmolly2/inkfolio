import { useState } from 'react';
import {
  FileCode,
  FileImage,
  FilePdf,
  FloppyDisk,
  Graph,
  PenNib,
  X,
} from '@phosphor-icons/react';
import { exportNotebookToPDF, exportPageToPNG, exportPageToSVG } from '../engine/export';
import { exportNotebookToExcalidraw } from '../engine/formats/excalidraw';
import { exportNotebookToInkML } from '../engine/formats/inkml';
import { exportNotebookToXopp } from '../engine/formats/xournalpp';
import { exportNotebookBackupJSON } from '../storage/localSync';
import { useAppStore } from '../store/useAppStore';

export function ExportModal() {
  const exportOpen = useAppStore((s) => s.exportOpen);
  if (!exportOpen) return null;
  return <ExportModalContent />;
}

function ExportModalContent() {
  const {
    setExportOpen,
    notebooks,
    activeNotebookId,
    activePageId,
    themeId,
    showToast,
  } = useAppStore();

  const [useLightPaper, setUseLightPaper] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId);
  if (!activeNb) return null;

  const activePage =
    activeNb.pages.find((p) => p.id === activePageId) ?? activeNb.pages[0];
  const exportTheme = useLightPaper ? 'light' : themeId;

  const runExport = async (
    kind: 'pdf' | 'png' | 'svg' | 'json' | 'xopp' | 'excalidraw' | 'inkml'
  ) => {
    setBusy(kind);
    try {
      let res: { saved: boolean; path?: string } | null = null;
      let fallbackToast = 'Đã xuất tệp';
      if (kind === 'pdf') {
        res = await exportNotebookToPDF(activeNb, exportTheme);
        fallbackToast = 'Đã xuất toàn bộ sổ tay sang PDF';
      } else if (kind === 'png' && activePage) {
        res = await exportPageToPNG(activePage, `${activeNb.title}-trang`, exportTheme);
        fallbackToast = 'Đã xuất trang hiện tại sang PNG';
      } else if (kind === 'svg' && activePage) {
        res = await exportPageToSVG(activePage, `${activeNb.title}-trang`, exportTheme);
        fallbackToast = 'Đã xuất trang hiện tại sang SVG vector';
      } else if (kind === 'json') {
        res = await exportNotebookBackupJSON(activeNb);
        fallbackToast = 'Đã tải tệp sao lưu .inkfolio.json';
      } else if (kind === 'xopp') {
        res = await exportNotebookToXopp(activeNb);
        fallbackToast = 'Đã xuất sổ tay sang Xournal++ (.xopp)';
      } else if (kind === 'excalidraw') {
        res = await exportNotebookToExcalidraw(activeNb);
        fallbackToast = 'Đã xuất sang Excalidraw (.excalidraw)';
      } else if (kind === 'inkml') {
        res = await exportNotebookToInkML(activeNb);
        fallbackToast = 'Đã xuất sang chuẩn W3C InkML (.inkml)';
      }
      if (!res?.saved) return;
      showToast(res.path ? `Đã lưu tại: ${res.path}` : fallbackToast);
      setExportOpen(false);
    } catch (err) {
      showToast(`Lỗi khi xuất tệp: ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      onClick={() => setExportOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Xuất & Sao lưu
            </h2>
            <p className="text-xs text-zinc-500 truncate max-w-[300px]">{activeNb.title}</p>
          </div>
          <button
            type="button"
            onClick={() => setExportOpen(false)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={16} />
          </button>
        </div>

        <label className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800/60 cursor-pointer">
          <div>
            <div className="font-medium text-zinc-800 dark:text-zinc-200">
              Dùng nền giấy sáng để in ấn
            </div>
            <div className="text-[11px] text-zinc-500">
              Giữ mực tối rõ nét khi in hoặc chia sẻ tài liệu
            </div>
          </div>
          <input
            type="checkbox"
            checked={useLightPaper}
            onChange={(e) => setUseLightPaper(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
        </label>

        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runExport('pdf')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FilePdf size={22} className="text-red-500 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Xuất PDF toàn bộ sổ tay ({activeNb.pages.length} trang)
              </div>
              <div className="text-[11px] text-zinc-500">Độ phân giải cao 2x, giữ đúng tỷ lệ trang</div>
            </div>
            {busy === 'pdf' && <span className="text-[11px] text-blue-600">Đang tạo...</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null || !activePage}
            onClick={() => void runExport('png')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FileImage size={22} className="text-blue-600 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Xuất PNG trang hiện tại
              </div>
              <div className="text-[11px] text-zinc-500">Ảnh sắc nét dùng cho báo cáo / slide</div>
            </div>
            {busy === 'png' && <span className="text-[11px] text-blue-600">Đang tạo...</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null || !activePage}
            onClick={() => void runExport('svg')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FileCode size={22} className="text-emerald-600 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Xuất SVG Vector trang hiện tại
              </div>
              <div className="text-[11px] text-zinc-500">Nét vector vô hạn độ phân giải, mở bằng Figma/Illustrator</div>
            </div>
            {busy === 'svg' && <span className="text-[11px] text-blue-600">Đang tạo...</span>}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runExport('json')}
            className="flex items-center gap-3 rounded-xl border border-zinc-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
          >
            <FloppyDisk size={22} className="text-amber-600 shrink-0" />
            <div className="flex-1">
              <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Tải bản sao lưu (.inkfolio.json)
              </div>
              <div className="text-[11px] text-zinc-500">Chứa toàn bộ nét vẽ, ảnh và trang để đồng bộ / khôi phục</div>
            </div>
            {busy === 'json' && <span className="text-[11px] text-blue-600">Đang lưu...</span>}
          </button>
        </div>

        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Định dạng ứng dụng khác
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('xopp')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <PenNib size={18} className="text-emerald-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                Xournal++
              </span>
              <span className="text-[10px] text-zinc-500">.xopp</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('excalidraw')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <Graph size={18} className="text-purple-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                Excalidraw
              </span>
              <span className="text-[10px] text-zinc-500">.excalidraw</span>
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runExport('inkml')}
              className="flex flex-col items-center gap-1 rounded-xl border border-zinc-200 p-2.5 text-center hover:border-blue-500 hover:bg-blue-50/40 dark:border-zinc-700 dark:hover:bg-zinc-800 transition-colors"
            >
              <FileCode size={18} className="text-amber-600" />
              <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100">
                W3C InkML
              </span>
              <span className="text-[10px] text-zinc-500">.inkml</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
