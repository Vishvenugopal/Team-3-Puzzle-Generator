import { extractContacts } from './geometry.js';

/**
 * Simplex Phase-I feasibility solver for:
 *   A * x = b,  x >= 0   (with b >= 0)
 * Returns true iff a feasible non-negative solution exists within tolerance.
 */
function isLinearSystemFeasible(A, b, numVars) {
  const m = A.length;
  if (m === 0) return true;
  const totalCols = numVars + m; // structural + artificial
  const rhsCol = totalCols;

  // Build tableau: (m + 1) x (totalCols + 1)
  // Objective row represents: W = tab[m][rhsCol] - sum_j tab[m][j] * x_j
  // We pivot on columns with tab[m][j] > 1e-8 to drive W down to 0.
  const tab = Array.from({ length: m + 1 }, () => new Float64Array(totalCols + 1));

  let w0 = 0;
  for (let r = 0; r < m; r++) {
    const sign = b[r] < 0 ? -1 : 1;
    const rhsVal = sign * b[r];
    w0 += rhsVal;
    for (let j = 0; j < numVars; j++) {
      const val = sign * A[r][j];
      tab[r][j] = val;
      tab[m][j] += val;
    }
    tab[r][numVars + r] = 1; // artificial variable
    tab[r][rhsCol] = rhsVal;
  }
  tab[m][rhsCol] = w0;

  const basis = new Int32Array(m);
  for (let r = 0; r < m; r++) basis[r] = numVars + r;

  const maxIters = 250;
  for (let iter = 0; iter < maxIters; iter++) {
    // Bland's rule: pick smallest column index with positive reduced improvement
    let enterCol = -1;
    for (let j = 0; j < totalCols; j++) {
      if (tab[m][j] > 1e-8) {
        enterCol = j;
        break;
      }
    }
    if (enterCol === -1) break;

    // Minimum ratio test (Bland's tie-break: smallest basis[r])
    let leaveRow = -1;
    let bestRatio = Infinity;
    for (let r = 0; r < m; r++) {
      const a = tab[r][enterCol];
      if (a > 1e-9) {
        const ratio = tab[r][rhsCol] / a;
        if (
          ratio < bestRatio - 1e-11 ||
          (Math.abs(ratio - bestRatio) <= 1e-11 &&
            (leaveRow === -1 || basis[r] < basis[leaveRow]))
        ) {
          bestRatio = ratio;
          leaveRow = r;
        }
      }
    }

    if (leaveRow === -1) {
      // Unbounded decrease of W? Shouldn't happen since W >= 0
      break;
    }

    // Pivot at (leaveRow, enterCol)
    const piv = tab[leaveRow][enterCol];
    const pRow = tab[leaveRow];
    for (let j = 0; j <= rhsCol; j++) {
      pRow[j] /= piv;
    }
    pRow[enterCol] = 1;

    for (let r = 0; r <= m; r++) {
      if (r === leaveRow) continue;
      const factor = tab[r][enterCol];
      if (Math.abs(factor) < 1e-12) continue;
      const row = tab[r];
      for (let j = 0; j <= rhsCol; j++) {
        row[j] -= factor * pRow[j];
      }
      row[enterCol] = 0;
    }
    basis[leaveRow] = enterCol;
  }

  return tab[m][rhsCol] <= 1e-4;
}

/**
 * Check if all pieces in `pieces` form a single connected assembly rooted at the floor y = 0.
 */
function isConnectedToFloor(pieces, floorContacts, pairContacts) {
  const n = pieces.length;
  if (n === 0) return false;
  const visited = new Uint8Array(n);
  const queue = [];
  for (const fc of floorContacts) {
    if (!visited[fc.pieceIdx]) {
      visited[fc.pieceIdx] = 1;
      queue.push(fc.pieceIdx);
    }
  }
  if (queue.length === 0) return false;

  const adj = Array.from({ length: n }, () => []);
  for (const pc of pairContacts) {
    adj[pc.aIdx].push(pc.bIdx);
    adj[pc.bIdx].push(pc.aIdx);
  }

  let head = 0;
  let count = 0;
  while (head < queue.length) {
    const u = queue[head++];
    count++;
    for (const v of adj[u]) {
      if (!visited[v]) {
        visited[v] = 1;
        queue.push(v);
      }
    }
  }
  return count === n;
}

/**
 * Solve 2D static equilibrium for a specific CoM offset `dxCom` applied to all pieces.
 */
