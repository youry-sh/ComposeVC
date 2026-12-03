import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Columns,
  Edit3,
  FileAudio,
  FileImage,
  FileVideo,
  FolderPlus,
  History,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { StudioAsset, StudioVersion } from "./studioTypes";

interface StudioAssetsPanelProps {
  workingDir: string | null;
  assets: StudioAsset[];
  activeVideoPath: string | null;
  onRefresh: () => void;
  onImport: () => void;
  onSelectVideo: (path: string) => void;
  onSelectCompareVideo: (path: string) => void;
  onAddAudioToTimeline: (asset: StudioAsset) => void;
}

const CATEGORIES = [
  { id: "all", label: "Все" },
  { id: "video", label: "Видео" },
  { id: "rendered", label: "Рендеры" },
  { id: "intermediate", label: "Промежуточные" },
  { id: "image", label: "Изображения" },
  { id: "music", label: "Музыка" },
  { id: "sfx", label: "SFX" },
] as const;

export const StudioAssetsPanel: React.FC<StudioAssetsPanelProps> = ({
  workingDir,
  assets,
  activeVideoPath,
  onRefresh,
  onImport,
  onSelectVideo,
  onSelectCompareVideo,
  onAddAudioToTimeline,
}) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("all");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => {
      if (category !== "all" && a.category !== category) return false;
      if (q && !a.name.toLowerCase().includes(q) && !a.relativePath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assets, category, query]);

  const handleRename = async (oldPath: string) => {
    const res = await window.lopster?.studio?.renameAsset(oldPath, renameValue);
    setRenamingPath(null);
    if (res?.ok) onRefresh();
  };

  const handleDelete = async (filePath: string) => {
    const res = await window.lopster?.studio?.deleteAsset(filePath);
    setConfirmDeletePath(null);
    if (res?.ok) onRefresh();
  };

  return (
    <div className="flex flex-col h-full w-full bg-[#141413] overflow-hidden select-none">
      <div className="p-2.5 border-b border-white/[0.08] bg-[#141413] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск материалов..."
              className="w-full h-7 pl-8 pr-2.5 rounded bg-black border border-white/10 text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:border-white/30"
            />
          </div>
          <button
            type="button"
            onClick={onImport}
            disabled={!workingDir}
            className="h-7 px-2.5 rounded bg-white text-black text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-200 disabled:opacity-35 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            Импорт
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="h-7 w-7 rounded border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] text-zinc-300 inline-flex items-center justify-center cursor-pointer"
            title="Обновить список"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`h-6 px-2 rounded text-[11px] border transition-colors cursor-pointer ${
                category === c.id
                  ? "bg-white text-black border-white font-medium"
                  : "border-white/10 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5">
        {!workingDir ? (
          <div className="text-xs text-zinc-500 text-center py-12">
            Выберите рабочую директорию в правой панели Video Studio для организации материалов проекта.
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-12">
            Материалы не найдены. Нажмите «Импорт» или попросите ИИ создать сцены в рабочей папке.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {filtered.map((asset) => {
              const isVideo = ["video", "rendered", "intermediate"].includes(asset.category);
              const isAudio = ["music", "sfx"].includes(asset.category);
              const isActive = activeVideoPath === asset.path;

              return (
                <div
                  key={asset.id}
                  className={`rounded border p-2 flex flex-col gap-1.5 transition-colors ${
                    isActive
                      ? "border-white/50 bg-white/[0.07]"
                      : "border-white/[0.08] bg-[#141413] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {isVideo ? (
                        <FileVideo className="w-4 h-4 text-zinc-300 shrink-0" />
                      ) : isAudio ? (
                        <FileAudio className="w-4 h-4 text-zinc-300 shrink-0" />
                      ) : (
                        <FileImage className="w-4 h-4 text-zinc-300 shrink-0" />
                      )}
                      <div className="min-w-0">
                        {renamingPath === asset.path ? (
                          <input
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onBlur={() => void handleRename(asset.path)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleRename(asset.path);
                              if (e.key === "Escape") setRenamingPath(null);
                            }}
                            className="w-full px-1 py-0.5 rounded bg-black border border-white/30 text-xs text-white outline-none"
                          />
                        ) : (
                          <div className="text-xs font-medium text-zinc-100 truncate" title={asset.relativePath}>
                            {asset.name}
                          </div>
                        )}
                        <div className="text-[10px] font-mono text-zinc-500 truncate">
                          {asset.category} · {(asset.size / (1024 * 1024)).toFixed(2)} MB
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/[0.05]">
                    <div className="flex items-center gap-1">
                      {isVideo && (
                        <>
                          <button
                            type="button"
                            onClick={() => onSelectVideo(asset.path)}
                            className="h-5 px-2 rounded bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-2.5 h-2.5" />
                            Открыть
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectCompareVideo(asset.path)}
                            className="h-5 px-1.5 rounded border border-white/10 hover:bg-white/10 text-[10px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                            title="Выбрать для A/B сравнения"
                          >
                            <Columns className="w-2.5 h-2.5" />
                          </button>
                        </>
                      )}
                      {isAudio && (
                        <button
                          type="button"
                          onClick={() => onAddAudioToTimeline(asset)}
                          className="h-5 px-2 rounded bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 cursor-pointer"
                        >
                          На Timeline
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingPath(asset.path);
                          setRenameValue(asset.name);
                        }}
                        className="h-5 w-5 rounded hover:bg-white/10 text-zinc-400 hover:text-zinc-100 inline-flex items-center justify-center cursor-pointer"
                        title="Переименовать"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      {confirmDeletePath === asset.path ? (
                        <button
                          type="button"
                          onClick={() => void handleDelete(asset.path)}
                          className="h-5 px-1.5 rounded bg-red-500/80 text-white text-[10px] cursor-pointer"
                        >
                          Удалить?
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePath(asset.path)}
                          className="h-5 w-5 rounded hover:bg-red-500/20 text-zinc-500 hover:text-red-300 inline-flex items-center justify-center cursor-pointer"
                          title="Удалить файл"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

interface StudioVersionsPanelProps {
  versions: StudioVersion[];
  activeVideoPath: string | null;
  onSelectVersion: (videoPath: string) => void;
  onCompareVersion: (videoPath: string) => void;
  onRunQaAudit: (videoPath: string) => Promise<void>;
  qaReport: any | null;
  qaRunning: boolean;
}

export const StudioVersionsPanel: React.FC<StudioVersionsPanelProps> = ({
  versions,
  activeVideoPath,
  onSelectVersion,
  onCompareVersion,
  onRunQaAudit,
  qaReport,
  qaRunning,
}) => {
  return (
    <div className="flex flex-col h-full w-full bg-[#141413] overflow-hidden select-none">
      <div className="p-2.5 border-b border-white/[0.08] bg-[#141413] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-zinc-200">
          <History className="w-4 h-4 text-zinc-400" />
          <span>Версии и контроль качества (QA)</span>
        </div>
        <button
          type="button"
          disabled={!activeVideoPath || qaRunning}
          onClick={() => activeVideoPath && void onRunQaAudit(activeVideoPath)}
          className="h-7 px-3 rounded bg-white text-black text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-200 disabled:opacity-35 cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {qaRunning ? "Проверка..." : "Запустить QA-аудит"}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {qaReport && (
          <div className="rounded border border-white/15 bg-[#141413] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
                {qaReport.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                )}
                <span>{qaReport.passed ? "Технический QA пройден" : "Обнаружены замечания QA"}</span>
              </div>
              <span className="text-[10px] font-mono text-zinc-500">
                {qaReport.probe?.width}×{qaReport.probe?.height} · {qaReport.probe?.fps}fps ·{" "}
                {qaReport.probe?.videoCodec?.toUpperCase()}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="p-2 rounded bg-black border border-white/[0.06]">
                <div className="text-zinc-500 text-[10px]">Длительность</div>
                <div className="text-zinc-200">{Number(qaReport.probe?.duration || 0).toFixed(2)}s</div>
              </div>
              <div className="p-2 rounded bg-black border border-white/[0.06]">
                <div className="text-zinc-500 text-[10px]">Max Audio Peak</div>
                <div className={qaReport.audioClipping ? "text-red-400" : "text-zinc-200"}>
                  {qaReport.maxVolumeDb !== null ? `${qaReport.maxVolumeDb} dB` : "Нет аудио"}
                </div>
              </div>
              <div className="p-2 rounded bg-black border border-white/[0.06]">
                <div className="text-zinc-500 text-[10px]">Mean Volume</div>
                <div className="text-zinc-200">
                  {qaReport.meanVolumeDb !== null ? `${qaReport.meanVolumeDb} dB` : "—"}
                </div>
              </div>
              <div className="p-2 rounded bg-black border border-white/[0.06]">
                <div className="text-zinc-500 text-[10px]">Чёрные кадры</div>
                <div className={qaReport.blackSegments?.length ? "text-amber-400" : "text-zinc-200"}>
                  {qaReport.blackSegments?.length || 0} сегм.
                </div>
              </div>
            </div>
          </div>
        )}

        {versions.length === 0 ? (
          <div className="text-xs text-zinc-500 text-center py-10">
            История версий пуста. Нажмите «Render» или сохраните версию результата.
          </div>
        ) : (
          <div className="space-y-2">
            {versions.map((v) => {
              const isCur = v.videoPath === activeVideoPath;
              return (
                <div
                  key={v.id}
                  className={`rounded border p-2.5 flex items-center justify-between gap-3 ${
                    isCur ? "border-white/45 bg-white/[0.06]" : "border-white/[0.08] bg-[#141413]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-100 truncate">{v.label}</div>
                    <div className="text-[10px] font-mono text-zinc-400 truncate">{v.note}</div>
                    <div className="text-[10px] font-mono text-zinc-600 truncate">{v.videoPath}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectVersion(v.videoPath)}
                      className="h-6 px-2 rounded bg-white/10 hover:bg-white/20 text-[11px] text-zinc-100 cursor-pointer"
                    >
                      Открыть
                    </button>
                    <button
                      type="button"
                      onClick={() => onCompareVersion(v.videoPath)}
                      className="h-6 px-2 rounded border border-white/10 hover:bg-white/10 text-[11px] text-zinc-300 cursor-pointer"
                    >
                      Сравнить A/B
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
