import React, { useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Flag,
  Headphones,
  Minus,
  Music,
  Plus,
  Scissors,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import {
  DevAnnotation,
  StudioAsset,
  StudioTimelineState,
  TimelineClip,
  TimelineTrack,
  formatShortTime,
} from "./studioTypes";
import { StudioDropdown } from "./StudioDropdown";

interface StudioTimelineProps {
  timeline: StudioTimelineState;
  onChangeTimeline: (next: StudioTimelineState) => void;
  currentTime: number;
  onSeek: (sec: number) => void;
  annotations: DevAnnotation[];
  assets: StudioAsset[];
  workingDir: string | null;
  onRefreshAssets: () => void;
  onRemoveEmbeddedAudio?: () => void;
}

export const StudioTimeline: React.FC<StudioTimelineProps> = ({
  timeline,
  onChangeTimeline,
  currentTime,
  onSeek,
  annotations,
  assets,
  workingDir,
  onRefreshAssets,
  onRemoveEmbeddedAudio,
}) => {
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(640);
  const [selectedClip, setSelectedClip] = useState<{ trackId: string; clipId: string } | null>(null);
  const [processingAudio, setProcessingAudio] = useState(false);
  const [audioMsg, setAudioMsg] = useState<string | null>(null);

  React.useEffect(() => {
    const el = canvasScrollRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const maxClipEnd = useMemo(() => {
    let maxEnd = 0;
    for (const tr of timeline.tracks) {
      for (const cl of tr.clips) {
        const end = (cl.startSec || 0) + (cl.duration || 0);
        if (end > maxEnd) maxEnd = end;
      }
    }
    return maxEnd;
  }, [timeline.tracks]);

  const totalDur = Math.max(0.5, maxClipEnd > 0 ? maxClipEnd : timeline.duration || 10);
  const basePxPerSec = containerWidth / totalDur;
  const pxPerSec = Math.max(12, basePxPerSec * (timeline.zoom || 1));
  const trackWidth = Math.max(containerWidth, Math.ceil(totalDur * pxPerSec));

  const audioAssets = useMemo(
    () => assets.filter((a) => a.category === "music" || a.category === "sfx"),
    [assets]
  );

  const handleRulerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = rulerRef.current;
    if (!el) return;
    const update = (clientX: number) => {
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      onSeek(Math.min(totalDur, x / pxPerSec));
    };
    update(e.clientX);
    const onMove = (ev: MouseEvent) => update(ev.clientX);
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const addMarker = () => {
    const next: StudioTimelineState = {
      ...timeline,
      markers: [
        ...(timeline.markers || []),
        {
          id: `mk_${Date.now()}`,
          timeSec: currentTime,
          label: `M${(timeline.markers?.length || 0) + 1}`,
          kind: "marker",
        },
      ],
    };
    onChangeTimeline(next);
  };

  const addAudioTrack = () => {
    const idx = timeline.tracks.filter((t) => t.type === "audio").length + 1;
    const nextTrack: TimelineTrack = {
      id: `a_${Date.now()}`,
      name: `Audio ${idx}`,
      type: "audio",
      muted: false,
      solo: false,
      volume: 1,
      clips: [],
    };
    onChangeTimeline({ ...timeline, tracks: [...timeline.tracks, nextTrack] });
  };

  const toggleTrackFlag = (trackId: string, flag: "muted" | "solo") => {
    onChangeTimeline({
      ...timeline,
      tracks: timeline.tracks.map((t) => (t.id === trackId ? { ...t, [flag]: !t[flag] } : t)),
    });
  };

  const removeAudioTrack = (trackId: string) => {
    const targetTrack = timeline.tracks.find((t) => t.id === trackId);
    const hadEmbeddedAudio = Boolean(targetTrack?.clips.some((c) => c.id === "auto_audio_main"));
    if (selectedClip?.trackId === trackId) setSelectedClip(null);
    onChangeTimeline({
      ...timeline,
      tracks: timeline.tracks.filter((t) => t.id !== trackId || t.type === "video"),
    });
    if (hadEmbeddedAudio) {
      onRemoveEmbeddedAudio?.();
    }
  };

  const addClipToTrack = async (trackId: string, asset: StudioAsset) => {
    const probeRes = await window.lopster?.studio?.probeMedia(asset.path).catch(() => null);
    const wfRes = await window.lopster?.studio?.extractWaveform(asset.path, 160).catch(() => null);
    const dur = Math.max(0.5, Number(probeRes?.probe?.duration || wfRes?.duration || 5));

    const clip: TimelineClip = {
      id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: asset.name,
      path: asset.path,
      mediaUrl: asset.mediaUrl,
      startSec: Math.round(currentTime * 100) / 100,
      duration: dur,
      trimStart: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      waveform: Array.isArray(wfRes?.peaks) ? wfRes.peaks : [],
    };

    const nextDur = Math.max(timeline.duration || 15, clip.startSec + clip.duration);
    onChangeTimeline({
      ...timeline,
      duration: nextDur,
      tracks: timeline.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t)),
    });
    setSelectedClip({ trackId, clipId: clip.id });
  };

  const updateClip = (trackId: string, clipId: string, patch: Partial<TimelineClip>) => {
    onChangeTimeline({
      ...timeline,
      tracks: timeline.tracks.map((t) =>
        t.id === trackId
          ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)) }
          : t
      ),
    });
  };

  const removeClip = (trackId: string, clipId: string) => {
    onChangeTimeline({
      ...timeline,
      tracks: timeline.tracks.map((t) =>
        t.id === trackId ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) } : t
      ),
    });
    if (selectedClip?.clipId === clipId) setSelectedClip(null);
    if (clipId === "auto_audio_main") {
      onRemoveEmbeddedAudio?.();
    }
  };

  const splitSelectedClipAtPlayhead = () => {
    if (!selectedClip) return;
    const track = timeline.tracks.find((t) => t.id === selectedClip.trackId);
    const clip = track?.clips.find((c) => c.id === selectedClip.clipId);
    if (!track || !clip) return;
    if (currentTime <= clip.startSec + 0.05 || currentTime >= clip.startSec + clip.duration - 0.05) return;

    const firstDur = currentTime - clip.startSec;
    const secondDur = clip.duration - firstDur;
    const firstClip: TimelineClip = { ...clip, duration: firstDur };
    const secondClip: TimelineClip = {
      ...clip,
      id: `clip_${Date.now()}`,
      startSec: currentTime,
      trimStart: clip.trimStart + firstDur,
      duration: secondDur,
    };

    onChangeTimeline({
      ...timeline,
      tracks: timeline.tracks.map((t) =>
        t.id === track.id
          ? {
              ...t,
              clips: t.clips.flatMap((c) => (c.id === clip.id ? [firstClip, secondClip] : [c])),
            }
          : t
      ),
    });
  };

  const runNonDestructiveAudioOp = async (operation: string, params: Record<string, unknown> = {}) => {
    if (!selectedClip || !workingDir) return;
    const track = timeline.tracks.find((t) => t.id === selectedClip.trackId);
    const clip = track?.clips.find((c) => c.id === selectedClip.clipId);
    if (!track || !clip) return;

    setProcessingAudio(true);
    setAudioMsg(`Обработка: ${operation}...`);
    try {
      const stem = clip.name.replace(/\.[^.]+$/, "");
      const outPath = `${workingDir}/audio-processed/${stem}_${operation}_${Date.now()}.wav`;
      const res = await window.lopster?.studio?.processAudio({
        inputPath: clip.path,
        outputPath: outPath,
        operation,
        params: { ...params, duration: clip.duration },
      });
      if (res?.ok) {
        const wf = await window.lopster?.studio?.extractWaveform(res.outputPath, 160).catch(() => null);
        updateClip(track.id, clip.id, {
          path: res.outputPath,
          name: `${stem}_${operation}.wav`,
          mediaUrl: res.mediaUrl,
          waveform: Array.isArray(wf?.peaks) ? wf.peaks : clip.waveform,
        });
        onRefreshAssets();
        setAudioMsg("Готово (исходник сохранён)");
      } else {
        setAudioMsg(res?.error || "Ошибка обработки");
      }
    } finally {
      setProcessingAudio(false);
      setTimeout(() => setAudioMsg(null), 3000);
    }
  };

  const activeClipObj = useMemo(() => {
    if (!selectedClip) return null;
    const t = timeline.tracks.find((tr) => tr.id === selectedClip.trackId);
    const c = t?.clips.find((cl) => cl.id === selectedClip.clipId);
    return t && c ? { track: t, clip: c } : null;
  }, [timeline, selectedClip]);

  const ticks = useMemo(() => {
    const step = pxPerSec >= 100 ? 1 : pxPerSec >= 45 ? 2 : 5;
    const arr: number[] = [];
    for (let s = 0; s <= totalDur; s += step) arr.push(s);
    return arr;
  }, [totalDur, pxPerSec]);

  return (
    <div className="flex flex-col h-full w-full bg-[#141413] border-t border-white/[0.08] select-none overflow-hidden">
      {/* Timeline Header Toolbar */}
      <div className="h-8 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#141413]">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-zinc-300">Timeline</span>
          <button
            type="button"
            onClick={addMarker}
            className="h-5 px-2 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-[10px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
            title="Добавить маркер на текущей позиции"
          >
            <BookmarkPlus className="w-3 h-3" />
            Маркер
          </button>
          <button
            type="button"
            onClick={addAudioTrack}
            className="h-5 px-2 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-[10px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            Аудиодорожка
          </button>
          {selectedClip && (
            <button
              type="button"
              onClick={splitSelectedClipAtPlayhead}
              className="h-5 px-2 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-[10px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
              title="Разрезать выбранный клип на позиции курсора"
            >
              <Scissors className="w-3 h-3" />
              Разрезать
            </button>
          )}
          {audioMsg && <span className="text-[10px] font-mono text-zinc-400 ml-2">{audioMsg}</span>}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangeTimeline({ ...timeline, zoom: Math.max(0.4, (timeline.zoom || 1) - 0.25) })}
            className="h-5 w-5 rounded border border-white/10 hover:bg-white/10 text-zinc-400 inline-flex items-center justify-center cursor-pointer"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span className="text-[10px] font-mono text-zinc-400 w-9 text-center">
            {Math.round((timeline.zoom || 1) * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onChangeTimeline({ ...timeline, zoom: Math.min(3.5, (timeline.zoom || 1) + 0.25) })}
            className="h-5 w-5 rounded border border-white/10 hover:bg-white/10 text-zinc-400 inline-flex items-center justify-center cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Selected Audio Clip Inspector Bar */}
      {activeClipObj && activeClipObj.track.type === "audio" && (
        <div className="h-8 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[#151514] text-[10px] overflow-x-auto">
          <div className="flex items-center gap-2 shrink-0">
            <Sliders className="w-3 h-3 text-zinc-400" />
            <span className="text-zinc-200 font-medium max-w-[140px] truncate">{activeClipObj.clip.name}</span>
            <label className="inline-flex items-center gap-1 text-zinc-400">
              Vol
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={activeClipObj.clip.volume}
                onChange={(e) =>
                  updateClip(activeClipObj.track.id, activeClipObj.clip.id, { volume: Number(e.target.value) })
                }
                className="w-16 accent-white"
              />
            </label>
            <label className="inline-flex items-center gap-1 text-zinc-400">
              FadeIn
              <input
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={activeClipObj.clip.fadeIn}
                onChange={(e) =>
                  updateClip(activeClipObj.track.id, activeClipObj.clip.id, { fadeIn: Number(e.target.value) })
                }
                className="w-11 px-1 rounded bg-black border border-white/15 text-zinc-200 font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1 text-zinc-400">
              FadeOut
              <input
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={activeClipObj.clip.fadeOut}
                onChange={(e) =>
                  updateClip(activeClipObj.track.id, activeClipObj.clip.id, { fadeOut: Number(e.target.value) })
                }
                className="w-11 px-1 rounded bg-black border border-white/15 text-zinc-200 font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1 text-zinc-400">
              Start(s)
              <input
                type="number"
                min={0}
                step={0.1}
                value={activeClipObj.clip.startSec}
                onChange={(e) =>
                  updateClip(activeClipObj.track.id, activeClipObj.clip.id, { startSec: Math.max(0, Number(e.target.value)) })
                }
                className="w-12 px-1 rounded bg-black border border-white/15 text-zinc-200 font-mono"
              />
            </label>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={processingAudio || !workingDir}
              onClick={() => void runNonDestructiveAudioOp("normalize")}
              className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-zinc-300 inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
              title="Нормализация громкости -14 LUFS"
            >
              <Wand2 className="w-2.5 h-2.5" />
              Norm
            </button>
            <button
              type="button"
              disabled={processingAudio || !workingDir}
              onClick={() => void runNonDestructiveAudioOp("denoise")}
              className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-zinc-300 disabled:opacity-35 cursor-pointer"
              title="Уменьшить фоновый шум"
            >
              Denoise
            </button>
            <button
              type="button"
              disabled={processingAudio || !workingDir}
              onClick={() => void runNonDestructiveAudioOp("compress")}
              className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-zinc-300 disabled:opacity-35 cursor-pointer"
            >
              Comp
            </button>
            <button
              type="button"
              disabled={processingAudio || !workingDir}
              onClick={() => void runNonDestructiveAudioOp("eq_voice")}
              className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-zinc-300 disabled:opacity-35 cursor-pointer"
            >
              Voice EQ
            </button>
            <button
              type="button"
              onClick={() => removeClip(activeClipObj.track.id, activeClipObj.clip.id)}
              className="h-5 w-5 rounded border border-white/10 hover:bg-red-500/20 text-zinc-400 hover:text-red-300 inline-flex items-center justify-center cursor-pointer"
              title="Удалить клип с дорожки"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Tracks + Ruler Scroll Area (unified vertical scroll, invisible scrollbars) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex items-start">
        {/* Left Track Headers */}
        <div className="w-48 shrink-0 border-r border-white/[0.08] bg-[#141413] flex flex-col">
          <div className="h-6 sticky top-0 z-20 bg-[#141413] shrink-0 border-b border-white/[0.08] px-2 flex items-center text-[10px] font-mono text-zinc-500">
            {formatShortTime(currentTime)}
          </div>
          {timeline.tracks.map((track) => (
            <div
              key={track.id}
              className="h-12 shrink-0 px-2 border-b border-white/[0.06] flex items-center justify-between gap-1"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-zinc-200 truncate">{track.name}</div>
                <div className="text-[9px] text-zinc-500 uppercase">{track.type}</div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleTrackFlag(track.id, "muted")}
                  className={`w-5 h-5 rounded text-[10px] inline-flex items-center justify-center cursor-pointer ${
                    track.muted ? "bg-white text-black" : "text-zinc-500 hover:text-zinc-200 hover:bg-white/10"
                  }`}
                  title="Mute"
                >
                  {track.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => toggleTrackFlag(track.id, "solo")}
                  className={`w-5 h-5 rounded text-[10px] inline-flex items-center justify-center cursor-pointer ${
                    track.solo ? "bg-white/25 text-white" : "text-zinc-500 hover:text-zinc-200 hover:bg-white/10"
                  }`}
                  title="Solo"
                >
                  <Headphones className="w-3 h-3" />
                </button>
                {track.type === "audio" && audioAssets.length > 0 && (
                  <StudioDropdown
                    value=""
                    onChange={(val) => {
                      const found = audioAssets.find((a) => a.path === val);
                      if (found) void addClipToTrack(track.id, found);
                    }}
                    placeholder="+"
                    placement="top"
                    menuMinWidth={200}
                    title="Добавить аудиоклип из проекта"
                    triggerClassName="!h-5 !px-1.5 !text-[10px] !border-white/10"
                    options={audioAssets.map((a) => ({
                      value: a.path,
                      label: a.name,
                      sublabel: a.category,
                    }))}
                  />
                )}
                {track.type === "audio" && (
                  <button
                    type="button"
                    onClick={() => removeAudioTrack(track.id)}
                    className="w-5 h-5 rounded text-zinc-500 hover:text-red-400 hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
                    title="Удалить аудиодорожку"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Right Scrollable Timeline Canvas */}
        <div ref={canvasScrollRef} className="flex-1 min-w-0 overflow-x-auto bg-[#141413] relative">
          <div style={{ width: trackWidth }} className="relative">
            {/* Time Ruler */}
            <div
              ref={rulerRef}
              onMouseDown={handleRulerMouseDown}
              className="h-6 sticky top-0 z-20 border-b border-white/[0.08] bg-[#141413] relative cursor-pointer"
            >
              {ticks.map((s) => (
                <div
                  key={s}
                  className="absolute top-0 bottom-0 border-l border-white/10 pl-1 text-[9px] font-mono text-zinc-500 flex items-center"
                  style={{ left: s * pxPerSec }}
                >
                  {s}s
                </div>
              ))}

              {/* Custom Markers */}
              {(timeline.markers || []).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onSeek(m.timeSec);
                  }}
                  className="absolute top-0.5 -translate-x-1/2 px-1 rounded bg-white/20 text-[9px] text-white hover:bg-white/35 cursor-pointer"
                  style={{ left: m.timeSec * pxPerSec }}
                  title={`${m.label} (${formatShortTime(m.timeSec)})`}
                >
                  <Flag className="w-2.5 h-2.5 inline" />
                </button>
              ))}

              {/* Dev Mode Annotation Markers */}
              {annotations.map((ann) => (
                <button
                  key={ann.id}
                  type="button"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onSeek(ann.timeSec);
                  }}
                  className="absolute bottom-0 -translate-x-1/2 w-2 h-2 rounded-full bg-white border border-black cursor-pointer"
                  style={{ left: ann.timeSec * pxPerSec }}
                  title={`Dev Note: ${ann.comment}`}
                />
              ))}
            </div>

            {/* Track Lanes */}
            {timeline.tracks.map((track) => (
              <div
                key={track.id}
                className="h-12 border-b border-white/[0.06] relative bg-[#141413]"
              >
                {track.clips.map((clip) => {
                  const left = clip.startSec * pxPerSec;
                  const width = Math.max(24, clip.duration * pxPerSec);
                  const isSel = selectedClip?.clipId === clip.id;
                  return (
                    <div
                      key={clip.id}
                      onClick={() => setSelectedClip({ trackId: track.id, clipId: clip.id })}
                      className={`absolute top-1 bottom-1 rounded overflow-hidden border px-1.5 flex flex-col justify-between cursor-pointer transition-colors ${
                        isSel
                          ? "bg-white/[0.14] border-white/60"
                          : "bg-white/[0.06] border-white/15 hover:bg-white/[0.09]"
                      }`}
                      style={{ left, width }}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-200 truncate z-10">
                        <span className="truncate inline-flex items-center gap-1">
                          {track.type === "audio" && <Music className="w-2.5 h-2.5 shrink-0 opacity-70" />}
                          {clip.name}
                        </span>
                        <span className="text-[9px] font-mono text-zinc-400 shrink-0">
                          {clip.duration.toFixed(1)}s
                        </span>
                      </div>

                      {/* Real Audio Waveform SVG filling clip height */}
                      {track.type === "audio" && Array.isArray(clip.waveform) && clip.waveform.length > 0 && (
                        <svg
                          viewBox={`0 0 ${clip.waveform.length} 28`}
                          preserveAspectRatio="none"
                          className="w-full flex-1 min-h-[18px] opacity-75 pointer-events-none"
                        >
                          {clip.waveform.map((amp, i) => {
                            const h = Math.max(1.5, amp * 26);
                            return (
                              <rect
                                key={i}
                                x={i}
                                y={14 - h / 2}
                                width={0.8}
                                height={h}
                                fill="#dddddc"
                              />
                            );
                          })}
                        </svg>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {/* Playhead */}
            <div
              className="absolute top-0 bottom-0 w-px bg-white pointer-events-none z-20"
              style={{ left: currentTime * pxPerSec }}
            >
              <div className="w-2.5 h-2.5 -ml-[4.5px] bg-white rotate-45 -mt-1" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
