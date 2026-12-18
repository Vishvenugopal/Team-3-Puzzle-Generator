import { PIECE_DEFS, PIECE_IDS } from './pieces.js';
import {
  buildPlacedPiece,
  translatePiece,
  piecesOverlap,
  findDropHeight,
  EPS,
  CONTACT_EPS,
} from './geometry.js';
import { evaluateStructureStability } from './physics.js';

function randItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function isDiagAngle(deg) {
  return deg % 90 !== 0;
}

function getPieceOrientations(id, mode = 'any') {
  const def = PIECE_DEFS[id];
  const flips = def.canFlip ? [false, true] : [false];
  const list = [];
  for (const flipped of flips) {
    for (const angleDeg of def.angles) {
      const diag = isDiagAngle(angleDeg);
      if (mode === 'ortho' && diag) continue;
      if (mode === 'diag' && !diag) continue;
      list.push({ id, angleDeg, flipped });
    }
  }
  return list;
}

/**
 * Place a piece on the floor y = 0 at horizontal x = targetX (centered at targetX).
 */
function placeOnFloor(orient, targetX) {
  const p0 = buildPlacedPiece({ ...orient, x: 0, y: 0 });
  const center = (p0.bbox.minX + p0.bbox.maxX) * 0.5;
  return translatePiece(p0, targetX - center, -p0.bbox.minY);
}

/**
 * Compute horizontal slide on y = 0 toward targetPieces (dir = +1 moves right, -1 moves left)
 * until `moving` touches a piece in `targetPieces` without overlapping.
 */
function slideOnFloorToward(moving, targetPieces, dir) {
  // Check vertical overlap first; use horizontal swept separation
  let bestShift = dir > 0 ? Infinity : -Infinity;
  let hit = false;

  for (const tp of targetPieces) {
    if (
      moving.bbox.maxY - tp.bbox.minY <= EPS ||
      tp.bbox.maxY - moving.bbox.minY <= EPS
    ) {
      continue;
    }
    for (const sqM of moving.squares) {
      for (const sqT of tp.squares) {
        if (
          sqM.bbox.maxY - sqT.bbox.minY <= EPS ||
          sqT.bbox.maxY - sqM.bbox.minY <= EPS
        ) {
          continue;
        }
        const dx = computeHorizontalStopOffset(sqM.corners, sqT.corners, dir);
        if (dx !== null) {
          if (dir > 0 && dx >= -CONTACT_EPS && dx < bestShift) {
            bestShift = dx;
            hit = true;
          } else if (dir < 0 && dx <= CONTACT_EPS && dx > bestShift) {
            bestShift = dx;
            hit = true;
          }
        }
      }
    }
  }

  if (!hit || Math.abs(bestShift) > 12) return null;
  const moved = translatePiece(moving, bestShift, 0);
  for (const tp of targetPieces) {
    if (piecesOverlap(moved, tp, 2e-3)) return null;
  }
  return moved;
}

