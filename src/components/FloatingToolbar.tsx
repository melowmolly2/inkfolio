import { useRef, useState } from 'react';
import {
  Eraser,
  FilePdf,
  Hand,
  Highlighter,
  Image as ImageIcon,
  Lasso,
  Pen,
  PenNib,
  PencilSimple,
  SlidersHorizontal,
  TextT,
} from '@phosphor-icons/react';
import {
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  detectSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import { HIGHLIGHTER_SWATCHES, INK_SWATCHES, adaptInkColor } from '../engine/smartColor';
import { useAppStore } from '../store/useAppStore';
import type { ActiveTool, PenTool } from '../types/note';

const PEN_TOOLS: PenTool[] = ['ballpoint', 'fountain', 'pencil', 'highlighter'];

function isPenTool(tool: ActiveTool): tool is PenTool {
  return PEN_TOOLS.includes(tool as PenTool);
}

export function FloatingToolbar() {
  const {
    activeTool,
    setActiveTool,
    toolConfigs,
    updateToolConfig,
    eraserMode,
    setEraserMode,
    palmRejection,
    togglePalmRejection,
    pressureEnabled,
    togglePressureEnabled,
    scratchOutEnabled,
    toggleScratchOut,
    holdToShapeEnabled,
    toggleHoldToShape,
    stylusDetected,
    darkMode,
    notebooks,
    activeNotebookId,
    activePageId,
    setPageTemplate,
    setPageLineSpacing,
    addImageFromFile,
    appendPdfToCurrentNotebook,
  } = useAppStore();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;
  const activePage =
    activeNb?.pages.find((p) => p.id === activePageId) ?? activeNb?.pages[0] ?? null;

  const currentPen: PenTool = isPenTool(activeTool) ? activeTool : 'ballpoint';
  const config = toolConfigs[currentPen];
  const swatches = currentPen === 'highlighter' ? HIGHLIGHTER_SWATCHES : INK_SWATCHES;
  const quickSizes = currentPen === 'highlighter' ? [7, 11, 16] : [2, 3.5, 6];

  const toolItems: { id: ActiveTool; label: string; shortcut: string; icon: React.ReactNode }[] = [
    { id: 'ballpoint', label: 'Bút bi', shortcut: 'P', icon: <Pen size={17} /> },
    { id: 'fountain', label: 'Bút máy', shortcut: '', icon: <PenNib size={17} /> },
    { id: 'pencil', label: 'Bút chì', shortcut: '', icon: <PencilSimple size={17} /> },
    { id: 'highlighter', label: 'Dạ quang', shortcut: 'H', icon: <Highlighter size={17} /> },
    { id: 'eraser', label: 'Tẩy', shortcut: 'E', icon: <Eraser size={17} /> },
    { id: 'lasso', label: 'Khoanh chọn', shortcut: 'L', icon: <Lasso size={17} /> },
    { id: 'text', label: 'Văn bản / Toán', shortcut: 'T', icon: <TextT size={17} /> },
    { id: 'pan', label: 'Kéo trang', shortcut: 'Space', icon: <Hand size={17} /> },
  ];

  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-30 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[96vw]">
      {/* Settings Popover */}
      {settingsOpen && (
        <div className="pointer-events-auto w-80 rounded-2xl border border-zinc-200/90 bg-white/95 p-3.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 text-xs space-y-3">
          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
            Cử chỉ thông minh & Giấy
          </div>

          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  Cảm ứng lực nhấn bút
                </div>
                <div className="text-[11px] text-zinc-500">
                  Bật để thanh đậm theo lực ấn, tắt để nét đều mượt
                </div>
              </div>
              <input
                type="checkbox"
                checked={pressureEnabled}
                onChange={togglePressureEnabled}
                className="h-4 w-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  Chống tỳ tay (Palm Rejection)
                </div>
                <div className="text-[11px] text-zinc-500">Bút vẽ, ngón tay dùng để cuộn trang</div>
              </div>
              <input
                type="checkbox"
                checked={palmRejection}
                onChange={togglePalmRejection}
                className="h-4 w-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  Gạch xóa (Scratch-out)
                </div>
                <div className="text-[11px] text-zinc-500">Quệt qua lại lên nét chữ để xóa nhanh</div>
              </div>
              <input
                type="checkbox"
                checked={scratchOutEnabled}
                onChange={toggleScratchOut}
                className="h-4 w-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  Giữ tay nắn hình học
                </div>
                <div className="text-[11px] text-zinc-500">Đường thẳng, mũi tên, tròn, vuông, tam giác</div>
              </div>
              <input
                type="checkbox"
                checked={holdToShapeEnabled}
                onChange={toggleHoldToShape}
                className="h-4 w-4 accent-blue-600"
              />
            </label>
          </div>

          {activePage && (
            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
              <div className="font-medium text-zinc-700 dark:text-zinc-300">
                Mẫu giấy trang hiện tại
              </div>
              <div className="grid grid-cols-3 gap-1">
                {PAPER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setPageTemplate(activePage.id, tpl.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                      activePage.template === tpl.id
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              {activePage.template !== 'blank' && (
                <div className="pt-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Kích thước dòng / ô
                  </span>
                  <div className="flex items-center gap-1">
                    {SPACING_PRESET_LABELS.map((preset) => {
                      const active =
                        detectSpacingPreset(activePage.template, activePage.lineSpacing) ===
                        preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            setPageLineSpacing(
                              activePage.id,
                              getSpacingForTemplate(activePage.template, preset.id)
                            )
                          }
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500 space-y-1">
            <div className="font-medium text-zinc-700 dark:text-zinc-300">
              {stylusDetected
                ? 'Bút Stylus: Đã nhận diện tín hiệu bút'
                : 'Bút Stylus: Chạm bút lên giấy để nhận diện'}
            </div>
            <div>Phím tắt: `P` Bút · `H` Dạ quang · `E` Tẩy · `L` Khoanh · `T` Chữ · `F11` Toàn màn hình</div>
            <div>`Ctrl+Z/Y` Hoàn tác · `Ctrl+K` Tìm · `Space+Kéo` Di chuyển trang</div>
          </div>
        </div>
      )}

      {/* Main Dock */}
      <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-zinc-200/90 bg-white/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/90">
        {/* Tools */}
        <div className="flex items-center gap-0.5">
          {toolItems.map((item) => {
            const active = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTool(item.id)}
                title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-all active:scale-95 ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white'
                }`}
              >
                {item.icon}
              </button>
            );
          })}
        </div>

        <div className="h-6 w-px bg-zinc-200 dark:bg-zinc-700 mx-1" />

        {/* Contextual Eraser mode OR Pen Colors & Sizes */}
        {activeTool === 'eraser' ? (
          <div className="flex items-center gap-1 px-1">
            <button
              type="button"
              onClick={() => setEraserMode('stroke')}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                eraserMode === 'stroke'
                  ? 'bg-blue-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              Xóa cả nét
            </button>
            <button
              type="button"
              onClick={() => setEraserMode('partial')}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                eraserMode === 'partial'
                  ? 'bg-blue-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              Vùng nhỏ
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-1">
            {/* Color swatches */}
            <div className="flex items-center gap-1">
              {swatches.map((sw) => {
                const selected = config.color.toLowerCase() === sw.hex.toLowerCase();
                const displayHex =
                  currentPen === 'highlighter' ? sw.hex : adaptInkColor(sw.hex, darkMode);
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    title={sw.name}
                    onClick={() => {
                      updateToolConfig(currentPen, { color: sw.hex });
                      if (!isPenTool(activeTool)) setActiveTool(currentPen);
                    }}
                    className={`h-5 w-5 rounded-full border transition-transform ${
                      selected
                        ? 'scale-115 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-white'
                        : 'border-zinc-300 dark:border-zinc-600 hover:scale-110'
                    }`}
                    style={{ backgroundColor: displayHex }}
                  />
                );
              })}

              <label
                title="Chọn màu tùy chỉnh"
                className="relative flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-dashed border-zinc-400 text-[10px] font-bold text-zinc-500 hover:border-blue-500 overflow-hidden"
              >
                <span>+</span>
                <input
                  type="color"
                  value={config.color}
                  onChange={(e) => updateToolConfig(currentPen, { color: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
            </div>

            <div className="h-5 w-px bg-zinc-200 dark:bg-zinc-700" />

            {/* Stroke Widths */}
            <div className="flex items-center gap-1">
              {quickSizes.map((sz) => {
                const selected = Math.abs(config.size - sz) < 0.8;
                const dotPx = Math.max(4, Math.min(13, sz * 1.3));
                return (
                  <button
                    key={sz}
                    type="button"
                    title={`Cỡ nét ${sz}px`}
                    onClick={() => updateToolConfig(currentPen, { size: sz })}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                      selected
                        ? 'bg-blue-50 dark:bg-blue-950/60 ring-1 ring-blue-500'
                        : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span
                      className="rounded-full bg-zinc-800 dark:bg-zinc-200"
                      style={{ width: dotPx, height: dotPx }}
                    />
                  </button>
                );
              })}
              <input
                type="range"
                min={currentPen === 'highlighter' ? 6 : 1.5}
                max={currentPen === 'highlighter' ? 24 : 14}
                step={0.5}
                value={config.size}
                onChange={(e) => updateToolConfig(currentPen, { size: parseFloat(e.target.value) })}
                title={`Độ dày: ${config.size}px`}
                className="hidden sm:block w-16 accent-blue-600 cursor-pointer"
              />
            </div>
          </div>
        )}

        <div className="h-6 w-px bg-zinc-200 dark:bg-zinc-700 mx-0.5" />

        {/* Insert Image / PDF / Settings */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!activePage}
            onClick={() => imageInputRef.current?.click()}
            title="Chèn hình ảnh vào trang"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ImageIcon size={17} />
          </button>
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            title="Chèn PDF vào sổ tay hiện tại"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <FilePdf size={17} />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="Cài đặt cử chỉ & Mẫu giấy"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              settingsOpen
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <SlidersHorizontal size={17} />
          </button>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && activePage) void addImageFromFile(activePage.id, file);
            e.target.value = '';
          }}
        />
        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void appendPdfToCurrentNotebook(file);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
