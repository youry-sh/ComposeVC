export type StudioChatMode = "video" | "stylebook";

export type AspectRatioPreset = "16:9" | "9:16" | "1:1" | "4:3" | "3:4" | "21:9" | "custom";

export interface StudioVideoSettings {
  aspectRatio: AspectRatioPreset;
  width: number;
  height: number;
  fps: 20 | 30 | 60;
  renderer: "gpu" | "cpu";
  gpuEncoder?: string | null;
  container: "mp4" | "mov" | "webm";
  codec: "h264" | "hevc" | "vp9";
  qualityCrf: number;
  bitrateKbps: number;
  audioFormat: "aac" | "opus";
  audioBitrate: string;
}

export interface StudioStyleBookSummary {
  id: string;
  name: string;
  path: string;
  fileCount: number;
  totalChars: number;
  estimatedTokens: number;
  versionHash: string;
  updatedAt: number;
  hasIndex: boolean;
}

export interface StudioProject {
  id: string;
  name: string;
  workingDir: string | null;
  styleBookId: string;
  status: string;
  videoSettings: StudioVideoSettings;
  activeVideoPath: string | null;
  compareVideoPath: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StudioAsset {
  id: string;
  name: string;
  relativePath: string;
  path: string;
  category: "video" | "image" | "music" | "sfx" | "rendered" | "intermediate";
  size: number;
  updatedAt: number;
  mediaUrl: string;
}

export type DevAnnotationTool = "rect" | "circle" | "arrow" | "point" | "line" | "note";

export interface DevAnnotation {
  id: string;
  tool: DevAnnotationTool;
  timeSec: number;
  endTimeSec?: number;
  frameNumber: number;
  timecodeLabel: string;
  timeRangeLabel?: string;
  sourceWidth: number;
  sourceHeight: number;
  /** Coordinates in original source video pixels */
  sourceCoords: {
    x: number;
    y: number;
    w: number;
    h: number;
    x2?: number;
    y2?: number;
  };
  /** Normalized 0..1 coordinates for responsive overlay rendering */
  normCoords: {
    x: number;
    y: number;
    w: number;
    h: number;
    x2?: number;
    y2?: number;
  };
  comment: string;
  videoPath?: string | null;
  attachedToDraft?: boolean;
  createdAt: number;
}

export interface TimelineClip {
  id: string;
  name: string;
  path: string;
  mediaUrl?: string;
  startSec: number;
  duration: number;
  trimStart: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  waveform?: number[];
}

export interface TimelineTrack {
  id: string;
  name: string;
  type: "video" | "audio";
  muted: boolean;
  solo: boolean;
  volume?: number;
  clips: TimelineClip[];
}

export interface TimelineMarker {
  id: string;
  timeSec: number;
  label: string;
  kind?: "marker" | "annotation";
}

export interface StudioTimelineState {
  duration: number;
  zoom: number;
  markers: TimelineMarker[];
  tracks: TimelineTrack[];
}

export interface StudioVersion {
  id: string;
  label: string;
  videoPath: string;
  note: string;
  qa?: any;
  createdAt: number;
}

export interface StudioHardwareCaps {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  gpuAvailable: boolean;
  preferredGpuEncoder: { id: string; label: string; vendor: string; codec: string } | null;
  gpuEncoders: Array<{ id: string; label: string; vendor: string; codec: string }>;
  cpuEncoders: Array<{ id: string; label: string; codec: string }>;
  checkedAt: number;
}

export interface StudioTask {
  id: string;
  kind: string;
  label: string;
  status: "running" | "completed" | "failed" | "cancelled";
  progress: number;
  currentSec: number;
  totalSec: number;
  error?: string | null;
  result?: any;
}

export function formatTimecode(sec: number, fps = 30): string {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  const frame = Math.floor(safe * fps);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")} (f${frame})`;
}

export function formatShortTime(sec: number): string {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}
