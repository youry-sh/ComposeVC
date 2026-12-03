import React from "react";
import { Gauge } from "lucide-react";
import type { ReasoningEffort } from "../../../types";
import "./ReasoningEffortSlider.css";

/** Slider stops, weakest → strongest. */
export const REASONING_EFFORT_STOPS: ReasoningEffort[] = ["off", "low", "high", "max"];

const STOP_META: Record<ReasoningEffort, { label: string; hint: string }> = {
  off: { label: "Off", hint: "thinking disabled" },
  low: { label: "Low", hint: "short reasoning, fastest" },
  high: { label: "High", hint: "default reasoning depth" },
  max: { label: "Max", hint: "deepest reasoning, slowest" },
};

type ReasoningEffortSliderProps = {
  value: ReasoningEffort;
  onChange: (next: ReasoningEffort) => void;
  disabled?: boolean;
  className?: string;
};

/**
 * Discrete effort chip for the composer row.
 * Dragging (or clicking / arrow keys) moves between off → low → high → max and
 * lights up one more tick of the level meter, so the current depth is readable
 * at a glance without a menu and without a colour of its own.
 */
const ReasoningEffortSlider: React.FC<ReasoningEffortSliderProps> = ({
  value,
  onChange,
  disabled = false,
  className = "",
}) => {
  const index = Math.max(0, REASONING_EFFORT_STOPS.indexOf(value));
  const meta = STOP_META[value] || STOP_META.high;

  return (
    <label
      className={`effort-chip ${disabled ? "is-disabled" : ""} ${className}`}
      title={`Reasoning effort — ${meta.label} (${meta.hint})`}
    >
      <Gauge className="effort-chip-icon" aria-hidden="true" />
      <span className="effort-chip-scale">
        <span className="effort-chip-ticks" aria-hidden="true">
          {REASONING_EFFORT_STOPS.map((stop, i) => (
            <span
              key={stop}
              className={`effort-chip-tick${i <= index ? " is-on" : ""}`}
            />
          ))}
        </span>
        <input
          type="range"
          className="effort-chip-range"
          min={0}
          max={REASONING_EFFORT_STOPS.length - 1}
          step={1}
          value={index}
          disabled={disabled}
          aria-label="Reasoning effort"
          aria-valuetext={meta.label}
          onChange={(event) => {
            const next = REASONING_EFFORT_STOPS[Number(event.target.value)];
            if (next && next !== value) onChange(next);
          }}
        />
      </span>
      <span className="effort-chip-value">{meta.label}</span>
    </label>
  );
};

export default ReasoningEffortSlider;
