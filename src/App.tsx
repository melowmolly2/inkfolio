import { useCallback, useEffect, useRef } from 'react';
import { Plus } from '@phosphor-icons/react';
import { ExportModal } from './components/ExportModal';
import { FloatingToolbar } from './components/FloatingToolbar';
import { NewNotebookModal } from './components/NewNotebookModal';
import { PageCanvas } from './components/PageCanvas';
import { SearchModal } from './components/SearchModal';
import { Sidebar } from './components/Sidebar';
import { ToastHost } from './components/ToastHost';
import { TopBar } from './components/TopBar';
import { useAppStore } from './store/useAppStore';

export function App() {
  const {
    initialized,
    init,
    notebooks,
    activeNotebookId,
    activePageId,
    zoom,
    setZoom,
    setActiveTool,
    undo,
    redo,
    setSearchOpen,
    sidebarOpen,
    setSidebarOpen,
    selection,
    clearSelection,
    deleteSelection,
    copySelection,
    pasteClipboard,
    duplicateSelection,
    addImageFromFile,
    addPage,
    setNewNotebookOpen,
  } = useAppStore();

  const scrollRef = useRef<HTMLDivElement>(null);
  const previousToolRef = useRef(useAppStore.getState().activeTool);
  const spaceHeldRef = useRef(false);

  useEffect(() => {
    void init();
  }, [init]);

  const activeNb = notebooks.find((n) => n.id === activeNotebookId) ?? null;

  const handleFitWidth = useCallback(() => {
    const el = scrollRef.current;
    const page = activeNb?.pages[0];
    if (!el || !page) return;
    const available = Math.max(320, el.clientWidth - 64);
    setZoom(available / page.width);
  }, [activeNb, setZoom]);

  // Keyboard shortcuts
  useEffect(() => {
    const isEditingText = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (mod && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen(!sidebarOpen);
        return;
      }

      if (isEditingText(e.target)) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        const currentTool = useAppStore.getState().activeTool;
        if (currentTool !== 'pan') {
          previousToolRef.current = currentTool;
          spaceHeldRef.current = true;
          setActiveTool('pan');
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'c' && selection) {
        e.preventDefault();
        copySelection();
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && selection) {
        e.preventDefault();
        duplicateSelection();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault();
        deleteSelection();
        return;
      }

      if (e.key === 'Escape' && selection) {
        clearSelection();
        return;
      }

      if (mod) return;

      switch (e.key.toLowerCase()) {
        case 'p':
          setActiveTool('ballpoint');
          break;
        case 'h':
          setActiveTool('highlighter');
          break;
        case 'e':
          setActiveTool('eraser');
          break;
        case 'l':
          setActiveTool('lasso');
          break;
        case 't':
          setActiveTool('text');
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setActiveTool(previousToolRef.current);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    clearSelection,
    copySelection,
    deleteSelection,
    duplicateSelection,
    redo,
    selection,
    setActiveTool,
    setSearchOpen,
    setSidebarOpen,
    sidebarOpen,
    undo,
  ]);

  // Ctrl+Wheel Zoom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setZoom(useAppStore.getState().zoom + delta);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setZoom]);

  // Clipboard paste (images or InkFolio selection)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const items = Array.from(e.clipboardData?.items ?? []);
      const imgItem = items.find((it) => it.type.startsWith('image/'));
      const targetPageId = activePageId ?? activeNb?.pages[0]?.id;
      if (imgItem && targetPageId) {
        const file = imgItem.getAsFile();
        if (file) {
          e.preventDefault();
          void addImageFromFile(targetPageId, file);
          return;
        }
      }

      if (useAppStore.getState().clipboard && targetPageId) {
        e.preventDefault();
        pasteClipboard(targetPageId);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeNb, activePageId, addImageFromFile, pasteClipboard]);

  if (!initialized) {
    return (
      <div className="flex h-dvh w-full items-center justify-center overflow-hidden bg-zinc-100 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Đang tải sổ tay InkFolio...
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-100 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <TopBar onFitWidth={handleFitWidth} />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar />

        <main
          ref={scrollRef}
          className="relative flex-1 overflow-auto inkfolio-scroll bg-zinc-200/70 dark:bg-zinc-950"
        >
          {activeNb ? (
            <div className="mx-auto flex min-w-fit flex-col items-center gap-7 px-6 pt-6 pb-28">
              {activeNb.pages.map((page, idx) => (
                <div key={page.id} id={`page-${page.id}`}>
                  <PageCanvas
                    page={page}
                    pageIndex={idx}
                    isLastPage={idx === activeNb.pages.length - 1}
                    totalPages={activeNb.pages.length}
                    scrollContainerRef={scrollRef}
                  />
                </div>
              ))}

              <button
                type="button"
                onClick={() => addPage(activeNb.pages[activeNb.pages.length - 1]?.id)}
                className="flex items-center gap-2 rounded-xl border border-dashed border-zinc-400/80 bg-white/60 px-5 py-2.5 text-xs font-medium text-zinc-600 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300 transition-colors"
                style={{ width: (activeNb.pages[0]?.width ?? 794) * zoom, justifyContent: 'center' }}
              >
                <Plus size={15} />
                <span>Thêm trang mới</span>
              </button>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <p className="text-sm text-zinc-500">Bạn chưa chọn sổ tay nào.</p>
              <button
                type="button"
                onClick={() => setNewNotebookOpen(true)}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Tạo sổ tay mới
              </button>
            </div>
          )}
        </main>
      </div>

      <FloatingToolbar />
      <SearchModal />
      <NewNotebookModal />
      <ExportModal />
      <ToastHost />
    </div>
  );
}

export default App;
