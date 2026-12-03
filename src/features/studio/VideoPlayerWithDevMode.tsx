import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Camera,
  ChevronLeft,
  ChevronRight,
  Circle,
  Columns,
  Crosshair,
  Film,
  Maximize2,
  MessageSquarePlus,
  Minus,
  MousePointer,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Undo2,
  ZoomIn,
} from "lucide-react";
import {
  DevAnnotation,
  DevAnnotationTool,
  formatShortTime,
  formatTimecode,
} from "./studioTypes";
import { StudioDropdown } from "./StudioDropdown";

interface VideoPlayerWithDevModeProps {
  projectId: string;
  videoPath: string | null;
  compareVideoPath: string | null;
  fps: number;
  viewMode: "player" | "frames";
  currentTime: number;
  onTimeChange: (sec: number) => void;
  onDurationChange: (dur: number) => void;
  annotations: DevAnnotation[];
  onSaveAnnotations: (next: DevAnnotation[]) => void;
  onAttachAnnotationToChat: (ann: DevAnnotation) => void;
  videoMuted?: boolean;
  videoVolume?: number;
}

interface ContentRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2] as const;
const ZOOM_OPTIONS = [
  { id: "fit", label: "Fit", scale: 1 },
  { id: "100", label: "100%", scale: 1.35 },
  { id: "150", label: "150%", scale: 1.8 },
  { id: "200", label: "200%", scale: 2.4 },
] as const;

