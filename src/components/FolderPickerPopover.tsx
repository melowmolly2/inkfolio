import { useEffect, useMemo, useRef, useState } from 'react';
import { CaretDown, Check, FolderSimple, MagnifyingGlass } from '@phosphor-icons/react';
import type { FolderTreeItem } from '../engine/folders';
import { useT } from '../i18n';

interface FolderPickerPopoverProps {
  value: string | null;
  options: FolderTreeItem[];
  uncategorizedLabel: string;
  onChange: (folderId: string | null) => void;
  initialOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  buttonClassName?: string;
  testId?: string;
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
}

export function FolderPickerPopover({
  value,
  options,
  uncategorizedLabel,
  onChange,
  initialOpen = false,
  onOpenChange,
  buttonClassName,
  testId = 'notebook-folder-picker-btn',
}: FolderPickerPopoverProps) {
  const { lang } = useT();
  const isVi = lang === 'vi';
  const [open, setOpenState] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [coords, setCoords] = useState<PopoverCoords>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChangeRef.current?.(next);
  };

  const computeAndOpen = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const popoverHeight = 270;
      const popoverWidth = 224;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < popoverHeight && rect.top > popoverHeight * 0.65;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - popoverWidth - 8));
      setCoords(
        openAbove
          ? { bottom: window.innerHeight - rect.top + 4, left }
          : { top: rect.bottom + 4, left }
      );
    }
    setQuery('');
    setHighlightIdx(0);
    setOpen(true);
  };

  useEffect(() => {
    if (!initialOpen) return;
    computeAndOpen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpen]);

  const selectedOpt = useMemo(
    () => options.find((opt) => opt.folder.id === value) ?? null,
    [options, value]
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items: Array<{
      id: string | null;
      label: string;
      pathLabel: string;
      depth: number;
      color?: string;
    }> = [];

    if (!q || uncategorizedLabel.toLowerCase().includes(q)) {
      items.push({
        id: null,
        label: uncategorizedLabel,
        pathLabel: uncategorizedLabel,
        depth: 0,
      });
    }

    for (const opt of options) {
      if (
        !q ||
        opt.folder.name.toLowerCase().includes(q) ||
        opt.pathLabel.toLowerCase().includes(q)
      ) {
        items.push({
          id: opt.folder.id,
          label: opt.folder.name,
          pathLabel: opt.pathLabel,
          depth: q ? 0 : opt.depth,
          color: opt.folder.color,
        });
      }
    }
    return items;
  }, [options, query, uncategorizedLabel]);

  const safeHighlight =
    filteredItems.length === 0 ? 0 : Math.min(highlightIdx, filteredItems.length - 1);

  const openPopover = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    computeAndOpen();
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = (ev: Event) => {
      if (popoverRef.current && ev.target instanceof Node && popoverRef.current.contains(ev.target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const pick = (folderId: string | null) => {
    onChange(folderId);
    setOpen(false);
  };

  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPopover}
        title={selectedOpt ? selectedOpt.pathLabel : uncategorizedLabel}
        data-testid={testId}
        className={
          buttonClassName ??
          'inline-flex max-w-[140px] items-center gap-1 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-600 hover:bg-zinc-200/80 dark:bg-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-600 transition-colors'
        }
      >
        {selectedOpt && (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: selectedOpt.folder.color }}
          />
        )}
        <span className="truncate">
          {selectedOpt ? selectedOpt.folder.name : uncategorizedLabel}
        </span>
        <CaretDown size={10} className="shrink-0 opacity-70" />
      </button>

      {open && (
        <div
          ref={popoverRef}
          role="listbox"
          data-testid="folder-picker-popover"
          style={{
            position: 'fixed',
            top: coords.top,
            bottom: coords.bottom,
            left: coords.left,
          }}
          className="z-50 w-56 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900"
        >
          <div className="flex items-center gap-1.5 border-b border-zinc-200 px-2.5 py-1.5 dark:border-zinc-800">
            <MagnifyingGlass size={12} className="shrink-0 text-zinc-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightIdx((i) =>
                    filteredItems.length > 0 ? (i + 1) % filteredItems.length : 0
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightIdx((i) =>
                    filteredItems.length > 0
                      ? (i - 1 + filteredItems.length) % filteredItems.length
                      : 0
                  );
                } else if (e.key === 'Enter' && filteredItems.length > 0) {
                  e.preventDefault();
                  pick(filteredItems[safeHighlight].id);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
              placeholder={isVi ? 'Tìm thư mục...' : 'Search folders...'}
              className="w-full bg-transparent text-xs text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
            />
          </div>

          <div className="max-h-56 overflow-y-auto p-1 inkfolio-scroll">
            {filteredItems.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-zinc-400">
                {isVi ? 'Không tìm thấy thư mục.' : 'No matching folders.'}
              </div>
            ) : (
              filteredItems.map((item, idx) => {
                const isSelected = item.id === value;
                const isHighlighted = idx === safeHighlight;
                return (
                  <button
                    key={item.id ?? '__uncategorized__'}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    title={item.pathLabel}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => pick(item.id)}
                    style={{ paddingLeft: `${8 + Math.min(item.depth, 4) * 12}px` }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg py-1.5 pr-2 text-left text-xs transition-colors ${
                      isHighlighted
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {item.color ? (
                        <FolderSimple
                          size={13}
                          weight="fill"
                          style={{ color: item.color }}
                          className="shrink-0"
                        />
                      ) : (
                        <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-600" />
                      )}
                      <span className="truncate">
                        {query.trim() ? item.pathLabel : item.label}
                      </span>
                    </span>
                    {isSelected && (
                      <Check size={12} weight="bold" className="shrink-0 text-blue-600 dark:text-blue-400" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
