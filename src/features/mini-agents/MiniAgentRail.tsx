import React, { useEffect, useRef, useState } from "react";
import { Pencil, Play, Plus, ScrollText, Square } from "lucide-react";
import type { AIModel, AIProvider, ChatMessage, ReasoningEffort } from "../../types";
import { MiniAgentGlyph } from "./icons";
import { runMiniAgent } from "./run";
import {
  miniAgentRunKey,
  stopMiniAgentRun,
  useMiniAgentsState,
  type MiniAgent,
  type MiniAgentSide,
} from "./store";
import MiniAgentEditorModal from "./MiniAgentEditorModal";
import MiniAgentReportsModal from "./MiniAgentReportsModal";
import "./miniAgents.css";

type Props = {
  side: MiniAgentSide;
  panelKey: string;
  rootPath: string | null;
  panelId: string | null;
  messages: ChatMessage[];
  providers: AIProvider[];
  models: AIModel[];
  selectedModelId: string | null;
  reasoningEffort: ReasoningEffort;
};

function projectNameFromPath(path: string | null): string | null {
  if (!path) return null;
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || null;
}

function runLabel(agent: MiniAgent, running: boolean, latestAt: number | null): string {
  const scope = (agent.scope || "").trim();
  const where = scope ? ` · область: ${scope.length > 64 ? `${scope.slice(0, 64)}…` : scope}` : "";
  if (running) return `${agent.name} · работает${where}`;
  if (latestAt) return `${agent.name} · последний запуск ${new Date(latestAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}${where}`;
  return `${agent.name}${where}`;
}

