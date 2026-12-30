import { describe, expect, it } from 'vitest';
import {
  INFINITE_MAX_HEIGHT,
  INFINITE_MAX_WIDTH,
  computeCanvasTileRect,
  computeFitToContentView,
  computeInfiniteExpansion,
  computePageContentBounds,
  shiftPageContent,
} from '../infiniteCanvas';
import type { Page, Stroke } from '../../types/note';

function makeEmptyPage(overrides: Partial<Page> = {}): Page {
  return {
    id: 'page-1',
    width: 1600,
    height: 2000,
    template: 'dot',
    lineSpacing: 32,
    strokes: [],
    textBlocks: [],
    imageBlocks: [],
    ...overrides,
  };
}

function makeStroke(id: string, x0: number, y0: number, x1: number, y1: number): Stroke {
  return {
    id,
    tool: 'ballpoint',
    color: '#111827',
    size: 2,
    opacity: 1,
    points: [
      { x: x0, y: y0, pressure: 0.5, tiltX: 0, tiltY: 0, t: 100 },
      { x: x1, y: y1, pressure: 0.5, tiltX: 0, tiltY: 0, t: 200 },
    ],
    bbox: { minX: x0, minY: y0, maxX: x1, maxY: y1 },
    shape: {
      kind: 'line',
      points: [
        { x: x0, y: y0 },
        { x: x1, y: y1 },
      ],
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
    },
  };
}

