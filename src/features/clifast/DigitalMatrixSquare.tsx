import React, { useMemo } from "react";

type Variant = "hub" | "add" | "workspace";

const HUB_MATRIX = [
  [1, 1, 0, 1, 1],
  [1, 0, 1, 0, 1],
  [0, 1, 1, 1, 0],
  [1, 0, 1, 0, 1],
  [1, 1, 0, 1, 1],
];

const ADD_MATRIX = [
  [0, 0, 1, 0, 0],
  [0, 0, 1, 0, 0],
  [1, 1, 1, 1, 1],
  [0, 0, 1, 0, 0],
  [0, 0, 1, 0, 0],
];

const PRESET_WORKSPACE_MATRICES: number[][][] = [
  [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1],
    [1, 0, 1, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 1, 1, 1, 1],
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 1, 0, 1],
    [1, 1, 0, 1, 1],
    [1, 0, 1, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  [
    [1, 0, 1, 0, 1],
    [0, 1, 1, 1, 0],
    [1, 1, 0, 1, 1],
    [0, 1, 1, 1, 0],
    [1, 0, 1, 0, 1],
  ],
  [
    [1, 1, 0, 1, 1],
    [1, 1, 0, 1, 1],
    [0, 0, 1, 0, 0],
    [1, 0, 1, 0, 1],
    [0, 1, 1, 1, 0],
  ],
];

function generateMatrixFromSeed(seed: number): number[][] {
  if (seed >= 1 && seed <= PRESET_WORKSPACE_MATRICES.length) {
    return PRESET_WORKSPACE_MATRICES[seed - 1];
  }
  // Symmetric 5x5 identicon matrix derived deterministically from seed
  let h = (seed * 2654435761) >>> 0;
  const nextBit = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) % 100 > 42 ? 1 : 0;
  };

  const grid: number[][] = [];
  let filled = 0;
  for (let r = 0; r < 5; r += 1) {
    const c0 = nextBit();
    const c1 = nextBit();
    const c2 = nextBit();
    const row = [c0, c1, c2, c1, c0];
    filled += row.reduce((a, b) => a + b, 0);
    grid.push(row);
  }
  if (filled < 6) {
    grid[2] = [1, 1, 1, 1, 1];
  }
  return grid;
}

/**
 * Unique white 3D digital-matrix square icon for the Cli-fast left rail.
 */
export const DigitalMatrixSquare: React.FC<{
  variant: Variant;
  seed?: number;
  active?: boolean;
}> = ({ variant, seed = 1, active = false }) => {
  const grid = useMemo(() => {
    if (variant === "hub") return HUB_MATRIX;
    if (variant === "add") return ADD_MATRIX;
    return generateMatrixFromSeed(seed);
  }, [variant, seed]);

  return (
    <span
      className={`cf-matrix-sq${active ? " is-active" : ""}`}
      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 26, height: 26 }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" width={24} height={24} className="cf-matrix-svg" style={{ display: "block" }}>
        <rect
          x="2.6"
          y="2.6"
          width="19"
          height="19"
          rx="4"
          fill="rgba(255,255,255,0.08)"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="1"
        />
        <rect
          x="1.5"
          y="1.5"
          width="19"
          height="19"
          rx="4"
          fill={active ? "#f1f1f0" : "rgba(255,255,255,0.92)"}
          stroke="rgba(255,255,255,0.96)"
          strokeWidth="0.9"
        />
        {grid.map((row, r) =>
          row.map((cell, c) => (
            <rect
              key={`${r}-${c}`}
              x={4.2 + c * 2.7}
              y={4.2 + r * 2.7}
              width="2.1"
              height="2.1"
              rx="0.35"
              fill={
                cell
                  ? active
                    ? "#141413"
                    : "#151514"
                  : "rgba(0,0,0,0.1)"
              }
            />
          ))
        )}
      </svg>
    </span>
  );
};
