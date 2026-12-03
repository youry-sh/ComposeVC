import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";
import { consolePath } from "./compaction-banner";
import { shortPath, getDomain } from "./extract-grep-match-count";


function getToolSubtitle(step: AgentToolProgress): string {
  const input = (step.input || {}) as Record<string, unknown>;
  switch (step.name) {
    case "read_file":
    case "edit_file":
    case "create_file":
    case "list_dir":
    case "restore_backup":
      return consolePath(input.path as string | undefined) || shortPath(input.path as string | undefined);
    case "glob":
      return input.content ? `"${input.content}"` : input.pattern ? `"${input.pattern}"` : "";
    case "bash":
    case "wsl": {
      const command = typeof input.command === "string" ? input.command : "";
      const bg = step.result && typeof step.result === "object" ? (step.result as Record<string, unknown>) : null;
      if (bg && bg.background === true) {
        const pid = typeof bg.pid === "number" ? `pid ${bg.pid}` : "";
        return ["bg", pid, command].filter(Boolean).join(" · ");
      }
      return command;
    }
    case "bash_read": {
      const res = step.result && typeof step.result === "object" ? (step.result as Record<string, unknown>) : null;
      if (res) {
        const parts: string[] = [];
        if (typeof res.pid === "number") parts.push(`pid ${res.pid}`);
        if (typeof res.status === "string") parts.push(res.status);
        if (typeof res.exitCode === "number") parts.push(`exit ${res.exitCode}`);
        if (typeof res.totalBytes === "number" && res.totalBytes > 0) {
          parts.push(`${Math.max(1, Math.round(res.totalBytes / 1024))} KB`);
        }
        if (res.newOutput === false) parts.push("no new output");
        if (parts.length) return parts.join(" · ");
      }
      // History keeps the formatted __toolText string: its first line already
      // carries `id [status · pid N] · offset/total bytes`.
      if (typeof step.result === "string" && step.result.trim()) {
        const first = step.result.trim().split(/\r?\n/)[0];
        return first.length > 90 ? `${first.slice(0, 90)}…` : first;
      }
      return typeof input.id === "string" ? String(input.id) : "";
    }
    case "compact_history":
      return input.keep_recent ? `keep_recent ${input.keep_recent}` : "";
    case "todo": {
      const action = input.action as string | undefined;
      return action || "";
    }
    case "adr": {
      const action = input.action as string | undefined;
      const title = input.title as string | undefined;
      if (action && title) return `${action} ${title}`;
      return action || title || "";
    }
    case "web_search":
      return typeof input.query === "string" ? `"${input.query}"` : "";
    case "freeserp": {
      const q = typeof input.q === "string" ? input.q : typeof input.query === "string" ? input.query : "";
      const index = typeof input.index === "string" ? input.index : "web";
      if (input.action === "help" || input.action === "stats") return String(input.action);
      return [index, q ? `"${q}"` : ""].filter(Boolean).join(" · ");
    }
    case "demo_design": {
      const count = Array.isArray(input.variants) ? input.variants.length : 0;
      const title = typeof input.title === "string" ? input.title : "";
      return [title, count ? `${count} вариантов` : ""].filter(Boolean).join(" · ");
    }
    case "web_fetch":
      return typeof input.url === "string" ? input.url : "";
    case "http": {
      const method = typeof input.method === "string" && input.method ? input.method.toUpperCase() : "GET";
      const url = typeof input.url === "string" ? input.url : "";
      if (!url) return method;
      return `${method} ${url.length > 96 ? `${url.slice(0, 96)}…` : url}`;
    }
    case "ask_user": {
      const q = typeof input.question === "string" ? input.question.trim() : "";
      return q ? (q.length > 48 ? `${q.slice(0, 48)}…` : q) : "";
    }
    case "ask_otp": {
      const action = typeof input.action === "string" ? input.action : "wait";
      if (action.startsWith("generate")) {
        const c = typeof input.country === "string" ? input.country : "";
        return c ? `generate ${c}` : "generate";
      }
      const kind = typeof input.kind === "string" ? input.kind : "otp";
      const dest =
        (typeof input.destination === "string" && input.destination) ||
        (typeof input.email === "string" && input.email) ||
        (typeof input.phone === "string" && input.phone) ||
        "";
      const site =
        (typeof input.site === "string" && input.site) ||
        (typeof input.service === "string" && input.service) ||
        "";
      const head = site ? `${kind} ${site}` : kind;
      if (dest) {
        const d = dest.length > 28 ? `${dest.slice(0, 28)}…` : dest;
        return `${head} ${d}`;
      }
      return head || "";
    }
    case "spawn_subagent": {
      const desc =
        (typeof step.description === "string" && step.description) ||
        (typeof input.description === "string" ? input.description : "") ||
        "";
      const mode =
        (typeof step.mode === "string" && step.mode) ||
        (typeof input.mode === "string" ? input.mode : "explore");
      const head = desc ? (desc.length > 40 ? `${desc.slice(0, 40)}…` : desc) : "";
      return head ? `${mode} ${head}` : mode;
    }
    case "spawn_subagent_batch": {
      const count =
        input.count != null
          ? Number(input.count)
          : Array.isArray(input.tasks)
            ? input.tasks.length
            : step.total || 0;
      const wave =
        step.concurrency ||
        (typeof input.concurrency === "number" ? input.concurrency : 5);
      const mode =
        (typeof step.mode === "string" && step.mode) ||
        (typeof input.mode === "string" ? input.mode : "worker");
      return count ? `${count} units x${wave} ${mode}` : `batch x${wave} ${mode}`;
    }
    default: {
      const action = typeof input.action === "string" ? input.action : "";
      const pathish =
        typeof input.path === "string"
          ? consolePath(input.path)
          : typeof input.query === "string"
            ? input.query
            : typeof input.command === "string"
              ? input.command
              : typeof input.name === "string"
                ? input.name
                : "";
      if (action && pathish) return `${action} ${pathish}`;
      if (action) return action;
      if (pathish) return pathish.length > 48 ? `${pathish.slice(0, 48)}…` : pathish;
      return "";
    }
  }
}
function fileBaseName(p?: unknown): string {
  if (typeof p !== "string" || !p.trim()) return "";
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || p.trim();
}

