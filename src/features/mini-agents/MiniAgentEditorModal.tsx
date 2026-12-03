import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Search, Trash2, X } from "lucide-react";
import type { AIModel, AIProvider } from "../../types";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import ModelPicker from "../chat/ui/ModelPicker";
import { MINI_AGENT_ICONS, MiniAgentGlyph } from "./icons";
import {
  createMiniAgent,
  deleteMiniAgent,
  updateMiniAgent,
  type MiniAgent,
  type MiniAgentSide,
} from "./store";

type Props = {
  agent: MiniAgent | null;
  side: MiniAgentSide;
  providers: AIProvider[];
  models: AIModel[];
  defaultModelId: string | null;
  /** Чат, из которого открыли редактор — новый агент закрепляется за ним. */
  defaultPanels?: string[];
  onClose: () => void;
};

const MiniAgentEditorModal: React.FC<Props> = ({
  agent,
  side,
  providers,
  models,
  defaultModelId,
  defaultPanels,
  onClose,
}) => {
  const [name, setName] = useState(agent?.name || "");
  const [icon, setIcon] = useState(agent?.icon || "Bot");
  const agentSide = agent?.side || side;
  const [prompt, setPrompt] = useState(agent?.prompt || "");
  const [scope, setScope] = useState(agent?.scope || "");
  const [modelId, setModelId] = useState(agent?.modelId || defaultModelId || models[0]?.id || "");
  const [iconQuery, setIconQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);

  const filteredIcons = useMemo(() => {
    const query = iconQuery.trim().toLowerCase();
    if (!query) return MINI_AGENT_ICONS;
    return MINI_AGENT_ICONS.filter(
      (entry) => entry.id.toLowerCase().includes(query) || entry.label.toLowerCase().includes(query)
    );
  }, [iconQuery]);

  const canSave = Boolean(name.trim() && prompt.trim());

  const save = () => {
    if (!canSave) return;
    if (agent) {
      updateMiniAgent(agent.id, {
        name: name.trim(),
        icon,
        side: agentSide,
        prompt,
        scope,
        modelId: modelId || null,
      });
    } else {
      createMiniAgent({
        name: name.trim(),
        icon,
        side: agentSide,
        prompt,
        scope,
        modelId: modelId || null,
        panels: defaultPanels || [],
      });
    }
    onClose();
  };

  const remove = () => {
    if (!agent) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    deleteMiniAgent(agent.id);
    onClose();
  };

  return createPortal(
    <div
      className="mini-agent-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mini-agent-modal" role="dialog" aria-modal="true" aria-label={agent ? "Изменить мини-агента" : "Новый мини-агент"}>
        <header className="mini-agent-modal-head">
          <div className="mini-agent-modal-title-wrap">
            <span className="mini-agent-modal-glyph">
              <MiniAgentGlyph id={icon} size={18} />
            </span>
            <div className="mini-agent-modal-title-block">
              <span className="mini-agent-modal-title">{agent ? "Изменить мини-агента" : "Новый мини-агент"}</span>
              <span className="mini-agent-modal-sub">
                доступен в панели мини-агентов каждого чата · промпт общий
              </span>
            </div>
          </div>
          <button type="button" className="mini-agent-modal-close" onClick={onClose} aria-label="Закрыть">
            <X size={15} strokeWidth={2} />
          </button>
        </header>

        <div className="mini-agent-editor-top">
          <label className="mini-agent-field mini-agent-field-name">
            <span className="mini-agent-label">Имя</span>
            <input
              className="mini-agent-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Например, Сократ"
              maxLength={48}
              autoFocus
            />
          </label>

          <div className="mini-agent-field mini-agent-field-model">
            <span className="mini-agent-label">Модель</span>
            <ModelPicker
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              providers={providers}
              models={models}
              selectedModelId={modelId}
              onSelectModel={(next) => {
                setModelId(next);
                setPickerOpen(false);
              }}
              labels={{
                selectModel: "Выбрать модель",
                noModelsConfigured: "Нет моделей",
                searchModels: "Поиск модели",
                noModelsFound: "Модель не найдена",
              }}
              menuPlacement="bottom"
            />
          </div>
        </div>

        <ChatMonoScroll className="mini-agent-editor-body">
          <div className="mini-agent-form">
            <label className="mini-agent-field">
              <span className="mini-agent-label">Промпт · роль и задача</span>
              <textarea
                className="mini-agent-textarea"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Опиши, кто этот агент и что он должен делать. Например: проверяй TypeScript-код на ошибки типов и правь только их, не меняя поведение."
                rows={7}
                maxLength={72000}
              />
              <span className="mini-agent-hint">
                Агент получит этот текст как свою постоянную роль, все инструменты ComposeVC и краткий контекст текущего чата.
                Инструкции о параллельной работе с другими агентами добавляются автоматически — писать их здесь не нужно.
              </span>
            </label>

            <label className="mini-agent-field">
              <span className="mini-agent-label">
                Область работы <span className="mini-agent-count">где обрабатывать</span>
              </span>
              <textarea
                className="mini-agent-textarea is-scope"
                value={scope}
                onChange={(event) => setScope(event.target.value)}
                placeholder={
                  "Оставь пусто — агент обработает весь проект.\nЕсли заполнить — он будет работать только здесь. Например: src/components/miniAgents/, только вкладка «Отчёты», или файл MiniAgentDock.tsx."
                }
                rows={3}
                maxLength={4000}
              />
              <span className="mini-agent-hint">
                Пусто — задача выполняется по всему коду. Заполнено — агент считает это точной границей: правит только указанные файлы, папки, компоненты или раздел и не заходит за них.
              </span>
            </label>

            <div className="mini-agent-field">
              <div className="mini-agent-icon-head">
                <span className="mini-agent-label">
                  Иконка <span className="mini-agent-count">{MINI_AGENT_ICONS.length}</span>
                </span>
                <label className="mini-agent-icon-search">
                  <Search size={12} strokeWidth={2} aria-hidden />
                  <input
                    value={iconQuery}
                    onChange={(event) => setIconQuery(event.target.value)}
                    placeholder="Поиск иконки"
                    aria-label="Поиск иконки"
                  />
                </label>
              </div>
              <div className="mini-agent-icon-grid" role="listbox" aria-label="Иконка агента">
                {filteredIcons.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    aria-selected={entry.id === icon}
                    title={entry.label}
                    className={`mini-agent-icon-cell${entry.id === icon ? " is-active" : ""}`}
                    onClick={() => setIcon(entry.id)}
                  >
                    <entry.Icon size={16} strokeWidth={1.7} aria-hidden />
                  </button>
                ))}
                {filteredIcons.length === 0 && <span className="mini-agent-icon-empty">Ничего не найдено</span>}
              </div>
            </div>
          </div>
        </ChatMonoScroll>

        <footer className="mini-agent-modal-foot">
          <button
            type="button"
            className={`mini-agent-action is-danger${deleteArmed ? " is-armed" : ""}`}
            onClick={remove}
            disabled={!agent}
            title={agent ? (deleteArmed ? "Нажми ещё раз, чтобы удалить" : "Удалить агента") : "Сначала сохрани агента"}
          >
            <Trash2 size={13} strokeWidth={2} aria-hidden />
            {deleteArmed ? "Точно удалить" : "Удалить"}
          </button>
          <div className="mini-agent-foot-spacer" />
          <button type="button" className="mini-agent-action" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="mini-agent-action is-primary" onClick={save} disabled={!canSave}>
            {agent ? "Сохранить" : "Создать"}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default MiniAgentEditorModal;
