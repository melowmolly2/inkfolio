import { useEffect, useRef, useState } from 'react';
import { Check, X } from '@phosphor-icons/react';
import { adaptInkColor } from '../engine/smartColor';
import { useT } from '../i18n';

const RECENT_COLORS_KEY = 'inkfolio:recent_colors';
const MAX_RECENT_COLORS = 6;

const EXTENDED_INK_PALETTE = [
  '#18181b', '#52525b', '#0f766e', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed', '#db2777', '#dc2626',
  '#78350f', '#b45309', '#d97706', '#65a30d', '#15803d', '#0284c7', '#1d4ed8', '#9333ea', '#e11d48',
];

const EXTENDED_HIGHLIGHTER_PALETTE = [
  '#fef08a', '#fde047', '#fed7aa', '#fdba74', '#fecaca', '#fbcfe8', '#e9d5ff', '#bae6fd', '#bbf7d0',
  '#facc15', '#fb923c', '#f87171', '#f472b6', '#c084fc', '#60a5fa', '#38bdf8', '#34d399', '#a3e635',
];

function normalizeHex(raw: string): string | null {
  const clean = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  return null;
}

function hexToHsl(hex: string): [number, number, number] {
  const norm = normalizeHex(hex) ?? '#2563eb';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, Math.round(l * 100)];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [Math.round((h / 6) * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  let r: number;
  let g: number;
  let b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (x: number) =>
    Math.round(Math.max(0, Math.min(255, x * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function loadRecentColors(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RECENT_COLORS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && normalizeHex(item) !== null)
      .slice(0, MAX_RECENT_COLORS);
  } catch {
    return [];
  }
}

function saveRecentColor(hex: string): string[] {
  const norm = normalizeHex(hex);
  if (!norm) return loadRecentColors();
  const next = [norm, ...loadRecentColors().filter((c) => c.toLowerCase() !== norm)].slice(
    0,
    MAX_RECENT_COLORS
  );
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage restrictions
  }
  return next;
}

export function ColorPickerPopover({
  color,
  darkMode,
  isHighlighter,
  onSelect,
  onClose,
}: {
  color: string;
  darkMode: boolean;
  isHighlighter: boolean;
  onSelect: (hex: string) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const lastColorRef = useRef<string>(normalizeHex(color) ?? color);
  const [hsl, setHsl] = useState<[number, number, number]>(() => hexToHsl(color));
  const [hexDraft, setHexDraft] = useState<string>(() => normalizeHex(color) ?? color);
  const [recentColors, setRecentColors] = useState<string[]>(() => loadRecentColors());

  useEffect(() => {
    const norm = normalizeHex(color) ?? color;
    if (norm.toLowerCase() === lastColorRef.current.toLowerCase()) return;
    lastColorRef.current = norm;
    setHsl(hexToHsl(norm));
    setHexDraft(norm);
  }, [color]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const currentHex = hslToHex(hsl[0], hsl[1], hsl[2]);
  const previewHex = isHighlighter ? currentHex : adaptInkColor(currentHex, darkMode);
  const palette = isHighlighter ? EXTENDED_HIGHLIGHTER_PALETTE : EXTENDED_INK_PALETTE;

  const commitColor = (hex: string, recordRecent = true) => {
    const norm = normalizeHex(hex);
    if (!norm) return;
    lastColorRef.current = norm;
    setHsl(hexToHsl(norm));
    setHexDraft(norm);
    onSelect(norm);
    if (recordRecent) {
      setRecentColors(saveRecentColor(norm));
    }
  };

  const handleSliderChange = (nextHsl: [number, number, number]) => {
    setHsl(nextHsl);
    const nextHex = hslToHex(nextHsl[0], nextHsl[1], nextHsl[2]);
    setHexDraft(nextHex);
  };

  const handleSliderCommit = () => {
    const nextHex = hslToHex(hsl[0], hsl[1], hsl[2]);
    lastColorRef.current = nextHex;
    onSelect(nextHex);
    setRecentColors(saveRecentColor(nextHex));
  };

  return (
    <div
      ref={rootRef}
      data-testid="color-picker-popover"
      className="pointer-events-auto w-72 rounded-2xl border border-zinc-200/90 bg-white/95 p-3 shadow-xl backdrop-blur-md dark:border-zinc-700/80 dark:bg-zinc-900/95 space-y-3"
    >
      {/* Header + Live Preview + HEX input */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-6 w-6 shrink-0 rounded-full border border-zinc-300 shadow-xs dark:border-zinc-600"
            style={{ backgroundColor: previewHex }}
            title={previewHex}
          />
          <span className="truncate text-xs font-semibold text-zinc-800 dark:text-zinc-100">
            {t('toolbar.customColor')}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={hexDraft}
            aria-label="HEX"
            maxLength={7}
            onChange={(e) => {
              const val = e.target.value;
              setHexDraft(val);
              const norm = normalizeHex(val);
              if (norm) {
                lastColorRef.current = norm;
                setHsl(hexToHsl(norm));
                onSelect(norm);
              }
            }}
            onBlur={() => {
              const norm = normalizeHex(hexDraft);
              if (norm) {
                setRecentColors(saveRecentColor(norm));
              } else {
                setHexDraft(currentHex);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const norm = normalizeHex(hexDraft);
                if (norm) {
                  commitColor(norm, true);
                  onClose();
                }
              }
            }}
            className="w-[74px] rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[11px] uppercase text-zinc-800 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Extended Palette Grid */}
      <div className="grid grid-cols-9 gap-1.5">
        {palette.map((hex) => {
          const displayHex = isHighlighter ? hex : adaptInkColor(hex, darkMode);
          const active = currentHex.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              onClick={() => commitColor(hex, true)}
              title={hex}
              className={`relative flex h-6 w-6 items-center justify-center rounded-full border transition-transform ${
                active
                  ? 'scale-110 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-white'
                  : 'border-zinc-300/80 dark:border-zinc-600/80 hover:scale-110'
              }`}
              style={{ backgroundColor: displayHex }}
            >
              {active && <Check size={11} weight="bold" className="text-white drop-shadow-xs" />}
            </button>
          );
        })}
      </div>

      {/* HSL Sliders */}
      <div className="space-y-2 pt-0.5">
        <label className="flex items-center gap-2 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
          <span className="w-3">H</span>
          <input
            type="range"
            min={0}
            max={359}
            value={hsl[0]}
            onChange={(e) => handleSliderChange([Number(e.target.value), hsl[1], hsl[2]])}
            onPointerUp={handleSliderCommit}
            onKeyUp={handleSliderCommit}
            className="h-2 flex-1 cursor-pointer appearance-none rounded-full"
            style={{
              background:
                'linear-gradient(to right, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)',
            }}
          />
        </label>

        <label className="flex items-center gap-2 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
          <span className="w-3">S</span>
          <input
            type="range"
            min={0}
            max={100}
            value={hsl[1]}
            onChange={(e) => handleSliderChange([hsl[0], Number(e.target.value), hsl[2]])}
            onPointerUp={handleSliderCommit}
            onKeyUp={handleSliderCommit}
            className="h-2 flex-1 cursor-pointer appearance-none rounded-full"
            style={{
              background: `linear-gradient(to right, ${hslToHex(hsl[0], 0, hsl[2])}, ${hslToHex(hsl[0], 100, hsl[2])})`,
            }}
          />
        </label>

        <label className="flex items-center gap-2 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
          <span className="w-3">L</span>
          <input
            type="range"
            min={0}
            max={100}
            value={hsl[2]}
            onChange={(e) => handleSliderChange([hsl[0], hsl[1], Number(e.target.value)])}
            onPointerUp={handleSliderCommit}
            onKeyUp={handleSliderCommit}
            className="h-2 flex-1 cursor-pointer appearance-none rounded-full"
            style={{
              background: `linear-gradient(to right, ${hslToHex(hsl[0], hsl[1], 0)}, ${hslToHex(hsl[0], hsl[1], 50)}, ${hslToHex(hsl[0], hsl[1], 100)})`,
            }}
          />
        </label>
      </div>

      {/* Recent Custom Colors */}
      {recentColors.length > 0 && (
        <div className="flex items-center gap-1.5 border-t border-zinc-200/80 pt-2 dark:border-zinc-800">
          {recentColors.map((hex) => {
            const displayHex = isHighlighter ? hex : adaptInkColor(hex, darkMode);
            const active = currentHex.toLowerCase() === hex.toLowerCase();
            return (
              <button
                key={hex}
                type="button"
                onClick={() => commitColor(hex, false)}
                title={hex}
                className={`h-5 w-5 rounded-full border transition-transform ${
                  active
                    ? 'scale-110 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900 border-white'
                    : 'border-zinc-300 dark:border-zinc-600 hover:scale-110'
                }`}
                style={{ backgroundColor: displayHex }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
