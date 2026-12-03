import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Search, Sparkles, X } from "lucide-react";
import { AIModel, AIProvider } from "../../../types";
import ChatMonoScroll from "./ChatMonoScroll";

export type ModelPickerLabels = {
  selectModel: string;
  noModelsConfigured: string;
  searchModels?: string;
  noModelsFound?: string;
  currentModel?: string;
};

type ModelPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: AIProvider[];
  models: AIModel[];
  selectedModelId?: string;
  onSelectModel: (modelId: string) => void;
  labels: ModelPickerLabels;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  menuPlacement?: "top" | "bottom";
  emptyLabel?: string;
};

type ProviderGroup = {
  providerId: string;
  providerName: string;
  known: boolean;
  models: AIModel[];
};

function humanizeProviderId(providerId: string): string {
  const raw = (providerId || "").trim();
  if (!raw) return "Other provider";
  return raw
    .replace(/^[^a-zA-Z0-9]+/, "")
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) || "Other provider";
}

const MODEL_PICKER_STYLE = `
.model-picker .model-picker-menu {
  position: absolute;
  left: 0;
  right: auto;
  bottom: calc(100% + 8px);
  top: auto;
  z-index: 60;
  min-width: 260px;
  max-width: min(360px, 92vw);
  border-radius: 2px;
  border: 1px solid var(--border);
  background: var(--surface, var(--panel-bg));
  box-shadow: var(--shadow-menu);
}
.model-picker .model-picker-menu[data-placement="bottom"] {
  bottom: auto;
  top: calc(100% + 4px);
}
.model-picker .model-picker-trigger-badge {
  margin-left: 6px;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 2px;
  color: var(--ink-500);
  font-size: 9.5px;
  letter-spacing: 0.03em;
}
.model-picker .model-picker-search {
  padding: 4px 6px;
  gap: 6px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-header-bg, var(--surface-2));
}
.model-picker .model-picker-search-input {
  height: 24px;
  font-family: var(--terminal-font);
  font-size: 11px;
  color: var(--ink-900, var(--text));
  background: transparent;
}
.model-picker .model-picker-search-clear {
  border-radius: 2px;
}
.model-picker .model-picker-list .chat-mono-scroll-viewport {
  padding: 2px;
}
.model-picker .model-picker-empty {
  padding: 10px 8px;
  font-family: var(--terminal-font);
  font-size: 11px;
  color: var(--ink-500);
}
.model-picker .model-picker-empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 22px 12px;
}
.model-picker .model-picker-empty-ico {
  width: 16px;
  height: 16px;
  color: var(--ink-400);
}
.model-picker .model-picker-empty-title {
  font-size: 11px;
  text-align: center;
  line-height: 1.4;
  color: var(--ink-500);
}
.model-picker .model-picker-group + .model-picker-group {
  margin-top: 2px;
  padding-top: 2px;
  border-top: 1px solid var(--border);
}
.model-picker .model-picker-group-head {
  padding: 5px 6px 3px;
  font-family: var(--terminal-font);
}
.model-picker .model-picker-group-name {
  font-size: 10px;
  letter-spacing: 0.04em;
}
.model-picker .model-picker-group.is-external .model-picker-group-name {
  color: var(--ink-600);
  text-transform: none;
  letter-spacing: 0;
}
.model-picker .model-picker-group-count {
  font-family: var(--terminal-font);
  font-size: 10px;
  color: var(--ink-400);
}
.model-picker .model-picker-item {
  min-height: 30px;
  padding: 4px 6px;
  gap: 6px;
  border-radius: 2px;
  border: 1px solid transparent;
}
.model-picker .model-picker-item.is-active {
  border-radius: 2px;
  border-color: var(--border-strong, var(--border));
  background: var(--active-bg);
}
.model-picker .model-picker-item-main {
  flex-direction: row;
  align-items: baseline;
  gap: 6px;
}
.model-picker .model-picker-item-name {
  font-size: 12px;
  min-width: 0;
}
.model-picker .model-picker-item-meta {
  font-family: var(--terminal-font);
  font-size: 10px;
  color: var(--ink-500);
  flex-shrink: 0;
  margin-left: auto;
}
.model-picker .model-picker-item-selected {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--accent);
}
@media (prefers-reduced-motion: reduce) {
  .model-picker .model-picker-item { transition: none; }
}
`;

