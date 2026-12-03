import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Cpu,
  Eye,
  FolderOpen,
  FolderTree,
  Minus,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Sliders,
  Square,
  X,
} from "lucide-react";
import { StudioChat } from "./StudioChat";
import { DigitalMatrixSquare } from "../clifast/DigitalMatrixSquare";
import { ProviderConfig } from "../../types";
import { ShellViewId } from "../../modes/modeRegistry";
import { VideoPlayerWithDevMode } from "./VideoPlayerWithDevMode";
import { StudioTimeline } from "./StudioTimeline";
import { StudioAssetsPanel } from "./StudioAssetsAndVersions";
import {
  RenderSettingsModal,
  StudioInstructionsModal,
  StyleBookInspectorModal,
} from "./StudioModals";
import { StudioDropdown } from "./StudioDropdown";
import "./studioChatTheme.css";
import {
  AspectRatioPreset,
  DevAnnotation,
  StudioAsset,
  StudioChatMode,
  StudioHardwareCaps,
  StudioProject,
  StudioStyleBookSummary,
  StudioTask,
  StudioTimelineState,
  StudioVideoSettings,
} from "./studioTypes";
import HubBackButton from "../hub/HubBackButton";

interface StudioWorkspaceProps {
  onSelectMode: (next: ShellViewId) => void;
}

const ASPECT_PRESETS: Record<Exclude<AspectRatioPreset, "custom">, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
  "4:3": { w: 1440, h: 1080 },
  "3:4": { w: 1080, h: 1440 },
  "21:9": { w: 2560, h: 1080 },
};

const EMPTY_TIMELINE: StudioTimelineState = {
  duration: 15,
  zoom: 1,
  markers: [],
  tracks: [
    { id: "v1", name: "Video 1", type: "video", muted: false, solo: false, clips: [] },
    { id: "a1", name: "Music", type: "audio", muted: false, solo: false, volume: 0.7, clips: [] },
    { id: "a2", name: "SFX / Voice", type: "audio", muted: false, solo: false, volume: 1, clips: [] },
  ],
};