export const VideoPlayerWithDevMode: React.FC<VideoPlayerWithDevModeProps> = ({
  projectId,
  videoPath,
  compareVideoPath,
  fps,
  viewMode,
  currentTime,
  onTimeChange,
  onDurationChange,
  annotations,
  onSaveAnnotations,
  onAttachAnnotationToChat,
  videoMuted = false,
  videoVolume = 1,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const compareVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoTimeRef = useRef<number>(-1);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [compareMediaUrl, setCompareMediaUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number }>({ width: 1920, height: 1080 });
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [zoomMode, setZoomMode] = useState<(typeof ZOOM_OPTIONS)[number]["id"]>("fit");
  const [compareActive, setCompareActive] = useState(false);
  const [compareSplit, setCompareSplit] = useState(50);

  // Dev Mode state
  const [devMode, setDevMode] = useState(false);
  const [activeTool, setActiveTool] = useState<DevAnnotationTool>("rect");
  const [drawing, setDrawing] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [pendingDraft, setPendingDraft] = useState<{
    tool: DevAnnotationTool;
    normCoords: DevAnnotation["normCoords"];
    sourceCoords: DevAnnotation["sourceCoords"];
    timeSec: number;
    endTimeSec?: number;
    comment: string;
  } | null>(null);
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [contentRect, setContentRect] = useState<ContentRect>({ left: 0, top: 0, width: 0, height: 0 });

  // Frame Review strip
  const [filmstrip, setFilmstrip] = useState<Array<{ index: number; timeSec: number; mediaUrl: string }>>([]);
  const [stripLoading, setStripLoading] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Resolve playable preview URL (auto-transcode AVI/MKV/TS without touching original, with retry if still writing)
  useEffect(() => {
    let alive = true;
    let retryTimer: number | null = null;
    setPlaying(false);
    lastVideoTimeRef.current = -1;
    if (!videoPath) {
      setMediaUrl(null);
      setPreviewError(null);
      return;
    }
    setLoadingPreview(true);
    setPreviewError(null);

    const loadWithRetry = async (attempt: number) => {
      try {
        const res = await window.lopster?.studio?.ensurePreview(videoPath, projectId);
        if (!alive) return;
        if (res?.ok && res.mediaUrl) {
          const sep = res.mediaUrl.includes("?") ? "&" : "?";
          setMediaUrl(`${res.mediaUrl}${sep}t=${Date.now()}`);
          if (res.probe?.width && res.probe?.height) {
            setSourceSize({ width: res.probe.width, height: res.probe.height });
          }
          setLoadingPreview(false);
          return;
        }
        if (attempt < 4) {
          retryTimer = window.setTimeout(() => void loadWithRetry(attempt + 1), 1200);
          return;
        }
        setPreviewError(res?.error || "Не удалось открыть видео");
        setLoadingPreview(false);
      } catch (err: any) {
        if (!alive) return;
        if (attempt < 4) {
          retryTimer = window.setTimeout(() => void loadWithRetry(attempt + 1), 1200);
          return;
        }
        setPreviewError(err?.message || "Ошибка загрузки видео");
        setLoadingPreview(false);
      }
    };

    void loadWithRetry(0);
    return () => {
      alive = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [videoPath, projectId]);

  useEffect(() => {
    let alive = true;
    if (!compareVideoPath) {
      setCompareMediaUrl(null);
      setCompareActive(false);
      return;
    }
    window.lopster?.studio
      ?.ensurePreview(compareVideoPath, projectId)
      .then((res) => {
        if (alive && res?.ok && res.mediaUrl) setCompareMediaUrl(res.mediaUrl);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [compareVideoPath, projectId]);

  // Extract filmstrip when entering Frame Review Mode
  useEffect(() => {
    if (viewMode !== "frames" || !videoPath) return;
    let alive = true;
    setStripLoading(true);
    window.lopster?.studio
      ?.extractFilmstrip({ filePath: videoPath, projectId, count: 24 })
      .then((res) => {
        if (alive && res?.ok && Array.isArray(res.frames)) {
          setFilmstrip(res.frames);
        }
      })
      .finally(() => {
        if (alive) setStripLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [viewMode, videoPath, projectId]);

  // Compute exact letterbox/pillarbox content rect inside stageRef
  const recomputeContentRect = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    if (sw <= 0 || sh <= 0) return;
    const vw = sourceSize.width || 1920;
    const vh = sourceSize.height || 1080;
    const stageAspect = sw / sh;
    const vidAspect = vw / vh;

    let cw = sw;
    let ch = sh;
    if (vidAspect > stageAspect) {
      cw = sw;
      ch = sw / vidAspect;
    } else {
      ch = sh;
      cw = sh * vidAspect;
    }
    const zoomScale = ZOOM_OPTIONS.find((z) => z.id === zoomMode)?.scale ?? 1;
    const zw = cw * zoomScale;
    const zh = ch * zoomScale;
    setContentRect({
      left: (sw - zw) / 2,
      top: (sh - zh) / 2,
      width: zw,
      height: zh,
    });
  }, [sourceSize, zoomMode]);

  useEffect(() => {
    recomputeContentRect();
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(() => recomputeContentRect());
    ro.observe(stage);
    return () => ro.disconnect();
  }, [recomputeContentRect]);

  // Sync external seek into <video> (ignore updates originated from onTimeUpdate itself)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (Math.abs(currentTime - lastVideoTimeRef.current) < 0.001) return;
    if (Math.abs(v.currentTime - currentTime) < 0.04) return;
    v.currentTime = Math.max(0, Math.min(v.duration || currentTime, currentTime));
    if (compareVideoRef.current) {
      compareVideoRef.current.currentTime = v.currentTime;
    }
  }, [currentTime]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (compareVideoRef.current) compareVideoRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = Boolean(videoMuted);
    v.volume = Math.max(0, Math.min(1, Number(videoVolume ?? 1)));
  }, [videoMuted, videoVolume, mediaUrl]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      if (compareActive && compareVideoRef.current) void compareVideoRef.current.play();
      setPlaying(true);
    } else {
      v.pause();
      compareVideoRef.current?.pause();
      setPlaying(false);
    }
  }, [compareActive]);

  const stepFrame = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      if (!v.paused) {
        v.pause();
        compareVideoRef.current?.pause();
        setPlaying(false);
      }
      const step = 1 / Math.max(1, fps);
      const next = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta * step));
      v.currentTime = next;
      if (compareVideoRef.current) compareVideoRef.current.currentTime = next;
      onTimeChange(next);
    },
    [fps, onTimeChange]
  );

  const handleSaveCurrentFrame = useCallback(async () => {
    if (!videoPath) return;
    const res = await window.lopster?.studio?.extractFrame({
      filePath: videoPath,
      timeSec: currentTime,
      projectId,
    });
    if (res?.ok) {
      setStatusNote(`Кадр сохранён: ${res.path}`);
      setTimeout(() => setStatusNote(null), 3500);
    }
  }, [videoPath, currentTime, projectId]);

  const handleFullscreen = () => {
    const el = stageRef.current?.parentElement;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  };

  // Mouse coordinate mapping for Video Dev Mode
  const toNormPoint = (clientX: number, clientY: number): { nx: number; ny: number } | null => {
    const stage = stageRef.current;
    if (!stage || contentRect.width <= 0 || contentRect.height <= 0) return null;
    const rect = stage.getBoundingClientRect();
    const localX = clientX - rect.left - contentRect.left;
    const localY = clientY - rect.top - contentRect.top;
    const nx = Math.max(0, Math.min(1, localX / contentRect.width));
    const ny = Math.max(0, Math.min(1, localY / contentRect.height));
    return { nx, ny };
  };

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!devMode || !videoPath) return;
    if (playing) {
      videoRef.current?.pause();
      setPlaying(false);
    }
    const pt = toNormPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === "point" || activeTool === "note") {
      const sw = sourceSize.width;
      const sh = sourceSize.height;
      const normCoords = { x: pt.nx, y: pt.ny, w: 0.04, h: 0.04 };
      setPendingDraft({
        tool: activeTool,
        normCoords,
        sourceCoords: {
          x: Math.round(pt.nx * sw),
          y: Math.round(pt.ny * sh),
          w: Math.round(0.04 * sw),
          h: Math.round(0.04 * sh),
        },
        timeSec: currentTime,
        comment: "",
      });
      return;
    }

    setDrawing({ x1: pt.nx, y1: pt.ny, x2: pt.nx, y2: pt.ny });
  };

  const handleOverlayMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drawing) return;
    const pt = toNormPoint(e.clientX, e.clientY);
    if (!pt) return;
    setDrawing((prev) => (prev ? { ...prev, x2: pt.nx, y2: pt.ny } : null));
  };

  const handleOverlayMouseUp = () => {
    if (!drawing) return;
    const { x1, y1, x2, y2 } = drawing;
    setDrawing(null);
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    if (dx < 0.01 && dy < 0.01) return;

    const sw = sourceSize.width;
    const sh = sourceSize.height;
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const w = Math.max(0.015, dx);
    const h = Math.max(0.015, dy);

    const normCoords =
      activeTool === "arrow" || activeTool === "line"
        ? { x: x1, y: y1, w, h, x2, y2 }
        : { x, y, w, h };

    const sourceCoords =
      activeTool === "arrow" || activeTool === "line"
        ? {
            x: Math.round(x1 * sw),
            y: Math.round(y1 * sh),
            w: Math.round(w * sw),
            h: Math.round(h * sh),
            x2: Math.round(x2 * sw),
            y2: Math.round(y2 * sh),
          }
        : {
            x: Math.round(x * sw),
            y: Math.round(y * sh),
            w: Math.round(w * sw),
            h: Math.round(h * sh),
          };

    setPendingDraft({
      tool: activeTool,
      normCoords,
      sourceCoords,
      timeSec: currentTime,
      comment: "",
    });
  };

  const commitDraft = (attachImmediately: boolean) => {
    if (!pendingDraft) return;
    const frameNumber = Math.floor(pendingDraft.timeSec * fps);
    const tc = formatShortTime(pendingDraft.timeSec);
    const rangeLabel =
      pendingDraft.endTimeSec && pendingDraft.endTimeSec > pendingDraft.timeSec
        ? `${tc}–${formatShortTime(pendingDraft.endTimeSec)}`
        : tc;

    const ann: DevAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool: pendingDraft.tool,
      timeSec: pendingDraft.timeSec,
      endTimeSec: pendingDraft.endTimeSec,
      frameNumber,
      timecodeLabel: tc,
      timeRangeLabel: rangeLabel,
      sourceWidth: sourceSize.width,
      sourceHeight: sourceSize.height,
      sourceCoords: pendingDraft.sourceCoords,
      normCoords: pendingDraft.normCoords,
      comment: pendingDraft.comment.trim() || "Исправить выделенную область",
      videoPath,
      attachedToDraft: attachImmediately,
      createdAt: Date.now(),
    };

    const next = [ann, ...annotations];
    onSaveAnnotations(next);
    if (attachImmediately) onAttachAnnotationToChat(ann);
    setPendingDraft(null);
  };

  const visibleAnnotations = useMemo(() => {
    return annotations.filter((a) => {
      const start = a.timeSec;
      const end = a.endTimeSec ?? start + 0.4;
      return currentTime >= start - 0.25 && currentTime <= end + 0.25;
    });
  }, [annotations, currentTime]);

  const currentFrameNumber = Math.floor(currentTime * fps);
  const zoomScale = ZOOM_OPTIONS.find((z) => z.id === zoomMode)?.scale ?? 1;

  return (
    <div className="flex flex-col h-full w-full bg-[#141413] select-none overflow-hidden">
      {/* Top Player / Dev Mode Toolbar */}
      <div className="h-9 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#141413]">
        <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-300">
          <span className="text-zinc-100 font-medium">{formatTimecode(currentTime, fps)}</span>
          <span className="text-white/20">/</span>
          <span className="text-zinc-500">{formatShortTime(duration)}</span>
          <span className="ml-2 px-1.5 py-0.5 rounded border border-white/10 bg-white/[0.03] text-[10px] text-zinc-400">
            {sourceSize.width}×{sourceSize.height} · {fps}fps
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Dev Mode Toggle */}
          <button
            type="button"
            onClick={() => {
              const next = !devMode;
              setDevMode(next);
              if (next && videoRef.current && !videoRef.current.paused) {
                videoRef.current.pause();
                setPlaying(false);
              }
            }}
            className={`h-6 px-2 rounded text-[11px] inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
              devMode
                ? "bg-white text-black border-white font-medium"
                : "bg-white/[0.04] text-zinc-300 border-white/10 hover:bg-white/[0.09]"
            }`}
            title="Video Dev Mode — выделение области и замечания для ИИ"
          >
            <Crosshair className="w-3 h-3" />
            Dev Mode
          </button>

          {compareMediaUrl && (
            <button
              type="button"
              onClick={() => setCompareActive((v) => !v)}
              className={`h-6 px-2 rounded text-[11px] inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                compareActive
                  ? "bg-white/20 text-white border-white/30"
                  : "bg-white/[0.04] text-zinc-400 border-white/10 hover:text-zinc-200"
              }`}
              title="Сравнить с другой версией"
            >
              <Columns className="w-3 h-3" />
              A/B
            </button>
          )}

          {/* Zoom Selector */}
          <div className="inline-flex items-center rounded border border-white/10 bg-white/[0.03] p-0.5">
            {ZOOM_OPTIONS.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => setZoomMode(z.id)}
                className={`px-1.5 py-0.5 text-[10px] rounded transition-colors cursor-pointer ${
                  zoomMode === z.id ? "bg-white/15 text-white" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {z.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleSaveCurrentFrame()}
            disabled={!videoPath}
            className="h-6 px-2 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-zinc-300 text-[11px] inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            title="Сохранить текущий кадр в PNG"
          >
            <Camera className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={handleFullscreen}
            className="h-6 w-6 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-zinc-300 inline-flex items-center justify-center cursor-pointer"
            title="Полноэкранный режим"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Dev Mode Drawing Toolbar */}
      {devMode && (
        <div className="h-8 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#151514]">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "rect", label: "Прямоугольник", icon: Square },
                { id: "circle", label: "Обводка", icon: Circle },
                { id: "arrow", label: "Стрелка", icon: ArrowUpRight },
                { id: "line", label: "Линия", icon: Minus },
                { id: "point", label: "Точка", icon: MousePointer },
                { id: "note", label: "Заметка", icon: MessageSquarePlus },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTool(t.id)}
                  className={`h-6 px-2 rounded text-[11px] inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                    activeTool === t.id
                      ? "bg-white text-black border-white font-medium"
                      : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]"
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {t.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-zinc-400">
            <span>Замечаний: {annotations.length}</span>
            {annotations.length > 0 && (
              <button
                type="button"
                onClick={() => onSaveAnnotations(annotations.slice(1))}
                className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                title="Удалить последнее замечание"
              >
                <Undo2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Viewport Stage */}
      <div ref={stageRef} className="relative flex-1 min-h-0 overflow-hidden bg-black flex items-center justify-center">
        {!videoPath ? (
          <div className="flex flex-col items-center gap-2 text-zinc-500 text-xs">
            <Film className="w-8 h-8 opacity-30" />
            <span>Нет активного видео. Откройте файл из Assets или попросите ИИ создать ролик.</span>
          </div>
        ) : loadingPreview ? (
          <div className="text-xs text-zinc-400 font-mono">Подготовка видеопотока...</div>
        ) : previewError ? (
          <div className="text-xs text-red-400 max-w-md text-center px-4">{previewError}</div>
        ) : (
          <>
            <video
              ref={videoRef}
              src={mediaUrl || undefined}
              muted={videoMuted}
              preload="auto"
              playsInline
              className="max-w-full max-h-full object-contain transition-transform duration-150"
              style={{ transform: `scale(${zoomScale})` }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                setDuration(v.duration || 0);
                onDurationChange(v.duration || 0);
                if (v.videoWidth && v.videoHeight) {
                  setSourceSize({ width: v.videoWidth, height: v.videoHeight });
                }
                recomputeContentRect();
              }}
              onTimeUpdate={(e) => {
                const ct = e.currentTarget.currentTime;
                lastVideoTimeRef.current = ct;
                onTimeChange(ct);
              }}
              onEnded={() => setPlaying(false)}
              onClick={() => {
                if (!devMode) togglePlay();
              }}
            />

            {compareActive && compareMediaUrl && (
              <div
                className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
              >
                <video
                  ref={compareVideoRef}
                  src={compareMediaUrl}
                  muted
                  className="max-w-full max-h-full object-contain"
                  style={{ transform: `scale(${zoomScale})` }}
                />
              </div>
            )}

            {compareActive && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-2.5 py-1 rounded bg-black/80 border border-white/15 text-[10px] text-zinc-300">
                <span>Сравнение</span>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={compareSplit}
                  onChange={(e) => setCompareSplit(Number(e.target.value))}
                  className="w-24 accent-white"
                />
              </div>
            )}

            {/* Exact Coordinate Overlay mapped to contentRect */}
            {contentRect.width > 0 && (
              <div
                className={`absolute z-10 ${devMode ? "cursor-crosshair" : "pointer-events-none"}`}
                style={{
                  left: contentRect.left,
                  top: contentRect.top,
                  width: contentRect.width,
                  height: contentRect.height,
                }}
                onMouseDown={handleOverlayMouseDown}
                onMouseMove={handleOverlayMouseMove}
                onMouseUp={handleOverlayMouseUp}
              >
                <svg className="w-full h-full overflow-visible">
                  <defs>
                    <marker id="studio-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                      <path d="M0,0 L6,3 L0,6 Z" fill="#f1f1f0" />
                    </marker>
                  </defs>

                  {visibleAnnotations.map((ann) => {
                    const { x, y, w, h, x2, y2 } = ann.normCoords;
                    const px = x * contentRect.width;
                    const py = y * contentRect.height;
                    const pw = w * contentRect.width;
                    const ph = h * contentRect.height;
                    const isSel = selectedAnnId === ann.id;
                    const stroke = isSel ? "#f1f1f0" : "rgba(255,255,255,0.85)";
                    const sw = isSel ? 2.5 : 1.75;

                    if (ann.tool === "circle") {
                      return (
                        <ellipse
                          key={ann.id}
                          cx={px + pw / 2}
                          cy={py + ph / 2}
                          rx={pw / 2}
                          ry={ph / 2}
                          fill="rgba(255,255,255,0.06)"
                          stroke={stroke}
                          strokeWidth={sw}
                          className="pointer-events-auto cursor-pointer"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setSelectedAnnId(ann.id);
                          }}
                        />
                      );
                    }
                    if (ann.tool === "arrow" || ann.tool === "line") {
                      const ex = (x2 ?? x + w) * contentRect.width;
                      const ey = (y2 ?? y + h) * contentRect.height;
                      return (
                        <line
                          key={ann.id}
                          x1={px}
                          y1={py}
                          x2={ex}
                          y2={ey}
                          stroke={stroke}
                          strokeWidth={sw}
                          markerEnd={ann.tool === "arrow" ? "url(#studio-arrow)" : undefined}
                        />
                      );
                    }
                    if (ann.tool === "point" || ann.tool === "note") {
                      return (
                        <circle
                          key={ann.id}
                          cx={px}
                          cy={py}
                          r={6}
                          fill="#f1f1f0"
                          stroke="#131312"
                          strokeWidth={1.5}
                        />
                      );
                    }
                    return (
                      <rect
                        key={ann.id}
                        x={px}
                        y={py}
                        width={pw}
                        height={ph}
                        fill="rgba(255,255,255,0.06)"
                        stroke={stroke}
                        strokeWidth={sw}
                        strokeDasharray={isSel ? undefined : "4 2"}
                        className="pointer-events-auto cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedAnnId(ann.id);
                        }}
                      />
                    );
                  })}

                  {/* Active drawing preview */}
                  {drawing && (
                    (() => {
                      const x = Math.min(drawing.x1, drawing.x2) * contentRect.width;
                      const y = Math.min(drawing.y1, drawing.y2) * contentRect.height;
                      const w = Math.abs(drawing.x2 - drawing.x1) * contentRect.width;
                      const h = Math.abs(drawing.y2 - drawing.y1) * contentRect.height;
                      if (activeTool === "arrow" || activeTool === "line") {
                        return (
                          <line
                            x1={drawing.x1 * contentRect.width}
                            y1={drawing.y1 * contentRect.height}
                            x2={drawing.x2 * contentRect.width}
                            y2={drawing.y2 * contentRect.height}
                            stroke="#f1f1f0"
                            strokeWidth={2}
                            markerEnd={activeTool === "arrow" ? "url(#studio-arrow)" : undefined}
                          />
                        );
                      }
                      if (activeTool === "circle") {
                        return (
                          <ellipse
                            cx={x + w / 2}
                            cy={y + h / 2}
                            rx={w / 2}
                            ry={h / 2}
                            fill="rgba(255,255,255,0.08)"
                            stroke="#f1f1f0"
                            strokeWidth={2}
                          />
                        );
                      }
                      return (
                        <rect
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          fill="rgba(255,255,255,0.08)"
                          stroke="#f1f1f0"
                          strokeWidth={2}
                        />
                      );
                    })()
                  )}
                </svg>
              </div>
            )}

            {/* Inline Draft Comment Box */}
            {pendingDraft && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(460px,92%)] rounded-md border border-white/20 bg-[#151514]/95 p-2.5 shadow-2xl">
                <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1.5 font-mono">
                  <span>
                    Кадр #{Math.floor(pendingDraft.timeSec * fps)} · {formatShortTime(pendingDraft.timeSec)} ·{" "}
                    {pendingDraft.sourceCoords.x},{pendingDraft.sourceCoords.y} ({pendingDraft.sourceCoords.w}×
                    {pendingDraft.sourceCoords.h})
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingDraft(null)}
                    className="text-zinc-500 hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
                <div className="flex items-center gap-2 mb-2 text-[11px] text-zinc-400">
                  <span>Конец диапазона (сек, опц.):</span>
                  <input
                    type="number"
                    step="0.1"
                    min={pendingDraft.timeSec}
                    max={duration || 999}
                    value={pendingDraft.endTimeSec ?? ""}
                    placeholder={pendingDraft.timeSec.toFixed(2)}
                    onChange={(e) => {
                      const v = e.target.value ? Number(e.target.value) : undefined;
                      setPendingDraft((p) => (p ? { ...p, endTimeSec: v } : null));
                    }}
                    className="w-20 px-1.5 py-0.5 rounded bg-black border border-white/15 text-zinc-200 font-mono text-[11px]"
                  />
                </div>
                <textarea
                  autoFocus
                  rows={2}
                  value={pendingDraft.comment}
                  onChange={(e) => setPendingDraft((p) => (p ? { ...p, comment: e.target.value } : null))}
                  placeholder="Опишите, что нужно изменить в этой области..."
                  className="w-full rounded bg-black border border-white/15 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-white/40 resize-none"
                />
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => commitDraft(false)}
                    className="h-6 px-2.5 rounded border border-white/15 text-[11px] text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    Сохранить метку
                  </button>
                  <button
                    type="button"
                    onClick={() => commitDraft(true)}
                    className="h-6 px-2.5 rounded bg-white text-black text-[11px] font-medium hover:bg-zinc-200 cursor-pointer"
                  >
                    Прикрепить к чату
                  </button>
                </div>
              </div>
            )}

            {statusNote && (
              <div className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded bg-black/85 border border-white/20 text-[11px] text-zinc-200">
                {statusNote}
              </div>
            )}
          </>
        )}
      </div>

      {/* Frame Review Filmstrip (only in Frame Review Mode) */}
      {viewMode === "frames" && (
        <div className="h-24 shrink-0 border-t border-white/[0.08] bg-[#141413] px-2 py-1.5 flex items-center gap-1.5 overflow-x-auto">
          {stripLoading ? (
            <span className="text-[11px] text-zinc-500 px-2">Извлечение ленты кадров...</span>
          ) : filmstrip.length === 0 ? (
            <span className="text-[11px] text-zinc-500 px-2">Откройте видео для покадровой ленты</span>
          ) : (
            filmstrip.map((f) => {
              const active = Math.abs(f.timeSec - currentTime) < Math.max(0.25, duration / 24);
              return (
                <button
                  key={f.index}
                  type="button"
                  onClick={() => onTimeChange(f.timeSec)}
                  className={`relative h-full aspect-video shrink-0 rounded overflow-hidden border transition-all cursor-pointer ${
                    active ? "border-white ring-1 ring-white/40" : "border-white/10 opacity-75 hover:opacity-100"
                  }`}
                >
                  <img src={f.mediaUrl} alt={`Frame ${f.index}`} className="w-full h-full object-cover" />
                  <span className="absolute bottom-0.5 right-1 px-1 rounded bg-black/75 text-[9px] font-mono text-zinc-200">
                    {f.timeSec.toFixed(1)}s
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Bottom Transport Controls */}
      <div className="h-9 shrink-0 px-3 flex items-center justify-between gap-3 border-t border-white/[0.08] bg-[#141413]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onTimeChange(0)}
            disabled={!videoPath}
            className="h-6 w-6 rounded hover:bg-white/10 text-zinc-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            title="В начало"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => stepFrame(-1)}
            disabled={!videoPath}
            className="h-6 w-6 rounded hover:bg-white/10 text-zinc-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            title="Предыдущий кадр (-1)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            disabled={!videoPath}
            className="h-6 w-7 rounded bg-white text-black hover:bg-zinc-200 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            title={playing ? "Пауза" : "Воспроизвести"}
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => stepFrame(1)}
            disabled={!videoPath}
            className="h-6 w-6 rounded hover:bg-white/10 text-zinc-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            title="Следующий кадр (+1)"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onTimeChange(duration)}
            disabled={!videoPath}
            className="h-6 w-6 rounded hover:bg-white/10 text-zinc-300 inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
            title="В конец"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Scrubber */}
        <input
          type="range"
          min={0}
          max={Math.max(0.1, duration)}
          step={1 / Math.max(1, fps)}
          value={currentTime}
          onChange={(e) => onTimeChange(Number(e.target.value))}
          disabled={!videoPath}
          className="flex-1 accent-white h-1 bg-white/15 rounded cursor-pointer"
        />

        <div className="flex items-center gap-2">
          <StudioDropdown
            value={String(playbackRate)}
            onChange={(val) => setPlaybackRate(Number(val))}
            placement="top"
            align="right"
            menuMinWidth={96}
            title="Скорость воспроизведения"
            triggerClassName="!h-6 !px-2 !text-[11px] font-mono !bg-[#151514]"
            options={SPEED_OPTIONS.map((r) => ({ value: String(r), label: `${r}×` }))}
          />
          <span className="text-[10px] font-mono text-zinc-500">f{currentFrameNumber}</span>
        </div>
      </div>

      {/* Selected Annotation quick delete bar */}
      {selectedAnnId && (
        <div className="h-7 shrink-0 px-3 flex items-center justify-between border-t border-white/[0.08] bg-[#151514] text-[11px]">
          {(() => {
            const ann = annotations.find((a) => a.id === selectedAnnId);
            if (!ann) return null;
            return (
              <>
                <span className="text-zinc-300 truncate">
                  [{ann.timeRangeLabel || ann.timecodeLabel}] {ann.comment}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onAttachAnnotationToChat(ann)}
                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-100 cursor-pointer"
                  >
                    В чат
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveAnnotations(annotations.filter((a) => a.id !== ann.id));
                      setSelectedAnnId(null);
                    }}
                    className="p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
