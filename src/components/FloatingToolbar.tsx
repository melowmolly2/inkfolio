import { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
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
  Plus,
  Ruler,
  SlidersHorizontal,
  Sparkle,
  Stamp,
  TextT,
  X,
} from '@phosphor-icons/react';
import {
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  detectSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import { HIGHLIGHTER_SWATCHES, INK_SWATCHES, adaptInkColor } from '../engine/smartColor';
import type { StampKind } from '../engine/stamps';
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
    penPresets,
    applyPenPreset,
    saveCurrentAsPreset,
    deletePenPreset,
    rulerVisible,
    toggleRuler,
    insertStamp,
    eraserMode,
    setEraserMode,
    palmRejection,
    togglePalmRejection,
    pressureEnabled,
    togglePressureEnabled,
    scratchOutEnabled,
    toggleScratchOut,
    instantLassoEnabled,
    toggleInstantLasso,
    holdToShapeEnabled,
    toggleHoldToShape,
    stylusDetected,
    darkMode,
    activePageId,
    activePageTemplate,
    activePageLineSpacing,
    setPageTemplate,
    setPageLineSpacing,
    addImageFromFile,
    appendPdfToCurrentNotebook,
  } = useAppStore(
    useShallow((s) => {
      const nb = s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
      const page = nb?.pages.find((p) => p.id === s.activePageId) ?? nb?.pages[0] ?? null;
      return {
        activeTool: s.activeTool,
        setActiveTool: s.setActiveTool,
        toolConfigs: s.toolConfigs,
        updateToolConfig: s.updateToolConfig,
        penPresets: s.penPresets,
        applyPenPreset: s.applyPenPreset,
        saveCurrentAsPreset: s.saveCurrentAsPreset,
        deletePenPreset: s.deletePenPreset,
        rulerVisible: s.ruler.visible,
        toggleRuler: s.toggleRuler,
        insertStamp: s.insertStamp,
        eraserMode: s.eraserMode,
        setEraserMode: s.setEraserMode,
        palmRejection: s.palmRejection,
        togglePalmRejection: s.togglePalmRejection,
        pressureEnabled: s.pressureEnabled,
        togglePressureEnabled: s.togglePressureEnabled,
        scratchOutEnabled: s.scratchOutEnabled,
        toggleScratchOut: s.toggleScratchOut,
        instantLassoEnabled: s.instantLassoEnabled,
        toggleInstantLasso: s.toggleInstantLasso,
        holdToShapeEnabled: s.holdToShapeEnabled,
        toggleHoldToShape: s.toggleHoldToShape,
        stylusDetected: s.stylusDetected,
        darkMode: s.darkMode,
        activePageId: page?.id ?? null,
        activePageTemplate: page?.template ?? null,
        activePageLineSpacing: page?.lineSpacing ?? 32,
        setPageTemplate: s.setPageTemplate,
        setPageLineSpacing: s.setPageLineSpacing,
        addImageFromFile: s.addImageFromFile,
        appendPdfToCurrentNotebook: s.appendPdfToCurrentNotebook,
      };
    })
  );

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stampsOpen, setStampsOpen] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const hasActivePage = activePageId !== null && activePageTemplate !== null;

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
    { id: 'text', label: 'Văn bản / Toán / Code', shortcut: 'T', icon: <TextT size={17} /> },
    { id: 'laser', label: 'Bút Laser trình chiếu', shortcut: 'K', icon: <Sparkle size={17} /> },
    { id: 'pan', label: 'Kéo trang', shortcut: 'Space', icon: <Hand size={17} /> },
  ];

  const stampOptions: { id: StampKind; label: string }[] = [
    { id: 'oxy', label: 'Hệ trục Oxy' },
    { id: 'numberline', label: 'Trục số' },
    { id: 'oxyz', label: 'Không gian Oxyz' },
    { id: 'unit-circle', label: 'Đường tròn lượng giác' },
    { id: 'parabola', label: 'Đồ thị Parabol y = x²' },
    { id: 'sine-wave', label: 'Sóng lượng giác sin(x)' },
    { id: 'matrix-3x3', label: 'Ma trận 3×3' },
    { id: 'binary-tree', label: 'Cây nhị phân (Tree)' },
    { id: 'flowchart', label: 'Lưu đồ thuật toán' },
  ];

  return (
    <div
      style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      className="pointer-events-none fixed left-1/2 z-30 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[96vw]"
    >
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
                  Khoanh tròn để chọn (Instant Lasso)
                </div>
                <div className="text-[11px] text-zinc-500">
                  Vẽ vòng kín quanh nét cũ để chọn ngay không cần đổi bút
                </div>
              </div>
              <input
                type="checkbox"
                checked={instantLassoEnabled}
                onChange={toggleInstantLasso}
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

          {hasActivePage && activePageId && activePageTemplate && (
            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
              <div className="font-medium text-zinc-700 dark:text-zinc-300">
                Mẫu giấy trang hiện tại
              </div>
              <div className="grid grid-cols-3 gap-1">
                {PAPER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setPageTemplate(activePageId, tpl.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                      activePageTemplate === tpl.id
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              {activePageTemplate !== 'blank' && (
                <div className="pt-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Kích thước dòng / ô
                  </span>
                  <div className="flex items-center gap-1">
                    {SPACING_PRESET_LABELS.map((preset) => {
                      const active =
                        detectSpacingPreset(activePageTemplate, activePageLineSpacing) ===
                        preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            setPageLineSpacing(
                              activePageId,
                              getSpacingForTemplate(activePageTemplate, preset.id)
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
            <div>Phím tắt: `P` Bút · `H` Dạ quang · `E` Tẩy · `L` Khoanh · `T` Chữ · `K` Laser · `R` Thước · `F11` Toàn màn hình</div>
            <div>`Ctrl+Z/Y` Hoàn tác · `Ctrl+K` Tìm · `Ctrl+G` Tổng quan trang · `Space+Kéo` Di chuyển</div>
          </div>
        </div>
      )}

      {/* Stamps Popover */}
      {stampsOpen && activePageId && (
        <div className="pointer-events-auto w-60 rounded-2xl border border-zinc-200/90 bg-white/95 p-2.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 text-xs space-y-1">
          <div className="px-2 py-1 text-[11px] font-semibold text-zinc-500">
            Chèn mẫu trục &amp; hình học nhanh
          </div>
          {stampOptions.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                insertStamp(activePageId, st.id);
                setStampsOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left font-medium text-zinc-700 hover:bg-blue-50 hover:text-blue-700 dark:text-zinc-200 dark:hover:bg-blue-950/50 dark:hover:text-blue-300"
            >
              <span>{st.label}</span>
              <Plus size={13} />
            </button>
          ))}
        </div>
      )}

      {/* Quick 1-tap Pen Presets Strip */}
      <div className="pointer-events-auto flex max-w-[96vw] overflow-x-auto items-center gap-1 rounded-full border border-zinc-200/85 bg-white/85 px-2.5 py-1 shadow-md backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/85">
        {penPresets.map((preset) => {
          const isMatched =
            activeTool === preset.tool &&
            toolConfigs[preset.tool].color.toLowerCase() === preset.color.toLowerCase() &&
            Math.abs(toolConfigs[preset.tool].size - preset.size) < 0.6;
          return (
            <div key={preset.id} className="group/preset relative flex items-center">
              <button
                type="button"
                onClick={() => applyPenPreset(preset.id)}
                title={`${preset.name} (${preset.size}px)`}
                className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-all ${
                  isMatched
                    ? 'bg-blue-600/15 text-blue-700 ring-1 ring-blue-500/60 dark:text-blue-300'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full border border-black/15 shrink-0"
                  style={{
                    backgroundColor:
                      preset.tool === 'highlighter'
                        ? preset.color
                        : adaptInkColor(preset.color, darkMode),
                  }}
                />
                <span className="max-w-[68px] truncate hidden md:inline">{preset.name}</span>
              </button>
              {penPresets.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deletePenPreset(preset.id);
                  }}
                  title="Xóa mẫu bút"
                  className="hidden group-hover/preset:flex -ml-1 mr-0.5 h-3.5 w-3.5 items-center justify-center rounded-full bg-zinc-200 text-zinc-700 hover:bg-red-500 hover:text-white dark:bg-zinc-700 dark:text-zinc-200"
                >
                  <X size={8} />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => saveCurrentAsPreset()}
          title="Lưu màu & cỡ nét đang chọn thành mẫu nhanh"
          className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-zinc-400 text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-600"
        >
          <Plus size={11} />
        </button>
      </div>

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
            <button
              type="button"
              onClick={() => setEraserMode('highlighter')}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                eraserMode === 'highlighter'
                  ? 'bg-blue-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              Chỉ dạ quang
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

        {/* Ruler / Stamps / Insert Image / PDF / Settings */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={toggleRuler}
            title="Thước kẻ thẳng (R)"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              rulerVisible
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Ruler size={17} />
          </button>
          <button
            type="button"
            disabled={!hasActivePage}
            onClick={() => {
              setSettingsOpen(false);
              setStampsOpen((v) => !v);
            }}
            title="Chèn hệ trục & hình học nhanh"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors disabled:opacity-40 ${
              stampsOpen
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <Stamp size={17} />
          </button>
          <button
            type="button"
            disabled={!hasActivePage}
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
            onClick={() => {
              setStampsOpen(false);
              setSettingsOpen((v) => !v);
            }}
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
            if (file && activePageId) void addImageFromFile(activePageId, file);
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
