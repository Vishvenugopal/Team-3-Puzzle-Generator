import { getTopology } from './pieces.js';

export const EPS = 1e-4;
export const CONTACT_EPS = 2.5e-3;

const TRIG_CACHE = new Map();
function getTrig(angleDeg) {
  const norm = ((angleDeg % 360) + 360) % 360;
  if (!TRIG_CACHE.has(norm)) {
    const rad = (norm * Math.PI) / 180;
    TRIG_CACHE.set(norm, {
      cos: Math.cos(rad),
      sin: Math.sin(rad),
    });
  }
  return TRIG_CACHE.get(norm);
}

/**
 * Transform a local point around local CoM, rotate by angleDeg, and translate by (x, y).
 * Local CoM centering makes rotations clean and keeps coordinates well-conditioned.
 */
export function transformPoint(pt, com, angleDeg, tx, ty) {
  const { cos, sin } = getTrig(angleDeg);
  const lx = pt[0] - com[0];
  const ly = pt[1] - com[1];
  return [lx * cos - ly * sin + tx, lx * sin + ly * cos + ty];
}

/**
 * Build full world-space geometry for a placed piece:
 * { id, angleDeg, flipped, x, y, com, mass, outline, edges, squares, innerEdges, bbox }
 */
export function buildPlacedPiece({ id, angleDeg, flipped = false, x = 0, y = 0 }) {
  const topo = getTopology(id, flipped);
  const { cos, sin } = getTrig(angleDeg);
  const cx0 = topo.com[0];
  const cy0 = topo.com[1];

  const xform = (pt) => {
    const lx = pt[0] - cx0;
    const ly = pt[1] - cy0;
    return [lx * cos - ly * sin + x, lx * sin + ly * cos + y];
  };

  const outline = topo.outline.map(xform);
  const n = outline.length;
  const edges = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % n];
    if (a[0] < minX) minX = a[0];
    if (a[0] > maxX) maxX = a[0];
    if (a[1] < minY) minY = a[1];
    if (a[1] > maxY) maxY = a[1];

    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    // Outward normal for CCW polygon: (dy, -dx) / len
    edges.push({
      a,
      b,
      dx,
      dy,
      len,
      normal: [dy / len, -dx / len],
    });
  }

  // Unit square corners for SAT intersection testing
  const squares = topo.cells.map(([cx, cy]) => {
    const corners = [
      xform([cx, cy]),
      xform([cx + 1, cy]),
      xform([cx + 1, cy + 1]),
      xform([cx, cy + 1]),
    ];
    let sMinX = Infinity,
      sMaxX = -Infinity,
      sMinY = Infinity,
      sMaxY = -Infinity;
    for (const [px, py] of corners) {
      if (px < sMinX) sMinX = px;
      if (px > sMaxX) sMaxX = px;
      if (py < sMinY) sMinY = py;
      if (py > sMaxY) sMaxY = py;
    }
    return {
      corners,
      bbox: { minX: sMinX, maxX: sMaxX, minY: sMinY, maxY: sMaxY },
    };
  });

  const innerEdges = topo.innerEdges.map(([p1, p2]) => [xform(p1), xform(p2)]);

  return {
    id,
    angleDeg: ((angleDeg % 360) + 360) % 360,
    flipped: !!flipped,
    x,
    y,
    com: [x, y],
    mass: topo.mass,
    outline,
    edges,
    squares,
    innerEdges,
    axes: [
      [cos, sin],
      [-sin, cos],
    ],
    bbox: { minX, maxX, minY, maxY },
  };
}

/**
 * Shift a placed piece by (dx, dy) cleanly without rebuilding from scratch.
 */
export function translatePiece(piece, dx, dy) {
  return buildPlacedPiece({
    id: piece.id,
    angleDeg: piece.angleDeg,
    flipped: piece.flipped,
    x: piece.x + dx,
    y: piece.y + dy,
  });
}

