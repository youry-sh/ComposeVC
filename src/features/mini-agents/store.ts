import { useSyncExternalStore } from "react";

export type MiniAgentSide = "left" | "right";

export type MiniAgent = {
  id: string;
  side: MiniAgentSide;
  name: string;
  icon: string;
  prompt: string;
  scope: string;
  modelId: string | null;
  /**
   * Чаты, в которых агент виден. Пусто — во всех (так жили старые агенты).
   * Ключи — panelKey конкретной колонки чата.
   */
  panels: string[];
  createdAt: number;
  updatedAt: number;
};

export type MiniAgentToolEntry = {
  name: string;
  ok?: boolean;
  path?: string;
  toolCallId?: string;
};

export type MiniAgentReport = {
  id: string;
  agentId: string;
  panelKey?: string;
  agentName: string;
  icon: string;
  status: "done" | "error" | "stopped";
  startedAt: number;
  finishedAt: number;
  text: string;
  contextBrief: string;
  scope?: string;
  modelId: string | null;
  cwd: string | null;
  tools: MiniAgentToolEntry[];
  promptTokens?: number;
  completionTokens?: number;
};

export type MiniAgentRun = {
  agentId: string;
  panelKey: string;
  runId: string;
  sessionId: string | null;
  startedAt: number;
  phase: "context" | "running";
  statusText: string;
  stopRequested?: boolean;
};

export type MiniAgentsState = {
  agents: MiniAgent[];
  reports: Record<string, MiniAgentReport[]>;
  runs: Record<string, MiniAgentRun>;
  collapsed: boolean;
};

const STORAGE_KEY = "composevc-mini-agents-v1";
const MAX_REPORTS_PER_AGENT = 20;
const MAX_REPORT_TEXT = 12000;
const MAX_BRIEF_TEXT = 5000;
const MAX_PROMPT_TEXT = 72000;
const MAX_SCOPE_TEXT = 4000;

function emptyState(): MiniAgentsState {
  return { agents: [], reports: {}, runs: {}, collapsed: false };
}

function safeText(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function sanitizeAgent(raw: unknown): MiniAgent | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<MiniAgent>;
  const id = typeof item.id === "string" && item.id ? item.id : "";
  const name = safeText(item.name, 48).trim();
  if (!id || !name) return null;
  const panels = Array.isArray(item.panels)
    ? item.panels.filter((key): key is string => typeof key === "string" && Boolean(key)).slice(0, 24)
    : [];
  return {
    id,
    side: item.side === "right" ? "right" : "left",
    name,
    icon: typeof item.icon === "string" && item.icon ? item.icon : "Bot",
    prompt: safeText(item.prompt, MAX_PROMPT_TEXT),
    scope: safeText(item.scope, MAX_SCOPE_TEXT),
    modelId: typeof item.modelId === "string" && item.modelId ? item.modelId : null,
    panels,
    createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
    updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
  };
}

function sanitizeReport(raw: unknown): MiniAgentReport | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<MiniAgentReport>;
  if (typeof item.id !== "string" || typeof item.agentId !== "string") return null;
  const status = item.status === "error" || item.status === "stopped" ? item.status : "done";
  const tools = Array.isArray(item.tools)
    ? item.tools
        .filter((entry): entry is MiniAgentToolEntry => Boolean(entry && typeof entry === "object" && typeof (entry as MiniAgentToolEntry).name === "string"))
        .slice(0, 200)
        .map((entry) => ({
          name: entry.name,
          ok: typeof entry.ok === "boolean" ? entry.ok : undefined,
          path: typeof entry.path === "string" ? entry.path : undefined,
          toolCallId: typeof entry.toolCallId === "string" ? entry.toolCallId : undefined,
        }))
    : [];
  return {
    id: item.id,
    agentId: item.agentId,
    panelKey: typeof item.panelKey === "string" && item.panelKey ? item.panelKey : undefined,
    agentName: safeText(item.agentName, 48),
    icon: typeof item.icon === "string" && item.icon ? item.icon : "Bot",
    status,
    startedAt: typeof item.startedAt === "number" ? item.startedAt : Date.now(),
    finishedAt: typeof item.finishedAt === "number" ? item.finishedAt : Date.now(),
    text: safeText(item.text, MAX_REPORT_TEXT),
    contextBrief: safeText(item.contextBrief, MAX_BRIEF_TEXT),
    scope: safeText(item.scope, MAX_SCOPE_TEXT),
    modelId: typeof item.modelId === "string" && item.modelId ? item.modelId : null,
    cwd: typeof item.cwd === "string" && item.cwd ? item.cwd : null,
    tools,
    promptTokens: typeof item.promptTokens === "number" ? item.promptTokens : undefined,
    completionTokens: typeof item.completionTokens === "number" ? item.completionTokens : undefined,
  };
}

function loadState(): MiniAgentsState {
  if (typeof window === "undefined") return emptyState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<MiniAgentsState>;
    const agents = Array.isArray(parsed.agents)
      ? parsed.agents.map(sanitizeAgent).filter((agent): agent is MiniAgent => Boolean(agent))
      : [];
    const known = new Set(agents.map((agent) => agent.id));
    const reports: Record<string, MiniAgentReport[]> = {};
    if (parsed.reports && typeof parsed.reports === "object") {
      for (const [agentId, list] of Object.entries(parsed.reports)) {
        if (!known.has(agentId) || !Array.isArray(list)) continue;
        reports[agentId] = list
          .map(sanitizeReport)
          .filter((report): report is MiniAgentReport => Boolean(report))
          .slice(0, MAX_REPORTS_PER_AGENT);
      }
    }
    return {
      agents,
      reports,
      runs: {},
      collapsed: parsed.collapsed === true,
    };
  } catch {
    return emptyState();
  }
}

