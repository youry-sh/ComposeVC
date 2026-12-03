/** Horizontal share bar — theme-token colors only. */
export function UsageBar({
  pct,
  color = "var(--accent)",
  height = 6,
  track = "var(--hover-bg)",
  className = "",
}: {
  pct: number;
  color?: string;
  height?: number;
  track?: string;
  className?: string;
}) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div
      className={`w-full rounded-full overflow-hidden ${className}`}
      style={{ height, background: track }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-300 ease-out"
        style={{
          width: `${w}%`,
          background: color,
          boxShadow: w > 0 ? `0 0 10px color-mix(in srgb, ${color} 35%, transparent)` : undefined,
        }}
      />
    </div>
  );
}

/** Vertical bar column for model ranking chart. */
export function UsageColBar({
  pct,
  color = "var(--accent)",
  label,
  value,
  title,
}: {
  pct: number;
  color?: string;
  label: string;
  value: string;
  title?: string;
}) {
  const h = Math.max(pct > 0 ? 6 : 0, Math.min(100, pct));
  return (
    <div className="flex flex-col items-center min-w-0 flex-1 h-full" title={title || label}>
      <div
        className="text-[9px] font-mono tabular-nums leading-none whitespace-nowrap px-0.5"
        style={{ color: "var(--text-muted)" }}
      >
        {value}
      </div>
      <div className="relative w-full flex-1 min-h-[60px] flex items-end justify-center my-0.5">
        <div
          className="w-full max-w-[28px] min-w-[6px] rounded-t-sm transition-[height] duration-300 ease-out"
          style={{
            height: `${h}%`,
            background: `linear-gradient(180deg, ${color} 0%, color-mix(in srgb, ${color} 50%, transparent) 100%)`,
          }}
        />
      </div>
      <div
        className="text-[8px] font-mono whitespace-nowrap max-w-full text-center leading-tight px-0.5 overflow-hidden text-ellipsis"
        style={{ color: "var(--text-dim)" }}
        title={label}
      >
        {label.length > 10 ? `${label.slice(0, 8)}..` : label}
      </div>
    </div>
  );
}
