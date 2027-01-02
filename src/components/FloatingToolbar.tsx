import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  ArrowUpRight,
  ArrowsLeftRight,
  CaretDown,
  CaretUp,
  Circle,
  Crop,
  Diamond,
  Eraser,
  EyeSlash,
  FilePdf,
  Hand,
  Highlighter,
  Image as ImageIcon,
  Lasso,
  LineSegment,
  MagnifyingGlassPlus,
  PaintBucket,
  Pen,
  PenNib,
  PencilSimple,
  Plus,
  Rectangle,
  Ruler,
  Shapes,
  SlidersHorizontal,
  Sparkle,
  Stamp,
  Star,
  TextT,
  Triangle,
  X,
} from '@phosphor-icons/react';
import {
  LINE_SPACING_STEP,
  MAX_LINE_SPACING,
  MIN_LINE_SPACING,
  PAPER_TEMPLATES,
  SPACING_PRESET_LABELS,
  clampLineSpacing,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../engine/paperRenderer';
import { adaptInkColor, getHighlighterSwatches, getInkSwatches } from '../engine/smartColor';
import { buildCustomStampSvgPaths, type StampKind } from '../engine/stamps';
import { useT, type TranslationKey } from '../i18n';
import { useAppStore } from '../store/useAppStore';
import type { ActiveTool, PenPreset, PenTool, ShapePresetKind } from '../types/note';
import { ColorPickerPopover } from './ColorPickerPopover';
import { findViewportCenterPageAnchor } from './canvas/crossPageDrop';

const BUILTIN_PRESET_KEYS: Record<string, 'preset.black' | 'preset.blue' | 'preset.red' | 'preset.hl'> = {
  'preset-black': 'preset.black',
  'preset-blue': 'preset.blue',
  'preset-red': 'preset.red',
  'preset-hl': 'preset.hl',
};

function resolvePresetLabel(preset: PenPreset, t: ReturnType<typeof useT>['t']): string {
  const key = BUILTIN_PRESET_KEYS[preset.id];
  return key ? t(key) : preset.name;
}

const PEN_TOOLS: PenTool[] = ['ballpoint', 'fountain', 'pencil', 'highlighter'];

function isPenTool(tool: ActiveTool): tool is PenTool {
  return PEN_TOOLS.includes(tool as PenTool);
}

const TOOLBAR_COLLAPSED_KEY = 'inkfolio-toolbar-collapsed';

function readInitialCollapsed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TOOLBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function FloatingToolbar() {
  const { t } = useT();
  const {
    activeTool,
    lastPenTool,
    shapePreset,
    setShapePreset,
    shapeDashed,
    toggleShapeDashed,
    shapeFilled,
    toggleShapeFilled,
    zenMode,
    setActiveTool,
    toolConfigs,
    updateToolConfig,
    penPresets,
    applyPenPreset,
    saveCurrentAsPreset,
    deletePenPreset,
    rulerVisible,
    toggleRuler,
    zoomBoxVisible,
    toggleZoomBox,
    insertStamp,
    customStamps,
    insertCustomStamp,
    deleteCustomStamp,
    eraserMode,
    setEraserMode,
    eraserSize,
    setEraserSize,
    tapeColor,
    setTapeColor,
    setAllTapesRevealed,
    palmRejection,
    togglePalmRejection,
    pressureEnabled,
    togglePressureEnabled,
    scratchOutEnabled,
    scratchOutSensitivity,
    toggleScratchOut,
    setScratchOutSensitivity,
    instantLassoEnabled,
    toggleInstantLasso,
    holdToShapeEnabled,
    toggleHoldToShape,
    stylusDetected,
    darkMode,
    colorblindSafePalette,
    activePageId,
    activePageTemplate,
    activePageCustomTemplateAssetId,
    activePageLineSpacing,
    customPaperTemplates,
    addCustomPaperTemplate,
    deleteCustomPaperTemplate,
    applyCustomPaperTemplate,
    setActivePage,
    setPageTemplate,
    setPageLineSpacing,
    snapshotHistory,
    addImageFromFile,
    appendPdfToCurrentNotebook,
    showToast,
  } = useAppStore(
    useShallow((s) => {
      const nb = s.notebooks.find((n) => n.id === s.activeNotebookId) ?? null;
      const page = nb?.pages.find((p) => p.id === s.activePageId) ?? nb?.pages[0] ?? null;
      return {
        activeTool: s.activeTool,
        lastPenTool: s.lastPenTool,
        shapePreset: s.shapePreset,
        setShapePreset: s.setShapePreset,
        shapeDashed: s.shapeDashed,
        toggleShapeDashed: s.toggleShapeDashed,
        shapeFilled: s.shapeFilled,
        toggleShapeFilled: s.toggleShapeFilled,
        zenMode: s.zenMode,
        setActiveTool: s.setActiveTool,
        toolConfigs: s.toolConfigs,
        updateToolConfig: s.updateToolConfig,
        penPresets: s.penPresets,
        applyPenPreset: s.applyPenPreset,
        saveCurrentAsPreset: s.saveCurrentAsPreset,
        deletePenPreset: s.deletePenPreset,
        rulerVisible: s.ruler.visible,
        toggleRuler: s.toggleRuler,
        zoomBoxVisible: s.zoomBox.visible,
        toggleZoomBox: s.toggleZoomBox,
        insertStamp: s.insertStamp,
        customStamps: s.customStamps,
        insertCustomStamp: s.insertCustomStamp,
        deleteCustomStamp: s.deleteCustomStamp,
        eraserMode: s.eraserMode,
        setEraserMode: s.setEraserMode,
        eraserSize: s.eraserSize,
        setEraserSize: s.setEraserSize,
        tapeColor: s.tapeColor,
        setTapeColor: s.setTapeColor,
        setAllTapesRevealed: s.setAllTapesRevealed,
        palmRejection: s.palmRejection,
        togglePalmRejection: s.togglePalmRejection,
        pressureEnabled: s.pressureEnabled,
        togglePressureEnabled: s.togglePressureEnabled,
        scratchOutEnabled: s.scratchOutEnabled,
        scratchOutSensitivity: s.scratchOutSensitivity,
        toggleScratchOut: s.toggleScratchOut,
        setScratchOutSensitivity: s.setScratchOutSensitivity,
        instantLassoEnabled: s.instantLassoEnabled,
        toggleInstantLasso: s.toggleInstantLasso,
        holdToShapeEnabled: s.holdToShapeEnabled,
        toggleHoldToShape: s.toggleHoldToShape,
        stylusDetected: s.stylusDetected,
        darkMode: s.darkMode,
        colorblindSafePalette: s.colorblindSafePalette,
        activePageId: page?.id ?? null,
        activePageTemplate: page?.template ?? null,
        activePageCustomTemplateAssetId: page?.customTemplateAssetId ?? null,
        activePageLineSpacing: page?.lineSpacing ?? 32,
        customPaperTemplates: s.customPaperTemplates,
        addCustomPaperTemplate: s.addCustomPaperTemplate,
        deleteCustomPaperTemplate: s.deleteCustomPaperTemplate,
        applyCustomPaperTemplate: s.applyCustomPaperTemplate,
        setActivePage: s.setActivePage,
        setPageTemplate: s.setPageTemplate,
        setPageLineSpacing: s.setPageLineSpacing,
        snapshotHistory: s.snapshotHistory,
        addImageFromFile: s.addImageFromFile,
        appendPdfToCurrentNotebook: s.appendPdfToCurrentNotebook,
        showToast: s.showToast,
      };
    })
  );

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stampsOpen, setStampsOpen] = useState(false);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const [zenExpanded, setZenExpanded] = useState(false);
  const [prevZenMode, setPrevZenMode] = useState(zenMode);
  if (zenMode !== prevZenMode) {
    setPrevZenMode(zenMode);
    setZenExpanded(false);
    setSettingsOpen(false);
    setStampsOpen(false);
    setColorPickerOpen(false);
  }
  const isCollapsed = zenMode ? !zenExpanded : collapsed;
  const dockContainerRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const customTemplateInputRef = useRef<HTMLInputElement>(null);
  const sliderSnapshotTakenRef = useRef(false);

  const anyPopoverOpen = settingsOpen || stampsOpen || colorPickerOpen;
  useEffect(() => {
    if (!anyPopoverOpen) return;
    const closeAll = () => {
      setSettingsOpen(false);
      setStampsOpen(false);
      setColorPickerOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const container = dockContainerRef.current;
      if (!container) return;
      if (e.target instanceof Node && container.contains(e.target)) return;
      closeAll();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeAll();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anyPopoverOpen]);

  const persistCollapsed = (next: boolean) => {
    try {
      if (typeof localStorage !== 'undefined') {
        if (next) localStorage.setItem(TOOLBAR_COLLAPSED_KEY, '1');
        else localStorage.removeItem(TOOLBAR_COLLAPSED_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
  };

  const toggleCollapsed = () => {
    if (zenMode) {
      setZenExpanded((prev) => {
        const next = !prev;
        if (!next) {
          setSettingsOpen(false);
          setStampsOpen(false);
          setColorPickerOpen(false);
        }
        return next;
      });
      return;
    }
    setCollapsed((prev) => {
      const next = !prev;
      if (next) {
        setSettingsOpen(false);
        setStampsOpen(false);
        setColorPickerOpen(false);
      }
      persistCollapsed(next);
      return next;
    });
  };

  const toggleCollapsedRef = useRef(toggleCollapsed);
  useEffect(() => {
    toggleCollapsedRef.current = toggleCollapsed;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== 't') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      toggleCollapsedRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const hasActivePage = activePageId !== null && activePageTemplate !== null;

  const currentPen: PenTool = isPenTool(activeTool)
    ? activeTool
    : activeTool === 'shape'
      ? lastPenTool
      : 'ballpoint';
  const config = toolConfigs[currentPen];
  const swatches =
    currentPen === 'highlighter'
      ? getHighlighterSwatches(colorblindSafePalette)
      : getInkSwatches(colorblindSafePalette);
  const quickSizes = currentPen === 'highlighter' ? [7, 11, 16] : [2, 3.5, 6];

  const toolItems: { id: ActiveTool; label: string; shortcut: string; icon: React.ReactNode }[] = [
    { id: 'ballpoint', label: t('tool.ballpoint'), shortcut: 'P', icon: <Pen size={17} /> },
    { id: 'fountain', label: t('tool.fountain'), shortcut: 'F', icon: <PenNib size={17} /> },
    { id: 'pencil', label: t('tool.pencil'), shortcut: 'C', icon: <PencilSimple size={17} /> },
    { id: 'highlighter', label: t('tool.highlighter'), shortcut: 'H', icon: <Highlighter size={17} /> },
    { id: 'eraser', label: t('tool.eraser'), shortcut: 'E', icon: <Eraser size={17} /> },
    { id: 'lasso', label: t('tool.lasso'), shortcut: 'L', icon: <Lasso size={17} /> },
    { id: 'snip', label: t('tool.snip'), shortcut: 'S', icon: <Crop size={17} /> },
    { id: 'text', label: t('tool.text'), shortcut: 'T', icon: <TextT size={17} /> },
    { id: 'tape', label: t('tool.tape'), shortcut: 'M', icon: <EyeSlash size={17} /> },
    { id: 'shape', label: t('tool.shape'), shortcut: 'G', icon: <Shapes size={17} /> },
    { id: 'laser', label: t('tool.laser'), shortcut: 'K', icon: <Sparkle size={17} /> },
    { id: 'pan', label: t('tool.pan'), shortcut: 'Space', icon: <Hand size={17} /> },
  ];

  const stampOptions: { id: StampKind; label: string }[] = [
    { id: 'oxy', label: t('stamp.oxy') },
    { id: 'numberline', label: t('stamp.numberline') },
    { id: 'oxyz', label: t('stamp.oxyz') },
    { id: 'unit-circle', label: t('stamp.unit-circle') },
    { id: 'parabola', label: t('stamp.parabola') },
    { id: 'sine-wave', label: t('stamp.sine-wave') },
    { id: 'matrix-3x3', label: t('stamp.matrix-3x3') },
    { id: 'binary-tree', label: t('stamp.binary-tree') },
    { id: 'flowchart', label: t('stamp.flowchart') },
  ];

  const shapeOptions: { id: ShapePresetKind; label: string; icon: React.ReactNode }[] = [
    { id: 'line', label: t('shape.line'), icon: <LineSegment size={15} /> },
    { id: 'arrow', label: t('shape.arrow'), icon: <ArrowUpRight size={15} /> },
    { id: 'doubleArrow', label: t('shape.doubleArrow'), icon: <ArrowsLeftRight size={15} /> },
    { id: 'rectangle', label: t('shape.rectangle'), icon: <Rectangle size={15} /> },
    {
      id: 'roundedRect',
      label: t('shape.roundedRect'),
      icon: (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="2" y="3" width="12" height="10" rx="3" />
        </svg>
      ),
    },
    { id: 'circle', label: t('shape.circle'), icon: <Circle size={15} /> },
    {
      id: 'ellipse',
      label: t('shape.ellipse'),
      icon: (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <ellipse cx="8" cy="8" rx="6.5" ry="4.2" />
        </svg>
      ),
    },
    { id: 'triangle', label: t('shape.triangle'), icon: <Triangle size={15} /> },
    {
      id: 'rightTriangle',
      label: t('shape.rightTriangle'),
      icon: (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
          <polygon points="3,2.5 13.5,13 3,13" />
        </svg>
      ),
    },
    { id: 'diamond', label: t('shape.diamond'), icon: <Diamond size={15} /> },
    { id: 'star', label: t('shape.star'), icon: <Star size={15} /> },
  ];

  if (isCollapsed) {
    const activeToolMeta = toolItems.find((item) => item.id === activeTool);
    return (
      <div
        style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        className="pointer-events-none fixed left-1/2 z-30 -translate-x-1/2"
      >
        <button
          type="button"
          data-testid="toolbar-expand-btn"
          onClick={toggleCollapsed}
          title={t('toolbar.showToolbar')}
          aria-label={t('toolbar.showToolbar')}
          className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-zinc-200/90 bg-white/92 px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-lg backdrop-blur-md transition-all hover:bg-white hover:text-zinc-950 active:scale-95 dark:border-zinc-700/80 dark:bg-zinc-900/92 dark:text-zinc-200 dark:hover:bg-zinc-900 dark:hover:text-white"
        >
          {isPenTool(activeTool) ? (
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/15 dark:ring-white/25"
              style={{ backgroundColor: adaptInkColor(config.color, darkMode) }}
            />
          ) : (
            <span className="flex items-center text-zinc-500 dark:text-zinc-400">
              {activeToolMeta?.icon}
            </span>
          )}
          <CaretUp size={14} weight="bold" />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={dockContainerRef}
      style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      className="pointer-events-none fixed left-1/2 z-30 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[96vw]"
    >
      {/* Settings Popover */}
      {settingsOpen && (
        <div className="pointer-events-auto w-80 max-w-[92vw] max-h-[calc(100dvh-10rem)] overflow-y-auto rounded-2xl border border-zinc-200/90 bg-white/95 p-3.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 text-xs space-y-3">
          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
            {t('toolbar.settingsHeader')}
          </div>

          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  {t('toolbar.pressure')}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {t('toolbar.pressureDesc')}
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
                  {t('toolbar.palmRejection')}
                </div>
                <div className="text-[11px] text-zinc-500">{t('toolbar.palmRejectionDesc')}</div>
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
                  {t('toolbar.scratchOut')}
                </div>
                <div className="text-[11px] text-zinc-500">{t('toolbar.scratchOutDesc')}</div>
              </div>
              <input
                type="checkbox"
                checked={scratchOutEnabled}
                onChange={toggleScratchOut}
                className="h-4 w-4 accent-blue-600"
              />
            </label>

            {scratchOutEnabled && (
              <div className="flex items-center justify-between gap-2 pl-2 border-l-2 border-zinc-200 dark:border-zinc-700">
                <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                  {t('toolbar.scratchOutSensitivity')}
                </span>
                <div
                  role="group"
                  aria-label={t('toolbar.scratchOutSensitivity')}
                  className="inline-flex rounded-md border border-zinc-200 bg-zinc-100 p-0.5 dark:border-zinc-700 dark:bg-zinc-800"
                >
                  {(['strict', 'balanced', 'sensitive'] as const).map((level) => {
                    const active = scratchOutSensitivity === level;
                    const labelKey =
                      level === 'strict'
                        ? 'toolbar.scratchOutStrict'
                        : level === 'balanced'
                          ? 'toolbar.scratchOutBalanced'
                          : 'toolbar.scratchOutSensitive';
                    return (
                      <button
                        key={level}
                        type="button"
                        data-testid={`scratchout-sensitivity-${level}`}
                        aria-pressed={active}
                        onClick={() => setScratchOutSensitivity(level)}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                          active
                            ? 'bg-white text-blue-600 shadow-xs dark:bg-zinc-700 dark:text-blue-400'
                            : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                        }`}
                      >
                        {t(labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  {t('toolbar.instantLasso')}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {t('toolbar.instantLassoDesc')}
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
                  {t('toolbar.holdToShape')}
                </div>
                <div className="text-[11px] text-zinc-500">{t('toolbar.holdToShapeDesc')}</div>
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
                {t('toolbar.pageTemplate')}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {PAPER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setPageTemplate(activePageId, tpl.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                      activePageTemplate === tpl.id && !activePageCustomTemplateAssetId
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {t(`paper.${tpl.id}`)}
                  </button>
                ))}
              </div>

              {/* Custom Paper Templates (Image / PDF) */}
              <div className="pt-1.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('paper.customHeader')}
                  </span>
                  <button
                    type="button"
                    data-testid="custom-template-import-btn"
                    onClick={() => customTemplateInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-1.5 py-0.5 text-[10px] font-semibold text-blue-600 hover:bg-blue-50 dark:border-zinc-700 dark:text-blue-400 dark:hover:bg-blue-950/50"
                  >
                    <Plus size={11} />
                    <span>{t('paper.importCustom')}</span>
                  </button>
                  <input
                    ref={customTemplateInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    data-testid="custom-template-file-input"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const { createCustomPaperTemplateFromFile } = await import(
                          '../engine/customPaperTemplate'
                        );
                        const tpl = await createCustomPaperTemplateFromFile(file);
                        addCustomPaperTemplate(tpl);
                        applyCustomPaperTemplate(activePageId, tpl.id);
                      } catch {
                        showToast(t('paper.importCustomError'));
                      }
                    }}
                  />
                </div>
                {customPaperTemplates.length > 0 && (
                  <div className="grid grid-cols-2 gap-1">
                    {customPaperTemplates.map((ctpl) => {
                      const active = activePageCustomTemplateAssetId === ctpl.assetId;
                      return (
                        <div
                          key={ctpl.id}
                          data-testid="custom-template-item"
                          className={`group flex items-center justify-between gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => applyCustomPaperTemplate(activePageId, ctpl.id)}
                            className="min-w-0 flex-1 truncate text-left"
                            title={ctpl.name}
                          >
                            {ctpl.name}
                          </button>
                          <button
                            type="button"
                            data-testid="custom-template-delete-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteCustomPaperTemplate(ctpl.id);
                            }}
                            title={t('toolbar.deletePreset')}
                            className="shrink-0 rounded p-0.5 text-zinc-400 hover:text-red-500"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {activePageTemplate !== 'blank' && (
                <div className="pt-1.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      {t('toolbar.lineSpacing')}
                    </span>
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {clampLineSpacing(activePageLineSpacing)}px
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {SPACING_PRESET_LABELS.map((preset) => {
                      const active =
                        findExactSpacingPreset(activePageTemplate, activePageLineSpacing) ===
                        preset.id;
                      const px = getSpacingForTemplate(activePageTemplate, preset.id);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setPageLineSpacing(activePageId, px)}
                          title={`${t(`spacing.${preset.id}`)} (${px}px)`}
                          className={`rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'border-zinc-200 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {t(`spacing.${preset.id}`)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setPageLineSpacing(
                          activePageId,
                          clampLineSpacing(activePageLineSpacing - LINE_SPACING_STEP)
                        )
                      }
                      disabled={activePageLineSpacing <= MIN_LINE_SPACING}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      aria-label="-"
                    >
                      −
                    </button>
                    <input
                      type="range"
                      min={MIN_LINE_SPACING}
                      max={MAX_LINE_SPACING}
                      step={LINE_SPACING_STEP}
                      value={clampLineSpacing(activePageLineSpacing)}
                      onChange={(e) => {
                        if (!sliderSnapshotTakenRef.current) {
                          snapshotHistory();
                          sliderSnapshotTakenRef.current = true;
                        }
                        setPageLineSpacing(activePageId, Number(e.target.value), false);
                      }}
                      onPointerUp={() => {
                        sliderSnapshotTakenRef.current = false;
                      }}
                      onPointerCancel={() => {
                        sliderSnapshotTakenRef.current = false;
                      }}
                      onKeyUp={() => {
                        sliderSnapshotTakenRef.current = false;
                      }}
                      onBlur={() => {
                        sliderSnapshotTakenRef.current = false;
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPageLineSpacing(
                          activePageId,
                          clampLineSpacing(activePageLineSpacing + LINE_SPACING_STEP)
                        )
                      }
                      disabled={activePageLineSpacing >= MAX_LINE_SPACING}
                      className="flex h-6 w-6 items-center justify-center rounded-md border border-zinc-200 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      aria-label="+"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500 space-y-1">
            <div className="font-medium text-zinc-700 dark:text-zinc-300">
              {stylusDetected ? t('toolbar.stylusOn') : t('toolbar.stylusOff')}
            </div>
            <div>{t('toolbar.shortcuts1')}</div>
            <div>{t('toolbar.shortcuts2')}</div>
          </div>
        </div>
      )}

      {/* Stamps Popover */}
      {stampsOpen && activePageId && (
        <div
          data-testid="stamps-popover"
          className="pointer-events-auto max-h-[70vh] w-68 overflow-y-auto rounded-2xl border border-zinc-200/90 bg-white/95 p-2.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 text-xs space-y-1.5"
        >
          <div className="px-2 py-0.5 text-[11px] font-semibold text-zinc-500">
            {t('stamp.customHeader')}
          </div>
          {customStamps.length > 0 ? (
            <div className="grid grid-cols-2 gap-1.5 pb-1.5 border-b border-zinc-200/80 dark:border-zinc-700/70">
              {customStamps.map((cs) => {
                const paths = buildCustomStampSvgPaths(cs);
                const pad = Math.max(cs.width, cs.height) * 0.1;
                return (
                  <div
                    key={cs.id}
                    data-testid="custom-stamp-item"
                    className="group relative flex flex-col items-center rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-1.5 transition-colors hover:border-blue-400 hover:bg-blue-50/60 dark:border-zinc-700/80 dark:bg-zinc-800/50 dark:hover:border-blue-500 dark:hover:bg-blue-950/40"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const anchor = findViewportCenterPageAnchor(
                          activePageId,
                          useAppStore.getState().zoom
                        );
                        if (anchor) {
                          insertCustomStamp(anchor.pageId, cs.id, anchor.x, anchor.y);
                        } else {
                          insertCustomStamp(activePageId, cs.id);
                        }
                        setStampsOpen(false);
                      }}
                      className="flex w-full flex-col items-center gap-1 text-center"
                    >
                      <svg
                        viewBox={`${-pad} ${-pad} ${cs.width + pad * 2} ${cs.height + pad * 2}`}
                        className="h-10 w-full"
                        preserveAspectRatio="xMidYMid meet"
                      >
                        {paths.map((p, idx) => (
                          <path
                            key={idx}
                            d={p.d}
                            fill="none"
                            stroke={adaptInkColor(p.color, darkMode)}
                            strokeWidth={p.strokeWidth}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={p.opacity}
                          />
                        ))}
                      </svg>
                      <span className="w-full truncate text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
                        {cs.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="custom-stamp-delete-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCustomStamp(cs.id);
                      }}
                      title={t('toolbar.deletePreset')}
                      aria-label={t('toolbar.deletePreset')}
                      className="absolute right-1 top-1 rounded-full p-0.5 text-zinc-400 opacity-0 transition-opacity hover:bg-red-100 hover:text-red-600 group-hover:opacity-100 focus:opacity-100 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-2 pb-1.5 text-[11px] text-zinc-400 border-b border-zinc-200/80 dark:border-zinc-700/70">
              {t('stamp.customEmptyHint')}
            </div>
          )}

          <div className="px-2 py-0.5 text-[11px] font-semibold text-zinc-500">
            {t('toolbar.stampsHeader')}
          </div>
          {stampOptions.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                const anchor = findViewportCenterPageAnchor(
                  activePageId,
                  useAppStore.getState().zoom
                );
                if (anchor) {
                  insertStamp(anchor.pageId, st.id, anchor.x, anchor.y);
                } else {
                  insertStamp(activePageId, st.id);
                }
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

      {/* Color Picker Popover */}
      {colorPickerOpen && (
        <ColorPickerPopover
          color={config.color}
          darkMode={darkMode}
          isHighlighter={currentPen === 'highlighter'}
          onSelect={(hex) => {
            updateToolConfig(currentPen, { color: hex });
            if (!isPenTool(activeTool) && activeTool !== 'shape') setActiveTool(currentPen);
          }}
          onClose={() => setColorPickerOpen(false)}
        />
      )}

      {/* Quick Shape Preset Bar when Shape tool is active */}
      {activeTool === 'shape' && (
        <div
          data-testid="shape-preset-bar"
          className="pointer-events-auto flex max-w-[96vw] flex-wrap items-center justify-center gap-1 rounded-2xl border border-zinc-200/90 bg-white/92 px-2.5 py-1.5 shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/92"
        >
          {shapeOptions.map((opt) => {
            const selected = shapePreset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`shape-preset-${opt.id}`}
                onClick={() => setShapePreset(opt.id)}
                title={opt.label}
                aria-label={opt.label}
                aria-pressed={selected}
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                  selected
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white'
                }`}
              >
                {opt.icon}
              </button>
            );
          })}
          <div className="mx-0.5 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            data-testid="shape-dashed-toggle"
            onClick={toggleShapeDashed}
            title={t('shape.dashed')}
            aria-label={t('shape.dashed')}
            aria-pressed={shapeDashed}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
              shapeDashed
                ? 'bg-blue-600 text-white'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <svg width="16" height="4" viewBox="0 0 16 4" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 2">
              <line x1="0" y1="2" x2="16" y2="2" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="shape-fill-toggle"
            onClick={toggleShapeFilled}
            title={t('shape.fill')}
            aria-label={t('shape.fill')}
            aria-pressed={shapeFilled}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
              shapeFilled
                ? 'bg-blue-600 text-white'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <PaintBucket size={14} />
          </button>
          <span className="hidden lg:inline pl-1 text-[10px] text-zinc-400 dark:text-zinc-500">
            {t('shape.hint')}
          </span>
        </div>
      )}

      {/* Quick 1-tap Pen Presets Strip */}
      <div className="pointer-events-auto flex max-w-[96vw] overflow-x-auto items-center gap-1 rounded-full border border-zinc-200/85 bg-white/85 px-2.5 py-1 shadow-md backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/85">
        {penPresets.map((preset, idx) => {
          const presetLabel = resolvePresetLabel(preset, t);
          const shortcutNum = idx < 5 ? idx + 1 : null;
          const isMatched =
            activeTool === preset.tool &&
            toolConfigs[preset.tool].color.toLowerCase() === preset.color.toLowerCase() &&
            Math.abs(toolConfigs[preset.tool].size - preset.size) < 0.6;
          return (
            <div key={preset.id} className="group/preset relative flex items-center">
              <button
                type="button"
                onClick={() => applyPenPreset(preset.id)}
                title={`${presetLabel} (${preset.size}px)${shortcutNum ? ` · ${shortcutNum}` : ''}`}
                className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-all ${
                  isMatched
                    ? 'bg-blue-600/15 text-blue-700 ring-1 ring-blue-500/60 dark:text-blue-300'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {shortcutNum !== null && (
                  <span className="hidden sm:inline text-[9px] font-semibold tabular-nums opacity-55">
                    {shortcutNum}
                  </span>
                )}
                <span
                  className="h-2.5 w-2.5 rounded-full border border-black/15 shrink-0"
                  style={{
                    backgroundColor:
                      preset.tool === 'highlighter'
                        ? preset.color
                        : adaptInkColor(preset.color, darkMode),
                  }}
                />
                <span className="max-w-[68px] truncate hidden md:inline">{presetLabel}</span>
              </button>
              {penPresets.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deletePenPreset(preset.id);
                  }}
                  title={t('toolbar.deletePreset')}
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
          title={t('toolbar.savePreset')}
          className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-zinc-400 text-zinc-500 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-600"
        >
          <Plus size={11} />
        </button>
      </div>

      {/* Main Dock */}
      <div
        data-tour="toolbar"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl border border-zinc-200/90 bg-white/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/90"
      >
        {/* Tools */}
        <div role="toolbar" aria-label="Drawing tools" className="flex flex-wrap items-center justify-center gap-0.5">
          {toolItems.map((item) => {
            const active = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`tool-${item.id}-btn`}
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

        {/* Contextual Eraser / Study Tape mode OR Pen Colors & Sizes */}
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
              {t('eraser.stroke')}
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
              {t('eraser.partial')}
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
              {t('eraser.highlighter')}
            </button>
            <div className="mx-1 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />
            <div className="flex items-center gap-1">
              {[8, 14, 24].map((sz) => {
                const selected = Math.abs(eraserSize - sz) <= 2;
                const dotPx = sz === 8 ? 6 : sz === 14 ? 9 : 13;
                return (
                  <button
                    key={sz}
                    type="button"
                    data-testid={`eraser-size-${sz}`}
                    title={`${sz}px`}
                    onClick={() => setEraserSize(sz)}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                      selected
                        ? 'bg-blue-50 dark:bg-blue-950/60 ring-1 ring-blue-500'
                        : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span
                      className="rounded-full border border-zinc-500 bg-zinc-200 dark:border-zinc-400 dark:bg-zinc-700"
                      style={{ width: dotPx, height: dotPx }}
                    />
                  </button>
                );
              })}
              <input
                type="range"
                data-testid="eraser-size-slider"
                min={4}
                max={40}
                step={1}
                value={eraserSize}
                onChange={(e) => setEraserSize(Number(e.target.value))}
                title={`${eraserSize}px`}
                className="hidden sm:block w-16 accent-blue-600 cursor-pointer"
              />
              <span className="hidden md:inline min-w-[28px] text-[10px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                {eraserSize}px
              </span>
            </div>
          </div>
        ) : activeTool === 'snip' ? (
          <div className="flex items-center gap-1.5 px-2 text-[11px] font-medium text-blue-700 dark:text-blue-300">
            <Crop size={14} weight="bold" />
            <span>{t('snip.hint')}</span>
          </div>
        ) : activeTool === 'tape' ? (
          <div className="flex items-center gap-1.5 px-1">
            {['#f59e0b', '#3b82f6', '#10b981', '#ec4899'].map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setTapeColor(hex)}
                style={{ backgroundColor: hex }}
                className={`h-5 w-5 rounded-full border transition-transform ${
                  tapeColor.toLowerCase() === hex
                    ? 'scale-115 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-white'
                    : 'border-zinc-300 dark:border-zinc-600 hover:scale-110'
                }`}
                aria-label={hex}
              />
            ))}
            <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-700 mx-0.5" />
            <button
              type="button"
              disabled={!activePageId}
              onClick={() => activePageId && setAllTapesRevealed(activePageId, false)}
              className="rounded-lg bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-200 disabled:opacity-40 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {t('tape.hideAll')}
            </button>
            <button
              type="button"
              disabled={!activePageId}
              onClick={() => activePageId && setAllTapesRevealed(activePageId, true)}
              className="rounded-lg bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-200 disabled:opacity-40 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {t('tape.revealAll')}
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
                    title={sw.labelKey ? t(sw.labelKey as TranslationKey) : sw.name}
                    onClick={() => {
                      updateToolConfig(currentPen, { color: sw.hex });
                      if (!isPenTool(activeTool) && activeTool !== 'shape') {
                        setActiveTool(currentPen);
                      }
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

              {(() => {
                const isCustomColor = !swatches.some(
                  (sw) => sw.hex.toLowerCase() === config.color.toLowerCase()
                );
                const customDisplayHex =
                  currentPen === 'highlighter'
                    ? config.color
                    : adaptInkColor(config.color, darkMode);
                return (
                  <button
                    type="button"
                    data-testid="custom-color-btn"
                    title={t('toolbar.customColor')}
                    aria-label={t('toolbar.customColor')}
                    aria-expanded={colorPickerOpen}
                    onClick={() => {
                      setSettingsOpen(false);
                      setStampsOpen(false);
                      setColorPickerOpen((v) => !v);
                    }}
                    className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold transition-transform ${
                      isCustomColor
                        ? 'scale-115 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-white text-white'
                        : colorPickerOpen
                          ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-blue-500 text-blue-600 dark:text-blue-400'
                          : 'border-dashed border-zinc-400 text-zinc-500 hover:border-blue-500 hover:scale-110'
                    }`}
                    style={isCustomColor ? { backgroundColor: customDisplayHex } : undefined}
                  >
                    <span className={isCustomColor ? 'drop-shadow-xs' : undefined}>+</span>
                  </button>
                );
              })()}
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
                    title={t('toolbar.strokeSize', { size: sz })}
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
                title={t('toolbar.strokeThickness', { size: config.size })}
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
            onClick={() => {
              if (!rulerVisible && activePageId) {
                const anchor = findViewportCenterPageAnchor(
                  activePageId,
                  useAppStore.getState().zoom
                );
                toggleRuler(anchor ?? undefined);
              } else {
                toggleRuler();
              }
            }}
            title={t('toolbar.ruler')}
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
            data-testid="toolbar-zoombox-btn"
            disabled={!hasActivePage}
            onClick={() => {
              if (!zoomBoxVisible && activePageId) {
                const anchor = findViewportCenterPageAnchor(
                  activePageId,
                  useAppStore.getState().zoom
                );
                toggleZoomBox(anchor ?? undefined);
              } else {
                toggleZoomBox();
              }
            }}
            title="Zoom Box"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors disabled:opacity-40 ${
              zoomBoxVisible
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <MagnifyingGlassPlus size={17} />
          </button>
          <button
            type="button"
            data-testid="toolbar-stamps-btn"
            disabled={!hasActivePage}
            onClick={() => {
              setSettingsOpen(false);
              setColorPickerOpen(false);
              setStampsOpen((v) => !v);
            }}
            title={t('toolbar.stamps')}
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
            title={t('toolbar.insertImage')}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ImageIcon size={17} />
          </button>
          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            title={t('toolbar.insertPdf')}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <FilePdf size={17} />
          </button>
          <button
            type="button"
            onClick={() => {
              setStampsOpen(false);
              setColorPickerOpen(false);
              setSettingsOpen((v) => !v);
            }}
            title={t('toolbar.settings')}
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              settingsOpen
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
            }`}
          >
            <SlidersHorizontal size={17} />
          </button>
          <div className="mx-0.5 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            data-testid="toolbar-collapse-btn"
            onClick={toggleCollapsed}
            title={t('toolbar.hideToolbar')}
            aria-label={t('toolbar.hideToolbar')}
            className="flex h-9 w-8 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <CaretDown size={15} weight="bold" />
          </button>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && activePageId) {
              const anchor = findViewportCenterPageAnchor(
                activePageId,
                useAppStore.getState().zoom
              );
              const targetPageId = anchor?.pageId ?? activePageId;
              if (anchor && anchor.pageId !== activePageId) {
                setActivePage(anchor.pageId);
              }
              void addImageFromFile(
                targetPageId,
                file,
                anchor?.x,
                anchor?.y,
                anchor ? { centerAt: true } : undefined
              ).catch((err) => {
                showToast(err instanceof Error ? err.message : String(err));
              });
            }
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
            if (file) {
              void appendPdfToCurrentNotebook(file).catch((err) => {
                showToast(err instanceof Error ? err.message : String(err));
              });
            }
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