export const StudioWorkspace: React.FC<StudioWorkspaceProps> = ({ onSelectMode }) => {
  const [providerConfig, setProviderConfig] = useState<ProviderConfig>({ providers: [], models: [] });
  const [chatMode, setChatMode] = useState<StudioChatMode>(() => {
    try {
      return window.localStorage.getItem("composevc.studio.chatMode") === "stylebook" ? "stylebook" : "video";
    } catch {
      return "video";
    }
  });
  const [centerTab, setCenterTab] = useState<"player" | "frames" | "assets">("player");

  // Bootstrap state from UserData/Studio
  const [studioPaths, setStudioPaths] = useState<{
    sessionsVideo: string;
    sessionsStyleBook: string;
    styleBooks: string;
  } | null>(null);
  const [styleBooks, setStyleBooks] = useState<StudioStyleBookSummary[]>([]);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("default-project");
  const [hardware, setHardware] = useState<StudioHardwareCaps | null>(null);
  const [instructionsByMode, setInstructionsByMode] = useState<{ video: string; stylebook: string }>({
    video: "",
    stylebook: "",
  });

  // Active project workspace state
  const [timeline, setTimeline] = useState<StudioTimelineState>(EMPTY_TIMELINE);
  const [annotations, setAnnotations] = useState<DevAnnotation[]>([]);
  const [attachedAnnotations, setAttachedAnnotations] = useState<DevAnnotation[]>([]);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [tasks, setTasks] = useState<StudioTask[]>([]);

  // Chat slot persistence
  const [videoModelId, setVideoModelId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("composevc.studio.videoModelId");
    } catch {
      return null;
    }
  });
  const [styleBookModelId, setStyleBookModelId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("composevc.studio.styleBookModelId");
    } catch {
      return null;
    }
  });
  const [videoSessionId, setVideoSessionId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("composevc.studio.videoSessionId");
    } catch {
      return null;
    }
  });
  const [styleBookSessionId, setStyleBookSessionId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("composevc.studio.styleBookSessionId");
    } catch {
      return null;
    }
  });

  // Modals
  const [instrModalOpen, setInstrModalOpen] = useState(false);
  const [bookInspectorOpen, setBookInspectorOpen] = useState(false);
  const [renderModalOpen, setRenderModalOpen] = useState(false);

  // Resizable right chat panel
  const [chatWidth, setChatWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("composevc.studio.chatWidth"));
      return Number.isFinite(saved) && saved >= 320 && saved <= 760 ? saved : 440;
    } catch {
      return 440;
    }
  });

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId]
  );

  // Load main IDE providerConfig + Studio bootstrap
  useEffect(() => {
    let alive = true;
    const syncProviders = () => {
      window.lopster?.readProviderConfig?.().then((cfg) => {
        if (alive && cfg) setProviderConfig(cfg);
      });
    };
    syncProviders();
    window.addEventListener("focus", syncProviders);

    window.lopster?.studio?.getBootstrap().then((boot) => {
      if (!alive || !boot?.ok) return;
      setStudioPaths(boot.paths);
      setStyleBooks(boot.styleBooks || []);
      setProjects(boot.projectsState?.projects || []);
      setActiveProjectId(boot.projectsState?.activeProjectId || "default-project");
      if (boot.instructions) setInstructionsByMode(boot.instructions);
      if (Array.isArray(boot.tasks)) setTasks(boot.tasks);
    });
    // Encoder probing is slow: it fills the GPU toggle later, never blocks the chat.
    window.lopster?.studio?.detectHardware?.(false).then((caps) => {
      if (alive) setHardware(caps || null);
    }).catch(() => undefined);

    const unsubTasks = window.lopster?.studio?.onTaskUpdate((task: StudioTask) => {
      if (!alive || !task) return;
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === task.id);
        if (idx === -1) return [task, ...prev].slice(0, 20);
        const copy = [...prev];
        copy[idx] = task;
        return copy;
      });
    });

    return () => {
      alive = false;
      window.removeEventListener("focus", syncProviders);
      unsubTasks?.();
    };
  }, []);

  // Load active project's timeline, annotations, versions, and assets
  const refreshAssets = useCallback(async (dir: string | null) => {
    if (!dir) {
      setAssets([]);
      return;
    }
    const list = await window.lopster?.studio?.scanAssets(dir).catch(() => []);
    setAssets(Array.isArray(list) ? list : []);
  }, []);

  const syncTimelineWithVideo = useCallback(
    async (videoPath: string, projectId: string) => {
      try {
        const probeRes = await window.lopster?.studio?.probeMedia(videoPath).catch(() => null);
        const probe = probeRes?.probe;
        if (!probe || !probe.duration) return;
        const dur = Math.max(0.5, Number(probe.duration));
        const fileName = videoPath.split(/[\\/]/).filter(Boolean).pop() || "video.mp4";
        const wfRes = probe.hasAudio
          ? await window.lopster?.studio?.extractWaveform(videoPath, 220).catch(() => null)
          : null;

        setTimeline((prev) => {
          const tracks = prev.tracks.map((t) => ({ ...t, clips: [...t.clips] }));
          const vTrack = tracks.find((t) => t.type === "video");
          if (vTrack) {
            const vClip = {
              id: "auto_video_main",
              name: fileName,
              path: videoPath,
              startSec: 0,
              duration: dur,
              trimStart: 0,
              volume: 1,
              muted: false,
              fadeIn: 0,
              fadeOut: 0,
            };
            const existingIdx = vTrack.clips.findIndex((c) => c.id === "auto_video_main");
            if (existingIdx >= 0) vTrack.clips[existingIdx] = vClip;
            else vTrack.clips.unshift(vClip);
          }

          if (probe.hasAudio) {
            let aTrack = tracks.find((t) => t.id === "auto_audio_track") || tracks.find((t) => t.type === "audio");
            if (!aTrack) {
              aTrack = {
                id: "auto_audio_track",
                name: "Video Audio",
                type: "audio",
                muted: false,
                solo: false,
                volume: 1,
                clips: [],
              };
              tracks.push(aTrack);
            }
            const aClip = {
              id: "auto_audio_main",
              name: `${fileName} (audio)`,
              path: videoPath,
              startSec: 0,
              duration: dur,
              trimStart: 0,
              volume: 1,
              muted: false,
              fadeIn: 0,
              fadeOut: 0,
              waveform: Array.isArray(wfRes?.peaks) ? wfRes.peaks : [],
            };
            const existingAIdx = aTrack.clips.findIndex((c) => c.id === "auto_audio_main");
            if (existingAIdx >= 0) aTrack.clips[existingAIdx] = aClip;
            else aTrack.clips.unshift(aClip);
          } else {
            for (const tr of tracks) {
              tr.clips = tr.clips.filter((c) => c.id !== "auto_audio_main");
            }
          }

          const nextTimeline: StudioTimelineState = {
            ...prev,
            duration: dur,
            tracks,
          };
          void window.lopster?.studio?.saveTimeline(projectId, nextTimeline);
          return nextTimeline;
        });
      } catch {
        /* ignore */
      }
    },
    []
  );

  useEffect(() => {
    if (!activeProject) return;
    let alive = true;
    const pid = activeProject.id;
    Promise.all([
      window.lopster?.studio?.getTimeline(pid),
      window.lopster?.studio?.getAnnotations(pid),
    ]).then(([tl, anns]) => {
      if (!alive) return;
      if (tl) setTimeline(tl);
      setAnnotations(Array.isArray(anns) ? anns : []);
      if (activeProject.activeVideoPath) {
        void syncTimelineWithVideo(activeProject.activeVideoPath, pid);
      }
    });
    void refreshAssets(activeProject.workingDir);
    void window.lopster?.studio?.watchWorkingDir?.(activeProject.workingDir || null);
    return () => {
      alive = false;
    };
  }, [activeProject?.id, activeProject?.workingDir, refreshAssets]);

  const updateActiveProject = useCallback(
    async (patch: Partial<StudioProject>) => {
      if (!activeProject) return;
      const updated = await window.lopster?.studio?.updateProject(activeProject.id, patch);
      if (updated) {
        setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
    },
    [activeProject]
  );

  // Auto-open newly created or updated video files in Player immediately when AI creates/renders them
  useEffect(() => {
    const unsub = window.lopster?.studio?.onAssetsChanged?.((payload) => {
      if (!payload || !activeProject) return;
      if (payload.workingDir !== activeProject.workingDir) return;
      if (Array.isArray(payload.assets)) {
        setAssets(payload.assets);
      }
      if (payload.latestVideoPath) {
        void updateActiveProject({ activeVideoPath: payload.latestVideoPath, status: "ready" });
        void syncTimelineWithVideo(payload.latestVideoPath, activeProject.id);
        setCenterTab("player");
      }
    });
    return () => {
      unsub?.();
    };
  }, [activeProject, updateActiveProject, syncTimelineWithVideo]);

  // Refresh stylebooks list when returning to Video mode (in case Style Book Studio created a new one!)
  useEffect(() => {
    window.lopster?.studio?.listStyleBooks().then((list) => {
      if (Array.isArray(list)) setStyleBooks(list);
    });
  }, [chatMode]);

  const updateVideoSettings = useCallback(
    (patch: Partial<StudioVideoSettings>) => {
      if (!activeProject) return;
      const nextSettings: StudioVideoSettings = {
        ...activeProject.videoSettings,
        ...patch,
      };
      if (patch.aspectRatio && patch.aspectRatio !== "custom") {
        const preset = ASPECT_PRESETS[patch.aspectRatio];
        if (preset) {
          nextSettings.width = preset.w;
          nextSettings.height = preset.h;
        }
      }
      if (patch.renderer === "gpu" && hardware?.preferredGpuEncoder) {
        nextSettings.gpuEncoder = hardware.preferredGpuEncoder.id;
      } else if (patch.renderer === "cpu") {
        nextSettings.gpuEncoder = null;
      }
      void updateActiveProject({ videoSettings: nextSettings });
    },
    [activeProject, hardware, updateActiveProject]
  );

  const handleSelectWorkingDir = async () => {
    const res = await window.lopster?.studio?.selectWorkingDir();
    if (res && !res.canceled && res.path) {
      await updateActiveProject({ workingDir: res.path });
      await refreshAssets(res.path);
    }
  };

  const handleCreateProject = async () => {
    const res = await window.lopster?.studio?.selectWorkingDir();
    const dir = res && !res.canceled ? res.path : null;
    const name = dir ? dir.split(/[\\/]/).filter(Boolean).pop() || "Video Project" : `Project ${projects.length + 1}`;
    const created = await window.lopster?.studio?.createProject({
      name,
      workingDir: dir,
      styleBookId: activeProject?.styleBookId || "motion-design",
    });
    if (created) {
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
    }
  };

  const handleSaveTimeline = useCallback(
    (next: StudioTimelineState) => {
      setTimeline(next);
      if (activeProject) {
        void window.lopster?.studio?.saveTimeline(activeProject.id, next);
      }
    },
    [activeProject]
  );

  const handleSaveAnnotations = useCallback(
    (next: DevAnnotation[]) => {
      setAnnotations(next);
      if (activeProject) {
        void window.lopster?.studio?.saveAnnotations(activeProject.id, next);
      }
    },
    [activeProject]
  );

  const handleRemoveEmbeddedAudio = useCallback(async () => {
    if (!activeProject || !activeProject.activeVideoPath || !activeProject.workingDir) return;
    const src = activeProject.activeVideoPath;
    const ext = src.includes(".") ? src.slice(src.lastIndexOf(".")) : ".mp4";
    const stem = (src.split(/[\\/]/).pop() || "video").replace(/\.[^.]+$/, "").replace(/_noaudio_\d+$/, "");
    const outPath = `${activeProject.workingDir}/renders/${stem}_noaudio_${Date.now()}${ext}`;
    const res = await window.lopster?.studio?.stripAudio(src, outPath).catch(() => null);
    if (res?.ok && res.outputPath) {
      await updateActiveProject({ activeVideoPath: res.outputPath });
      await refreshAssets(activeProject.workingDir);
    }
  }, [activeProject, updateActiveProject, refreshAssets]);

  const videoAudioState = useMemo(() => {
    const audioTracks = timeline.tracks.filter((t) => t.type === "audio");
    const anySolo = audioTracks.some((t) => t.solo);
    for (const tr of audioTracks) {
      const clip = tr.clips.find((c) => c.id === "auto_audio_main");
      if (clip) {
        const isMuted = Boolean(tr.muted) || Boolean(clip.muted) || (anySolo && !tr.solo);
        const vol = Math.max(0, Math.min(1, Number(tr.volume ?? 1) * Number(clip.volume ?? 1)));
        return { muted: isMuted, volume: vol };
      }
    }
    return { muted: true, volume: 0 };
  }, [timeline.tracks]);

  const handleAddAudioAssetToTimeline = async (asset: StudioAsset) => {
    const audioTrack = timeline.tracks.find((t) => t.type === "audio");
    if (!audioTrack) return;
    const probeRes = await window.lopster?.studio?.probeMedia(asset.path).catch(() => null);
    const wfRes = await window.lopster?.studio?.extractWaveform(asset.path, 160).catch(() => null);
    const dur = Math.max(0.5, Number(probeRes?.probe?.duration || wfRes?.duration || 5));
    const clip = {
      id: `clip_${Date.now()}`,
      name: asset.name,
      path: asset.path,
      mediaUrl: asset.mediaUrl,
      startSec: currentTime,
      duration: dur,
      trimStart: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      waveform: Array.isArray(wfRes?.peaks) ? wfRes.peaks : [],
    };
    handleSaveTimeline({
      ...timeline,
      duration: Math.max(timeline.duration, clip.startSec + clip.duration),
      tracks: timeline.tracks.map((t) => (t.id === audioTrack.id ? { ...t, clips: [...t.clips, clip] } : t)),
    });
  };

  // Drag-resize right chat panel
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = chatWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(320, Math.min(780, startW + (startX - ev.clientX)));
      setChatWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      try {
        window.localStorage.setItem("composevc.studio.chatWidth", String(chatWidth));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Refs for dynamic extra request fields so StudioChat always reads the latest values
  const videoExtraRef = useRef<() => Record<string, unknown>>(() => ({}));
  videoExtraRef.current = () => ({
    studioContext: {
      mode: "video",
      projectId: activeProject?.id || "default-project",
      projectName: activeProject?.name || "Untitled Video Project",
      styleBookId: activeProject?.styleBookId || "motion-design",
      activeVideoPath: activeProject?.activeVideoPath || null,
      videoSettings: activeProject?.videoSettings,
      devAnnotations: attachedAnnotations,
    },
  });

  const styleBookExtraRef = useRef<() => Record<string, unknown>>(() => ({}));
  styleBookExtraRef.current = () => ({
    studioContext: {
      mode: "stylebook",
    },
  });

  const runningTasks = tasks.filter((tk) => tk.status === "running");

  const videoComposerControls = activeProject ? (
    <div className="studio-composer-bar">
      <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono">
        <div className="flex items-center gap-1.5 min-w-0">
          <StudioDropdown
            value={activeProject.videoSettings.aspectRatio}
            onChange={(val) => updateVideoSettings({ aspectRatio: val as AspectRatioPreset })}
            placement="top"
            menuMinWidth={155}
            title={`Разрешение: ${activeProject.videoSettings.width}×${activeProject.videoSettings.height}`}
            triggerClassName="!h-[22px] !px-2 !text-[10px] font-mono !bg-white/[0.04] !border-white/[0.09] !rounded-[5px]"
            options={(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "custom"] as const).map((ar) => ({
              value: ar,
              label: ar === "custom" ? "Custom" : ar,
              sublabel: ar === "custom" ? `${activeProject.videoSettings.width}×${activeProject.videoSettings.height}` : `${ASPECT_PRESETS[ar].w}×${ASPECT_PRESETS[ar].h}`,
            }))}
          />

          <div className="inline-flex items-center h-[22px] rounded-[5px] border border-white/[0.09] bg-white/[0.03] p-0.5">
            {([20, 30, 60] as const).map((fpsVal) => (
              <button
                key={fpsVal}
                type="button"
                onClick={() => updateVideoSettings({ fps: fpsVal })}
                className={`h-[16px] px-1.5 rounded-[3px] text-[10px] leading-none transition-colors cursor-pointer ${
                  activeProject.videoSettings.fps === fpsVal
                    ? "bg-white/[0.16] text-white font-medium"
                    : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                {fpsVal}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center h-[22px] rounded-[5px] border border-white/[0.09] bg-white/[0.03] p-0.5">
            <button
              type="button"
              disabled={!hardware?.gpuAvailable}
              onClick={() => updateVideoSettings({ renderer: "gpu" })}
              title={
                hardware?.gpuAvailable
                  ? `GPU: ${hardware.preferredGpuEncoder?.label}`
                  : "GPU-энкодер недоступен в текущей системе"
              }
              className={`h-[16px] px-1.5 rounded-[3px] text-[10px] leading-none inline-flex items-center transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                activeProject.videoSettings.renderer === "gpu" && hardware?.gpuAvailable
                  ? "bg-white/[0.16] text-white font-medium"
                  : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              GPU
            </button>
            <button
              type="button"
              onClick={() => updateVideoSettings({ renderer: "cpu" })}
              className={`h-[16px] px-1.5 rounded-[3px] text-[10px] leading-none inline-flex items-center gap-1 transition-colors cursor-pointer ${
                activeProject.videoSettings.renderer === "cpu" || !hardware?.gpuAvailable
                  ? "bg-white/[0.16] text-white font-medium"
                  : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              CPU
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setRenderModalOpen(true)}
          className="h-[22px] w-[22px] rounded-[5px] border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-100 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          title={`Настройки рендеринга (${activeProject.videoSettings.width}×${activeProject.videoSettings.height})`}
        >
          <Settings2 className="w-3 h-3" />
        </button>
      </div>

      {/* Attached Video Dev Mode Annotations */}
      {attachedAnnotations.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {attachedAnnotations.map((ann) => (
            <div
              key={ann.id}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.08] border border-white/[0.16] text-[10px] text-zinc-100 max-w-full"
            >
              <span className="font-mono text-zinc-400">[{ann.timeRangeLabel || ann.timecodeLabel}]</span>
              <span className="truncate max-w-[180px]">{ann.comment}</span>
              <button
                type="button"
                onClick={() => setAttachedAnnotations((prev) => prev.filter((a) => a.id !== ann.id))}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="studio-root flex flex-col w-full h-full overflow-hidden bg-black text-zinc-100 select-none">
      {/* Top Studio Titlebar & Project Controls */}
      <header
        className="h-[42px] shrink-0 px-3 flex items-center justify-between gap-3 bg-[#141413] border-b border-white/[0.08]"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        <div
          className="flex items-center gap-2.5 min-w-0"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <HubBackButton onClick={() => onSelectMode("hub")} />

          <span className="inline-flex items-baseline gap-0.5 text-[12px] font-bold tracking-[0.14em] shrink-0">
            <span className="text-zinc-100">COMPOSE</span>
            <span className="text-white">VC</span>
            <span className="mx-1.5 text-white/20 font-normal">//</span>
            <span className="font-mono text-[11px] tracking-[0.1em] text-white/75 font-medium">STUDIO</span>
          </span>

          {/* Project Selector */}
          <div className="flex items-center gap-1 ml-2">
            <StudioDropdown
              value={activeProjectId}
              onChange={async (pid) => {
                setActiveProjectId(pid);
                await window.lopster?.studio?.setActiveProject(pid);
              }}
              onDeleteOption={async (pid) => {
                const nextState = await window.lopster?.studio?.deleteProject(pid);
                if (nextState && Array.isArray(nextState.projects)) {
                  setProjects(nextState.projects);
                  setActiveProjectId(nextState.activeProjectId);
                }
              }}
              menuMinWidth={220}
              triggerClassName="!h-7 max-w-[185px]"
              options={projects.map((p) => ({
                value: p.id,
                label: p.name,
                sublabel: p.workingDir || "Папка не выбрана",
              }))}
            />
            <button
              type="button"
              onClick={() => void handleCreateProject()}
              className="h-7 w-7 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/20 text-zinc-300 inline-flex items-center justify-center cursor-pointer transition-colors"
              title="Новый видеопроект"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Center Workspace Subtabs */}
          <div className="inline-flex items-center rounded-md border border-white/[0.1] bg-[#151514] p-0.5 ml-2">
            {(
              [
                { id: "player", label: "Player", icon: Play },
                { id: "frames", label: "Frames", icon: Eye },
                { id: "assets", label: "Assets", icon: FolderTree },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCenterTab(tab.id)}
                  className={`h-6 px-2.5 rounded-[4px] text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    centerTab === tab.id
                      ? "bg-white/[0.13] text-white font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Header: Tasks + Render + Window Buttons */}
        <div
          className="flex items-center gap-2 shrink-0"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          {runningTasks.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-white/15 bg-black text-[10px] font-mono text-zinc-300">
              <span>
                {runningTasks[0].label} ({runningTasks[0].progress}%)
              </span>
              <button
                type="button"
                onClick={() => void window.lopster?.studio?.cancelTask(runningTasks[0].id)}
                className="text-zinc-400 hover:text-white cursor-pointer"
                title="Остановить задачу"
              >
                ✕
              </button>
            </div>
          )}

          <div className="inline-flex items-center gap-0.5 ml-1">
            <button
              type="button"
              aria-label="Minimize"
              onClick={() => void window.lopster?.minimize?.()}
              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Maximize"
              onClick={() => void window.lopster?.toggleMaximize?.()}
              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={() => void window.lopster?.close?.()}
              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-white/55 hover:text-white hover:bg-white/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left & Center Workspace */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-hidden">
            {centerTab === "assets" ? (
              <StudioAssetsPanel
                workingDir={activeProject?.workingDir || null}
                assets={assets}
                activeVideoPath={activeProject?.activeVideoPath || null}
                onRefresh={() => void refreshAssets(activeProject?.workingDir || null)}
                onImport={async () => {
                  if (!activeProject?.workingDir) return;
                  await window.lopster?.studio?.importAssets(activeProject.workingDir, "assets");
                  await refreshAssets(activeProject.workingDir);
                }}
                onSelectVideo={(path) => {
                  void updateActiveProject({ activeVideoPath: path });
                  if (activeProject) void syncTimelineWithVideo(path, activeProject.id);
                  setCenterTab("player");
                }}
                onSelectCompareVideo={(path) => {
                  void updateActiveProject({ compareVideoPath: path });
                  setCenterTab("player");
                }}
                onAddAudioToTimeline={(asset) => void handleAddAudioAssetToTimeline(asset)}
              />
            ) : (
              <VideoPlayerWithDevMode
                projectId={activeProject?.id || "default-project"}
                videoPath={activeProject?.activeVideoPath || null}
                compareVideoPath={activeProject?.compareVideoPath || null}
                fps={activeProject?.videoSettings.fps || 30}
                viewMode={centerTab === "frames" ? "frames" : "player"}
                currentTime={currentTime}
                onTimeChange={setCurrentTime}
                onDurationChange={(dur) => {
                  if (dur > 0 && Math.abs(dur - timeline.duration) > 0.5) {
                    handleSaveTimeline({ ...timeline, duration: Math.max(dur, timeline.duration) });
                  }
                }}
                annotations={annotations}
                onSaveAnnotations={handleSaveAnnotations}
                videoMuted={videoAudioState.muted}
                videoVolume={videoAudioState.volume}
                onAttachAnnotationToChat={(ann) => {
                  setAttachedAnnotations((prev) => (prev.some((a) => a.id === ann.id) ? prev : [...prev, ann]));
                }}
              />
            )}
          </div>

          {/* Bottom Timeline */}
          <div className="h-[172px] shrink-0 overflow-hidden">
            <StudioTimeline
              timeline={timeline}
              onChangeTimeline={handleSaveTimeline}
              currentTime={currentTime}
              onSeek={setCurrentTime}
              annotations={annotations}
              assets={assets}
              workingDir={activeProject?.workingDir || null}
              onRefreshAssets={() => void refreshAssets(activeProject?.workingDir || null)}
              onRemoveEmbeddedAudio={() => void handleRemoveEmbeddedAudio()}
            />
          </div>
        </div>

        {/* Resizable Vertical Splitter */}
        <div
          onMouseDown={startResize}
          className="w-1 shrink-0 bg-white/[0.06] hover:bg-white/25 cursor-col-resize transition-colors"
          title="Изменить ширину панели чата"
        />

        {/* Right Panel: Independent Dual-Mode AI Chat */}
        <aside
          style={{ width: chatWidth }}
          className="shrink-0 h-full flex flex-col bg-[#141413] border-l border-white/[0.08] overflow-hidden"
        >
          {/* Mode Switcher + Instructions */}
          <div className="h-10 shrink-0 px-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#141413]">
            <div className="inline-flex rounded-md border border-white/[0.1] bg-[#151514] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setChatMode("video");
                  try {
                    window.localStorage.setItem("composevc.studio.chatMode", "video");
                  } catch {
                    /* ignore */
                  }
                }}
                className={`h-6 px-2.5 rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer ${
                  chatMode === "video" ? "bg-white/[0.14] text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Video Studio
              </button>
              <button
                type="button"
                onClick={() => {
                  setChatMode("stylebook");
                  try {
                    window.localStorage.setItem("composevc.studio.chatMode", "stylebook");
                  } catch {
                    /* ignore */
                  }
                }}
                className={`h-6 px-2.5 rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer ${
                  chatMode === "stylebook" ? "bg-white/[0.14] text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Style Book Studio
              </button>
            </div>

            <button
              type="button"
              onClick={() => setInstrModalOpen(true)}
              className="h-7 px-2.5 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/20 text-[11px] text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Пользовательские инструкции текущего режима"
            >
              <Sliders className="w-3 h-3 text-zinc-400" />
              Instructions
            </button>
          </div>

          {/* Context Bar: Working Dir & Style Book (Video Studio) OR Isolated Root Info (Style Book Studio) */}
          {chatMode === "video" ? (
            <div className="px-2.5 py-2 border-b border-white/[0.08] bg-[#141413] space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSelectWorkingDir()}
                  className="flex-1 min-w-0 h-7 px-2.5 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/20 flex items-center gap-2 text-left cursor-pointer transition-colors"
                  title={activeProject?.workingDir || "Выбрать рабочую директорию проекта"}
                >
                  <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="truncate text-zinc-200 font-mono text-[10.5px]">
                    {activeProject?.workingDir || "Выбрать рабочую папку..."}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <StudioDropdown
                  value={activeProject?.styleBookId || "motion-design"}
                  onChange={(val) => void updateActiveProject({ styleBookId: val })}
                  icon={<BookOpen className="w-3.5 h-3.5" />}
                  className="flex-1 min-w-0"
                  triggerClassName="w-full"
                  menuMinWidth={260}
                  title="Выбрать активную книгу стиля"
                  options={styleBooks.map((b) => ({
                    value: b.id,
                    label: `${b.name} (${b.fileCount} MD)`,
                    sublabel: `~${Math.round(b.estimatedTokens / 1000)}K токенов · hash ${b.versionHash}`,
                  }))}
                />
                <button
                  type="button"
                  onClick={() => setBookInspectorOpen(true)}
                  className="h-7 px-2.5 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/20 text-[11px] text-zinc-300 cursor-pointer transition-colors"
                  title="Проверить полноту и файлы книги стиля"
                >
                  Просмотр
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void window.lopster?.studio?.listStyleBooks().then((list) => Array.isArray(list) && setStyleBooks(list))
                  }
                  className="h-7 w-7 rounded-md border border-white/[0.1] bg-[#151514] hover:bg-[#161615] hover:border-white/20 text-zinc-300 inline-flex items-center justify-center cursor-pointer transition-colors"
                  title="Обновить список книг стиля"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            </div>
          ) : (
            <div className="px-2.5 py-1.5 border-b border-white/[0.08] bg-[#141413] text-[10px] font-mono text-zinc-400 flex items-center justify-between gap-2">
              <span className="truncate" title={studioPaths?.styleBooks}>
                Изолированная папка: UserData/Studio/StyleBooks/
              </span>
              <button
                type="button"
                onClick={() => void window.lopster?.studio?.openStyleBookFolder()}
                className="px-1.5 py-0.5 rounded border border-white/15 hover:bg-white/10 text-zinc-300 shrink-0 cursor-pointer"
              >
                Открыть
              </button>
            </div>
          )}

          {/* Dual Mounted StudioChats — completely independent from Coding UI */}
          <div className="relative flex-1 min-h-0 overflow-hidden">
            {studioPaths && (
              <>
                <div className={`absolute inset-0 flex flex-col ${chatMode === "video" ? "" : "hidden"}`}>
                  <StudioChat
                    modeKey="video"
                    rootPath={activeProject?.workingDir || null}
                    sessionRoot={studioPaths.sessionsVideo}
                    projectName={activeProject?.name || "Video Studio"}
                    sessionId={videoSessionId}
                    selectedModelId={videoModelId}
                    providerConfig={providerConfig}
                    placeholder="Опишите ролик, сцену или правку для Video Studio..."
                    composerTopSlot={videoComposerControls}
                    getStudioContext={() => videoExtraRef.current().studioContext as Record<string, unknown>}
                    onAfterSend={() => setAttachedAnnotations([])}
                    onPersist={(next) => {
                      if (next.sessionId !== undefined) {
                        setVideoSessionId(next.sessionId);
                        try {
                          if (next.sessionId) window.localStorage.setItem("composevc.studio.videoSessionId", next.sessionId);
                          else window.localStorage.removeItem("composevc.studio.videoSessionId");
                        } catch {
                          /* ignore */
                        }
                      }
                      if (next.selectedModelId !== undefined) {
                        setVideoModelId(next.selectedModelId);
                        try {
                          if (next.selectedModelId) window.localStorage.setItem("composevc.studio.videoModelId", next.selectedModelId);
                        } catch {
                          /* ignore */
                        }
                      }
                    }}
                  />
                </div>

                <div className={`absolute inset-0 flex flex-col ${chatMode === "stylebook" ? "" : "hidden"}`}>
                  <StudioChat
                    modeKey="stylebook"
                    rootPath={studioPaths.styleBooks}
                    sessionRoot={studioPaths.sessionsStyleBook}
                    projectName="Style Book Studio"
                    sessionId={styleBookSessionId}
                    selectedModelId={styleBookModelId}
                    providerConfig={providerConfig}
                    placeholder="Опишите, какую книгу стиля создать и какие материалы изучить..."
                    getStudioContext={() => styleBookExtraRef.current().studioContext as Record<string, unknown>}
                    onPersist={(next) => {
                      if (next.sessionId !== undefined) {
                        setStyleBookSessionId(next.sessionId);
                        try {
                          if (next.sessionId) window.localStorage.setItem("composevc.studio.styleBookSessionId", next.sessionId);
                          else window.localStorage.removeItem("composevc.studio.styleBookSessionId");
                        } catch {
                          /* ignore */
                        }
                      }
                      if (next.selectedModelId !== undefined) {
                        setStyleBookModelId(next.selectedModelId);
                        try {
                          if (next.selectedModelId) window.localStorage.setItem("composevc.studio.styleBookModelId", next.selectedModelId);
                        } catch {
                          /* ignore */
                        }
                      }
                    }}
                  />
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Modals */}
      <StudioInstructionsModal
        open={instrModalOpen}
        mode={chatMode}
        initialText={instructionsByMode[chatMode] || ""}
        onClose={() => setInstrModalOpen(false)}
        onSave={async (txt) => {
          await window.lopster?.studio?.saveInstructions(chatMode, txt);
          setInstructionsByMode((prev) => ({ ...prev, [chatMode]: txt }));
        }}
      />

      <StyleBookInspectorModal
        open={bookInspectorOpen}
        bookId={activeProject?.styleBookId || "motion-design"}
        onClose={() => setBookInspectorOpen(false)}
      />

      {activeProject && (
        <RenderSettingsModal
          open={renderModalOpen}
          settings={activeProject.videoSettings}
          hardware={hardware}
          onClose={() => setRenderModalOpen(false)}
          onChange={updateVideoSettings}
        />
      )}
    </div>
  );
};
