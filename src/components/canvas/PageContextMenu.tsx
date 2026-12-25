import {
  ArrowClockwise,
  ArrowsDownUp,
  Copy,
  Eraser,
  Export,
  Eye,
  Image as ImageIcon,
  Lasso,
  Lock,
  LockOpen,
  Palette,
  Plus,
  Printer,
  Scissors,
  TextT,
  Trash,
} from '@phosphor-icons/react';
import { PAPER_TEMPLATES } from '../../engine/paperRenderer';
import type { ThemeId } from '../../engine/themes';
import { useT } from '../../i18n';
import type {
  ImageBlock,
  Page,
  PaperTemplate,
  SelectionState,
  TextBlock,
} from '../../types/note';

export interface PageClipboardSummary {
  strokes: unknown[];
  textBlocks: unknown[];
  imageBlocks: unknown[];
}

export interface PageContextMenuState {
  clientX: number;
  clientY: number;
  pageX: number;
  pageY: number;
  imageId: string | null;
  showTemplates: boolean;
}

interface PageContextMenuProps {
  contextMenu: PageContextMenuState;
  setContextMenu: React.Dispatch<React.SetStateAction<PageContextMenuState | null>>;
  page: Page;
  pageIndex: number;
  totalPages: number;
  themeId: ThemeId;
  activeSelection: SelectionState | null;
  clipboard: PageClipboardSummary | null;
  selectImageBlock: (pageId: string, imageId: string) => void;
  copyImageBlock: (pageId: string, imageId: string) => Promise<void>;
  updateImageBlock: (pageId: string, blockId: string, patch: Partial<ImageBlock>) => void;
  deleteImageBlock: (pageId: string, blockId: string) => void;
  copySelection: () => void;
  duplicateSelection: () => void;
  onPasteAtPosition: (x: number, y: number) => void;
  onOpenAddSpaceBar: (y: number) => void;
  splitPageAt: (pageId: string, splitY: number) => void;
  addTextBlock: (pageId: string, block: Omit<TextBlock, 'id'>) => string;
  onTextBlockCreated: (id: string) => void;
  onPickImageAt: (x: number, y: number) => void;
  duplicatePage: (pageId: string) => void;
  addPageBefore: (pageId: string) => void;
  addPage: (pageId: string) => void;
  setPageTemplate: (pageId: string, template: PaperTemplate) => void;
  setExportOpen: (open: boolean) => void;
  clearPage: (pageId: string) => void;
  deletePage: (pageId: string) => void;
  showToast: (msg: string) => void;
}

