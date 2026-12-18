import React from 'react';
import { PIECE_DEFS } from '../engine/pieces.js';

function formatPoints(pts, toSvg) {
  return pts.map((p) => toSvg(p).join(',')).join(' ');
}

function StarRow({ count, size = 18 }) {
  return (
    <span className="card-stars" aria-label={`${count} star difficulty`}>
      {Array.from({ length: count }).map((_, i) => (
        <svg
          key={i}
          width={size}
          height={size}
          viewBox="0 0 24 24"
          className="star-icon"
          aria-hidden="true"
        >
          <path
            d="M12 2.2l2.92 6.06 6.68.92-4.86 4.68 1.18 6.64L12 17.32 6.08 20.5l1.18-6.64L2.4 9.18l6.68-.92L12 2.2z"
            fill="#FFD028"
            stroke="#191B1F"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      ))}
    </span>
  );
}

export default function BlueprintCard({ puzzle, flipped, onToggleFlip }) {
  if (!puzzle) return null;

  // Compute bounding box of the puzzle in world units (table at y = 0)
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = 0;
  for (const p of puzzle.pieces) {
    if (p.bbox.minX < minX) minX = p.bbox.minX;
    if (p.bbox.maxX > maxX) maxX = p.bbox.maxX;
    if (p.bbox.maxY > maxY) maxY = p.bbox.maxY;
  }

  const structW = Math.max(2.5, maxX - minX);
  const structH = Math.max(2.5, maxY);

  // Fit structure neatly inside a 420x420 SVG canvas with generous margins
  const svgSize = 420;
  const padX = 48;
  const padTop = 52;
  const padBottom = 56;
  const availW = svgSize - padX * 2;
  const availH = svgSize - padTop - padBottom;
  const scale = Math.min(availW / structW, availH / structH, 54);

  const centerX = (minX + maxX) * 0.5;
  const groundY = svgSize - padBottom - Math.max(0, (availH - structH * scale) * 0.32);

  const toSvg = ([wx, wy]) => [
    Number((svgSize * 0.5 + (wx - centerX) * scale).toFixed(2)),
    Number((groundY - wy * scale).toFixed(2)),
  ];

  // Build subtle architectural grid lines aligned to scale around centerX & groundY
  const gridStep = scale;
  const gridLinesX = [];
  for (let gx = svgSize * 0.5; gx < svgSize - 16; gx += gridStep) gridLinesX.push(gx);
  for (let gx = svgSize * 0.5 - gridStep; gx > 16; gx -= gridStep) gridLinesX.push(gx);
  const gridLinesY = [];
  for (let gy = groundY; gy > 16; gy -= gridStep) gridLinesY.push(gy);

  const groundLeft = 30;
  const groundRight = svgSize - 30;

  return (
    <div
      className={`blueprint-card-shell ${flipped ? 'is-flipped' : ''}`}
      onClick={onToggleFlip}
      role="button"
      tabIndex={0}
      aria-label={flipped ? 'Reveal blueprint card' : 'Hide blueprint card'}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggleFlip();
        }
      }}
    >
      <div className="blueprint-card-inner">
        {/* FRONT: BLUEPRINT */}
        <div className="blueprint-card-face blueprint-card-front">
          <div className="card-header">
            <StarRow count={puzzle.difficulty} size={20} />
          </div>

          <svg
            viewBox={`0 0 ${svgSize} ${svgSize}`}
            className="blueprint-svg"
            role="img"
            aria-label={`TEAM3 ${puzzle.difficulty}-star blueprint`}
          >
            {/* Subtle blueprint grid */}
            <g className="bp-grid" opacity="0.22">
              {gridLinesX.map((x, idx) => (
                <line
                  key={`gx-${idx}`}
                  x1={x}
                  y1={18}
                  x2={x}
                  y2={groundY}
                  stroke="#5CB85C"
                  strokeWidth="1"
                />
              ))}
              {gridLinesY.map((y, idx) => (
                <line
                  key={`gy-${idx}`}
                  x1={18}
                  y1={y}
                  x2={svgSize - 18}
                  y2={y}
                  stroke="#5CB85C"
                  strokeWidth="1"
                />
              ))}
            </g>

            {/* Ground table line + subtle hatch marks */}
            <g className="bp-ground">
              <line
                x1={groundLeft}
                y1={groundY}
                x2={groundRight}
                y2={groundY}
                stroke="#191B1F"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              {Array.from({ length: 17 }).map((_, i) => {
                const hx = groundLeft + 14 + i * ((groundRight - groundLeft - 28) / 16);
                return (
                  <line
                    key={`h-${i}`}
                    x1={hx}
                    y1={groundY + 1}
                    x2={hx - 7}
                    y2={groundY + 9}
                    stroke="#191B1F"
                    strokeWidth="2"
                    strokeLinecap="round"
                    opacity="0.3"
                  />
                );
              })}
            </g>

            {/* Placed polyomino blocks */}
            {puzzle.pieces.map((piece, idx) => {
              const def = PIECE_DEFS[piece.id];
              const polyPts = formatPoints(piece.outline, toSvg);
              return (
                <g key={`${piece.id}-${idx}`}>
                  {/* Subtle drop shadow for comic depth */}
                  <polygon
                    points={polyPts}
                    fill={def.color}
                    stroke={def.strokeColor}
                    strokeWidth="3.2"
                    strokeLinejoin="round"
                  />
                  {/* Internal unit-cube divider lines for quick counting */}
                  {piece.innerEdges.map(([p1, p2], eIdx) => {
                    const [x1, y1] = toSvg(p1);
                    const [x2, y2] = toSvg(p2);
                    return (
                      <line
                        key={eIdx}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={def.gridColor}
                        strokeWidth="1.6"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                        opacity="0.82"
                      />
                    );
                  })}
                  {/* Re-stroke outer edge crisply over interior lines */}
                  <polygon
                    points={polyPts}
                    fill="none"
                    stroke={def.strokeColor}
                    strokeWidth="3.2"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}
          </svg>
        </div>

        {/* BACK: TEAM3 CARD BACK */}
        <div className="blueprint-card-face blueprint-card-back">
          <div className="card-back-frame">
            <div className="card-back-logo">
              TEAM<span>3</span>
            </div>
            <StarRow count={puzzle.difficulty} size={34} />
            <div className="card-back-hint">TAP TO REVEAL</div>
          </div>
        </div>
      </div>
    </div>
  );
}