function polygonXRangeAtY(corners, y) {
  let minX = Infinity;
  let maxX = -Infinity;
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = corners[i];
    const [x2, y2] = corners[(i + 1) % n];
    if (Math.abs(y1 - y2) < 1e-9) {
      if (Math.abs(y - y1) < 1e-5) {
        minX = Math.min(minX, x1, x2);
        maxX = Math.max(maxX, x1, x2);
      }
      continue;
    }
    const t = (y - y1) / (y2 - y1);
    if (t >= -1e-6 && t <= 1 + 1e-6) {
      const x = x1 + t * (x2 - x1);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  return minX <= maxX ? [minX, maxX] : null;
}

function computeHorizontalStopOffset(cornersM, cornersT, dir) {
  const ys = [];
  let minYM = Infinity,
    maxYM = -Infinity,
    minYT = Infinity,
    maxYT = -Infinity;
  for (const [, y] of cornersM) {
    if (y < minYM) minYM = y;
    if (y > maxYM) maxYM = y;
  }
  for (const [, y] of cornersT) {
    if (y < minYT) minYT = y;
    if (y > maxYT) maxYT = y;
  }
  const lo = Math.max(minYM, minYT);
  const hi = Math.min(maxYM, maxYT);
  if (hi - lo <= EPS) return null;

  ys.push(lo + 1e-6, hi - 1e-6);
  for (const [, y] of cornersM) {
    if (y > lo + 1e-6 && y < hi - 1e-6) ys.push(y);
  }
  for (const [, y] of cornersT) {
    if (y > lo + 1e-6 && y < hi - 1e-6) ys.push(y);
  }

  let stopDx = dir > 0 ? Infinity : -Infinity;
  for (const y of ys) {
    const xrM = polygonXRangeAtY(cornersM, y);
    const xrT = polygonXRangeAtY(cornersT, y);
    if (!xrM || !xrT) continue;
    if (dir > 0) {
      // moving right from left of T
      const dx = xrT[0] - xrM[1];
      if (dx < stopDx) stopDx = dx;
    } else {
      // moving left from right of T
      const dx = xrT[1] - xrM[0];
      if (dx > stopDx) stopDx = dx;
    }
  }
  if (!Number.isFinite(stopDx)) return null;
  return stopDx;
}

/**
 * Extract smart designer X-anchors on an existing assembly `placed`:
 * - all outline vertex Xs (same-parity crisp grid alignment)
 * - midpoints of horizontal top edges & symmetric peak pairs (straddle / bridge alignment)
 * - bounding-box center & piece CoM Xs
 */
function getAssemblyXAnchors(placed, newOrient) {
  const anchors = [];
  const newProto = buildPlacedPiece({ ...newOrient, x: 0, y: 0 });
  const newDiag = isDiagAngle(newOrient.angleDeg);

  // Key reference X points on newProto: outline vertices + local bbox center + CoM + top/bottom edge midpoints
  const refXs = new Set();
  refXs.add(0); // CoM
  refXs.add((newProto.bbox.minX + newProto.bbox.maxX) * 0.5);
  for (const v of newProto.outline) {
    refXs.add(Math.round(v[0] * 1000) / 1000);
  }
  // Inner concave corner vertices / notch centers:
  for (const e of newProto.edges) {
    if (Math.abs(e.dy) < 0.02 || Math.abs(Math.abs(e.dx) - Math.abs(e.dy)) < 0.02) {
      refXs.add(Math.round(((e.a[0] + e.b[0]) * 0.5) * 1000) / 1000);
    }
  }

  // Target X points on existing structure
  const targetXs = new Set();
  let sMinX = Infinity,
    sMaxX = -Infinity;
  for (const p of placed) {
    if (p.bbox.minX < sMinX) sMinX = p.bbox.minX;
    if (p.bbox.maxX > sMaxX) sMaxX = p.bbox.maxX;
    targetXs.add(p.x);
    targetXs.add((p.bbox.minX + p.bbox.maxX) * 0.5);
    for (const v of p.outline) {
      targetXs.add(v[0]);
    }
    for (const e of p.edges) {
      // Top horizontal edges or 45-deg edges
      if (e.normal[1] > 0.4) {
        targetXs.add((e.a[0] + e.b[0]) * 0.5);
      }
    }
  }
  targetXs.add((sMinX + sMaxX) * 0.5);

  const refArr = Array.from(refXs);
  const tgtArr = Array.from(targetXs);

  // Deduplicate candidate world X translations for newProto
  const seenTx = new Set();
  for (const txTarget of tgtArr) {
    for (const rxRef of refArr) {
      const tx = txTarget - rxRef;
      const key = Math.round(tx * 200);
      if (seenTx.has(key)) continue;
      seenTx.add(key);

      // Keep within reasonable horizontal envelope around placed
      if (tx + newProto.bbox.maxX < sMinX - 0.5) continue;
      if (tx + newProto.bbox.minX > sMaxX + 0.5) continue;
      anchors.push({ tx, newProto, newDiag });
    }
  }

  return shuffle(anchors);
}

/**
 * Generate candidate next placements of `pieceId` onto `placed` (either dropping from above
 * or placing on floor & sliding/bridging).
 */
function generateNextPlacements(placed, pieceId, orientMode, maxCandidates = 28) {
  const orientations = shuffle(getPieceOrientations(pieceId, orientMode));
  const results = [];
  const topY = placed.reduce((m, p) => Math.max(m, p.bbox.maxY), 0);

  for (const orient of orientations) {
    const anchors = getAssemblyXAnchors(placed, orient);
    const sampleLimit = Math.min(anchors.length, 16);

    for (let i = 0; i < sampleLimit; i++) {
      const { tx, newProto } = anchors[i];
      // Drop from above structure
      const lifted = translatePiece(newProto, tx, topY + 2 - newProto.bbox.minY);
      const landed = findDropHeight(lifted, placed);
      if (landed) {
        results.push(landed);
      }

      if (results.length >= maxCandidates) break;
    }

    // Also try floor-sliding to lean against or buttress existing pieces (for bridges & leaning)
    if (results.length < maxCandidates) {
      const floorStartLeft = placeOnFloor(
        orient,
        placed[0].bbox.minX - 4
      );
      const slidRight = slideOnFloorToward(floorStartLeft, placed, 1);
      if (slidRight) results.push(slidRight);

      const floorStartRight = placeOnFloor(
        orient,
        placed[placed.length - 1].bbox.maxX + 4
      );
      const slidLeft = slideOnFloorToward(floorStartRight, placed, -1);
      if (slidLeft) results.push(slidLeft);
    }

    if (results.length >= maxCandidates) break;
  }

  return results;
}

/**
 * Try creating a twin-pillar base on the floor on the exact ortho or 45-deg lattice for bridges/arches!
 */
function tryCreateBridgeBase(piecesOrder, orientMode, comMargin) {
  const idA = piecesOrder[0];
  const idB = piecesOrder[1];
  const orientsA = shuffle(getPieceOrientations(idA, orientMode));
  const orientsB = shuffle(getPieceOrientations(idB, orientMode));
  const gaps =
    orientMode === 'diag'
      ? [0, Math.SQRT1_2, Math.SQRT2, 3 * Math.SQRT1_2]
      : [0, 1.0, 2.0];

  for (const oA of orientsA.slice(0, 6)) {
    const pA = placeOnFloor(oA, 0);
    if (!evaluateStructureStability([pA], { comMargin }).stable) continue;

    for (const oB of orientsB.slice(0, 6)) {
      for (const gap of gaps) {
        const pB0 = buildPlacedPiece({ ...oB, x: 0, y: 0 });
        const pB = translatePiece(
          pB0,
          pA.bbox.maxX + gap - pB0.bbox.minX,
          -pB0.bbox.minY
        );
        if (evaluateStructureStability([pA, pB], { comMargin }).stable) {
          return [pA, pB];
        }
      }
    }
  }
  return null;
}

/**
 * Score how "human-designed" and interesting a valid connected puzzle is.
 */
function scoreDesignQuality(pieces, contacts, difficulty) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  let totalMass = 0;
  let elevatedPieces = 0;
  let bridgePieces = 0;

  const pieceContactCounts = new Int32Array(pieces.length);
  const touchedPartners = Array.from({ length: pieces.length }, () => new Set());
  const pairContactCounts = new Map();
  for (const pc of contacts.pairContacts) {
    pieceContactCounts[pc.aIdx]++;
    pieceContactCounts[pc.bIdx]++;
    touchedPartners[pc.aIdx].add(pc.bIdx);
    touchedPartners[pc.bIdx].add(pc.aIdx);
    const key = `${pc.aIdx}-${pc.bIdx}`;
    pairContactCounts.set(key, (pairContactCounts.get(key) || 0) + 1);
  }

  let cradlePairs = 0;
  for (const cnt of pairContactCounts.values()) {
    if (cnt >= 2) cradlePairs++;
  }

  const floorPieceSet = new Set(contacts.floorContacts.map((fc) => fc.pieceIdx));
  const diagCount = pieces.filter((p) => isDiagAngle(p.angleDeg)).length;

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.bbox.minX < minX) minX = p.bbox.minX;
    if (p.bbox.maxX > maxX) maxX = p.bbox.maxX;
    if (p.bbox.minY < minY) minY = p.bbox.minY;
    if (p.bbox.maxY > maxY) maxY = p.bbox.maxY;
    totalMass += p.mass;

    if (!floorPieceSet.has(i)) {
      elevatedPieces++;
      if (touchedPartners[i].size >= 2) {
        bridgePieces++;
      }
    }
  }

  const width = maxX - minX;
  const height = maxY - minY;
  const bboxArea = Math.max(1, width * height);
  const density = totalMass / bboxArea;

  let score = 0;

  // 1. Reward flush interlocking perimeter + cradles + bridges
  score += contacts.totalSharedEdgeLen * 2.8;
  score += cradlePairs * 4.0;
  score += bridgePieces * 8.5;
  score += elevatedPieces * 3.8;

  // 2. Reward compact, well-proportioned silhouette (not flat pancake, not spaghetti)
  if (height >= 2.4 && height <= 7.0) score += 6;
  if (width >= 2.5 && width <= 6.8) score += 5;
  if (width > 7.5) score -= (width - 7.5) * 4.5;
  if (height < 2.1) score -= (2.1 - height) * 8;

  // Ideal density ~0.38 - 0.74 (interesting pockets/negative space without sprawling)
  if (density >= 0.38 && density <= 0.74) {
    score += 7;
  } else {
    score -= Math.abs(density - 0.55) * 12;
  }

  // 3. Penalize too many pieces simply sitting on the floor
  if (floorPieceSet.size > 2) {
    score -= (floorPieceSet.size - 2) * 6;
  }

  // 4. Difficulty-specific richness
  if (difficulty === 3 && elevatedPieces >= 3) {
    score += 4;
  }

  // 5. Horizontal visual balance (overall CoM close to bbox center)
  let totalX = 0;
  for (const p of pieces) totalX += p.com[0] * p.mass;
  const overallComX = totalX / totalMass;
  const bboxCenterX = (minX + maxX) * 0.5;
  score -= Math.abs(overallComX - bboxCenterX) * 2.5;

  // Slight organic randomness so top-tier designs vary smoothly
  score += Math.random() * 1.8;

  return {
    score,
    stats: {
      width: Number(width.toFixed(2)),
      height: Number(height.toFixed(2)),
      diagCount,
      orthoCount: pieces.length - diagCount,
      bridgePieces,
      elevatedPieces,
      floorCount: floorPieceSet.size,
    },
  };
}

