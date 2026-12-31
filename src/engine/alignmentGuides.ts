export interface RectBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlignmentGuideLine {
  orientation: 'vertical' | 'horizontal';
  /** Coordinate on the page (x for vertical, y for horizontal) */
  position: number;
  /** Start/end span along the perpendicular axis */
  start: number;
  end: number;
}

export interface AlignmentSnapResult {
  x: number;
  y: number;
  guides: AlignmentGuideLine[];
}

const DEFAULT_SNAP_THRESHOLD = 6;

/**
 * Computes smart alignment snap offsets & guide lines for a dragged block
 * against the page center/margins and sibling blocks (TextBlocks & ImageBlocks).
 */
export function computeAlignmentGuides(
  moving: { x: number; y: number; width: number; height: number },
  siblings: RectBox[],
  pageWidth: number,
  pageHeight: number,
  threshold = DEFAULT_SNAP_THRESHOLD
): AlignmentSnapResult {
  const movingLeft = moving.x;
  const movingCenterX = moving.x + moving.width / 2;
  const movingRight = moving.x + moving.width;

  const movingTop = moving.y;
  const movingCenterY = moving.y + moving.height / 2;
  const movingBottom = moving.y + moving.height;

  interface Candidate {
    delta: number;
    absDelta: number;
    guidePos: number;
    spanStart: number;
    spanEnd: number;
  }

  let bestX: Candidate | null = null;
  let bestY: Candidate | null = null;

  const considerX = (targetPos: number, movingEdge: number, spanStart: number, spanEnd: number) => {
    const delta = targetPos - movingEdge;
    const absDelta = Math.abs(delta);
    if (absDelta <= threshold && (!bestX || absDelta < bestX.absDelta)) {
      bestX = { delta, absDelta, guidePos: targetPos, spanStart, spanEnd };
    }
  };

  const considerY = (targetPos: number, movingEdge: number, spanStart: number, spanEnd: number) => {
    const delta = targetPos - movingEdge;
    const absDelta = Math.abs(delta);
    if (absDelta <= threshold && (!bestY || absDelta < bestY.absDelta)) {
      bestY = { delta, absDelta, guidePos: targetPos, spanStart, spanEnd };
    }
  };

  // Page center axes
  considerX(pageWidth / 2, movingCenterX, 0, pageHeight);
  considerY(pageHeight / 2, movingCenterY, 0, pageWidth);

  // Sibling edges and centers
  for (const sib of siblings) {
    const sLeft = sib.x;
    const sCenterX = sib.x + sib.width / 2;
    const sRight = sib.x + sib.width;
    const sTop = sib.y;
    const sCenterY = sib.y + sib.height / 2;
    const sBottom = sib.y + sib.height;

    const vStart = Math.min(movingTop, sTop) - 12;
    const vEnd = Math.max(movingBottom, sBottom) + 12;
    considerX(sLeft, movingLeft, vStart, vEnd);
    considerX(sLeft, movingRight, vStart, vEnd);
    considerX(sCenterX, movingCenterX, vStart, vEnd);
    considerX(sRight, movingRight, vStart, vEnd);
    considerX(sRight, movingLeft, vStart, vEnd);

    const hStart = Math.min(movingLeft, sLeft) - 12;
    const hEnd = Math.max(movingRight, sRight) + 12;
    considerY(sTop, movingTop, hStart, hEnd);
    considerY(sTop, movingBottom, hStart, hEnd);
    considerY(sCenterY, movingCenterY, hStart, hEnd);
    considerY(sBottom, movingBottom, hStart, hEnd);
    considerY(sBottom, movingTop, hStart, hEnd);
  }

  const guides: AlignmentGuideLine[] = [];
  let snappedX = moving.x;
  let snappedY = moving.y;

  const chosenX = bestX as Candidate | null;
  if (chosenX) {
    snappedX = moving.x + chosenX.delta;
    guides.push({
      orientation: 'vertical',
      position: chosenX.guidePos,
      start: Math.max(0, chosenX.spanStart),
      end: Math.min(pageHeight, chosenX.spanEnd),
    });
  }

  const chosenY = bestY as Candidate | null;
  if (chosenY) {
    snappedY = moving.y + chosenY.delta;
    guides.push({
      orientation: 'horizontal',
      position: chosenY.guidePos,
      start: Math.max(0, chosenY.spanStart),
      end: Math.min(pageWidth, chosenY.spanEnd),
    });
  }

  return { x: snappedX, y: snappedY, guides };
}