describe('infiniteCanvas engine', () => {
  it('computes content bounds across strokes, text blocks, and image blocks while ignoring NaN', () => {
    expect(computePageContentBounds(makeEmptyPage())).toBeNull();

    const page = makeEmptyPage({
      strokes: [
        makeStroke('s1', 120, 200, 400, 350),
        {
          ...makeStroke('s-bad', Number.NaN, 0, 10, 10),
          bbox: { minX: Number.NaN, minY: 0, maxX: 10, maxY: 10 },
        },
      ],
      textBlocks: [
        {
          id: 't1',
          x: 500,
          y: 100,
          width: 240,
          height: 120,
          content: 'Hello',
          fontSize: 16,
          color: '#111',
          bgColor: 'transparent',
        },
        {
          id: 't-bad',
          x: Number.POSITIVE_INFINITY,
          y: 0,
          width: 100,
          height: 50,
          content: 'Bad',
          fontSize: 14,
          color: '#111',
          bgColor: 'transparent',
        },
      ],
      imageBlocks: [
        {
          id: 'i1',
          assetId: 'asset-1',
          x: 80,
          y: 600,
          width: 300,
          height: 200,
        },
      ],
    });

    expect(computePageContentBounds(page)).toEqual({
      minX: 80,
      minY: 100,
      maxX: 740,
      maxY: 800,
    });
  });

  it('returns null when target bbox stays well inside the page interior', () => {
    const res = computeInfiniteExpansion(1600, 2000, {
      minX: 300,
      minY: 400,
      maxX: 900,
      maxY: 1100,
    });
    expect(res).toBeNull();
  });

  it('expands right and bottom without shifting origin', () => {
    const res = computeInfiniteExpansion(1600, 2000, {
      minX: 500,
      minY: 500,
      maxX: 1500,
      maxY: 1900,
    });
    expect(res).toEqual({
      padLeft: 0,
      padTop: 0,
      nextWidth: 2000,
      nextHeight: 2400,
    });
  });

  it('expands left and top with origin shift padding', () => {
    const res = computeInfiniteExpansion(1600, 2000, {
      minX: 60,
      minY: -50,
      maxX: 400,
      maxY: 300,
    });
    expect(res).toEqual({
      padLeft: 400,
      padTop: 600,
      nextWidth: 2000,
      nextHeight: 2600,
    });
  });

  it('expands all 4 directions simultaneously when spanning beyond borders', () => {
    const res = computeInfiniteExpansion(1600, 2000, {
      minX: 20,
      minY: 40,
      maxX: 1580,
      maxY: 1960,
    });
    expect(res).not.toBeNull();
    expect(res!.padLeft).toBe(400);
    expect(res!.padTop).toBe(400);
    expect(res!.nextWidth).toBe(2400);
    expect(res!.nextHeight).toBe(3000);
  });

  it('clamps expansion strictly to INFINITE_MAX_WIDTH and INFINITE_MAX_HEIGHT', () => {
    const res = computeInfiniteExpansion(INFINITE_MAX_WIDTH, INFINITE_MAX_HEIGHT, {
      minX: -100,
      minY: -100,
      maxX: INFINITE_MAX_WIDTH + 200,
      maxY: INFINITE_MAX_HEIGHT + 200,
    });
    expect(res).toBeNull();

    const nearCap = computeInfiniteExpansion(INFINITE_MAX_WIDTH - 150, INFINITE_MAX_HEIGHT - 100, {
      minX: 10,
      minY: 10,
      maxX: 7900,
      maxY: 11950,
    });
    expect(nearCap).toEqual({
      padLeft: 150,
      padTop: 100,
      nextWidth: INFINITE_MAX_WIDTH,
      nextHeight: INFINITE_MAX_HEIGHT,
    });
  });

  it('shifts page content immutably including strokes, shapes, text blocks, and image blocks', () => {
    const page = makeEmptyPage({
      strokes: [makeStroke('s1', 100, 200, 300, 400)],
      textBlocks: [
        {
          id: 't1',
          x: 50,
          y: 60,
          width: 200,
          height: 80,
          content: 'Note',
          fontSize: 16,
          color: '#000',
          bgColor: '#fef9c3',
        },
      ],
      imageBlocks: [
        {
          id: 'i1',
          assetId: 'a1',
          x: 10,
          y: 20,
          width: 100,
          height: 100,
        },
      ],
    });

    expect(shiftPageContent(page, 0, 0)).toBe(page);

    const shifted = shiftPageContent(page, 400, 200);
    expect(shifted).not.toBe(page);
    // Original unchanged
    expect(page.strokes[0].bbox.minX).toBe(100);
    expect(page.textBlocks[0].x).toBe(50);
    expect(page.imageBlocks[0].y).toBe(20);
    // Shifted updated
    expect(shifted.strokes[0].points[0]).toMatchObject({ x: 500, y: 400 });
    expect(shifted.strokes[0].shape?.points[1]).toEqual({ x: 700, y: 600 });
    expect(shifted.strokes[0].shape?.cx).toBe(600);
    expect(shifted.strokes[0].shape?.cy).toBe(500);
    expect(shifted.strokes[0].bbox).toEqual({ minX: 500, minY: 400, maxX: 700, maxY: 600 });
    expect(shifted.textBlocks[0]).toMatchObject({ x: 450, y: 260 });
    expect(shifted.imageBlocks[0]).toMatchObject({ x: 410, y: 220 });
  });

  it('computes fit-to-content view with empty fallback, clamping, and exact centering', () => {
    expect(computeFitToContentView(null, 1600, 2000, 1000, 700)).toEqual({
      zoom: 1,
      centerX: 800,
      centerY: 1000,
    });

    // Very large diagram clamps to 0.35
    const huge = computeFitToContentView(
      { minX: 0, minY: 0, maxX: 6000, maxY: 4000 },
      8000,
      6000,
      1000,
      700
    );
    expect(huge.zoom).toBe(0.35);
    expect(huge.centerX).toBe(3000);
    expect(huge.centerY).toBe(2000);

    // Tiny note clamps to 2.0
    const tiny = computeFitToContentView(
      { minX: 100, minY: 100, maxX: 200, maxY: 200 },
      1600,
      2000,
      1200,
      800
    );
    expect(tiny.zoom).toBe(2.0);
    expect(tiny.centerX).toBe(150);
    expect(tiny.centerY).toBe(150);

    // Medium diagram computes exact fit
    const medium = computeFitToContentView(
      { minX: 100, minY: 200, maxX: 1100, maxY: 700 },
      1600,
      2000,
      1144,
      800,
      72
    );
    expect(medium.zoom).toBeCloseTo(1.0, 5);
    expect(medium.centerX).toBe(600);
    expect(medium.centerY).toBe(450);
  });

  it('computes viewport-clipped grid-snapped canvas tiles only for large pages', () => {
    // Standard A4/small infinite page stays untiled
    expect(computeCanvasTileRect(794, 1123, 0, 0, 1000, 700, 1)).toEqual({
      x: 0,
      y: 0,
      w: 794,
      h: 1123,
      tiled: false,
    });
    expect(computeCanvasTileRect(1600, 2000, 100, 200, 900, 600, 1.5)).toEqual({
      x: 0,
      y: 0,
      w: 1600,
      h: 2000,
      tiled: false,
    });

    // Huge 8000x12000 page clips and snaps to 128px grid with margin
    const tile = computeCanvasTileRect(8000, 12000, 1500, 2400, 1000, 700, 1);
    expect(tile.tiled).toBe(true);
    expect(tile.x % 128).toBe(0);
    expect(tile.y % 128).toBe(0);
    expect(tile.x).toBeLessThanOrEqual(1500 - 256);
    expect(tile.y).toBeLessThanOrEqual(2400 - 256);
    expect(tile.x + tile.w).toBeGreaterThanOrEqual(2500 + 256);
    expect(tile.y + tile.h).toBeGreaterThanOrEqual(3100 + 256);
    expect(tile.x + tile.w).toBeLessThanOrEqual(8000);
    expect(tile.y + tile.h).toBeLessThanOrEqual(12000);

    // Clamps cleanly at page edges when scrolled beyond bottom-right
    const edgeTile = computeCanvasTileRect(8000, 12000, 7600, 11600, 800, 600, 1);
    expect(edgeTile.tiled).toBe(true);
    expect(edgeTile.x + edgeTile.w).toBe(8000);
    expect(edgeTile.y + edgeTile.h).toBe(12000);

    // Standard A4 page at 400% zoom enables compact viewport tiling to stay sharp within VRAM caps
    const deepZoomTile = computeCanvasTileRect(794, 1123, 500, 800, 1200, 800, 4);
    expect(deepZoomTile.tiled).toBe(true);
    expect(deepZoomTile.w).toBeLessThan(794);
    expect(deepZoomTile.h).toBeLessThan(1123);
  });
});
