import { Sparkle } from '@phosphor-icons/react';
import { useAppStore } from '../store/useAppStore';

export function ToastHost() {
  const toast = useAppStore((s) => s.toast);
  const dismissToast = useAppStore((s) => s.dismissToast);
  if (!toast) return null;

  return (
    <div
      key={toast.id}
      className="pointer-events-none fixed top-16 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-full border border-zinc-200/90 bg-zinc-900/90 px-4 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-100/95 dark:text-zinc-900 transition-all"
    >
      <Sparkle size={14} weight="fill" className="text-blue-400 dark:text-blue-600 shrink-0" />
      <span>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            dismissToast();
          }}
          className="pointer-events-auto ml-1 rounded-full bg-blue-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300 transition-colors hover:bg-blue-500/35 dark:bg-blue-600/15 dark:text-blue-700 dark:hover:bg-blue-600/25"
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