function trimShort(value: string, max = 56): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Human-readable action phrase shown on a single minimal tool row.
 * Prefers the live AI-supplied `status_label` (or description) when present,
 * and falls back to an instant natural phrase derived from the tool + input.
 */
function getToolHumanTitle(step: AgentToolProgress): string {
  const input = (step.input || {}) as Record<string, unknown>;
  const aiLabel =
    (typeof input.status_label === "string" && input.status_label.trim()) ||
    (typeof input.ui_label === "string" && input.ui_label.trim()) ||
    (typeof step.description === "string" && step.description.trim()) ||
    (step.name !== "edit_file" &&
    step.name !== "create_file" &&
    typeof input.description === "string" &&
    input.description.trim().length > 0 &&
    input.description.trim().length <= 96
      ? input.description.trim()
      : "");
  if (aiLabel) return trimShort(aiLabel, 84);

  const file = fileBaseName(input.path);
  const subtitle = getToolSubtitle(step);

  switch (step.name) {
    case "read_file":
      return file ? `Читаю ${file}` : "Читаю файл";
    case "edit_file":
      return file ? `Правлю ${file}` : "Вношу правки в файл";
    case "create_file":
      return file ? `Создаю ${file}` : "Создаю файл";
    case "list_dir":
      return file ? `Смотрю папку ${file}` : "Смотрю содержимое папки";
    case "restore_backup":
      return file ? `Восстанавливаю ${file}` : "Восстанавливаю резервную копию";
    case "grep": {
      const q = typeof input.pattern === "string" ? input.pattern : typeof input.query === "string" ? input.query : "";
      return q ? `Ищу «${trimShort(q, 36)}» в коде` : "Ищу по коду";
    }
    case "glob": {
      const p = typeof input.pattern === "string" ? input.pattern : typeof input.content === "string" ? input.content : "";
      return p ? `Ищу файлы ${trimShort(p, 38)}` : "Ищу файлы в проекте";
    }
    case "bash":
    case "wsl": {
      const cmd = typeof input.command === "string" ? input.command.trim() : "";
      if (!cmd) return "Выполняю команду";
      if (/npm run build|vite build|tsc\b/i.test(cmd)) return "Проверяю типы и сборку проекта";
      if (/npm test|vitest|jest|pytest/i.test(cmd)) return "Запускаю тесты";
      if (/git status|git diff|git log/i.test(cmd)) return "Проверяю состояние Git";
      return `Выполняю ${trimShort(cmd, 46)}`;
    }
    case "bash_read":
      return "Читаю вывод фоновой команды";
    case "web_search":
    case "freeserp": {
      const q = typeof input.query === "string" ? input.query : typeof input.q === "string" ? input.q : "";
      return q ? `Ищу в сети «${trimShort(q, 42)}»` : "Ищу информацию в сети";
    }
    case "web_fetch": {
      const domain = typeof input.url === "string" ? getDomain(input.url) : "";
      return domain ? `Открываю ${domain}` : "Загружаю веб-страницу";
    }
    case "http":
      return subtitle ? `Запрос ${trimShort(subtitle, 46)}` : "Выполняю HTTP-запрос";
    case "vision":
    case "vision_godot":
      return file ? `Смотрю ${file}` : "Анализирую изображение";
    case "todo":
      return "Обновляю список задач";
    case "compact_history":
      return "Сжимаю историю диалога";
    case "ask_user":
      return "Уточняю детали у пользователя";
    case "ask_otp":
      return "Ожидаю код подтверждения";
    case "spawn_subagent":
      return subtitle ? `Запускаю субагента · ${trimShort(subtitle, 44)}` : "Запускаю субагента";
    case "spawn_subagent_batch":
      return subtitle ? `Параллельная работа · ${trimShort(subtitle, 44)}` : "Запускаю группу субагентов";
    case "wait_subagents":
      return "Жду завершения субагентов";
    case "demo_design":
      return "Готовлю варианты дизайна";
    case "generate_image":
      return "Генерирую изображение";
    default: {
      const cleanName = (step.name || "tool").replace(/^mcp__[^_]+__/, "").replace(/[_-]+/g, " ");
      return subtitle ? `${cleanName} · ${trimShort(subtitle, 44)}` : cleanName;
    }
  }
}

export { getToolSubtitle, getToolHumanTitle };
