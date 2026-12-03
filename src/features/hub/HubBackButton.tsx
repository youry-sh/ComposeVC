import React from "react";
import { DockLogo } from "../coding/dockIcons";
import "./hubBackButton.css";

/**
 * "Back to Hub" button shared by every workspace — the same pixel-asterisk
 * mark as the coding SideDock logo: 32px, small radius, rotates 45° on hover,
 * tooltip below. Optional label for wide placements (profile sidebar).
 */
type Props = {
  onClick: () => void;
  label?: string;
  tipPlacement?: "bottom" | "right";
  className?: string;
};

const HubBackButton: React.FC<Props> = ({ onClick, label, tipPlacement = "bottom", className }) => (
  <button
    type="button"
    onClick={onClick}
    className={`hub-back-btn${label ? " has-label" : ""} tip-${tipPlacement}${className ? ` ${className}` : ""}`}
    data-tip={label ? undefined : "Вернуться в хаб"}
    aria-label="Вернуться в хаб"
    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
  >
    <DockLogo className="hub-back-ico" />
    {label ? <span className="hub-back-label">{label}</span> : null}
  </button>
);

export default HubBackButton;