function pickOrientationFamily(difficulty) {
  const r = Math.random();
  // Pure regular (ortho) OR pure diagonal (diag) - never mixed inside one puzzle!
  if (difficulty === 1) return r < 0.32 ? 'diag' : 'ortho';
  if (difficulty === 2) return r < 0.45 ? 'diag' : 'ortho';
  return r < 0.55 ? 'diag' : 'ortho';
}

/**
 * Generate a single candidate puzzle for target piece count, difficulty, and orientation family ('ortho' | 'diag').
 */
function buildSingleCandidate(difficulty, targetCount, comMargin, orientMode, useBridgeBase) {
  const piecesOrder = shuffle(PIECE_IDS).slice(0, targetCount);

  let placed = [];

  if (useBridgeBase && targetCount >= 4) {
    const twinBase = tryCreateBridgeBase(piecesOrder, orientMode, comMargin);
    if (twinBase) {
      placed = twinBase;
    }
  }

  if (placed.length === 0) {
    const firstId = piecesOrder[0];
    const candidates = shuffle(getPieceOrientations(firstId, orientMode));
    for (const orient of candidates) {
      const p0 = placeOnFloor(orient, 0);
      if (evaluateStructureStability([p0], { comMargin }).stable) {
        placed = [p0];
        break;
      }
    }
    // In diag mode, if randomly picked first piece has no 2-point floor base (e.g. 'S'), swap a valid base piece to index 0
    if (placed.length === 0) {
      for (let swapIdx = 1; swapIdx < piecesOrder.length; swapIdx++) {
        const altId = piecesOrder[swapIdx];
        for (const orient of shuffle(getPieceOrientations(altId, orientMode))) {
          const p0 = placeOnFloor(orient, 0);
          if (evaluateStructureStability([p0], { comMargin }).stable) {
            [piecesOrder[0], piecesOrder[swapIdx]] = [piecesOrder[swapIdx], piecesOrder[0]];
            placed = [p0];
            break;
          }
        }
        if (placed.length > 0) break;
      }
    }
  }

  if (placed.length === 0) return null;

  // Iteratively add remaining pieces strictly within the SAME orientation family (`orientMode`)
  for (let step = placed.length; step < targetCount; step++) {
    const nextId = piecesOrder[step];
    const candidates = generateNextPlacements(placed, nextId, orientMode, 32);
    let chosen = null;
    let bestStepScore = -Infinity;

    for (const cand of candidates) {
      const trial = [...placed, cand];
      const isLast = step === targetCount - 1;

      const evalRes = evaluateStructureStability(trial, {
        comMargin,
        requireSingleAssembly: isLast,
      });
      if (!evalRes.stable) continue;

      let stepScore = evalRes.contacts.totalSharedEdgeLen * 2.4;
      if (cand.bbox.minY > 0.25) stepScore += 2.8;
      stepScore += Math.random() * 1.6;

      if (stepScore > bestStepScore) {
        bestStepScore = stepScore;
        chosen = cand;
      }
    }

    if (!chosen) return null;
    placed.push(chosen);
  }

  // Final strict verification
  const finalCheck = evaluateStructureStability(placed, {
    comMargin,
    requireSingleAssembly: true,
  });
  if (!finalCheck.stable) return null;

  // Normalize X so structure is centered around x = 0
  let minX = Infinity,
    maxX = -Infinity;
  for (const p of placed) {
    if (p.bbox.minX < minX) minX = p.bbox.minX;
    if (p.bbox.maxX > maxX) maxX = p.bbox.maxX;
  }
  const shiftX = -(minX + maxX) * 0.5;
  const normalized = placed.map((p) => translatePiece(p, shiftX, 0));

  const { score, stats } = scoreDesignQuality(normalized, finalCheck.contacts, difficulty);

  return {
    difficulty,
    orientation: orientMode,
    pieces: normalized,
    stats,
    score,
    signature: normalized
      .map(
        (p) =>
          `${p.id}:${p.angleDeg}:${p.flipped ? 1 : 0}:${Math.round(p.x * 10)}:${Math.round(p.y * 10)}`
      )
      .sort()
      .join('|'),
  };
}

