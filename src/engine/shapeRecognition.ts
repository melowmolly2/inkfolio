import type { ShapeData, StrokePoint } from '../types/note';

interface Pt {
  x: number;
  y: number;
}

function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

function rdp(points: Pt[], epsilon: number): Pt[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDist(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdp(points.slice(0, index + 1), epsilon);
    const right = rdp(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}

function snapAngleLine(p0: Pt, p1: Pt): [Pt, Pt] {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return [p0, p1];
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const targets = [0, 45, 90, 135, 180, -45, -90, -135, -180];
  for (const t of targets) {
    if (Math.abs(deg - t) <= 6) {
      const rad = (t * Math.PI) / 180;
      return [
        p0,
        {
          x: p0.x + len * Math.cos(rad),
          y: p0.y + len * Math.sin(rad),
        },
      ];
    }
  }
  return [p0, p1];
}

function tryArrow(points: Pt[], perimeter: number): ShapeData | null {
  if (points.length < 8) return null;
  const splitIdx = Math.floor(points.length * 0.65);
  const shaft = points.slice(0, splitIdx);
  const tail = points.slice(splitIdx - 1);
  if (shaft.length < 4 || tail.length < 3) return null;

  const s0 = shaft[0];
  const s1 = shaft[shaft.length - 1];
  const shaftLen = Math.hypot(s1.x - s0.x, s1.y - s0.y);
  if (shaftLen < 35) return null;

  let maxShaftErr = 0;
  for (const p of shaft) {
    maxShaftErr = Math.max(maxShaftErr, perpDist(p, s0, s1));
  }
  if (maxShaftErr > Math.max(7, shaftLen * 0.06)) return null;

  // Check if tail forms a sharp turn back near the shaft tip (arrowhead hook)
  let tipIdx = 0;
  let maxTipDist = Math.hypot(tail[0].x - s0.x, tail[0].y - s0.y);
  for (let i = 1; i < tail.length; i++) {
    const d = Math.hypot(tail[i].x - s0.x, tail[i].y - s0.y);
    if (d > maxTipDist) {
      maxTipDist = d;
      tipIdx = i;
    }
  }
  const tipCandidate = tail[tipIdx];
  // Must actually reverse after reaching the tip (monotonic/wobbly lines have tip at end)
  if (tipIdx > tail.length - 2 || maxTipDist < 35) return null;

  const afterTip = tail.slice(tipIdx + 1);
  const tailEnd = afterTip[afterTip.length - 1];
  const endDistFromTip = Math.hypot(tailEnd.x - tipCandidate.x, tailEnd.y - tipCandidate.y);
  if (endDistFromTip < 8) return null;

  const shaftDx = tipCandidate.x - s0.x;
  const shaftDy = tipCandidate.y - s0.y;
  const hookDx = tailEnd.x - tipCandidate.x;
  const hookDy = tailEnd.y - tipCandidate.y;
  const hookCos = (shaftDx * hookDx + shaftDy * hookDy) / (maxTipDist * endDistFromTip);
  // Require backward angle turn toward the shaft (cos < -0.25 => > ~104 deg turn)
  if (hookCos >= -0.25) return null;

  let tailMaxDistFromTip = 0;
  for (const p of afterTip) {
    tailMaxDistFromTip = Math.max(
      tailMaxDistFromTip,
      Math.hypot(p.x - tipCandidate.x, p.y - tipCandidate.y)
    );
  }

  const tailLen = perimeter - shaftLen;
  if (
    tailMaxDistFromTip >= 8 &&
    tailMaxDistFromTip <= shaftLen * 0.45 &&
    tailLen <= shaftLen * 0.9
  ) {
    const [snapped0, snapped1] = snapAngleLine(s0, tipCandidate);
    return {
      kind: 'arrow',
      points: [snapped0, snapped1],
    };
  }
  return null;
}

/**
 * Recognizes geometric shapes (line, arrow, circle, ellipse, triangle, rectangle)
 * from a held stylus/mouse stroke. Returns null for freehand cursive writing.
 */
export function recognizeShape(rawPoints: StrokePoint[]): ShapeData | null {
  if (rawPoints.length < 5) return null;
  const pts: Pt[] = rawPoints.map((p) => ({ x: p.x, y: p.y }));

  let perimeter = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) perimeter += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (perimeter < 28 || diag < 20) return null;

  const start = pts[0];
  const end = pts[pts.length - 1];
  const directDist = Math.hypot(end.x - start.x, end.y - start.y);

  // 1. Straight Line check
  if (directDist > 22 && perimeter / directDist < 1.18) {
    let maxErr = 0;
    for (const p of pts) {
      maxErr = Math.max(maxErr, perpDist(p, start, end));
    }
    if (maxErr <= Math.max(8, directDist * 0.06)) {
      const [a, b] = snapAngleLine(start, end);
      return { kind: 'line', points: [a, b] };
    }
  }

  // 2. Closed-shape check
  const isClosed = directDist <= Math.max(36, perimeter * 0.28);
  if (!isClosed) {
    // Try single-stroke arrow before giving up
    return tryArrow(pts, perimeter);
  }

  // 3. Circle / Ellipse check
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = width / 2;
  const ry = height / 2;

  if (rx >= 10 && ry >= 10) {
    // Reject multi-loop spiral scratch-outs whose perimeter greatly exceeds a single ellipse loop
    const approxCircumference =
      Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
    if (perimeter <= approxCircumference * 1.45) {
      // Normalized radial error against axis-aligned ellipse
      let sumSqErr = 0;
      for (const p of pts) {
        const nx = (p.x - cx) / rx;
        const ny = (p.y - cy) / ry;
        const dist = Math.hypot(nx, ny);
        sumSqErr += (dist - 1) * (dist - 1);
      }
      const rmse = Math.sqrt(sumSqErr / pts.length);

      if (rmse < 0.17) {
        const aspect = rx / ry;
        if (aspect >= 0.82 && aspect <= 1.22) {
          const r = (rx + ry) / 2;
          return { kind: 'circle', points: [], cx, cy, rx: r, ry: r };
        }
        return { kind: 'ellipse', points: [], cx, cy, rx, ry };
      }
    }
  }

  // 4. Polygon simplification (Triangle / Rectangle)
  const closedPts = [...pts, pts[0]];
  const eps = Math.max(10, diag * 0.075);
  const poly = rdp(closedPts, eps);
  // poly[0] === poly[poly.length - 1]
  const vertices = poly.slice(0, -1);

  if (vertices.length === 3) {
    return {
      kind: 'triangle',
      points: vertices,
    };
  }

  if (vertices.length === 4) {
    // Check interior angles near 90 deg
    let rightAngles = 0;
    for (let i = 0; i < 4; i++) {
      const prev = vertices[(i + 3) % 4];
      const curr = vertices[i];
      const next = vertices[(i + 1) % 4];
      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const m1 = Math.hypot(v1x, v1y);
      const m2 = Math.hypot(v2x, v2y);
      if (m1 === 0 || m2 === 0) continue;
      const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
      const deg = (Math.acos(cos) * 180) / Math.PI;
      if (Math.abs(deg - 90) <= 26) rightAngles++;
    }
    if (rightAngles >= 3) {
      const aspect = width / Math.max(1, height);
      let finalW = width;
      let finalH = height;
      if (aspect >= 0.85 && aspect <= 1.18) {
        const side = (width + height) / 2;
        finalW = side;
        finalH = side;
      }
      return {
        kind: 'rectangle',
        points: [
          { x: minX, y: minY },
          { x: minX + finalW, y: minY },
          { x: minX + finalW, y: minY + finalH },
          { x: minX, y: minY + finalH },
        ],
      };
    }
  }

  return null;
}
