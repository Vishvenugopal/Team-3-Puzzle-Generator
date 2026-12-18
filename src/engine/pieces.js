// Exact TEAM3 piece definitions:
// - Yellow W (5 cubes)
// - Pink cross X (5 cubes)
// - Black T (4 cubes)
// - Blue L (3 cubes)
// - Green S (5 cubes: 2x1 bottom, 3x1 stem, 2x1 top; flippable in 3D)

export const PIECE_DEFS = {
  W: {
    id: 'W',
    name: 'Yellow W',
    color: '#FFD028',
    gridColor: '#D59F00',
    highlightColor: '#FFE875',
    strokeColor: '#191B1F',
    cells: [
      [0, 2],
      [0, 1],
      [1, 1],
      [1, 0],
      [2, 0],
    ],
    // W has diagonal mirror symmetry, so 4 orthogonal + 4 diagonal cover all flips
    angles: [0, 45, 90, 135, 180, 225, 270, 315],
    canFlip: false,
  },
  X: {
    id: 'X',
    name: 'Pink Cross',
    color: '#F3428E',
    gridColor: '#C21D66',
    highlightColor: '#FF84B8',
    strokeColor: '#191B1F',
    cells: [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
    // 4-fold rotational symmetry -> 0° (ortho) and 45° (diag) cover everything
    angles: [0, 45],
    canFlip: false,
  },
  T: {
    id: 'T',
    name: 'Black T',
    color: '#2A2D35',
    gridColor: '#4E5463',
    highlightColor: '#444956',
    strokeColor: '#111317',
    cells: [
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 0],
    ],
    angles: [0, 45, 90, 135, 180, 225, 270, 315],
    canFlip: false,
  },
  L: {
    id: 'L',
    name: 'Blue L',
    color: '#1E8AE8',
    gridColor: '#0F62B3',
    highlightColor: '#5FB4FF',
    strokeColor: '#191B1F',
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
    angles: [0, 45, 90, 135, 180, 225, 270, 315],
    canFlip: false,
  },
  S: {
    id: 'S',
    name: 'Green S',
    color: '#43BF38',
    gridColor: '#288F20',
    highlightColor: '#7BE06E',
    strokeColor: '#191B1F',
    // 2x1 bottom ([0,0],[1,0]), 3x1 stem ([1,0],[1,1],[1,2]), 2x1 top ([1,2],[2,2])
    cells: [
      [0, 0],
      [1, 0],
      [1, 1],
      [1, 2],
      [2, 2],
    ],
    // 180° rotational symmetry -> 0, 45, 90, 135 cover all rotations; flip adds Z-mirror
    angles: [0, 45, 90, 135],
    canFlip: true,
  },
};

export const PIECE_IDS = ['W', 'X', 'T', 'L', 'S'];

/**
 * Trace the clean outer boundary polygon (CCW) and interior cube-divider segments
 * for a set of integer [cx, cy] unit cells.
 */
function buildPolyominoTopology(rawCells) {
  const cellSet = new Set(rawCells.map(([x, y]) => `${x},${y}`));
  const hasCell = (x, y) => cellSet.has(`${x},${y}`);

  // Directed boundary edges (CCW around filled cells)
  const dirEdges = [];
  const innerEdges = [];

  for (const [cx, cy] of rawCells) {
    // Bottom edge: (cx, cy) -> (cx+1, cy)
    if (!hasCell(cx, cy - 1)) {
      dirEdges.push([
        [cx, cy],
        [cx + 1, cy],
      ]);
    }
    // Right edge: (cx+1, cy) -> (cx+1, cy+1)
    if (!hasCell(cx + 1, cy)) {
      dirEdges.push([
        [cx + 1, cy],
        [cx + 1, cy + 1],
      ]);
    } else {
      innerEdges.push([
        [cx + 1, cy],
        [cx + 1, cy + 1],
      ]);
    }
    // Top edge: (cx+1, cy+1) -> (cx, cy+1)
    if (!hasCell(cx, cy + 1)) {
      dirEdges.push([
        [cx + 1, cy + 1],
        [cx, cy + 1],
      ]);
    } else {
      innerEdges.push([
        [cx, cy + 1],
        [cx + 1, cy + 1],
      ]);
    }
    // Left edge: (cx, cy+1) -> (cx, cy)
    if (!hasCell(cx - 1, cy)) {
      dirEdges.push([
        [cx, cy + 1],
        [cx, cy],
      ]);
    }
  }

  // Chain directed edges into closed loop(s), simplifying collinear consecutive segments
  const nextMap = new Map();
  for (const [a, b] of dirEdges) {
    const k = `${a[0]},${a[1]}`;
    if (!nextMap.has(k)) nextMap.set(k, []);
    nextMap.get(k).push([a, b]);
  }

  const rawLoop = [];
  let current = dirEdges[0];
  const visited = new Set();
  while (current) {
    const edgeKey = `${current[0][0]},${current[0][1]}->${current[1][0]},${current[1][1]}`;
    if (visited.has(edgeKey)) break;
    visited.add(edgeKey);
    rawLoop.push(current[0]);
    const candidates = nextMap.get(`${current[1][0]},${current[1][1]}`) || [];
    current = candidates.find(
      (e) => !visited.has(`${e[0][0]},${e[0][1]}->${e[1][0]},${e[1][1]}`)
    );
  }

  // Remove collinear intermediate vertices along straight sides
  const outline = [];
  const n = rawLoop.length;
  for (let i = 0; i < n; i++) {
    const prev = rawLoop[(i - 1 + n) % n];
    const curr = rawLoop[i];
    const next = rawLoop[(i + 1) % n];
    const dx1 = curr[0] - prev[0];
    const dy1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0];
    const dy2 = next[1] - curr[1];
    if (dx1 * dy2 - dy1 * dx2 !== 0) {
      outline.push(curr);
    }
  }

  // Center of mass in cell-grid coordinates
  let sx = 0;
  let sy = 0;
  for (const [cx, cy] of rawCells) {
    sx += cx + 0.5;
    sy += cy + 0.5;
  }
  const com = [sx / rawCells.length, sy / rawCells.length];

  return {
    cells: rawCells,
    outline,
    innerEdges,
    com,
    mass: rawCells.length,
  };
}

// Precompute unflipped and flipped topologies
export const PIECE_TOPOLOGIES = {};
for (const id of PIECE_IDS) {
  const def = PIECE_DEFS[id];
  const base = buildPolyominoTopology(def.cells);
  PIECE_TOPOLOGIES[`${id}_0`] = base;
  if (def.canFlip) {
    const maxX = Math.max(...def.cells.map(([x]) => x));
    const flippedCells = def.cells.map(([x, y]) => [maxX - x, y]);
    PIECE_TOPOLOGIES[`${id}_1`] = buildPolyominoTopology(flippedCells);
  }
}

export function getTopology(id, flipped = false) {
  return PIECE_TOPOLOGIES[`${id}_${flipped ? 1 : 0}`] || PIECE_TOPOLOGIES[`${id}_0`];
}