const MiniAgentRail: React.FC<Props> = ({
  side,
  panelKey,
  rootPath,
  panelId,
  messages,
  providers,
  models,
  selectedModelId,
  reasoningEffort,
}) => {
  const state = useMiniAgentsState();
  const [editor, setEditor] = useState<{ agent: MiniAgent | null } | null>(null);
  const [reportsAgent, setReportsAgent] = useState<MiniAgent | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoverTop, setHoverTop] = useState(36);
  const [, forceTick] = useState(0);
  const clickTimer = useRef<number | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const railRef = useRef<HTMLElement | null>(null);

  const agents = state.agents.filter((agent) => agent.side === side);
  const hoveredAgent = agents.find((agent) => agent.id === hoveredId) || null;
  const latestForPanel = (agentId: string) =>
    (state.reports[agentId] || []).find((report) => report.panelKey === panelKey) || null;
  const hasLive = agents.some((agent) => {
    if (state.runs[miniAgentRunKey(agent.id, panelKey)]) return true;
    const latest = latestForPanel(agent.id);
    return Boolean(latest && latest.status === "done" && Date.now() - latest.finishedAt < 10000);
  });

  useEffect(() => {
    if (!hasLive) return;
    const timer = window.setInterval(() => forceTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [hasLive]);

  useEffect(
    () => () => {
      if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
      if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    },
    []
  );

  if (state.collapsed) return null;

  const openCard = (agent: MiniAgent, element: HTMLElement) => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    setHoveredId(agent.id);
    const rail = railRef.current;
    if (!rail) {
      setHoverTop(36);
      return;
    }
    const rect = rail.getBoundingClientRect();
    const slot = element.getBoundingClientRect();
    const limit = Math.max(8, rect.height - 220);
    setHoverTop(Math.max(6, Math.min(slot.top - rect.top - 6, limit)));
  };

  const scheduleClose = () => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setHoveredId(null);
    }, 170);
  };

  const cancelClose = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  const openCreate = () => setEditor({ agent: null });

  const launch = (agent: MiniAgent) => {
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    const modelId =
      agent.modelId && models.some((model) => model.id === agent.modelId)
        ? agent.modelId
        : selectedModelId;
    void runMiniAgent(
      { ...agent, modelId },
      {
        panelKey,
        rootPath,
        projectName: projectNameFromPath(rootPath),
        panelId,
        modelId: selectedModelId,
        reasoningEffort,
        messages,
      }
    );
  };

  const handleClick = (agent: MiniAgent) => {
    if (clickTimer.current !== null) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      setEditor({ agent });
    }, 280);
  };

  const handleDoubleClick = (agent: MiniAgent) => {
    if (clickTimer.current !== null) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    launch(agent);
  };

  const statusFor = (agent: MiniAgent) => {
    const run = state.runs[miniAgentRunKey(agent.id, panelKey)];
    const latest = latestForPanel(agent.id);
    const fresh = Boolean(latest && !run && latest.status === "done" && Date.now() - latest.finishedAt < 10000);
    const status = run
      ? "running"
      : latest?.status === "error"
        ? "error"
        : latest?.status === "stopped"
          ? "stopped"
          : latest
            ? "done"
            : "idle";
    return { run, latest, fresh, status };
  };

  const hoveredStatus = hoveredAgent ? statusFor(hoveredAgent) : null;

  return (
    <aside
      ref={railRef}
      className={`mini-agent-rail is-${side}`}
      aria-label={side === "left" ? "Мини-агенты слева" : "Мини-агенты справа"}
    >
      <div className="mini-agent-rail-head">
        <button
          type="button"
          className="mini-agent-rail-btn is-add"
          onClick={openCreate}
          title="Создать мини-агента"
          aria-label="Создать мини-агента"
        >
          <Plus size={12} strokeWidth={2} aria-hidden />
        </button>
      </div>

      <div className="mini-agent-rail-list">
        {agents.map((agent) => {
          const { run, latest, fresh, status } = statusFor(agent);
          return (
            <div
              key={agent.id}
              className="mini-agent-slot"
              onMouseEnter={(event) => openCard(agent, event.currentTarget)}
              onMouseLeave={scheduleClose}
            >
              <button
                type="button"
                className={`mini-agent-btn is-${status}${fresh ? " is-fresh" : ""}${hoveredId === agent.id ? " is-hovered" : ""}`}
                onClick={() => handleClick(agent)}
                onDoubleClick={() => handleDoubleClick(agent)}
                title={runLabel(agent, Boolean(run), latest?.startedAt || null)}
                aria-label={runLabel(agent, Boolean(run), latest?.startedAt || null)}
              >
                <MiniAgentGlyph id={agent.icon} size={15} />
                <span className="mini-agent-btn-dot" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>

      {hoveredAgent && hoveredStatus && (
        <div
          className={`mini-agent-card is-${side}`}
          style={{ top: hoverTop }}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div className="mini-agent-card-head">
            <span className="mini-agent-card-glyph">
              <MiniAgentGlyph id={hoveredAgent.icon} size={15} />
            </span>
            <span className="mini-agent-card-name">{hoveredAgent.name}</span>
            <span className={`mini-agent-card-status is-${hoveredStatus.status}`}>
              {hoveredStatus.status === "running"
                ? "работает"
                : hoveredStatus.status === "error"
                  ? "ошибка"
                  : hoveredStatus.status === "stopped"
                    ? "остановлен"
                    : hoveredStatus.status === "done"
                      ? "готов"
                      : "ждёт"}
            </span>
          </div>
          <div className="mini-agent-card-prompt-wrap">
            <span className="mini-agent-card-key">промпт</span>
            <p className="mini-agent-card-prompt">{hoveredAgent.prompt.trim() || "Задача не задана"}</p>
          </div>
          <div className={`mini-agent-card-scope${(hoveredAgent.scope || "").trim() ? " is-set" : ""}`}>
            <span className="mini-agent-card-scope-key">область</span>
            <span className="mini-agent-card-scope-value">
              {(hoveredAgent.scope || "").trim() || "весь проект"}
            </span>
          </div>
          <div className="mini-agent-card-meta">
            <span>
              {hoveredStatus.run
                ? hoveredStatus.run.statusText
                : hoveredStatus.latest
                  ? new Date(hoveredStatus.latest.startedAt).toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "ещё не запускался"}
            </span>
          </div>
          <div className="mini-agent-card-actions">
            {hoveredStatus.run ? (
              <button
                type="button"
                className="mini-agent-card-btn is-stop"
                onClick={() => stopMiniAgentRun(miniAgentRunKey(hoveredAgent.id, panelKey))}
                disabled={hoveredStatus.run.stopRequested === true}
              >
                <Square size={10} strokeWidth={2} aria-hidden />
                {hoveredStatus.run.stopRequested ? "Останавливаю…" : "Стоп"}
              </button>
            ) : (
              <button type="button" className="mini-agent-card-btn is-run" onClick={() => launch(hoveredAgent)}>
                <Play size={11} strokeWidth={2} aria-hidden /> Запустить
              </button>
            )}
            <button type="button" className="mini-agent-card-btn" onClick={() => setReportsAgent(hoveredAgent)}>
              <ScrollText size={11} strokeWidth={2} aria-hidden /> Отчёты
            </button>
            <button
              type="button"
              className="mini-agent-card-btn"
              onClick={() => setEditor({ agent: hoveredAgent })}
              title="Изменить агента"
              aria-label="Изменить агента"
            >
              <Pencil size={11} strokeWidth={2} aria-hidden />
            </button>
          </div>
          <div className="mini-agent-card-hint">
            {hoveredStatus.run ? "стоп прервёт только этот запуск" : "двойной клик по иконке — запуск"}
          </div>
        </div>
      )}

      {editor && (
        <MiniAgentEditorModal
          agent={editor.agent}
          side={side}
          providers={providers}
          models={models}
          defaultModelId={selectedModelId}
          onClose={() => setEditor(null)}
        />
      )}

      {reportsAgent && (
        <MiniAgentReportsModal
          agent={reportsAgent}
          reports={state.reports[reportsAgent.id] || []}
          onClose={() => setReportsAgent(null)}
        />
      )}
    </aside>
  );
};

export default MiniAgentRail;