export function PageContextMenu({
  contextMenu,
  setContextMenu,
  page,
  pageIndex,
  totalPages,
  themeId,
  activeSelection,
  clipboard,
  selectImageBlock,
  copyImageBlock,
  updateImageBlock,
  deleteImageBlock,
  copySelection,
  duplicateSelection,
  onPasteAtPosition,
  onOpenAddSpaceBar,
  splitPageAt,
  addTextBlock,
  onTextBlockCreated,
  onPickImageAt,
  duplicatePage,
  addPageBefore,
  addPage,
  setPageTemplate,
  setExportOpen,
  clearPage,
  deletePage,
  showToast,
}: PageContextMenuProps) {
  const { t } = useT();
  const targetImage = contextMenu.imageId
    ? page.imageBlocks.find((item) => item.id === contextMenu.imageId)
    : undefined;

  return (
    <div
      onContextMenu={(ev) => ev.preventDefault()}
      onPointerDown={(ev) => ev.stopPropagation()}
      style={{ left: contextMenu.clientX, top: contextMenu.clientY }}
      className="fixed z-50 w-60 rounded-xl border border-zinc-200 bg-white/95 p-1.5 text-xs text-zinc-800 shadow-2xl backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-100"
    >
      {contextMenu.imageId ? (
        <>
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            {t('page.imageOptions')}
          </div>
          <button
            type="button"
            onClick={() => {
              selectImageBlock(page.id, contextMenu.imageId!);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300"
          >
            <Lasso size={14} />
            <span>{t('page.selectDragImage')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void copyImageBlock(page.id, contextMenu.imageId!);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Copy size={14} />
            <span>{t('page.copyImage')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              selectImageBlock(page.id, contextMenu.imageId!);
              duplicateSelection();
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Plus size={14} />
            <span>{t('page.ctxDuplicateImage')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (targetImage) {
                updateImageBlock(page.id, targetImage.id, {
                  rotation: ((targetImage.rotation ?? 0) + 90) % 360,
                });
              }
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <ArrowClockwise size={14} />
            <span>{t('page.rotateImage')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (targetImage) {
                const cur = targetImage.opacity ?? 1;
                const next = cur > 0.75 ? 0.6 : cur > 0.4 ? 0.3 : 1;
                updateImageBlock(page.id, targetImage.id, { opacity: next });
              }
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Eye size={14} />
            <span>
              {t('page.ctxImageOpacity', {
                pct: Math.round((targetImage?.opacity ?? 1) * 100),
              })}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (targetImage) {
                updateImageBlock(page.id, targetImage.id, { locked: !targetImage.locked });
              }
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            {targetImage?.locked ? (
              <>
                <LockOpen size={14} />
                <span>{t('page.unlockImage')}</span>
              </>
            ) : (
              <>
                <Lock size={14} />
                <span>{t('page.ctxLockBackground')}</span>
              </>
            )}
          </button>
          <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            onClick={() => {
              deleteImageBlock(page.id, contextMenu.imageId!);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
          >
            <Trash size={14} />
            <span>{t('page.deleteImage')}</span>
          </button>
        </>
      ) : (
        <>
          <div className="mb-1 flex items-center gap-1 rounded-lg bg-zinc-100/90 p-1 dark:bg-zinc-800/90">
            <button
              type="button"
              onClick={() => onPasteAtPosition(contextMenu.pageX, contextMenu.pageY)}
              title={t('page.ctxPasteHere')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
            >
              <Copy size={13} />
              <span>{t('page.ctxPaste')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenAddSpaceBar(contextMenu.pageY);
                setContextMenu(null);
              }}
              title={t('page.addSpaceTitle')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
            >
              <ArrowsDownUp size={13} />
              <span>{t('page.addSpace')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                splitPageAt(page.id, contextMenu.pageY);
                setContextMenu(null);
              }}
              title={t('page.splitPageTitle')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-zinc-700"
            >
              <Scissors size={13} />
              <span>{t('page.splitPage')}</span>
            </button>
          </div>

          {activeSelection && (
            <>
              <button
                type="button"
                onClick={() => {
                  copySelection();
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Copy size={14} />
                <span>{t('page.ctxCopySelection')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  duplicateSelection();
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Plus size={14} />
                <span>{t('page.ctxDuplicateSelection')}</span>
              </button>
              <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const id = addTextBlock(page.id, {
                x: Math.max(20, Math.min(page.width - 280, contextMenu.pageX)),
                y: Math.max(20, Math.min(page.height - 100, contextMenu.pageY)),
                width: 280,
                height: 90,
                content: '',
                fontSize: 15,
                color: '#18181b',
                bgColor: 'transparent',
              });
              onTextBlockCreated(id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <TextT size={14} />
            <span>{t('page.ctxAddTextHere')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onPickImageAt(contextMenu.pageX, contextMenu.pageY);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <ImageIcon size={14} />
            <span>{t('page.ctxInsertImageHere')}</span>
          </button>

          <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />

          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              void import('../../engine/export')
                .then(({ copyPageAsPNG }) => copyPageAsPNG(page, themeId))
                .then((ok) => {
                  showToast(ok ? t('page.copiedPngToast') : t('page.copyPngFallbackToast'));
                });
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Copy size={14} />
            <span>{t('page.ctxCopyPagePng')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              duplicatePage(page.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Copy size={14} />
            <span>{t('page.duplicate')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              addPageBefore(page.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Plus size={14} />
            <span>{t('page.ctxInsertAbove')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              addPage(page.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Plus size={14} />
            <span>{t('page.insertBelow')}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setContextMenu((prev) =>
                prev ? { ...prev, showTemplates: !prev.showTemplates } : null
              )
            }
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <span className="flex items-center gap-2.5">
              <Palette size={14} />
              <span>{t('page.ctxChangeTemplate')}</span>
            </span>
            <span className="text-[10px] text-zinc-400">
              {contextMenu.showTemplates ? '▲' : '▼'}
            </span>
          </button>
          {contextMenu.showTemplates && (
            <div className="mx-1 my-1 grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
              {PAPER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setPageTemplate(page.id, tpl.id);
                    setContextMenu(null);
                  }}
                  className={`rounded px-2 py-1 text-left text-[11px] ${
                    page.template === tpl.id
                      ? 'bg-blue-600 text-white'
                      : 'hover:bg-white dark:hover:bg-zinc-700'
                  }`}
                >
                  {t(`paper.${tpl.id}`)}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              setExportOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Export size={14} />
            <span>{t('page.ctxExport')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              void import('../../engine/export').then(({ printPages }) =>
                printPages([page], t('page.printTitle', { n: pageIndex + 1 }))
              );
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Printer size={14} />
            <span>{t('page.ctxPrint')}</span>
          </button>

          <div className="my-1 h-px bg-zinc-200 dark:bg-zinc-700" />
          <button
            type="button"
            onClick={() => {
              clearPage(page.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
          >
            <Eraser size={14} />
            <span>{t('page.ctxClearPage')}</span>
          </button>
          {totalPages > 1 && (
            <button
              type="button"
              onClick={() => {
                deletePage(page.id);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50"
            >
              <Trash size={14} />
              <span>{t('page.ctxDeleteThisPage')}</span>
            </button>
          )}
          {clipboard && (
            <div className="px-2.5 pt-1 text-[10px] text-zinc-400">
              {t('page.clipboardReady', {
                count:
                  clipboard.strokes.length +
                  clipboard.textBlocks.length +
                  clipboard.imageBlocks.length,
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
