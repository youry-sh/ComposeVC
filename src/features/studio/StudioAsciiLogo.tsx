import React from "react";

const STUDIO_ASCII = [
  "███████╗████████╗██╗   ██╗██████╗ ██╗ ██████╗ ",
  "██╔════╝╚══██╔══╝██║   ██║██╔══██╗██║██╔═══██╗",
  "███████╗   ██║   ██║   ██║██║  ██║██║██║   ██║",
  "╚════██║   ██║   ██║   ██║██║  ██║██║██║   ██║",
  "███████║   ██║   ╚██████╔╝██████╔╝██║╚██████╔╝",
  "╚══════╝   ╚═╝    ╚═════╝ ╚═════╝ ╚═╝ ╚═════╝ ",
].join("\n");

export const StudioAsciiLogo: React.FC = () => (
  <div className="studio-ascii-wrap" aria-label="STUDIO" role="img">
    <pre className="studio-ascii-art">{STUDIO_ASCII}</pre>
  </div>
);