function checkEquilibriumWithJitter(pieces, floorContacts, pairContacts, muFloor, muBlock, dxCom) {
  const n = pieces.length;
  const numRows = 3 * n;
  const numContacts = floorContacts.length + pairContacts.length;
  const numVars = 2 * numContacts;

  const A = Array.from({ length: numRows }, () => new Float64Array(numVars));
  const b = new Float64Array(numRows);

  for (let k = 0; k < n; k++) {
    b[3 * k + 1] = pieces[k].mass;
  }

  let col = 0;

  // Floor contact columns
  for (const fc of floorContacts) {
    const k = fc.pieceIdx;
    const [nx, ny] = fc.normal; // [0, 1]
    const tx = -ny;
    const ty = nx;
    const rx = fc.pos[0] - (pieces[k].com[0] + dxCom);
    const ry = fc.pos[1] - pieces[k].com[1];

    for (const s of [1, -1]) {
      const fx = nx + s * muFloor * tx;
      const fy = ny + s * muFloor * ty;
      const tau = rx * fy - ry * fx;
      A[3 * k][col] += fx;
      A[3 * k + 1][col] += fy;
      A[3 * k + 2][col] += tau;
      col++;
    }
  }

  // Pair contact columns: +f on aIdx, -f on bIdx
  for (const pc of pairContacts) {
    const { aIdx, bIdx, pos, normalOnA } = pc;
    const [nx, ny] = normalOnA;
    const tx = -ny;
    const ty = nx;
    const rAx = pos[0] - (pieces[aIdx].com[0] + dxCom);
    const rAy = pos[1] - pieces[aIdx].com[1];
    const rBx = pos[0] - (pieces[bIdx].com[0] + dxCom);
    const rBy = pos[1] - pieces[bIdx].com[1];

    for (const s of [1, -1]) {
      const fx = nx + s * muBlock * tx;
      const fy = ny + s * muBlock * ty;
      const tauA = rAx * fy - rAy * fx;
      const tauB = rBx * fy - rBy * fx;

      A[3 * aIdx][col] += fx;
      A[3 * aIdx + 1][col] += fy;
      A[3 * aIdx + 2][col] += tauA;

      A[3 * bIdx][col] -= fx;
      A[3 * bIdx + 1][col] -= fy;
      A[3 * bIdx + 2][col] -= tauB;
      col++;
    }
  }

  return isLinearSystemFeasible(A, b, numVars);
}

function isSingleConnectedAssembly(pieces, pairContacts) {
  const n = pieces.length;
  if (n <= 1) return n === 1;
  const adj = Array.from({ length: n }, () => []);
  for (const pc of pairContacts) {
    adj[pc.aIdx].push(pc.bIdx);
    adj[pc.bIdx].push(pc.aIdx);
  }
  const visited = new Uint8Array(n);
  const queue = [0];
  visited[0] = 1;
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    for (const v of adj[u]) {
      if (!visited[v]) {
        visited[v] = 1;
        queue.push(v);
      }
    }
  }
  return queue.length === n;
}

/**
 * Full physical buildability & stability verification for a candidate structure.
 * Returns { stable, contacts } or { stable: false }.
 */
export function evaluateStructureStability(pieces, options = {}) {
  const {
    muFloor = 0.18,
    muBlock = 0.14,
    comMargin = 0.1,
    requireSingleAssembly = false,
  } = options;

  const contacts = extractContacts(pieces);
  const { floorContacts, pairContacts } = contacts;

  if (!isConnectedToFloor(pieces, floorContacts, pairContacts)) {
    return { stable: false, contacts };
  }

  if (requireSingleAssembly && !isSingleConnectedAssembly(pieces, pairContacts)) {
    return { stable: false, contacts };
  }

  // Every piece touching the floor must rest on a genuine multi-point / flat base
  // (never balanced on a single sharp corner tip on the table).
  const floorXsByPiece = Array.from({ length: pieces.length }, () => []);
  for (const fc of floorContacts) {
    floorXsByPiece[fc.pieceIdx].push(fc.pos[0]);
  }
  for (let i = 0; i < pieces.length; i++) {
    const xs = floorXsByPiece[i];
    if (xs.length === 0) continue;
    if (xs.length === 1) {
      return { stable: false, contacts };
    }
    const span = Math.max(...xs) - Math.min(...xs);
    if (span < 0.85) {
      return { stable: false, contacts };
    }
  }

  // Check nominal + left/right CoM margin so puzzle is genuinely buildable by hand
  const offsets = comMargin > 0 ? [0, -comMargin, comMargin] : [0];
  for (const dx of offsets) {
    if (!checkEquilibriumWithJitter(pieces, floorContacts, pairContacts, muFloor, muBlock, dx)) {
      return { stable: false, contacts };
    }
  }

  return { stable: true, contacts };
}