function bboxesOverlap(a, b, tol = EPS) {
  return (
    a.maxX - b.minX > tol &&
    b.maxX - a.minX > tol &&
    a.maxY - b.minY > tol &&
    b.maxY - a.minY > tol
  );
}

/**
 * Separating Axis Theorem test between two unit squares.
 * Returns true if they strictly overlap by more than `tol`.
 */
function squaresOverlap(sqA, sqB, axes, tol = EPS) {
  if (!bboxesOverlap(sqA.bbox, sqB.bbox, tol)) return false;
  for (const [ax, ay] of axes) {
    let minA = Infinity,
      maxA = -Infinity;
    for (const [px, py] of sqA.corners) {
      const p = px * ax + py * ay;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    let minB = Infinity,
      maxB = -Infinity;
    for (const [px, py] of sqB.corners) {
      const p = px * ax + py * ay;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    if (maxA - minB <= tol || maxB - minA <= tol) {
      return false;
    }
  }
  return true;
}

/**
 * Check if two placed pieces overlap strictly in their interiors.
 */
export function piecesOverlap(pieceA, pieceB, tol = 2e-3) {
  if (!bboxesOverlap(pieceA.bbox, pieceB.bbox, tol)) return false;
  const isSameParity = pieceA.angleDeg % 90 === pieceB.angleDeg % 90;
  const axes = isSameParity ? pieceA.axes : [...pieceA.axes, ...pieceB.axes];

  for (const sqA of pieceA.squares) {
    for (const sqB of pieceB.squares) {
      if (squaresOverlap(sqA, sqB, axes, tol)) return true;
    }
  }
  return false;
}

/**
 * Compute minimum vertical downward drop `dy >= 0` so `movingPiece` touches `staticPieces` or floor `y = 0`
 * without overlapping. Returns null if `movingPiece` already overlaps or is below floor.
 */
export function findDropHeight(movingPiece, staticPieces) {
  // Exact ray/sweep downward in -Y between unit squares of movingPiece and staticPieces
  // Floor constraint:
  let maxLandingY = 0; // how far down movingPiece's minY can go -> shift = -(minY - maxLandingY)
  const currentMinY = movingPiece.bbox.minY;
  if (currentMinY < -EPS) return null;

  // Check if movingPiece would overlap any static piece at current pose first?
  // Wait: caller places movingPiece high above (or tests sweep from y=+inf down to 0).
  // Here we compute exact maximum `targetShiftDown` (or minimum `finalShiftUp`) along Y!
  // Let `dy` be vertical translation applied to `movingPiece` such that `newMinY >= 0` and no squares overlap.
  // For each square `sqM` of movingPiece and `sqS` of staticPiece:
  // If their X-intervals overlap (> EPS), compute exact vertical separation at which sqM sits flush on top of sqS!
  let maxAllowedYOffset = -currentMinY; // floor stop: y + maxAllowedYOffset => minY == 0

  for (const sp of staticPieces) {
    if (
      movingPiece.bbox.maxX - sp.bbox.minX <= EPS ||
      sp.bbox.maxX - movingPiece.bbox.minX <= EPS
    ) {
      continue;
    }
    for (const sqM of movingPiece.squares) {
      for (const sqS of sp.squares) {
        if (
          sqM.bbox.maxX - sqS.bbox.minX <= EPS ||
          sqS.bbox.maxX - sqM.bbox.minX <= EPS
        ) {
          continue;
        }
        // Compute minimum dy such that shifting sqM by (0, dy) separates sqM above sqS
        const dyStop = computeVerticalStopOffset(sqM.corners, sqS.corners);
        if (dyStop !== null && dyStop > maxAllowedYOffset) {
          // Only relevant if sqM is actually above sqS (or at contact), not strictly below sqS!
          // Check if at current position sqM's center is above sqS's center or sqM can clear sqS:
          const cmY =
            (sqM.corners[0][1] + sqM.corners[2][1]) * 0.5;
          const csY =
            (sqS.corners[0][1] + sqS.corners[2][1]) * 0.5;
          if (cmY >= csY - 0.15) {
            maxAllowedYOffset = dyStop;
          }
        }
      }
    }
  }

  const landed = translatePiece(movingPiece, 0, maxAllowedYOffset);
  if (landed.bbox.minY < -CONTACT_EPS) return null;
  for (const sp of staticPieces) {
    if (piecesOverlap(landed, sp, 2e-3)) return null;
  }
  return landed;
}

/**
 * Given two convex 4-corner squares sqM and sqS whose X-ranges overlap,
 * compute the exact vertical translation `dy` applied to sqM such that
 * sqM sits cleanly on top of sqS (highest contact along vertical sweep).
 */
function computeVerticalStopOffset(cornersM, cornersS) {
  // Lower envelope of sqM vs upper envelope of sqS at all vertex X coordinates
  // For two convex polygons, maximum of (y_upper_S(x) - y_lower_M(x)) over all shared X!
  const xs = [];
  let minXM = Infinity,
    maxXM = -Infinity,
    minXS = Infinity,
    maxXS = -Infinity;
  for (const [x] of cornersM) {
    if (x < minXM) minXM = x;
    if (x > maxXM) maxXM = x;
  }
  for (const [x] of cornersS) {
    if (x < minXS) minXS = x;
    if (x > maxXS) maxXS = x;
  }
  const lo = Math.max(minXM, minXS);
  const hi = Math.min(maxXM, maxXS);
  if (hi - lo <= EPS) return null;

  xs.push(lo + 1e-6, hi - 1e-6);
  for (const [x] of cornersM) {
    if (x > lo + 1e-6 && x < hi - 1e-6) xs.push(x);
  }
  for (const [x] of cornersS) {
    if (x > lo + 1e-6 && x < hi - 1e-6) xs.push(x);
  }

  let bestDy = -Infinity;
  for (const x of xs) {
    const ymLow = polygonYRangeAtX(cornersM, x)?.[0];
    const ysHigh = polygonYRangeAtX(cornersS, x)?.[1];
    if (ymLow !== undefined && ysHigh !== undefined) {
      const dy = ysHigh - ymLow;
      if (dy > bestDy) bestDy = dy;
    }
  }
  return bestDy === -Infinity ? null : bestDy;
}

function polygonYRangeAtX(corners, x) {
  let minY = Infinity;
  let maxY = -Infinity;
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = corners[i];
    const [x2, y2] = corners[(i + 1) % n];
    if (Math.abs(x1 - x2) < 1e-9) {
      if (Math.abs(x - x1) < 1e-5) {
        if (y1 < minY) minY = y1;
        if (y1 > maxY) maxY = y1;
        if (y2 < minY) minY = y2;
        if (y2 > maxY) maxY = y2;
      }
      continue;
    }
    const t = (x - x1) / (x2 - x1);
    if (t >= -1e-6 && t <= 1 + 1e-6) {
      const y = y1 + t * (y2 - y1);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return minY <= maxY ? [minY, maxY] : null;
}

/**
 * Extract all physical contacts between pieces and the floor y = 0.
 * Returns:
 *   floorContacts: [{ pieceIdx, pos: [x,y], normal: [0,1] }]
 *   pairContacts:  [{ aIdx, bIdx, pos: [x,y], normalOnA: [nx,ny] }]
 *   totalSharedEdgeLen: number
 */
export function extractContacts(pieces) {
  const floorContacts = [];
  const pairContacts = [];
  let totalSharedEdgeLen = 0;

  // Floor contacts
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.bbox.minY > CONTACT_EPS) continue;
    for (const v of p.outline) {
      if (v[1] <= CONTACT_EPS) {
        addUniqueFloorContact(floorContacts, i, [v[0], 0]);
      }
    }
  }

  // Pairwise contacts
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i];
      const b = pieces[j];
      if (!bboxesOverlap(a.bbox, b.bbox, -CONTACT_EPS)) continue;

      const localContacts = [];

      // 1. Edge-edge collinear contacts
      for (const ea of a.edges) {
        for (const eb of b.edges) {
          // Normals must be opposite
          const dotN = ea.normal[0] * eb.normal[0] + ea.normal[1] * eb.normal[1];
          if (dotN > -0.995) continue;

          // Signed perpendicular distance from eb.a to line of ea
          const dist =
            (eb.a[0] - ea.a[0]) * ea.normal[0] +
            (eb.a[1] - ea.a[1]) * ea.normal[1];
          if (Math.abs(dist) > CONTACT_EPS) continue;

          // Project onto ea's unit tangent
          const tx = ea.dx / ea.len;
          const ty = ea.dy / ea.len;
          const b0 = (eb.a[0] - ea.a[0]) * tx + (eb.a[1] - ea.a[1]) * ty;
          const b1 = (eb.b[0] - ea.a[0]) * tx + (eb.b[1] - ea.a[1]) * ty;
          const lo = Math.max(0, Math.min(b0, b1));
          const hi = Math.min(ea.len, Math.max(b0, b1));
          if (hi - lo > 0.02) {
            totalSharedEdgeLen += hi - lo;
            const pLo = [ea.a[0] + tx * lo, ea.a[1] + ty * lo];
            const pHi = [ea.a[0] + tx * hi, ea.a[1] + ty * hi];
            // Normal pointing into A is eb.normal (= -ea.normal)
            addUniquePairContact(localContacts, i, j, pLo, eb.normal);
            addUniquePairContact(localContacts, i, j, pHi, eb.normal);
          }
        }
      }

      // 2. Vertex-on-edge contacts (strictly interior along the edge, or mixed-angle support)
      for (const v of a.outline) {
        for (const eb of b.edges) {
          const dist =
            (v[0] - eb.a[0]) * eb.normal[0] + (v[1] - eb.a[1]) * eb.normal[1];
          if (Math.abs(dist) > CONTACT_EPS) continue;
          const tx = eb.dx / eb.len;
          const ty = eb.dy / eb.len;
          const proj = (v[0] - eb.a[0]) * tx + (v[1] - eb.a[1]) * ty;
          if (proj > 0.01 && proj < eb.len - 0.01) {
            addUniquePairContact(localContacts, i, j, v, eb.normal);
          }
        }
      }

      for (const v of b.outline) {
        for (const ea of a.edges) {
          const dist =
            (v[0] - ea.a[0]) * ea.normal[0] + (v[1] - ea.a[1]) * ea.normal[1];
          if (Math.abs(dist) > CONTACT_EPS) continue;
          const tx = ea.dx / ea.len;
          const ty = ea.dy / ea.len;
          const proj = (v[0] - ea.a[0]) * tx + (v[1] - ea.a[1]) * ty;
          if (proj > 0.01 && proj < ea.len - 0.01) {
            addUniquePairContact(localContacts, i, j, v, [
              -ea.normal[0],
              -ea.normal[1],
            ]);
          }
        }
      }

      for (const c of localContacts) {
        pairContacts.push(c);
      }
    }
  }

  return { floorContacts, pairContacts, totalSharedEdgeLen };
}

function addUniqueFloorContact(list, pieceIdx, pos) {
  for (const c of list) {
    if (
      c.pieceIdx === pieceIdx &&
      Math.hypot(c.pos[0] - pos[0], c.pos[1] - pos[1]) < 0.02
    ) {
      return;
    }
  }
  list.push({ pieceIdx, pos, normal: [0, 1] });
}

function addUniquePairContact(list, aIdx, bIdx, pos, normalOnA) {
  for (const c of list) {
    if (
      Math.hypot(c.pos[0] - pos[0], c.pos[1] - pos[1]) < 0.02 &&
      c.normalOnA[0] * normalOnA[0] + c.normalOnA[1] * normalOnA[1] > 0.98
    ) {
      return;
    }
  }
  list.push({ aIdx, bIdx, pos, normalOnA });
}
