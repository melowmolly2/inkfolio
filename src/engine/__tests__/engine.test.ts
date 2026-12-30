import { describe, expect, it } from 'vitest';
import {
  detectInstantLassoGesture,
  isLeftMarginSwipe,
  isScratchOutGesture,
  selectByLasso,
} from '../gestures';
import { renderMarkdownWithMath } from '../markdownMath';
import {
  clampLineSpacing,
  detectSpacingPreset,
  findExactSpacingPreset,
  getSpacingForTemplate,
} from '../paperRenderer';
import {
  RULER_HEIGHT,
  detectRulerEdgeLock,
  projectPointOntoRulerEdge,
  snapRulerAngle,
} from '../ruler';
import { recognizeShape } from '../shapeRecognition';
import { adaptInkColor } from '../smartColor';
import { createStampStrokes } from '../stamps';
import { buildStrokeOutline, computeBBox, splitStrokeByEraser } from '../strokeRenderer';
import { getTheme } from '../themes';
import { computeWheelZoom, stepZoom } from '../zoom';
import type { Page, Stroke, StrokePoint } from '../../types/note';

function pts(coords: [number, number][]): StrokePoint[] {
  return coords.map(([x, y], i) => ({
    x,
    y,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    t: i * 16,
  }));
}

describe('InkFolio engine', () => {
  describe('recognizeShape', () => {
    it('recognizes a straight horizontal line and snaps angle', () => {
      const linePts = pts([
        [50, 100],
        [90, 102],
        [130, 99],
        [170, 101],
        [210, 103],
      ]);
      const shape = recognizeShape(linePts);
      expect(shape).not.toBeNull();
      expect(shape?.kind).toBe('line');
      expect(shape?.points).toHaveLength(2);
      expect(Math.abs(shape!.points[1].y - shape!.points[0].y)).toBeLessThan(1);
    });

    it('recognizes a single-stroke arrow', () => {
      const arrowPts = pts([
        [40, 200],
        [90, 200],
        [140, 200],
        [190, 200],
        [220, 200],
        [195, 182],
        [220, 200],
        [195, 218],
      ]);
      const shape = recognizeShape(arrowPts);
      expect(shape).not.toBeNull();
      expect(shape?.kind).toBe('arrow');
    });

    it('recognizes a circle', () => {
      const circlePts: [number, number][] = [];
      const cx = 200;
      const cy = 200;
      const r = 60;
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        circlePts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      const shape = recognizeShape(pts(circlePts));
      expect(shape).not.toBeNull();
      expect(shape?.kind).toBe('circle');
      expect(Math.abs((shape?.rx ?? 0) - r)).toBeLessThan(5);
    });

    it('recognizes a rectangle', () => {
      const rectPts = pts([
        [100, 100],
        [160, 101],
        [220, 100],
        [221, 150],
        [220, 200],
        [160, 199],
        [100, 200],
        [99, 150],
        [101, 102],
      ]);
      const shape = recognizeShape(rectPts);
      expect(shape).not.toBeNull();
      expect(shape?.kind).toBe('rectangle');
      expect(shape?.points).toHaveLength(4);
    });

    it('recognizes a triangle', () => {
      const triPts = pts([
        [150, 80],
        [190, 140],
        [230, 200],
        [150, 201],
        [70, 200],
        [110, 140],
        [149, 82],
      ]);
      const shape = recognizeShape(triPts);
      expect(shape).not.toBeNull();
      expect(shape?.kind).toBe('triangle');
      expect(shape?.points).toHaveLength(3);
    });

    it('returns null for wavy cursive handwriting', () => {
      const wavy = pts([
        [40, 100],
        [55, 85],
        [70, 115],
        [85, 85],
        [100, 115],
        [115, 85],
        [130, 115],
        [145, 90],
      ]);
      expect(recognizeShape(wavy)).toBeNull();
    });
  });

  describe('isScratchOutGesture', () => {
    const existing: Stroke = {
      id: 'stroke-1',
      tool: 'ballpoint',
      color: '#18181b',
      size: 3,
      opacity: 1,
      points: pts([
        [100, 100],
        [140, 100],
        [180, 100],
      ]),
      bbox: computeBBox(
        [
          { x: 100, y: 100 },
          { x: 180, y: 100 },
        ],
        8
      ),
    };

    it('detects scribble over an existing stroke', () => {
      const scribble = pts([
        [105, 85],
        [130, 115],
        [110, 88],
        [140, 118],
        [115, 90],
        [150, 116],
        [120, 88],
        [155, 114],
        [125, 90],
        [160, 112],
      ]);
      const res = isScratchOutGesture(scribble, [existing]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('stroke-1');
    });

    it('does not trigger on empty space', () => {
      const scribble = pts([
        [305, 385],
        [330, 415],
        [310, 388],
        [340, 418],
        [315, 390],
        [350, 416],
        [320, 388],
        [355, 414],
        [325, 390],
        [360, 412],
      ]);
      const res = isScratchOutGesture(scribble, [existing]);
      expect(res.triggered).toBe(false);
    });

    it('does not trigger on a normal curved stroke', () => {
      const curve = pts([
        [100, 100],
        [115, 95],
        [130, 93],
        [145, 95],
        [160, 100],
        [175, 108],
      ]);
      const res = isScratchOutGesture(curve, [existing]);
      expect(res.triggered).toBe(false);
    });

    it('detects smooth rounded U-loop and 45-degree diagonal scratch-out scribbles', () => {
      // Smooth rounded back-and-forth loops without sharp V corners
      const uLoops: [number, number][] = [];
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * Math.PI * 3.5;
        uLoops.push([140 + Math.sin(t) * 32, 92 + (i / 48) * 18]);
      }
      expect(isScratchOutGesture(pts(uLoops), [existing]).triggered).toBe(true);

      // Diagonal 45-degree back-and-forth scribble
      const diag: [number, number][] = [
        [110, 82],
        [152, 124],
        [114, 86],
        [156, 122],
        [118, 84],
        [158, 126],
        [120, 88],
      ];
      const diagRes = isScratchOutGesture(pts(diag), [existing]);
      expect(diagRes.triggered).toBe(true);
      expect(diagRes.erasedIds).toContain('stroke-1');
    });

    it('does not trigger on cursive left-to-right wavy writing over an existing stroke', () => {
      const cursive: [number, number][] = [];
      for (let i = 0; i <= 30; i++) {
        cursive.push([95 + i * 4, 100 + Math.sin(i * 0.7) * 7]);
      }
      expect(isScratchOutGesture(pts(cursive), [existing]).triggered).toBe(false);
    });

    it('ignores scribbling from highlighters or steeply tilted pencil shading', () => {
      const scribble = pts([
        [105, 85],
        [130, 115],
        [110, 88],
        [140, 118],
        [115, 90],
        [150, 116],
        [120, 88],
        [155, 114],
      ]);
      expect(isScratchOutGesture(scribble, [existing], 'highlighter').triggered).toBe(false);

      const tiltedPencil: StrokePoint[] = scribble.map((p) => ({ ...p, tiltX: 28, tiltY: 10 }));
      expect(isScratchOutGesture(tiltedPencil, [existing], 'pencil').triggered).toBe(false);
    });

    it('detects a long fast wavy cross-out over a single stroke (~1100+ px/s)', () => {
      const longExisting: Stroke = {
        ...existing,
        id: 'long-target',
        points: pts([
          [80, 100],
          [280, 100],
          [490, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 100 },
            { x: 490, y: 100 },
          ],
          8
        ),
      };

      const fastWave: StrokePoint[] = [];
      const steps = 45;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        fastWave.push({
          x: 70 + frac * 440,
          y: 100 + Math.sin(frac * Math.PI * 9) * 18,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }

      const res = isScratchOutGesture(fastWave, [longExisting]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('long-target');
    });

    it('detects a long moderate-speed wavy cross-out spanning multiple strokes', () => {
      const multiStrokes: Stroke[] = [
        existing,
        {
          ...existing,
          id: 'stroke-2',
          points: pts([
            [210, 100],
            [290, 100],
          ]),
          bbox: computeBBox(
            [
              { x: 210, y: 100 },
              { x: 290, y: 100 },
            ],
            8
          ),
        },
        {
          ...existing,
          id: 'stroke-3',
          points: pts([
            [320, 100],
            [400, 100],
          ]),
          bbox: computeBBox(
            [
              { x: 320, y: 100 },
              { x: 400, y: 100 },
            ],
            8
          ),
        },
      ];

      const moderateWave: StrokePoint[] = [];
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        moderateWave.push({
          x: 90 + frac * 340,
          y: 100 + Math.sin(frac * Math.PI * 8) * 16,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 28,
        });
      }

      const res = isScratchOutGesture(moderateWave, multiStrokes);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toEqual(expect.arrayContaining(['stroke-1', 'stroke-2', 'stroke-3']));
    });

    it('does not erase a single x-axis line when slowly sketching a 2-cycle sine wave', () => {
      const xAxis: Stroke = {
        ...existing,
        id: 'x-axis',
        points: pts([
          [80, 100],
          [380, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 100 },
            { x: 380, y: 100 },
          ],
          8
        ),
      };

      const slowSine: StrokePoint[] = [];
      const steps = 32;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        slowSine.push({
          x: 90 + frac * 260,
          y: 100 + Math.sin(frac * Math.PI * 4) * 22,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 34, // ~320 px/s
        });
      }

      const res = isScratchOutGesture(slowSine, [xAxis]);
      expect(res.triggered).toBe(false);
    });

    it('does not erase neighboring strokes when writing cursive letters m or digit 8', () => {
      // Simulate an existing letter just to the left whose tail comes near (x=100, y=100)
      const leftNeighbor: Stroke = {
        ...existing,
        id: 'left-neighbor',
        points: pts([
          [60, 100],
          [82, 95],
          [98, 102],
        ]),
        bbox: computeBBox(
          [
            { x: 60, y: 95 },
            { x: 98, y: 102 },
          ],
          8
        ),
      };

      // Cursive "m" written next to it, starting at x=100 (grazing tail of leftNeighbor)
      const letterM: [number, number][] = [];
      for (let i = 0; i <= 36; i++) {
        const frac = i / 36;
        letterM.push([100 + frac * 52, 100 - Math.abs(Math.sin(frac * Math.PI * 3)) * 18]);
      }
      expect(isScratchOutGesture(pts(letterM), [leftNeighbor]).triggered).toBe(false);

      // Looped digit "8" touching the tail of leftNeighbor (small compact figure)
      const digit8: [number, number][] = [];
      for (let i = 0; i <= 32; i++) {
        const t = (i / 32) * Math.PI * 2;
        digit8.push([106 + Math.sin(t) * 10, 100 + Math.sin(2 * t) * 18]);
      }
      expect(isScratchOutGesture(pts(digit8), [leftNeighbor]).triggered).toBe(false);

      // Even when a figure "8" is written directly ON TOP of an existing stroke/letter (e.g. rewriting 0 -> 8)
      const digit8OnTop: [number, number][] = [];
      for (let i = 0; i <= 36; i++) {
        const t = (i / 36) * Math.PI * 2;
        digit8OnTop.push([140 + Math.sin(t) * 14, 100 + Math.sin(2 * t) * 22]);
      }
      expect(isScratchOutGesture(pts(digit8OnTop), [existing]).triggered).toBe(false);
    });

    it('does not erase existing strokes when writing single-stroke letters a, d, g, o directly on top', () => {
      // Single-stroke "o" directly over existing stroke
      const letterO: [number, number][] = [];
      for (let i = 0; i <= 24; i++) {
        const t = (i / 24) * Math.PI * 2;
        letterO.push([140 + Math.cos(t) * 14, 100 + Math.sin(t) * 14]);
      }
      expect(isScratchOutGesture(pts(letterO), [existing]).triggered).toBe(false);

      // Single-stroke cursive "d" (looped belly + tall stem up + stroke down + exit tail)
      const letterD: [number, number][] = [
        [152, 92],
        [140, 86],
        [128, 94],
        [126, 108],
        [138, 114],
        [152, 104],
        [156, 76],
        [158, 58],
        [157, 78],
        [156, 106],
        [164, 114],
        [174, 108],
      ];
      expect(isScratchOutGesture(pts(letterD), [existing]).triggered).toBe(false);

      // Single-stroke cursive "g" (round top belly + descending stem + bottom loop back up)
      const letterG: [number, number][] = [
        [150, 92],
        [138, 86],
        [128, 94],
        [130, 108],
        [142, 112],
        [152, 102],
        [154, 122],
        [150, 140],
        [138, 146],
        [130, 136],
        [138, 120],
        [158, 104],
        [172, 96],
      ];
      expect(isScratchOutGesture(pts(letterG), [existing]).triggered).toBe(false);

      // Single-stroke cursive "a" (round belly + stem down + exit tail)
      const letterA: [number, number][] = [
        [150, 94],
        [138, 88],
        [128, 96],
        [128, 108],
        [140, 114],
        [152, 104],
        [152, 92],
        [154, 110],
        [164, 116],
        [174, 108],
      ];
      expect(isScratchOutGesture(pts(letterA), [existing]).triggered).toBe(false);
    });

    it('does not erase when writing cursive "ao", "oa", or over-closed "o" next to existing letters', () => {
      const prevLetterC: Stroke = {
        ...existing,
        id: 'prev-c',
        points: pts([
          [116, 92],
          [104, 96],
          [102, 108],
          [114, 114],
        ]),
        bbox: computeBBox(
          [
            { x: 102, y: 92 },
            { x: 116, y: 114 },
          ],
          6
        ),
      };

      // Connected cursive "ao" written right next to / slightly brushing "c" (as in "cáo", "cao")
      const cursiveAO: [number, number][] = [
        [128, 94],
        [118, 90],
        [110, 98],
        [112, 110],
        [124, 114],
        [130, 102],
        [130, 92],
        [131, 112],
        [142, 110],
        [152, 94],
        [142, 90],
        [136, 100],
        [138, 112],
        [150, 114],
        [156, 102],
        [150, 92],
        [144, 96],
      ];
      expect(isScratchOutGesture(pts(cursiveAO), [prevLetterC, existing]).triggered).toBe(false);

      // Connected cursive "oa" written right next to existing stroke (as in "loạn", "khoa", "hoa")
      const cursiveOA: [number, number][] = [
        [126, 92],
        [114, 92],
        [108, 102],
        [114, 114],
        [126, 112],
        [130, 98],
        [122, 92],
        [138, 98],
        [152, 94],
        [142, 90],
        [134, 100],
        [136, 112],
        [148, 114],
        [154, 102],
        [154, 92],
        [156, 112],
        [164, 114],
      ];
      expect(isScratchOutGesture(pts(cursiveOA), [prevLetterC, existing]).triggered).toBe(false);

      // Over-closed single "o" (1.4 turns) written tightly next to existing stroke
      const overClosedO: [number, number][] = [];
      for (let i = 0; i <= 36; i++) {
        const theta = -Math.PI * 0.2 - (i / 36) * Math.PI * 2.8;
        overClosedO.push([125 + Math.cos(theta) * 14, 102 + Math.sin(theta) * 12]);
      }
      expect(isScratchOutGesture(pts(overClosedO), [prevLetterC, existing]).triggered).toBe(false);

      // Intentional dense circular/spiral scratch-out (3+ loops over existing stroke) still triggers
      const denseSpiral: [number, number][] = [];
      for (let i = 0; i <= 72; i++) {
        const theta = (i / 72) * Math.PI * 6.5;
        denseSpiral.push([140 + Math.cos(theta) * 28, 102 + Math.sin(theta) * 14]);
      }
      expect(isScratchOutGesture(pts(denseSpiral), [existing]).triggered).toBe(true);
      // And Hold-to-Shape must not hijack multi-loop spiral scratch-outs as circles/ellipses
      expect(recognizeShape(pts(denseSpiral))).toBeNull();
    });

    it('erases long 400px lines locally, large rectangle corners, narrow "1" strokes, and wide highlighters', () => {
      // 1. Local 90x36 scribble over a 400px horizontal axis line
      const longAxis: Stroke = {
        ...existing,
        id: 'long-axis',
        size: 3,
        points: pts([
          [50, 200],
          [450, 200],
        ]),
        bbox: computeBBox(
          [
            { x: 50, y: 200 },
            { x: 450, y: 200 },
          ],
          4
        ),
      };
      const localScribble = pts([
        [150, 182],
        [240, 218],
        [155, 184],
        [238, 216],
        [158, 186],
        [235, 214],
        [160, 188],
      ]);
      const axisRes = isScratchOutGesture(localScribble, [longAxis]);
      expect(axisRes.triggered).toBe(true);
      expect(axisRes.erasedIds).toContain('long-axis');

      // 2. Corner scratch-out over a 300x200 rectangle shape
      const bigRect: Stroke = {
        ...existing,
        id: 'big-rect',
        points: [],
        shape: {
          kind: 'rectangle',
          points: [
            { x: 100, y: 100 },
            { x: 400, y: 100 },
            { x: 400, y: 300 },
            { x: 100, y: 300 },
          ],
        },
        bbox: { minX: 96, minY: 96, maxX: 404, maxY: 304 },
      };
      const cornerScribble = pts([
        [75, 80],
        [135, 130],
        [78, 84],
        [132, 128],
        [80, 88],
        [130, 126],
        [82, 90],
      ]);
      const rectRes = isScratchOutGesture(cornerScribble, [bigRect]);
      expect(rectRes.triggered).toBe(true);
      expect(rectRes.erasedIds).toContain('big-rect');

      // 3. Wide 100px classic scribble centered over a narrow vertical "1"
      const digitOne: Stroke = {
        ...existing,
        id: 'digit-1',
        size: 3,
        points: pts([
          [200, 90],
          [200, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 200, y: 90 },
            { x: 200, y: 120 },
          ],
          4
        ),
      };
      const wideScribble = pts([
        [150, 96],
        [250, 110],
        [152, 98],
        [248, 112],
        [154, 100],
        [246, 114],
        [156, 102],
      ]);
      const oneRes = isScratchOutGesture(wideScribble, [digitOne]);
      expect(oneRes.triggered).toBe(true);
      expect(oneRes.erasedIds).toContain('digit-1');

      // 4. Scratch-out across the outer band of a wide highlighter stroke (size=10 -> visual halfWidth 15.5)
      const hlStroke: Stroke = {
        ...existing,
        id: 'hl-1',
        tool: 'highlighter',
        size: 10,
        opacity: 0.35,
        points: pts([
          [100, 200],
          [260, 200],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 200 },
            { x: 260, y: 200 },
          ],
          16
        ),
      };
      const hlScribble = pts([
        [130, 185],
        [210, 212],
        [134, 187],
        [208, 210],
        [138, 189],
        [206, 208],
      ]);
      const hlRes = isScratchOutGesture(hlScribble, [hlStroke]);
      expect(hlRes.triggered).toBe(true);
      expect(hlRes.erasedIds).toContain('hl-1');
    });

    it('does not erase text above a fast wavy underline (~~~) or a table line under slow tall cursive', () => {
      // Three letters sitting above y=100; wavy underline drawn strictly below at y=104..128
      const lettersAbove: Stroke[] = [0, 1, 2].map((idx) => {
        const x = 100 + idx * 55;
        const p = pts([
          [x, 76],
          [x + 12, 98],
        ]);
        return {
          ...existing,
          id: `above-${idx}`,
          points: p,
          bbox: computeBBox(p, 4),
        };
      });
      const wavyUnderline: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const frac = i / 48;
        wavyUnderline.push({
          x: 90 + frac * 180,
          y: 116 + Math.sin(frac * Math.PI * 7) * 12,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 8, // ~500+ px/s
        });
      }
      expect(isScratchOutGesture(wavyUnderline, lettersAbove).triggered).toBe(false);

      // Slow tall cursive word written sitting on top of a horizontal table line (y=120)
      const tableLine: Stroke = {
        ...existing,
        id: 'table-line',
        points: pts([
          [80, 120],
          [320, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 120 },
            { x: 320, y: 120 },
          ],
          4
        ),
      };
      const tallSlowWord: StrokePoint[] = [];
      for (let i = 0; i <= 80; i++) {
        const frac = i / 80;
        tallSlowWord.push({
          x: 90 + frac * 190,
          y: 104 + Math.sin(frac * Math.PI * 9) * 15, // spans y=89..119 (all above y=120)
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 35, // slow writing (~110 px/s)
        });
      }
      expect(isScratchOutGesture(tallSlowWord, [tableLine]).triggered).toBe(false);
    });

    it('does not erase when writing a connected Vietnamese cursive word ("mình" / "minimum") brushing an existing word', () => {
      const prevWord: Stroke = {
        ...existing,
        id: 'prev-word',
        points: pts([
          [40, 105],
          [75, 102],
          [98, 106],
        ]),
        bbox: computeBBox(
          [
            { x: 40, y: 102 },
            { x: 98, y: 106 },
          ],
          8
        ),
      };

      // Connected 7-arch cursive word (w=155px, h=24px) starting right at prevWord's end
      const word: StrokePoint[] = [];
      const steps = 70;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        word.push({
          x: 96 + frac * 155,
          y: 102 + Math.sin(frac * Math.PI * 7) * 12,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 16,
        });
      }
      expect(isScratchOutGesture(word, [prevWord]).triggered).toBe(false);
    });

    it('does not erase a worksheet underline stroke when writing a slow cursive word directly along it', () => {
      const underline: Stroke = {
        ...existing,
        id: 'worksheet-line',
        points: pts([
          [80, 112],
          [280, 112],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 112 },
            { x: 280, y: 112 },
          ],
          8
        ),
      };

      const slowWord: StrokePoint[] = [];
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        slowWord.push({
          x: 95 + frac * 170,
          y: 102 + Math.sin(frac * Math.PI * 6) * 11,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 16, // ~260 px/s
        });
      }
      expect(isScratchOutGesture(slowWord, [underline]).triggered).toBe(false);
    });

    it('erases an entire row of digits 1..10 including enclosed digits between sparse wave troughs', () => {
      // Simulate 10 spaced character strokes across x=60..420, y=90..130 (like "1 2 3 4 5 6 7 8 9 10")
      const digits: Stroke[] = Array.from({ length: 10 }, (_, idx) => {
        const cx = 65 + idx * 40;
        const p = pts([
          [cx, 94],
          [cx + 6, 110],
          [cx + 2, 126],
        ]);
        return {
          ...existing,
          id: `digit-${idx + 1}`,
          points: p,
          bbox: computeBBox(p, 8),
        };
      });

      // Sparse 2-cycle wave crossing over the row (passes over ~half directly, encloses all 10 vertically & horizontally)
      const sparseWave: StrokePoint[] = [];
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        sparseWave.push({
          x: 45 + frac * 410,
          y: 110 - Math.sin(frac * Math.PI * 3.5) * 38,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 14, // natural brisk swipe (~730 px/s)
        });
      }

      const res = isScratchOutGesture(sparseWave, digits);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toHaveLength(10);
      expect(res.erasedIds).toEqual(expect.arrayContaining(digits.map((d) => d.id)));
    });

    it('detects a short sharp zig-zag scratch-out (< 140px) over a short word', () => {
      const shortWord: Stroke = {
        ...existing,
        id: 'short-word',
        points: pts([
          [110, 100],
          [145, 100],
          [180, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 110, y: 100 },
            { x: 180, y: 100 },
          ],
          8
        ),
      };

      // 90px wide, 28px tall sharp zig-zag (\/\/\/) with majorAxis.reversals === 0
      const shortZigZag = pts([
        [102, 86],
        [117, 114],
        [132, 86],
        [147, 114],
        [162, 86],
        [177, 114],
        [192, 86],
      ]);

      const res = isScratchOutGesture(shortZigZag, [shortWord]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('short-word');
    });

    it('does not erase a neighbor when writing a pointy "W"/"m" or square symbol grazing its edge', () => {
      // Existing short stroke/accent just to the left of the new letter
      const leftNeighbor: Stroke = {
        ...existing,
        id: 'edge-neighbor',
        points: pts([
          [88, 92],
          [100, 102],
          [106, 112],
        ]),
        bbox: computeBBox(
          [
            { x: 88, y: 92 },
            { x: 106, y: 112 },
          ],
          8
        ),
      };

      // Pointy "W"/"m"-like stroke whose left leg grazes leftNeighbor, rest continues right into blank space
      const pointyWord = pts([
        [102, 86],
        [114, 114],
        [126, 86],
        [138, 114],
        [150, 86],
        [162, 114],
        [174, 86],
      ]);
      expect(isScratchOutGesture(pointyWord, [leftNeighbor]).triggered).toBe(false);

      // Tall/square handwritten "E" / "3"-like symbol grazing the right side of leftNeighbor
      const squareSymbol = pts([
        [104, 82],
        [132, 84],
        [106, 98],
        [134, 100],
        [106, 114],
        [136, 116],
      ]);
      expect(isScratchOutGesture(squareSymbol, [leftNeighbor]).triggered).toBe(false);
    });

    it('does not erase 3 nearby strokes when slowly writing a connected cursive word across them', () => {
      // 3 small descender/accent strokes from an adjacent line
      const nearbyStrokes: Stroke[] = [0, 1, 2].map((idx) => {
        const cx = 120 + idx * 65;
        const p = pts([
          [cx, 96],
          [cx + 8, 104],
          [cx + 4, 112],
        ]);
        return {
          ...existing,
          id: `descender-${idx}`,
          points: p,
          bbox: computeBBox(p, 8),
        };
      });

      // Slow deliberate connected cursive word (~210 px/s, moderate height 24px)
      const slowCursive: StrokePoint[] = [];
      const steps = 60;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        slowCursive.push({
          x: 105 + frac * 185,
          y: 104 + Math.sin(frac * Math.PI * 5) * 12,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 22, // 1320ms total -> ~210 px/s
        });
      }

      expect(isScratchOutGesture(slowCursive, nearbyStrokes).triggered).toBe(false);
    });

    it('uses PCA-oriented OBB for band enclosure so diagonal scratch-outs do not erase corner neighbors', () => {
      // Target strokes laid out along a 45-degree diagonal from (100, 100) to (220, 220)
      const diagTarget1: Stroke = {
        ...existing,
        id: 'diag-1',
        points: pts([
          [115, 110],
          [125, 125],
        ]),
        bbox: computeBBox(
          [
            { x: 115, y: 110 },
            { x: 125, y: 125 },
          ],
          8
        ),
      };
      const diagTarget2: Stroke = {
        ...existing,
        id: 'diag-2',
        points: pts([
          [195, 190],
          [205, 205],
        ]),
        bbox: computeBBox(
          [
            { x: 195, y: 190 },
            { x: 205, y: 205 },
          ],
          8
        ),
      };
      // Untouched neighbor sitting inside the AABB top-right corner (200, 110), far from the 45° band
      const cornerNeighbor: Stroke = {
        ...existing,
        id: 'corner-neighbor',
        points: pts([
          [195, 108],
          [208, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 195, y: 108 },
            { x: 208, y: 120 },
          ],
          8
        ),
      };

      const diagScratch = pts([
        [100, 100],
        [220, 220],
        [104, 108],
        [216, 212],
        [108, 100],
        [222, 218],
        [110, 112],
      ]);

      const res = isScratchOutGesture(diagScratch, [diagTarget1, diagTarget2, cornerNeighbor]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toEqual(expect.arrayContaining(['diag-1', 'diag-2']));
      expect(res.erasedIds).not.toContain('corner-neighbor');
    });

    it('scales thresholds by zoom so small logical scribbles at 3x zoom still trigger', () => {
      const zoomedTarget: Stroke = {
        ...existing,
        id: 'zoomed-target',
        size: 1.5,
        points: pts([
          [100, 100],
          [107, 100],
          [114, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 100 },
            { x: 114, y: 100 },
          ],
          4
        ),
      };

      // In world units this scribble is only ~12x6px (pathLen ~52 < 65, diag ~13.4 < 16),
      // so it does not trigger at 1x zoom, but at 3x zoom it is ~156 CSS px and triggers cleanly.
      const smallWorldScribble = pts([
        [101, 97],
        [108, 103],
        [102, 97],
        [110, 103],
        [103, 97],
        [111, 103],
        [104, 97],
        [113, 103],
        [105, 97],
      ]);

      expect(isScratchOutGesture(smallWorldScribble, [zoomedTarget], 'ballpoint', 1).triggered).toBe(
        false
      );
      const resZoomed = isScratchOutGesture(smallWorldScribble, [zoomedTarget], 'ballpoint', 3);
      expect(resZoomed.triggered).toBe(true);
      expect(resZoomed.erasedIds).toContain('zoomed-target');
    });

    it('preserves fast wavy scratch-out detection even when the user pauses before lifting the pen', () => {
      const longExisting: Stroke = {
        ...existing,
        id: 'pause-target',
        points: pts([
          [80, 100],
          [280, 100],
          [490, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 100 },
            { x: 490, y: 100 },
          ],
          8
        ),
      };

      const waveWithPause: StrokePoint[] = [];
      const steps = 45;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        waveWithPause.push({
          x: 70 + frac * 440,
          y: 100 + Math.sin(frac * Math.PI * 9) * 18,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }
      // Simulate 450ms stationary pause at the end before pointerup
      const last = waveWithPause[waveWithPause.length - 1];
      waveWithPause.push({ ...last, t: last.t + 450 });

      const res = isScratchOutGesture(waveWithPause, [longExisting]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('pause-target');
    });

    it('detects quick 3-pass Z-scratch across a word while ignoring a Z sitting on an underline or grazing a neighbor', () => {
      const interp = (verts: [number, number][], perSeg = 10, dt = 8, tilt = 0): StrokePoint[] => {
        const out: StrokePoint[] = [];
        let t = 0;
        for (let i = 0; i < verts.length - 1; i++) {
          const [x0, y0] = verts[i];
          const [x1, y1] = verts[i + 1];
          const steps = i === verts.length - 2 ? perSeg : perSeg - 1;
          for (let s = 0; s <= steps; s++) {
            const f = s / perSeg;
            out.push({
              x: x0 + (x1 - x0) * f,
              y: y0 + (y1 - y0) * f,
              pressure: 0.5,
              tiltX: tilt,
              tiltY: 0,
              t,
            });
            t += dt;
          }
        }
        return out;
      };

      const zScratch = interp([
        [95, 90],
        [185, 90],
        [100, 108],
        [185, 108],
      ]);
      const res = isScratchOutGesture(zScratch, [existing]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('stroke-1');

      // Letter "Z" sitting above a worksheet underline (does not cross interior)
      const underline: Stroke = {
        ...existing,
        id: 'z-underline',
        points: pts([
          [90, 118],
          [200, 118],
        ]),
        bbox: computeBBox(
          [
            { x: 90, y: 118 },
            { x: 200, y: 118 },
          ],
          4
        ),
      };
      const letterZAbove = interp([
        [110, 88],
        [152, 88],
        [110, 114],
        [152, 114],
      ]);
      expect(isScratchOutGesture(letterZAbove, [underline]).triggered).toBe(false);

      // Letter "Z" merely grazing a left neighbor's edge
      const leftNeighbor: Stroke = {
        ...existing,
        id: 'z-left',
        points: pts([
          [60, 92],
          [98, 106],
        ]),
        bbox: computeBBox(
          [
            { x: 60, y: 92 },
            { x: 98, y: 106 },
          ],
          6
        ),
      };
      const letterZGrazing = interp([
        [96, 88],
        [160, 88],
        [98, 114],
        [162, 114],
      ]);
      expect(isScratchOutGesture(letterZGrazing, [leftNeighbor]).triggered).toBe(false);
    });

    it('detects 4-pass smooth rounded horizontal loops with vertical wobble', () => {
      const wobbleLoops: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const f = i / 48;
        wobbleLoops.push({
          x: 140 + Math.sin(f * Math.PI * 3.1) * 45,
          y: 100 + Math.sin(f * Math.PI * 2.5) * 14,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }
      const res = isScratchOutGesture(wobbleLoops, [existing]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('stroke-1');
    });

    it('eliminates the medium 105-139px zig-zag/wave dead zone while protecting pointy W on underline', () => {
      const mediumTarget: Stroke = {
        ...existing,
        id: 'med-word',
        points: pts([
          [100, 100],
          [200, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
          8
        ),
      };

      // ~108° sharp V zig-zag spanning 108px
      const zigPts: StrokePoint[] = [];
      const verts: [number, number][] = [
        [95, 88],
        [113, 112],
        [131, 88],
        [149, 112],
        [167, 88],
        [185, 112],
        [203, 88],
      ];
      let t = 0;
      for (let i = 0; i < verts.length - 1; i++) {
        const [x0, y0] = verts[i];
        const [x1, y1] = verts[i + 1];
        for (let s = 0; s < (i === verts.length - 2 ? 9 : 8); s++) {
          const f = s / 8;
          zigPts.push({ x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, pressure: 0.5, tiltX: 0, tiltY: 0, t });
          t += 8;
        }
      }
      expect(isScratchOutGesture(zigPts, [mediumTarget]).triggered).toBe(true);

      // Smooth 120Hz sinusoidal 110px wave crossing the target
      const smoothWave: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const f = i / 48;
        smoothWave.push({
          x: 95 + f * 110,
          y: 100 + Math.sin(f * Math.PI * 5.5) * 14,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }
      expect(isScratchOutGesture(smoothWave, [mediumTarget]).triggered).toBe(true);

      // Pointy "W" sitting strictly above a horizontal underline must NOT erase it
      const underline: Stroke = {
        ...existing,
        id: 'w-underline',
        points: pts([
          [90, 120],
          [220, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 90, y: 120 },
            { x: 220, y: 120 },
          ],
          4
        ),
      };
      const wAbove = zigPts.map((p) => ({ ...p, y: p.y - 4 }));
      expect(isScratchOutGesture(wAbove, [underline]).triggered).toBe(false);
    });

    it('allows natural pencil scratch-out at 22 deg tilt while still blocking steep shading', () => {
      const base = pts([
        [105, 85],
        [135, 115],
        [110, 88],
        [145, 118],
        [115, 90],
        [155, 116],
        [120, 88],
        [160, 114],
      ]);
      const naturalPencil: StrokePoint[] = base.map((p) => ({ ...p, tiltX: 22, tiltY: 0 }));
      expect(isScratchOutGesture(naturalPencil, [existing], 'pencil').triggered).toBe(true);

      const steepShading: StrokePoint[] = base.map((p) => ({ ...p, tiltX: 30, tiltY: 12 }));
      expect(isScratchOutGesture(steepShading, [existing], 'pencil').triggered).toBe(false);
    });

    it('detects a deliberate slow mouse wave (~185 px/s, 6 half-cycles) crossing a single long stroke', () => {
      const longLine: Stroke = {
        ...existing,
        id: 'long-slow-target',
        points: pts([
          [95, 100],
          [340, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 95, y: 100 },
            { x: 340, y: 100 },
          ],
          8
        ),
      };
      const slowWave: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const f = i / 48;
        slowWave.push({
          x: 90 + f * 260,
          y: 100 + Math.sin(f * Math.PI * 6) * 16,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 40,
        });
      }
      const res = isScratchOutGesture(slowWave, [longLine]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('long-slow-target');
    });

    it('checks local interior crossing on multi-point tall curved strokes', () => {
      // Tall C-like stroke whose full center is around y=160, while upper horizontal segment lies at y=100
      const tallStroke: Stroke = {
        ...existing,
        id: 'tall-multi-pt',
        points: pts([
          [100, 100],
          [150, 100],
          [200, 100],
          [210, 180],
          [190, 220],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 100 },
            { x: 210, y: 220 },
          ],
          8
        ),
      };
      const upperCrossWave: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const f = i / 48;
        upperCrossWave.push({
          x: 92 + f * 120,
          y: 100 + Math.sin(f * Math.PI * 5.5) * 14,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }
      const res = isScratchOutGesture(upperCrossWave, [tallStroke]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toContain('tall-multi-pt');
    });

    it('safely rejects non-finite (NaN / Infinity) coordinates in candidatePoints', () => {
      const badPts: StrokePoint[] = [
        { x: 100, y: 90, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 },
        { x: Number.NaN, y: 110, pressure: 0.5, tiltX: 0, tiltY: 0, t: 10 },
        { x: 140, y: 90, pressure: 0.5, tiltX: 0, tiltY: 0, t: 20 },
        { x: 180, y: 110, pressure: 0.5, tiltX: 0, tiltY: 0, t: 30 },
        { x: 120, y: 90, pressure: 0.5, tiltX: 0, tiltY: 0, t: 40 },
        { x: 160, y: 110, pressure: 0.5, tiltX: 0, tiltY: 0, t: 50 },
      ];
      expect(isScratchOutGesture(badPts, [existing])).toEqual({ triggered: false, erasedIds: [] });

      const infPts = badPts.map((p, idx) => (idx === 2 ? { ...p, y: Number.POSITIVE_INFINITY } : p));
      expect(isScratchOutGesture(infPts, [existing])).toEqual({ triggered: false, erasedIds: [] });
    });

    it('rejects monotone-winding double-circles around a word and continuous looped cursive ("ello")', () => {
      const wordStrokes: Stroke[] = [
        {
          ...existing,
          id: 'w1',
          points: pts([
            [105, 102],
            [105, 122],
            [128, 118],
          ]),
          bbox: computeBBox(
            [
              { x: 105, y: 102 },
              { x: 128, y: 122 },
            ],
            4
          ),
        },
        {
          ...existing,
          id: 'w2',
          points: pts([
            [140, 120],
            [155, 104],
            [172, 120],
          ]),
          bbox: computeBBox(
            [
              { x: 140, y: 104 },
              { x: 172, y: 120 },
            ],
            4
          ),
        },
        {
          ...existing,
          id: 'w3',
          points: pts([
            [185, 104],
            [185, 122],
            [210, 112],
          ]),
          bbox: computeBBox(
            [
              { x: 185, y: 104 },
              { x: 210, y: 122 },
            ],
            4
          ),
        },
      ];

      // Wide double-circle (2.2 loops) around word
      const dblCircle: StrokePoint[] = [];
      for (let i = 0; i <= 75; i++) {
        const a = (i / 75) * Math.PI * 2 * 2.2;
        dblCircle.push({
          x: 160 + (68 + (i / 75) * 4) * Math.cos(a),
          y: 113 + (20 + (i / 75) * 2) * Math.sin(a),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 12,
        });
      }
      expect(isScratchOutGesture(dblCircle, wordStrokes).triggered).toBe(false);

      // Tight double-circle brushing top/bottom of word
      const tightDbl: StrokePoint[] = [];
      for (let i = 0; i <= 75; i++) {
        const a = (i / 75) * Math.PI * 2 * 2.2;
        tightDbl.push({
          x: 160 + 55 * Math.cos(a),
          y: 113 + 11 * Math.sin(a),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 12,
        });
      }
      expect(isScratchOutGesture(tightDbl, wordStrokes).triggered).toBe(false);

      // Looped cursive "ello" written directly over a baseline stroke
      const baseline: Stroke = {
        ...existing,
        id: 'base-ello',
        points: pts([
          [80, 120],
          [240, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 120 },
            { x: 240, y: 120 },
          ],
          4
        ),
      };
      const ello: StrokePoint[] = [];
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const ph = u * Math.PI * 8;
        ello.push({
          x: 100 + u * 110 - 8 * Math.sin(ph),
          y: 115 - 16 * Math.cos(ph),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 9,
        });
      }
      expect(isScratchOutGesture(ello, [baseline]).triggered).toBe(false);
    });

    it('protects wide highlighter bands from normal writing ("Z", "mmm", "ello") while allowing classic scribbles', () => {
      const interp = (verts: [number, number][], stepPx = 4, speed = 500): StrokePoint[] => {
        const out: StrokePoint[] = [];
        let t = 5000;
        for (let i = 0; i < verts.length; i++) {
          const [x, y] = verts[i];
          if (i === 0) {
            out.push({ x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t });
            continue;
          }
          const [px, py] = verts[i - 1];
          const d = Math.hypot(x - px, y - py);
          const n = Math.max(1, Math.round(d / stepPx));
          for (let k = 1; k <= n; k++) {
            const u = k / n;
            t += (d / n / speed) * 1000;
            out.push({
              x: px + (x - px) * u,
              y: py + (y - py) * u,
              pressure: 0.5,
              tiltX: 0,
              tiltY: 0,
              t,
            });
          }
        }
        return out;
      };

      const hlBand: Stroke = {
        ...existing,
        id: 'hl-wide',
        tool: 'highlighter',
        size: 16,
        opacity: 0.4,
        points: interp([
          [80, 120],
          [260, 120],
        ]),
        bbox: { minX: 55, minY: 95, maxX: 285, maxY: 145 },
      };

      const zPts = interp(
        [
          [130, 108],
          [175, 108],
          [130, 132],
          [175, 132],
        ],
        3,
        450
      );
      expect(isScratchOutGesture(zPts, [hlBand]).triggered).toBe(false);

      const mmm: StrokePoint[] = [];
      for (let i = 0; i <= 70; i++) {
        const u = i / 70;
        mmm.push({
          x: 100 + u * 130,
          y: 120 + 15 * Math.sin(u * Math.PI * 6),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 8,
        });
      }
      expect(isScratchOutGesture(mmm, [hlBand]).triggered).toBe(false);

      const ello: StrokePoint[] = [];
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const ph = u * Math.PI * 8;
        ello.push({
          x: 100 + u * 110 - 8 * Math.sin(ph),
          y: 120 - 16 * Math.cos(ph),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 9,
        });
      }
      expect(isScratchOutGesture(ello, [hlBand]).triggered).toBe(false);

      const realScribble = interp(
        [
          [100, 110],
          [215, 112],
          [102, 118],
          [214, 122],
          [101, 128],
        ],
        4,
        650
      );
      expect(isScratchOutGesture(realScribble, [hlBand]).triggered).toBe(true);
    });

    it('rejects fast cursive "mmm" dipping slightly below a baseline stroke', () => {
      const horizLine: Stroke = {
        ...existing,
        id: 'hl-base',
        points: pts([
          [80, 120],
          [240, 120],
        ]),
        bbox: computeBBox(
          [
            { x: 80, y: 120 },
            { x: 240, y: 120 },
          ],
          4
        ),
      };
      const fastMmm: StrokePoint[] = [];
      for (let i = 0; i <= 60; i++) {
        const u = i / 60;
        fastMmm.push({
          x: 100 + u * 120,
          y: 115 + 15 * Math.sin(u * Math.PI * 6),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 5000 + i * 6,
        });
      }
      expect(isScratchOutGesture(fastMmm, [horizLine]).triggered).toBe(false);

      // Same baseline densely interpolated every 4px must produce identical rejection (point-density invariance)
      const densePts: StrokePoint[] = [];
      for (let x = 80; x <= 240; x += 4) {
        densePts.push({ x, y: 120, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1000 + x });
      }
      const denseHorizLine: Stroke = {
        ...existing,
        id: 'hl-base-dense',
        size: 2.5,
        points: densePts,
        bbox: { minX: 77.5, minY: 117.5, maxX: 242.5, maxY: 122.5 },
      };
      expect(isScratchOutGesture(fastMmm, [denseHorizLine]).triggered).toBe(false);
    });

    it('supports natural rounded 3-pass Z-scratch in balanced/sensitive mode and blocks it in strict mode', () => {
      const wordStroke: Stroke = {
        ...existing,
        id: 'rz-word',
        points: pts([
          [105, 108],
          [155, 122],
          [210, 112],
        ]),
        bbox: computeBBox(
          [
            { x: 105, y: 108 },
            { x: 210, y: 122 },
          ],
          4
        ),
      };
      const lineSeg = (x0: number, y0: number, x1: number, y1: number, startT: number): StrokePoint[] => {
        const d = Math.hypot(x1 - x0, y1 - y0);
        const n = Math.max(1, Math.round(d / 4));
        const res: StrokePoint[] = [];
        for (let k = 0; k <= n; k++) {
          const u = k / n;
          res.push({
            x: x0 + (x1 - x0) * u,
            y: y0 + (y1 - y0) * u,
            pressure: 0.5,
            tiltX: 0,
            tiltY: 0,
            t: startT + (k * d) / n / 0.8,
          });
        }
        return res;
      };

      const roundedZ: StrokePoint[] = [...lineSeg(95, 106, 215, 106, 5000)];
      let t = roundedZ[roundedZ.length - 1].t;
      for (let a = -Math.PI / 2; a <= Math.PI / 2; a += Math.PI / 6) {
        t += 6;
        roundedZ.push({
          x: 215 + 6 * Math.cos(a),
          y: 112 + 6 * Math.sin(a),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t,
        });
      }
      roundedZ.push(...lineSeg(215, 118, 95, 118, t + 6));
      t = roundedZ[roundedZ.length - 1].t;
      for (let a = -Math.PI / 2; a <= Math.PI / 2; a += Math.PI / 6) {
        t += 6;
        roundedZ.push({
          x: 95 - 6 * Math.cos(a),
          y: 124 + 6 * Math.sin(a),
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t,
        });
      }
      roundedZ.push(...lineSeg(95, 130, 215, 130, t + 6));

      expect(isScratchOutGesture(roundedZ, [wordStroke], 'ballpoint', 1, 'balanced').triggered).toBe(true);
      expect(isScratchOutGesture(roundedZ, [wordStroke], 'ballpoint', 1, 'sensitive').triggered).toBe(true);
      expect(isScratchOutGesture(roundedZ, [wordStroke], 'ballpoint', 1, 'strict').triggered).toBe(false);
    });

    it('detects a short 60px vertical zig-zag over a short word in balanced mode', () => {
      const shortWord: Stroke = {
        ...existing,
        id: 'sw-60',
        points: pts([
          [110, 110],
          [165, 114],
        ]),
        bbox: computeBBox(
          [
            { x: 110, y: 110 },
            { x: 165, y: 114 },
          ],
          4
        ),
      };
      const verts: [number, number][] = [
        [108, 124],
        [120, 100],
        [132, 124],
        [144, 100],
        [156, 124],
        [168, 100],
      ];
      const zig: StrokePoint[] = [];
      let t = 5000;
      for (let i = 0; i < verts.length - 1; i++) {
        const [x0, y0] = verts[i];
        const [x1, y1] = verts[i + 1];
        const n = 9;
        for (let k = i === 0 ? 0 : 1; k <= n; k++) {
          const u = k / n;
          t += 6;
          zig.push({
            x: x0 + (x1 - x0) * u,
            y: y0 + (y1 - y0) * u,
            pressure: 0.5,
            tiltX: 0,
            tiltY: 0,
            t,
          });
        }
      }
      expect(isScratchOutGesture(zig, [shortWord], 'ballpoint', 1, 'balanced').triggered).toBe(true);
      expect(isScratchOutGesture(zig, [shortWord], 'ballpoint', 1, 'strict').triggered).toBe(false);
    });

    it('differentiates strict, balanced, and sensitive modes on a borderline single-stroke wave', () => {
      const line: Stroke = {
        ...existing,
        id: 'sens-line',
        points: pts([
          [100, 100],
          [195, 100],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 100 },
            { x: 195, y: 100 },
          ],
          4
        ),
      };
      // 98px span smooth wave: below balanced 105px, above sensitive 90px
      const wave98: StrokePoint[] = [];
      for (let i = 0; i <= 48; i++) {
        const f = i / 48;
        wave98.push({
          x: 98 + f * 98,
          y: 100 + Math.sin(f * Math.PI * 5.5) * 15,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: i * 10,
        });
      }
      expect(isScratchOutGesture(wave98, [line], 'ballpoint', 1, 'strict').triggered).toBe(false);
      expect(isScratchOutGesture(wave98, [line], 'ballpoint', 1, 'balanced').triggered).toBe(false);
      expect(isScratchOutGesture(wave98, [line], 'ballpoint', 1, 'sensitive').triggered).toBe(true);
    });

    it('bounds band enclosure to the hit span so a long trailing tail does not swallow distant punctuation', () => {
      const target1: Stroke = {
        ...existing,
        id: 'tail-t1',
        points: pts([
          [100, 104],
          [115, 118],
        ]),
        bbox: computeBBox(
          [
            { x: 100, y: 104 },
            { x: 115, y: 118 },
          ],
          4
        ),
      };
      const target2: Stroke = {
        ...existing,
        id: 'tail-t2',
        points: pts([
          [140, 104],
          [155, 118],
        ]),
        bbox: computeBBox(
          [
            { x: 140, y: 104 },
            { x: 155, y: 118 },
          ],
          4
        ),
      };
      // Distant period far inside the long overshoot tail at x=255
      const distantDot: Stroke = {
        ...existing,
        id: 'distant-dot',
        points: [{ x: 255, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1000 }],
        bbox: { minX: 253, minY: 98, maxX: 257, maxY: 102 },
      };
      // Scratch-out hits t1 & t2 at x=95..160, then sweeps out to x=280 along y=126 (missing dot at y=100)
      const tailScratch = pts([
        [95, 106],
        [160, 110],
        [96, 114],
        [162, 116],
        [96, 120],
        [280, 124],
        [280, 96],
      ]);
      const res = isScratchOutGesture(tailScratch, [target1, target2, distantDot]);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toEqual(expect.arrayContaining(['tail-t1', 'tail-t2']));
      expect(res.erasedIds).not.toContain('distant-dot');
    });
  });

  describe('detectInstantLassoGesture & isLeftMarginSwipe', () => {
    it('detects Instant Lasso loop around mature strokes (>= 1s old) and ignores fresh strokes (< 900ms) or empty space', () => {
      const targetPts: StrokePoint[] = [
        { x: 180, y: 180, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1000 },
        { x: 220, y: 200, pressure: 0.5, tiltX: 0, tiltY: 0, t: 1050 },
      ];
      const page: Page = {
        id: 'p-il',
        width: 794,
        height: 1123,
        template: 'blank',
        lineSpacing: 28,
        strokes: [
          {
            id: 'old-stroke',
            tool: 'ballpoint',
            color: '#18181b',
            size: 3,
            opacity: 1,
            points: targetPts,
            bbox: computeBBox(targetPts),
          },
        ],
        textBlocks: [],
        imageBlocks: [],
      };

      const loop: StrokePoint[] = Array.from({ length: 25 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        return {
          x: 200 + Math.cos(a) * 55,
          y: 190 + Math.sin(a) * 45,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          t: 2500 + i * 16,
        };
      });

      // Brand-new stroke (< 900ms delta): ignored so circled handwriting isn't converted to lasso
      expect(detectInstantLassoGesture(loop, page, 1500)).toBeNull();

      // Mature stroke (>= 900ms old): selects enclosed stroke
      const hit = detectInstantLassoGesture(loop, page, 2900);
      expect(hit).not.toBeNull();
      expect(hit?.strokeIds).toEqual(['old-stroke']);

      // Empty space loop: ignored
      const emptyLoop = loop.map((p) => ({ ...p, x: p.x + 300 }));
      expect(detectInstantLassoGesture(emptyLoop, page, 2900)).toBeNull();
    });

    it('detects left-margin horizontal swipe cleanly while ignoring mid-page or stroke-overlapping strokes', () => {
      const existing: Stroke = {
        id: 'margin-ink',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: pts([
          [16, 120],
          [80, 120],
        ]),
        bbox: computeBBox([
          { x: 16, y: 120 },
          { x: 80, y: 120 },
        ]),
      };

      const validSwipe = pts([
        [14, 300],
        [45, 302],
        [95, 301],
      ]);
      expect(isLeftMarginSwipe(validSwipe, [existing])).toEqual({ triggered: true, y: 300.5 });

      const midPageSwipe = pts([
        [80, 300],
        [160, 300],
      ]);
      expect(isLeftMarginSwipe(midPageSwipe, [existing]).triggered).toBe(false);

      const overlappingSwipe = pts([
        [14, 122],
        [90, 122],
      ]);
      expect(isLeftMarginSwipe(overlappingSwipe, [existing]).triggered).toBe(false);
    });
  });

  describe('splitStrokeByEraser', () => {
    it('splits a horizontal freehand stroke into two surviving segments when erased in the middle', () => {
      const p = pts(Array.from({ length: 11 }, (_, i) => [100 + i * 20, 100]));
      const stroke: Stroke = {
        id: 'split-1',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: p,
        bbox: computeBBox(p),
      };

      const split = splitStrokeByEraser(stroke, [{ x: 200, y: 100 }], 12);
      expect(split).not.toBeNull();
      expect(split?.length).toBe(2);
      expect(split![0].bbox.maxX).toBeLessThan(200);
      expect(split![1].bbox.minX).toBeGreaterThan(200);
    });

    it('shortens end or deletes completely when all points are erased, and splits ruler lines', () => {
      const p = pts(Array.from({ length: 6 }, (_, i) => [100 + i * 15, 100]));
      const stroke: Stroke = {
        id: 'split-2',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: p,
        bbox: computeBBox(p),
      };
      const shortened = splitStrokeByEraser(stroke, [{ x: 175, y: 100 }], 12);
      expect(shortened).toHaveLength(1);

      const erasedAll = splitStrokeByEraser(
        stroke,
        p.map((pt) => ({ x: pt.x, y: pt.y })),
        12
      );
      expect(erasedAll).toEqual([]);

      const rulerLine: Stroke = {
        id: 'ruler-1',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: pts([
          [100, 200],
          [300, 200],
        ]),
        bbox: { minX: 90, minY: 190, maxX: 310, maxY: 210 },
        shape: {
          kind: 'line',
          points: [
            { x: 100, y: 200 },
            { x: 300, y: 200 },
          ],
        },
      };
      const splitLine = splitStrokeByEraser(rulerLine, [{ x: 200, y: 200 }], 10);
      expect(splitLine).not.toBeNull();
      expect(splitLine?.length).toBe(2);
    });
  });

  describe('selectByLasso', () => {
    it('selects strokes inside polygon and ignores strokes outside', () => {
      const sInside: Stroke = {
        id: 'inside',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: pts([
          [120, 120],
          [150, 140],
        ]),
        bbox: { minX: 112, minY: 112, maxX: 158, maxY: 148 },
      };
      const sOutside: Stroke = {
        id: 'outside',
        tool: 'ballpoint',
        color: '#18181b',
        size: 3,
        opacity: 1,
        points: pts([
          [400, 400],
          [450, 420],
        ]),
        bbox: { minX: 392, minY: 392, maxX: 458, maxY: 428 },
      };
      const page: Page = {
        id: 'p1',
        width: 794,
        height: 1123,
        template: 'blank',
        lineSpacing: 28,
        strokes: [sInside, sOutside],
        textBlocks: [],
        imageBlocks: [],
      };
      const poly = [
        { x: 90, y: 90 },
        { x: 200, y: 90 },
        { x: 200, y: 200 },
        { x: 90, y: 200 },
      ];
      const sel = selectByLasso(poly, page);
      expect(sel).not.toBeNull();
      expect(sel?.strokeIds).toEqual(['inside']);
    });
  });

  describe('adaptInkColor', () => {
    it('inverts dark charcoal ink to light readable ink in dark mode', () => {
      const adapted = adaptInkColor('#18181b', true);
      // Expect high lightness hex (starts with #d or #e or #f)
      expect(adapted).not.toBe('#18181b');
      const r = parseInt(adapted.slice(1, 3), 16);
      const g = parseInt(adapted.slice(3, 5), 16);
      const b = parseInt(adapted.slice(5, 7), 16);
      expect((r + g + b) / 3).toBeGreaterThan(180);
    });

    it('keeps standard ink unchanged in light mode', () => {
      expect(adaptInkColor('#18181b', false)).toBe('#18181b');
      expect(adaptInkColor('#2563eb', false)).toBe('#2563eb');
    });
  });

  describe('renderMarkdownWithMath', () => {
    it('renders Markdown and preserves inline and display KaTeX math without mangling underscores', () => {
      const html = renderMarkdownWithMath(
        '**Công thức:** $a_1 + a_2$\n\n$$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$'
      );
      expect(html).toContain('<strong>Công thức:</strong>');
      expect(html).toContain('katex');
      expect(html).toContain('katex-display');
    });

    it('does not corrupt KaTeX output containing special replacement patterns like $$', () => {
      const html = renderMarkdownWithMath('$$\\text{\\$\\$}$$');
      expect(html).toContain('katex-display');
      expect(html).toContain('>$$<');
      expect(html).not.toContain('INKFOLIOMATHBLOCK');
    });
  });

  describe('themes, spacing presets, and pressure toggle', () => {
    it('returns distinct Dracula, Monokai, Nord, and Sepia themes', () => {
      expect(getTheme('dracula').paperBg).toBe('#282a36');
      expect(getTheme('dracula').isDark).toBe(true);
      expect(getTheme('monokai').paperBg).toBe('#272822');
      expect(getTheme('nord').paperBg).toBe('#2e3440');
      expect(getTheme('sepia').isDark).toBe(false);
    });

    it('maps and detects xs / small / medium / large / xl spacing per paper template and clamps custom values', () => {
      const xsRuled = getSpacingForTemplate('ruled', 'xs');
      const smallRuled = getSpacingForTemplate('ruled', 'small');
      const largeGrid = getSpacingForTemplate('grid', 'large');
      const xlRuled = getSpacingForTemplate('ruled', 'xl');
      expect(xsRuled).toBe(18);
      expect(smallRuled).toBe(24);
      expect(largeGrid).toBe(38);
      expect(xlRuled).toBe(54);
      expect(detectSpacingPreset('ruled', smallRuled)).toBe('small');
      expect(detectSpacingPreset('grid', largeGrid)).toBe('large');
      expect(detectSpacingPreset('ruled', xlRuled)).toBe('xl');
      expect(findExactSpacingPreset('ruled', 32)).toBe('medium');
      expect(findExactSpacingPreset('ruled', 34)).toBeNull();
      expect(clampLineSpacing(10)).toBe(16);
      expect(clampLineSpacing(90)).toBe(64);
      expect(clampLineSpacing(34.4)).toBe(34);
    });

    it('builds uniform-width stroke outline when usePressure is false', () => {
      const variedPts: StrokePoint[] = [
        { x: 0, y: 0, pressure: 0.1, tiltX: 0, tiltY: 0, t: 0 },
        { x: 40, y: 0, pressure: 0.95, tiltX: 0, tiltY: 0, t: 16 },
        { x: 80, y: 0, pressure: 0.15, tiltX: 0, tiltY: 0, t: 32 },
      ];
      const base: Stroke = {
        id: 'p-test',
        tool: 'fountain',
        color: '#18181b',
        size: 6,
        opacity: 1,
        points: variedPts,
        bbox: computeBBox(variedPts),
      };
      const withPressure = buildStrokeOutline({ ...base, usePressure: true });
      const withoutPressure = buildStrokeOutline({ ...base, usePressure: false });
      expect(withPressure.length).toBeGreaterThan(4);
      expect(withoutPressure.length).toBeGreaterThan(4);
      expect(withPressure).not.toEqual(withoutPressure);
    });
  });

  describe('ruler geometry and quick stamps', () => {
    it('snaps ruler angles near common benchmarks like 0, 45, and 90', () => {
      expect(snapRulerAngle(1.8)).toEqual({ angle: 0, snapped: true });
      expect(snapRulerAngle(43.9)).toEqual({ angle: 45, snapped: true });
      expect(snapRulerAngle(12.4)).toEqual({ angle: 12.4, snapped: false });
    });

    it('detects top/bottom ruler edge locks and projects points cleanly onto the edge', () => {
      const ruler = { visible: true, x: 400, y: 300, angle: 0, length: 400 };
      const topY = 300 - RULER_HEIGHT / 2;
      expect(detectRulerEdgeLock({ x: 350, y: topY - 4 }, ruler)).toBe('top');
      expect(detectRulerEdgeLock({ x: 350, y: 300 + RULER_HEIGHT / 2 + 5 }, ruler)).toBe('bottom');
      expect(detectRulerEdgeLock({ x: 350, y: 120 }, ruler)).toBeNull();

      const projected = projectPointOntoRulerEdge({ x: 450, y: topY - 8 }, ruler, 'top', 2);
      expect(projected.x).toBeCloseTo(450, 5);
      expect(projected.y).toBeCloseTo(topY - 2, 5);
    });

    it('creates valid geometry strokes for Oxy and unit-circle stamps', () => {
      const oxy = createStampStrokes('oxy', 400, 500, '#2563eb');
      expect(oxy.length).toBeGreaterThan(6);
      expect(oxy[0].shape?.kind).toBe('arrow');

      const unitCircle = createStampStrokes('unit-circle', 400, 500, '#18181b');
      expect(unitCircle.some((s) => s.shape?.kind === 'circle')).toBe(true);
    });

    it('erases all closely spaced strokes under a long dense scratch-out scribble', () => {
      const targets: Stroke[] = Array.from({ length: 8 }, (_, idx) => {
        const x = 100 + idx * 45;
        const p = pts([
          [x, 200],
          [x + 6, 225],
        ]);
        return {
          id: `letter-${idx}`,
          tool: 'ballpoint',
          color: '#18181b',
          size: 3,
          opacity: 1,
          points: p,
          bbox: computeBBox(p),
        };
      });

      // Build a long dense multi-pass zig-zag (> 300 points) sweeping across x=80..460
      const raw: [number, number][] = [];
      for (let pass = 0; pass < 4; pass++) {
        const forward = pass % 2 === 0;
        const y = 204 + pass * 6;
        for (let step = 0; step <= 80; step++) {
          const t = forward ? step / 80 : 1 - step / 80;
          raw.push([80 + t * 380, y + (step % 2 === 0 ? -4 : 4)]);
        }
      }
      const res = isScratchOutGesture(pts(raw), targets);
      expect(res.triggered).toBe(true);
      expect(res.erasedIds).toHaveLength(8);
    });
  });

  describe('computeWheelZoom', () => {
    it('accumulates tiny Windows precision touchpad pinch deltas smoothly without rounding loss', () => {
      let z = 1;
      for (let i = 0; i < 20; i++) {
        z = computeWheelZoom(z, -0.05, 0);
      }
      expect(z).toBeGreaterThan(1.01);
      expect(z).toBeLessThan(1.02);
    });

    it('scales fast coalesced trackpad pinches smoothly without a sensitivity cliff', () => {
      const slow = computeWheelZoom(1, -20, 0);
      const fast = computeWheelZoom(1, -45, 0);
      expect(fast).toBeGreaterThan(slow);
      expect(fast).toBeGreaterThan(1.5);
    });

    it('zooms discrete Ctrl+Wheel steps cleanly and clamps within [0.5, 5.0]', () => {
      const zoomedIn = computeWheelZoom(1, -120, 0);
      const zoomedOut = computeWheelZoom(1, 120, 0);
      expect(zoomedIn).toBeGreaterThan(1.15);
      expect(zoomedIn).toBeLessThan(1.25);
      expect(zoomedOut).toBeGreaterThan(0.8);
      expect(zoomedOut).toBeLessThan(0.9);
      expect(computeWheelZoom(4.9, -120, 0)).toBe(5);
      expect(computeWheelZoom(0.52, 120, 0)).toBe(0.5);
    });

    it('steps zoom cleanly by 10% up to 200% and 25% up to 500%', () => {
      expect(stepZoom(1, 1)).toBe(1.1);
      expect(stepZoom(2, 1)).toBe(2.25);
      expect(stepZoom(2.25, -1)).toBe(2);
      expect(stepZoom(2, -1)).toBe(1.9);
      expect(stepZoom(4.9, 1)).toBe(5);
      expect(stepZoom(0.5, -1)).toBe(0.5);
    });
  });

  describe('paperRenderer spacing helpers', () => {
    it('returns medium preset for blank pages and clamps line spacing safely', () => {
      expect(detectSpacingPreset('blank', 28)).toBe('medium');
      expect(detectSpacingPreset('blank', 16)).toBe('medium');
      expect(clampLineSpacing(0)).toBe(16);
      expect(clampLineSpacing(120)).toBe(64);
      expect(findExactSpacingPreset('ruled', 32)).toBe('medium');
      expect(getSpacingForTemplate('cornell', 'xl')).toBe(54);
    });
  });
});