/**
 * Generate a polished human-style TEAM3 puzzle for 1★, 2★, or 3★.
 * Every puzzle is strictly pure regular (orthogonal) OR pure diagonal (45°),
 * and strictly verified for buildability and static stability.
 */
export function generatePuzzle(difficulty = 2, recentSignatures = new Set()) {
  const diff = [1, 2, 3].includes(difficulty)
    ? difficulty
    : randItem([1, 2, 3]);

  const targetCount =
    diff === 1
      ? Math.random() < 0.45
        ? 3
        : 4
      : diff === 2
        ? Math.random() < 0.35
          ? 4
          : 5
        : 5;

  const comMargin = diff === 1 ? 0.14 : diff === 2 ? 0.11 : 0.09;
  const orientMode = pickOrientationFamily(diff);

  let bestPuzzle = null;
  const maxAttempts = 26;

  for (let i = 0; i < maxAttempts; i++) {
    const useBridgeBase = diff >= 2 && i % 3 === 1;
    const cand = buildSingleCandidate(diff, targetCount, comMargin, orientMode, useBridgeBase);
    if (!cand) continue;
    if (recentSignatures.has(cand.signature)) continue;

    if (!bestPuzzle || cand.score > bestPuzzle.score) {
      bestPuzzle = cand;
    }
    if (i >= 10 && bestPuzzle && bestPuzzle.score >= 22) break;
  }

  // Fallback keeping strict stability & orientation purity
  if (!bestPuzzle) {
    const fallbackMode = orientMode === 'diag' ? 'ortho' : 'diag';
    for (let i = 0; i < 18; i++) {
      const cand = buildSingleCandidate(diff, targetCount, comMargin, fallbackMode, i % 3 === 1);
      if (cand && (!bestPuzzle || cand.score > bestPuzzle.score)) {
        bestPuzzle = cand;
      }
    }
  }

  return bestPuzzle;
}
