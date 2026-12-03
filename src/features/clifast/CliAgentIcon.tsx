import React, { useState } from "react";

interface Props {
  id: string;
  name?: string;
  accent?: string;
}

const ICON_EXT: Record<string, "svg" | "png"> = {
  "claude-code": "svg",
  "codex-cli": "svg",
  "opencode": "png",
  "gemini-cli": "svg",
  "github-copilot-cli": "svg",
  "cursor-cli": "svg",
  "kimi-code": "svg",
  "qwen-code": "svg",
  "aider": "png",
  "cline-cli": "svg",
  "roo-code": "png",
  "pi-coding-agent": "png",
  "goose": "svg",
  "hermes-agent": "png",
  "openhands": "png",
  "crush": "png",
  "kiro-cli": "png",
  "amp": "png",
  "amazon-q-cli": "svg",
  "warp": "png",
  "open-interpreter": "png",
  "mistral-vibe": "svg",
  "continue-cli": "png",
  "plandex": "png",
  "mentat": "png",
  "swe-agent": "png",
  "gpt-pilot": "png",
  "devon": "png",
  "tabby-cli": "png",
  "sourcegraph-amp": "png",
  "augment-cli": "png",
  "zed-cli": "png",
  "trae-agent": "svg",
  "junie-cli": "png",
  "vibe-cli": "png",
  "replit-agent": "svg",
};

/**
 * Renders the official downloaded SVG/PNG brand logo for each CLI agent
 * from `public/cli-icons/<id>.<ext>` (works both in Vite dev and packaged .exe).
 */
export const CliAgentIcon: React.FC<Props> = ({ id, name = "", accent }) => {
  const [failed, setFailed] = useState(false);
  const ext = ICON_EXT[id] || "png";
  const src = `./cli-icons/${id}.${ext}`;

  return (
    <span
      className="cf-agent-ico"
      style={{
        borderColor: accent ? `${accent}44` : "rgba(255,255,255,0.16)",
        background: accent ? `${accent}14` : "#151514",
      }}
      aria-hidden="true"
    >
      {!failed ? (
        <img
          src={src}
          alt={name || id}
          className="cf-agent-img"
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="text-[10px] font-bold text-white/80">
          {(name || id).slice(0, 2).toUpperCase()}
        </span>
      )}
    </span>
  );
};
