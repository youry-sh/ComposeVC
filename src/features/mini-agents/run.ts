import type { AgentToolProgress, ChatMessage, ReasoningEffort } from "../../types";
import {
  addMiniAgentReport,
  beginMiniAgentRun,
  endMiniAgentRun,
  getMiniAgentsState,
  miniAgentRunKey,
  setMiniAgentRunPhase,
  setMiniAgentRunSession,
  type MiniAgent,
  type MiniAgentReport,
  type MiniAgentToolEntry,
} from "./store";
import {
  buildAgentSystemPrompt,
  buildAgentUserMessage,
  buildChatTranscript,
  buildSocratesSystemPrompt,
  buildSocratesUserMessage,
  type MiniAgentPeer,
} from "./prompt";

/** Кто ещё работает в проекте прямо сейчас — для инструкций о параллельной работе. */
function collectParallelPeers(
  agent: MiniAgent,
  panelKey: string
): { peers: MiniAgentPeer[]; sameAgentElsewhere: boolean } {
  const state = getMiniAgentsState();
  const ownKey = miniAgentRunKey(agent.id, panelKey);
  const seen = new Set<string>();
  const peers: MiniAgentPeer[] = [];
  let sameAgentElsewhere = false;
  for (const [key, run] of Object.entries(state.runs)) {
    if (key === ownKey || !run) continue;
    if (run.agentId === agent.id) {
      sameAgentElsewhere = true;
      continue;
    }
    const owner = state.agents.find((entry) => entry.id === run.agentId);
    if (!owner || seen.has(owner.id)) continue;
    seen.add(owner.id);
    peers.push({ name: owner.name, scope: owner.scope || "" });
  }
  return { peers, sameAgentElsewhere };
}

export type MiniAgentRunContext = {
  panelKey: string;
  rootPath: string | null;
  projectName: string | null;
  panelId: string | null;
  modelId: string | null;
  reasoningEffort: ReasoningEffort;
  messages: ChatMessage[];
};

function pathFromInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const record = input as Record<string, unknown>;
  for (const key of ["path", "file_path", "filePath", "target"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "Неизвестная ошибка запуска мини-агента.";
}

function fallbackBrief(transcript: string): string {
  const trimmed = transcript.trim();
  if (!trimmed) return "Контекст чата пуст.";
  return trimmed.length > 16000 ? `…${trimmed.slice(-16000)}` : trimmed;
}

async function toolNamesFor(rootPath: string | null): Promise<string[]> {
  try {
    const catalog = await window.lopster?.listToolCatalog?.(rootPath);
    return Array.isArray(catalog) ? catalog.map((entry) => entry.name).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function pushFailure(input: {
  agent: MiniAgent;
  panelKey: string;
  startedAt: number;
  text: string;
  modelId: string | null;
  cwd: string | null;
  brief?: string;
  scope?: string;
  tools?: MiniAgentToolEntry[];
}): void {
  addMiniAgentReport({
    id: `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    agentId: input.agent.id,
    panelKey: input.panelKey,
    agentName: input.agent.name,
    icon: input.agent.icon,
    status: "error",
    startedAt: input.startedAt,
    finishedAt: Date.now(),
    text: input.text,
    contextBrief: input.brief || "",
    scope: input.scope || input.agent.scope || "",
    modelId: input.modelId,
    cwd: input.cwd,
    tools: input.tools || [],
  });
}

function pushStopped(input: {
  agent: MiniAgent;
  panelKey: string;
  startedAt: number;
  modelId: string | null;
  cwd: string | null;
  brief?: string;
  scope?: string;
  tools?: MiniAgentToolEntry[];
}): void {
  addMiniAgentReport({
    id: `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    agentId: input.agent.id,
    panelKey: input.panelKey,
    agentName: input.agent.name,
    icon: input.agent.icon,
    status: "stopped",
    startedAt: input.startedAt,
    finishedAt: Date.now(),
    text: "## Остановлено\n\nЗапуск прерван пользователем.",
    contextBrief: input.brief || "",
    scope: input.scope || input.agent.scope || "",
    modelId: input.modelId,
    cwd: input.cwd,
    tools: input.tools || [],
  });
}

export async function runMiniAgent(agent: MiniAgent, ctx: MiniAgentRunContext): Promise<void> {
  const runKey = miniAgentRunKey(agent.id, ctx.panelKey);
  if (getMiniAgentsState().runs[runKey]) return;

  const modelId = agent.modelId || ctx.modelId;
  const cwd = ctx.rootPath;
  const startedAt = Date.now();
  const scope = (agent.scope || "").trim();

  if (!cwd) {
    pushFailure({
      agent,
      panelKey: ctx.panelKey,
      startedAt,
      text: "## Не выбрана рабочая директория\n\nОткрой папку в этом чате и запусти агента снова.",
      modelId: modelId || null,
      cwd: null,
    });
    return;
  }

  if (!modelId) {
    pushFailure({
      agent,
      panelKey: ctx.panelKey,
      startedAt,
      text: "## Не выбрана модель\n\nУкажи модель в настройках мини-агента или выбери модель в чате.",
      modelId: null,
      cwd,
    });
    return;
  }

  if (!window.lopster?.runMiniAgent) {
    pushFailure({
      agent,
      panelKey: ctx.panelKey,
      startedAt,
      text: "## Мост ComposeVC недоступен\n\nЗапуск мини-агента работает только в desktop-приложении ComposeVC.",
      modelId,
      cwd,
    });
    return;
  }

  const { runId, sessionId } = beginMiniAgentRun(agent, ctx.panelKey);
  const isStopRequested = () => Boolean(getMiniAgentsState().runs[runKey]?.stopRequested);
  const tools = new Map<string, MiniAgentToolEntry>();
  const unsubscribe = window.lopster?.onAgentProgress?.((progress: AgentToolProgress) => {
    if (progress.agentId !== `miniagent:${runId}`) return;
    if (progress.type !== "tool_start" && progress.type !== "tool_end") return;
    const key = progress.toolCallId || `${progress.name || "tool"}-${tools.size}`;
    const previous = tools.get(key);
    const path = pathFromInput(progress.input) || previous?.path || "";
    tools.set(key, {
      name: progress.name || previous?.name || "tool",
      ok: progress.type === "tool_end" ? progress.ok !== false : previous?.ok,
      path: path || undefined,
      toolCallId: progress.toolCallId,
    });
  });

  let brief = "";
  try {
    const transcript = buildChatTranscript(ctx.messages);
    if (transcript.trim()) {
      setMiniAgentRunPhase(runKey, "context", "Сократ сжимает контекст");
      const excluded = await toolNamesFor(cwd);
      if (isStopRequested()) {
        pushStopped({ agent, panelKey: ctx.panelKey, startedAt, modelId, cwd, tools: [...tools.values()] });
        return;
      }
      const contextSessionId = `${sessionId}-context`;
      setMiniAgentRunSession(runKey, contextSessionId);
      try {
        const summary = await window.lopster?.runMiniAgent?.({
          runId: `${runId}-socrates`,
          sessionId: contextSessionId,
          modelId,
          messages: [{ role: "user", content: buildSocratesUserMessage(transcript, scope) }],
          rootPath: cwd,
          projectName: ctx.projectName,
          panelId: ctx.panelId,
          systemPromptAppend: buildSocratesSystemPrompt(),
          reasoningEffort: "low",
          ...(excluded.length ? { excludeToolNames: excluded } : {}),
        });
        brief = (summary?.text || "").trim();
      } catch {
        brief = "";
      }
      if (isStopRequested()) {
        pushStopped({ agent, panelKey: ctx.panelKey, startedAt, modelId, cwd, brief, tools: [...tools.values()] });
        return;
      }
      if (!brief) brief = fallbackBrief(transcript);
    }

    setMiniAgentRunPhase(
      runKey,
      "running",
      scope
        ? `Работает · ${scope.length > 40 ? `${scope.slice(0, 40)}…` : scope}`
        : "Работает · весь проект"
    );
    setMiniAgentRunSession(runKey, sessionId);
    const { peers, sameAgentElsewhere } = collectParallelPeers(agent, ctx.panelKey);
    const response = await window.lopster?.runMiniAgent?.({
      runId,
      sessionId,
      modelId,
      messages: [
        {
          role: "user",
          content: buildAgentUserMessage({
            brief,
            task: agent.prompt.trim(),
            scope,
            cwd,
          }),
        },
      ],
      rootPath: cwd,
      projectName: ctx.projectName,
      panelId: ctx.panelId,
      systemPromptAppend: buildAgentSystemPrompt(agent, cwd, peers, sameAgentElsewhere),
      reasoningEffort: ctx.reasoningEffort,
      excludeToolNames: ["ask_user", "ask_otp"],
    });

    const rawText = (response?.text || "").trim();
    const stopped = Boolean(response?.stopped) || isStopRequested();
    const failed = !stopped && /^Request failed after multiple retries/i.test(rawText);
    const status: MiniAgentReport["status"] = stopped ? "stopped" : failed ? "error" : "done";
    const text = rawText || (stopped ? "Остановлено." : "Агент завершил работу без текстового отчёта.");

    addMiniAgentReport({
      id: `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      agentId: agent.id,
      panelKey: ctx.panelKey,
      agentName: agent.name,
      icon: agent.icon,
      status,
      startedAt,
      finishedAt: Date.now(),
      text,
      contextBrief: brief,
      scope,
      modelId,
      cwd,
      tools: [...tools.values()],
      promptTokens: response?.usage?.promptTokens,
      completionTokens: response?.usage?.completionTokens,
    });
  } catch (error) {
    pushFailure({
      agent,
      panelKey: ctx.panelKey,
      startedAt,
      text: `## Ошибка запуска\n\n${messageOf(error)}`,
      modelId,
      cwd,
      brief,
      scope,
      tools: [...tools.values()],
    });
  } finally {
    unsubscribe?.();
    endMiniAgentRun(runKey);
  }
}