let state: MiniAgentsState = loadState();
const listeners = new Set<() => void>();

function saveState(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    return;
  }
}

function commit(next: MiniAgentsState, persist = true): void {
  state = next;
  if (persist) saveState();
  for (const listener of listeners) listener();
}

export function subscribeMiniAgents(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMiniAgentsState(): MiniAgentsState {
  return state;
}

export function useMiniAgentsState(): MiniAgentsState {
  return useSyncExternalStore(subscribeMiniAgents, getMiniAgentsState, getMiniAgentsState);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    const next = loadState();
    state = { ...next, runs: state.runs };
    for (const listener of listeners) listener();
  });
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createMiniAgent(input: {
  side: MiniAgentSide;
  name: string;
  icon: string;
  prompt: string;
  scope?: string;
  modelId?: string | null;
  /** Чаты, где агент виден. Пусто — во всех. */
  panels?: string[];
}): MiniAgent {
  const now = Date.now();
  const agent: MiniAgent = {
    id: newId("mini"),
    side: input.side,
    name: safeText(input.name, 48).trim() || "Мини-агент",
    icon: input.icon || "Bot",
    prompt: safeText(input.prompt, MAX_PROMPT_TEXT),
    scope: safeText(input.scope, MAX_SCOPE_TEXT),
    modelId: input.modelId || null,
    panels: (input.panels || []).filter((key) => Boolean(key)).slice(0, 24),
    createdAt: now,
    updatedAt: now,
  };
  commit({ ...state, agents: [...state.agents, agent] });
  return agent;
}

export function updateMiniAgent(
  id: string,
  patch: Partial<Pick<MiniAgent, "side" | "name" | "icon" | "prompt" | "scope" | "modelId" | "panels">>
): void {
  const agents = state.agents.map((agent) =>
    agent.id === id
      ? {
          ...agent,
          ...patch,
          name: patch.name != null ? safeText(patch.name, 48).trim() || agent.name : agent.name,
          prompt: patch.prompt != null ? safeText(patch.prompt, MAX_PROMPT_TEXT) : agent.prompt,
          scope: patch.scope != null ? safeText(patch.scope, MAX_SCOPE_TEXT) : agent.scope,
          modelId: patch.modelId !== undefined ? patch.modelId : agent.modelId,
          panels:
            patch.panels !== undefined
              ? patch.panels.filter((key) => Boolean(key)).slice(0, 24)
              : agent.panels,
          updatedAt: Date.now(),
        }
      : agent
  );
  commit({ ...state, agents });
}

export function deleteMiniAgent(id: string): void {
  const reports = { ...state.reports };
  delete reports[id];
  const runs = { ...state.runs };
  for (const key of Object.keys(runs)) {
    if (key.startsWith(`${id}::`)) delete runs[key];
  }
  commit({ ...state, agents: state.agents.filter((agent) => agent.id !== id), reports, runs });
}

export function addMiniAgentReport(report: MiniAgentReport): void {
  if (!state.agents.some((agent) => agent.id === report.agentId)) return;
  const existing = state.reports[report.agentId] || [];
  const nextList = [report, ...existing]
    .slice(0, MAX_REPORTS_PER_AGENT)
    .map((entry) => ({
      ...entry,
      text: safeText(entry.text, MAX_REPORT_TEXT),
      contextBrief: safeText(entry.contextBrief, MAX_BRIEF_TEXT),
      scope: safeText(entry.scope, MAX_SCOPE_TEXT),
    }));
  commit({ ...state, reports: { ...state.reports, [report.agentId]: nextList } });
}

export function miniAgentRunKey(agentId: string, panelKey: string): string {
  return `${agentId}::${panelKey}`;
}

export function beginMiniAgentRun(agent: MiniAgent, panelKey: string): { runId: string; sessionId: string } {
  const runId = newId("run");
  const sessionId = `mini-${runId}`;
  const key = miniAgentRunKey(agent.id, panelKey);
  commit(
    {
      ...state,
      runs: {
        ...state.runs,
        [key]: {
          agentId: agent.id,
          panelKey,
          runId,
          sessionId,
          startedAt: Date.now(),
          phase: "context",
          statusText: "Сократ собирает контекст",
        },
      },
    },
    false
  );
  return { runId, sessionId };
}

export function setMiniAgentRunSession(key: string, sessionId: string): void {
  const run = state.runs[key];
  if (!run || run.sessionId === sessionId) return;
  commit({ ...state, runs: { ...state.runs, [key]: { ...run, sessionId } } }, false);
}

export function setMiniAgentRunPhase(key: string, phase: MiniAgentRun["phase"], statusText: string): void {
  const run = state.runs[key];
  if (!run) return;
  commit({ ...state, runs: { ...state.runs, [key]: { ...run, phase, statusText } } }, false);
}

export function stopMiniAgentRun(key: string): void {
  const run = state.runs[key];
  if (!run || run.stopRequested) return;
  commit(
    {
      ...state,
      runs: {
        ...state.runs,
        [key]: { ...run, stopRequested: true, statusText: "Останавливаю…" },
      },
    },
    false
  );
  if (run.sessionId) {
    void window.lopster?.stopGeneration?.(run.sessionId)?.catch(() => undefined);
  }
}

export function endMiniAgentRun(key: string): void {
  if (!state.runs[key]) return;
  const runs = { ...state.runs };
  delete runs[key];
  commit({ ...state, runs }, false);
}

export function setMiniAgentRailsCollapsed(collapsed: boolean): void {
  commit({ ...state, collapsed });
}

export function toggleMiniAgentRails(): void {
  setMiniAgentRailsCollapsed(!state.collapsed);
}