function formatCtx(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M ctx`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k ctx`;
  }
  return `${n.toLocaleString()} ctx`;
}

const unknownModelName = (modelId: string): string => {
  const raw = (modelId || "").trim();
  if (!raw) return "";
  const parts = raw.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : raw;
};

const providerIdOfModelId = (modelId: string): string => {
  const raw = (modelId || "").trim();
  const slash = raw.indexOf("/");
  return slash > 0 ? raw.slice(0, slash) : "";
};

const ModelPicker: React.FC<ModelPickerProps> = ({
  open,
  onOpenChange,
  providers,
  models,
  selectedModelId,
  onSelectModel,
  labels,
  disabled = false,
  className = "",
  triggerClassName = "",
  menuPlacement = "top",
  emptyLabel,
}) => {
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedModel = models.find((m) => m.id === selectedModelId);
  const selectedProvider = providers.find((p) => p.id === selectedModel?.providerId);
  const storedModelId = (selectedModelId || "").trim();
  const currentModelId = selectedModel ? "" : storedModelId;
  const currentModelName = currentModelId
    ? selectedModel?.name || unknownModelName(currentModelId)
    : "";
  const currentProviderId = currentModelId
    ? selectedModel?.providerId || providerIdOfModelId(currentModelId)
    : "";

  const providerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providers) {
      if (!p?.id) continue;
      if (!map.has(p.id)) map.set(p.id, p.name || humanizeProviderId(p.id));
    }
    return map;
  }, [providers]);

  const resolveProviderName = (providerId: string): string =>
    providerNameById.get(providerId) || humanizeProviderId(providerId);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byProvider = new Map<string, AIModel[]>();

    for (const model of models) {
      const providerId = model.providerId || "";
      const providerName = resolveProviderName(providerId);
      if (q) {
        const hay = `${model.name} ${model.id} ${providerName} ${providerId}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const list = byProvider.get(providerId) || [];
      list.push(model);
      byProvider.set(providerId, list);
    }

    const ordered: ProviderGroup[] = [];
    const seen = new Set<string>();

    for (const p of providers) {
      if (!p?.id || seen.has(p.id)) continue;
      const list = byProvider.get(p.id);
      seen.add(p.id);
      if (!list?.length) continue;
      ordered.push({
        providerId: p.id,
        providerName: resolveProviderName(p.id),
        known: true,
        models: list,
      });
    }

    for (const [providerId, list] of byProvider) {
      if (seen.has(providerId)) continue;
      ordered.push({
        providerId,
        providerName: resolveProviderName(providerId),
        known: providerNameById.has(providerId),
        models: list,
      });
    }

    return ordered;
  }, [models, providers, providerNameById, query]);

  const totalVisible = groups.reduce((n, g) => n + g.models.length, 0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    if (disabled) {
      onOpenChange(false);
      return;
    }
    const t = window.setTimeout(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    }, 20);
    return () => window.clearTimeout(t);
  }, [open, disabled, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, onOpenChange]);

  const searchPlaceholder = labels.searchModels || "Search models…";
  const emptyFound = labels.noModelsFound || "No models found";

  return (
    <div className={`model-picker relative min-w-0 flex-1 ${className}`} ref={rootRef}>
      <style>{MODEL_PICKER_STYLE}</style>
      <button
        type="button"
        onClick={() => {
          if (disabled) return;
          onOpenChange(!open);
        }}
        disabled={disabled}
        className={`chat-chip chat-chip-model ${open ? "is-open" : ""} ${triggerClassName}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          currentModelName
            ? `${resolveProviderName(currentProviderId || selectedModel?.providerId || "")} / ${currentModelName}`
            : labels.selectModel
        }
      >
        <span className="model-picker-trigger-text truncate">
          {selectedModel ? (
            <>
              <Sparkles className="model-picker-ico w-3 h-3 flex-shrink-0" />
              <span className="model-picker-trigger-provider">
                {selectedProvider?.name || resolveProviderName(selectedModel.providerId)}
              </span>
              <span className="model-picker-trigger-sep">/</span>
              <span className="model-picker-trigger-model">{selectedModel.name}</span>
            </>
          ) : currentModelId ? (
            <>
              <Sparkles className="model-picker-ico w-3 h-3 flex-shrink-0" />
              <span className="model-picker-trigger-provider">
                {resolveProviderName(providerIdOfModelId(currentModelId))}
              </span>
              <span className="model-picker-trigger-sep">/</span>
              <span className="model-picker-trigger-model">
                {currentModelName}
                <span className="model-picker-trigger-badge">{labels.currentModel || "текущая"}</span>
              </span>
            </>
          ) : (
            labels.selectModel
          )}
        </span>
        <ChevronDown
          className={`w-3 h-3 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          className="model-picker-menu animate-fade-in"
          role="listbox"
          data-placement={menuPlacement === "bottom" ? "bottom" : "top"}
        >
          <div className="model-picker-search">
            <Search className="model-picker-search-icon" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="model-picker-search-input"
              spellCheck={false}
              autoComplete="off"
            />
            {query ? (
              <button
                type="button"
                className="model-picker-search-clear"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                aria-label="Clear"
              >
                <X className="w-3 h-3" />
              </button>
            ) : null}
          </div>

          <ChatMonoScroll className="model-picker-list">
            {models.length === 0 && !currentModelId ? (
              <div className="model-picker-empty model-picker-empty-block">
                <Layers className="model-picker-empty-ico" aria-hidden="true" />
                <span className="model-picker-empty-title">
                  {emptyLabel || labels.noModelsConfigured || "Модели не настроены"}
                </span>
              </div>
            ) : totalVisible === 0 && !currentModelId ? (
              <div className="model-picker-empty">{emptyFound}</div>
            ) : (
              <>
                {currentModelId ? (
                  <div className="model-picker-group model-picker-group-current is-external">
                    <div className="model-picker-group-head">
                      <span className="model-picker-group-name" title={currentModelId}>
                        {resolveProviderName(currentProviderId)}
                      </span>
                      <span className="model-picker-group-count">{labels.currentModel || "текущая"}</span>
                    </div>
                    <button
                      type="button"
                      role="option"
                      aria-selected
                      title={currentModelId}
                      onClick={() => onOpenChange(false)}
                      className="model-picker-item is-active"
                    >
                      <span className="model-picker-item-main">
                        <span className="model-picker-item-name">{currentModelName}</span>
                        <span className="model-picker-item-meta">{labels.currentModel || "текущая"}</span>
                      </span>
                      <span className="model-picker-item-selected">
                        <Check className="model-picker-item-check" />
                      </span>
                    </button>
                  </div>
                ) : null}
                {groups.map((group) => (
                <div
                  key={group.providerId || "__no_provider"}
                  className={`model-picker-group ${group.known ? "" : "is-external"}`.trim()}
                >
                  <div className="model-picker-group-head">
                    <span className="model-picker-group-name" title={group.providerId || undefined}>
                      {group.providerName}
                    </span>
                    <span className="model-picker-group-count">{group.models.length}</span>
                  </div>
                  {group.models.map((model) => {
                    const active = model.id === selectedModelId;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        title={`${resolveProviderName(model.providerId)} / ${model.name}`}
                        onClick={() => {
                          onSelectModel(model.id);
                          onOpenChange(false);
                        }}
                        className={`model-picker-item ${active ? "is-active" : ""}`}
                      >
                        <span className="model-picker-item-main">
                          <span className="model-picker-item-name">{model.name}</span>
                          <span className="model-picker-item-meta">{formatCtx(model.contextLimit)}</span>
                        </span>
                        {active ? (
                          <span className="model-picker-item-selected">
                            <Check className="model-picker-item-check" />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
              </>
            )}
          </ChatMonoScroll>
        </div>
      )}
    </div>
  );
};

export default ModelPicker;
