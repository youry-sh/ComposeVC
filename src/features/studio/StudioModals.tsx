import React, { useEffect, useState } from "react";
import { BookOpen, FolderOpen, X } from "lucide-react";
import {
  StudioChatMode,
  StudioHardwareCaps,
  StudioVideoSettings,
} from "./studioTypes";
import { StudioDropdown } from "./StudioDropdown";

interface InstructionsModalProps {
  open: boolean;
  mode: StudioChatMode;
  initialText: string;
  onClose: () => void;
  onSave: (text: string) => Promise<void>;
}

export const StudioInstructionsModal: React.FC<InstructionsModalProps> = ({
  open,
  mode,
  initialText,
  onClose,
  onSave,
}) => {
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setText(initialText);
  }, [open, initialText]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-md border border-white/15 bg-[#141413] shadow-2xl flex flex-col overflow-hidden">
        <div className="h-10 px-4 border-b border-white/[0.08] flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-100">
            Инструкции режима: {mode === "video" ? "Video Studio" : "Style Book Studio"}
          </span>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-2">
          <p className="text-[11px] text-zinc-400">
            Эти инструкции изолированы от других режимов и автоматически добавляются к каждому запросу в{" "}
            {mode === "video" ? "Video Studio" : "Style Book Studio"}.
          </p>
          <textarea
            rows={10}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Например: предпочитаемые инструменты генерации (Remotion / FFmpeg / Python), особенности бренда, ограничения..."
            className="w-full rounded bg-black border border-white/15 p-3 text-xs text-zinc-100 font-mono outline-none focus:border-white/35 resize-y"
          />
        </div>
        <div className="px-4 py-2.5 border-t border-white/[0.08] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-7 px-3 rounded border border-white/15 text-xs text-zinc-300 hover:bg-white/10 cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(text);
                onClose();
              } finally {
                setSaving(false);
              }
            }}
            className="h-7 px-3 rounded bg-white text-black text-xs font-medium hover:bg-zinc-200 cursor-pointer"
          >
            {saving ? "Сохранение..." : "Сохранить"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface StyleBookInspectorModalProps {
  open: boolean;
  bookId: string;
  onClose: () => void;
}

export const StyleBookInspectorModal: React.FC<StyleBookInspectorModalProps> = ({
  open,
  bookId,
  onClose,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !bookId) return;
    setLoading(true);
    window.lopster?.studio
      ?.inspectStyleBookFull(bookId)
      .then(setData)
      .finally(() => setLoading(false));
  }, [open, bookId]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[80vh] rounded-md border border-white/15 bg-[#141413] shadow-2xl flex flex-col overflow-hidden">
        <div className="h-10 px-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
            <BookOpen className="w-4 h-4 text-zinc-400" />
            <span>Книга стиля: {data?.name || bookId}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void window.lopster?.studio?.openStyleBookFolder(bookId)}
              className="h-6 px-2 rounded border border-white/15 text-[11px] text-zinc-300 hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer"
            >
              <FolderOpen className="w-3 h-3" />
              Папка
            </button>
            <button type="button" onClick={onClose} className="text-zinc-500 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-4 flex-1 overflow-y-auto">
          {loading ? (
            <div className="text-xs text-zinc-400">Проверка целостности всех Markdown-документов...</div>
          ) : !data?.ok ? (
            <div className="text-xs text-red-400">{data?.error || "Ошибка чтения книги стиля"}</div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-4 gap-2 text-[11px] font-mono">
                <div className="p-2 rounded bg-black border border-white/10">
                  <div className="text-zinc-500 text-[10px]">Документов</div>
                  <div className="text-zinc-100">{data.fileCount}</div>
                </div>
                <div className="p-2 rounded bg-black border border-white/10">
                  <div className="text-zinc-500 text-[10px]">Символов</div>
                  <div className="text-zinc-100">{Number(data.totalChars).toLocaleString()}</div>
                </div>
                <div className="p-2 rounded bg-black border border-white/10">
                  <div className="text-zinc-500 text-[10px]">Токенов</div>
                  <div className="text-zinc-100">~{Number(data.totalTokens).toLocaleString()}</div>
                </div>
                <div className="p-2 rounded bg-black border border-white/10">
                  <div className="text-zinc-500 text-[10px]">Версия (Hash)</div>
                  <div className="text-zinc-100">{data.versionHash}</div>
                </div>
              </div>
              <div className="rounded border border-white/10 bg-black divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
                {data.files?.map((f: any, i: number) => (
                  <div key={f.relativePath} className="px-3 py-1.5 flex items-center justify-between text-[11px] font-mono">
                    <span className="text-zinc-200 truncate">
                      {i + 1}. {f.relativePath}
                    </span>
                    <span className="text-zinc-500 shrink-0">
                      {f.chars.toLocaleString()} ch · ~{f.tokens.toLocaleString()} tok
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface RenderSettingsModalProps {
  open: boolean;
  settings: StudioVideoSettings;
  hardware: StudioHardwareCaps | null;
  onClose: () => void;
  onChange: (patch: Partial<StudioVideoSettings>) => void;
}

export const RenderSettingsModal: React.FC<RenderSettingsModalProps> = ({
  open,
  settings,
  hardware,
  onClose,
  onChange,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-md border border-white/15 bg-[#141413] shadow-2xl flex flex-col overflow-hidden">
        <div className="h-10 px-4 border-b border-white/[0.08] flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-100">Дополнительные параметры рендеринга</span>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Ширина (px)</span>
              <input
                type="number"
                min={240}
                max={7680}
                value={settings.width}
                onChange={(e) => onChange({ width: Number(e.target.value) || 1920, aspectRatio: "custom" })}
                className="w-full h-7 px-2 rounded bg-black border border-white/15 text-zinc-100 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Высота (px)</span>
              <input
                type="number"
                min={240}
                max={4320}
                value={settings.height}
                onChange={(e) => onChange({ height: Number(e.target.value) || 1080, aspectRatio: "custom" })}
                className="w-full h-7 px-2 rounded bg-black border border-white/15 text-zinc-100 font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 block">
              <span className="text-[11px] text-zinc-400 block">Контейнер</span>
              <StudioDropdown
                value={settings.container}
                onChange={(v) => onChange({ container: v as any })}
                className="w-full"
                triggerClassName="w-full font-mono"
                options={[
                  { value: "mp4", label: "MP4" },
                  { value: "mov", label: "MOV" },
                  { value: "webm", label: "WebM" },
                ]}
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-zinc-400 block">Видеокодек</span>
              <StudioDropdown
                value={settings.codec}
                onChange={(v) => onChange({ codec: v as any })}
                className="w-full"
                triggerClassName="w-full font-mono"
                options={[
                  { value: "h264", label: "H.264" },
                  { value: "hevc", label: "HEVC (H.265)" },
                  { value: "vp9", label: "VP9" },
                ]}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 block">
              <span className="text-[11px] text-zinc-400 block">Качество (CRF: 14–28)</span>
              <input
                type="number"
                min={10}
                max={35}
                value={settings.qualityCrf}
                onChange={(e) => onChange({ qualityCrf: Number(e.target.value) || 18 })}
                className="w-full h-7 px-2 rounded-md bg-black border border-white/15 text-zinc-100 font-mono outline-none focus:border-white/35"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] text-zinc-400 block">Аудиобитрейт</span>
              <StudioDropdown
                value={settings.audioBitrate}
                onChange={(v) => onChange({ audioBitrate: v })}
                className="w-full"
                triggerClassName="w-full font-mono"
                options={[
                  { value: "192k", label: "192 kbps" },
                  { value: "256k", label: "256 kbps" },
                  { value: "320k", label: "320 kbps" },
                ]}
              />
            </label>
          </div>

          <div className="p-2.5 rounded bg-black border border-white/10 space-y-1">
            <div className="text-[11px] text-zinc-400">Обнаруженное оборудование FFmpeg:</div>
            <div className="text-[11px] font-mono text-zinc-200">
              GPU:{" "}
              {hardware?.gpuAvailable
                ? hardware.gpuEncoders.map((g) => g.label).join(", ")
                : "Аппаратные энкодеры не обнаружены (доступен CPU)"}
            </div>
          </div>
        </div>
        <div className="px-4 py-2.5 border-t border-white/[0.08] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-7 px-3 rounded bg-white text-black text-xs font-medium hover:bg-zinc-200 cursor-pointer"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );
};
