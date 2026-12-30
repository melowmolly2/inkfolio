import { describe, expect, it } from 'vitest';
import { buildShapeFromDrag, isClosedShapeKind, snapLineEndpoint } from '../shapeBuilder';
import { PAPER_TEMPLATES, SPACING_PRESETS } from '../paperRenderer';
import { computeShapeBBox, hitTestStroke } from '../strokeRenderer';
import { buildPageSvgString } from '../svgSerializer';
import type { Page, ShapePresetKind, Stroke } from '../../types/note';

const ALL_PRESETS: ShapePresetKind[] = [
  'line',
  'arrow',
  'doubleArrow',
  'rectangle',
  'roundedRect',
  'circle',
  'ellipse',
  'triangle',
  'rightTriangle',
  'diamond',
  'star',
];

describe('shapeBuilder & new paper templates', () => {
  it('builds valid shapes for all 11 presets', () => {
    for (const preset of ALL_PRESETS) {
      const shape = buildShapeFromDrag(preset, { x: 100, y: 100 }, { x: 240, y: 180 });
      const bbox = computeShapeBBox(shape, 0);
      expect(bbox.maxX).toBeGreaterThan(bbox.minX);
      expect(bbox.maxY).toBeGreaterThan(bbox.minY);
      if (preset === 'circle') {
        expect(shape.rx).toBe(shape.ry);
      }
      if (preset === 'ellipse') {
        expect(shape.rx).toBe(70);
        expect(shape.ry).toBe(40);
      }
      if (preset === 'roundedRect') {
        expect(shape.kind).toBe('polygon');
        expect(shape.points.length).toBeGreaterThan(12);
      }
      if (preset === 'star') {
        expect(shape.kind).toBe('polygon');
        expect(shape.points.length).toBe(10);
      }
    }
  });

  it('supports dashed and soft fill flags only on closed shapes', () => {
    const dashedLine = buildShapeFromDrag('line', { x: 0, y: 0 }, { x: 100, y: 0 }, {
      dashed: true,
      filled: true,
    });
    expect(dashedLine.dashed).toBe(true);
    expect(dashedLine.fillOpacity).toBeUndefined();

    const filledOval = buildShapeFromDrag('ellipse', { x: 0, y: 0 }, { x: 100, y: 60 }, {
      dashed: true,
      filled: true,
    });
    expect(filledOval.dashed).toBe(true);
    expect(filledOval.fillOpacity).toBeGreaterThan(0);
    expect(isClosedShapeKind(filledOval.kind)).toBe(true);
  });

  it('snaps line endpoints to nearest 15-degree increment preserving length', () => {
    const snapped = snapLineEndpoint({ x: 0, y: 0 }, { x: 100, y: 4 });
    expect(Math.abs(snapped.y)).toBeLessThan(0.01);
    expect(snapped.x).toBeCloseTo(Math.hypot(100, 4), 2);
  });

  it('hit-tests filled ellipse interior and doubleArrow heads', () => {
    const filledEllipse = buildShapeFromDrag('ellipse', { x: 100, y: 100 }, { x: 200, y: 160 }, {
      filled: true,
    });
    const ellipseStroke: Stroke = {
      id: 's-el',
      tool: 'ballpoint',
      color: '#2563eb',
      size: 2,
      opacity: 1,
      points: [],
      bbox: computeShapeBBox(filledEllipse),
      shape: filledEllipse,
    };
    expect(hitTestStroke(ellipseStroke, 150, 130, 8)).toBe(true);
    expect(hitTestStroke(ellipseStroke, 400, 400, 8)).toBe(false);

    const dArrow = buildShapeFromDrag('doubleArrow', { x: 100, y: 100 }, { x: 200, y: 100 });
    const dArrowStroke: Stroke = {
      id: 's-da',
      tool: 'ballpoint',
      color: '#18181b',
      size: 2,
      opacity: 1,
      points: dArrow.points.map((p) => ({ ...p, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 })),
      bbox: computeShapeBBox(dArrow),
      shape: dArrow,
    };
    // Near start arrowhead wing
    expect(hitTestStroke(dArrowStroke, 108, 105, 6)).toBe(true);
    // Near end arrowhead wing
    expect(hitTestStroke(dArrowStroke, 192, 95, 6)).toBe(true);

    const filledDiamond = buildShapeFromDrag('diamond', { x: 100, y: 100 }, { x: 220, y: 200 }, {
      filled: true,
    });
    const diamondStroke: Stroke = {
      id: 's-dm',
      tool: 'ballpoint',
      color: '#16a34a',
      size: 2,
      opacity: 1,
      points: [],
      bbox: computeShapeBBox(filledDiamond),
      shape: filledDiamond,
    };
    // Center of filled diamond is hit; outer corner of bounding box is not
    expect(hitTestStroke(diamondStroke, 160, 150, 4)).toBe(true);
    expect(hitTestStroke(diamondStroke, 102, 102, 4)).toBe(false);
  });

  it('serializes dashed/filled shapes and isometric/music templates to SVG', async () => {
    const oval = buildShapeFromDrag('ellipse', { x: 100, y: 100 }, { x: 220, y: 180 }, {
      dashed: true,
      filled: true,
    });
    const dArrow = buildShapeFromDrag('doubleArrow', { x: 50, y: 240 }, { x: 200, y: 240 });
    const basePage: Page = {
      id: 'p-svg-1',
      width: 794,
      height: 1123,
      template: 'isometric',
      lineSpacing: 32,
      strokes: [
        {
          id: 's-1',
          tool: 'ballpoint',
          color: '#2563eb',
          size: 3,
          opacity: 1,
          points: [],
          bbox: computeShapeBBox(oval),
          shape: oval,
        },
        {
          id: 's-2',
          tool: 'ballpoint',
          color: '#18181b',
          size: 3,
          opacity: 1,
          points: [],
          bbox: computeShapeBBox(dArrow),
          shape: dArrow,
        },
      ],
      textBlocks: [],
      imageBlocks: [],
    };
    const isoSvg = await buildPageSvgString(basePage, 'light', { includePdfBg: false, includeImages: false });
    expect(isoSvg).toContain('stroke-dasharray=');
    expect(isoSvg).toContain('fill-opacity="0.14"');
    expect(isoSvg).toContain('<clipPath id="iso-clip">');
    expect(isoSvg).toContain('clip-path="url(#iso-clip)"');
    expect(isoSvg.match(/<polyline /g)?.length).toBe(3);

    const musicSvg = await buildPageSvgString({ ...basePage, template: 'music' }, 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(musicSvg.match(/<line /g)?.length).toBeGreaterThan(20);

    // Every paper template must have a SPACING_PRESETS entry and serialize cleanly to SVG
    for (const tpl of PAPER_TEMPLATES) {
      expect(SPACING_PRESETS[tpl.id]).toBeDefined();
    }
    const twoColSvg = await buildPageSvgString({ ...basePage, template: 'two-column' }, 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(twoColSvg.match(/<line /g)?.length).toBeGreaterThan(20);

    const weeklySvg = await buildPageSvgString({ ...basePage, template: 'weekly' }, 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(weeklySvg).toContain('>MON</text>');
    expect(weeklySvg).toContain('>NOTES</text>');

    const hanziSvg = await buildPageSvgString({ ...basePage, template: 'hanzi', lineSpacing: 46 }, 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(hanziSvg).toContain('stroke-dasharray="3 3"');

    const engSvg = await buildPageSvgString({ ...basePage, template: 'engineering', lineSpacing: 40 }, 'light', {
      includePdfBg: false,
      includeImages: false,
    });
    expect(engSvg).toContain('opacity="0.5"');
    expect(engSvg).toContain('opacity="0.85"');
  });
});
