/**
 * Pure view logic for the auto-updater: what the Hub badge, its popover and
 * the update toast show for a given main-process status. No React, no window —
 * covered by tests/updater/update-model.test.cjs.
 */

export type UpdateTone = "quiet" | "checking" | "available" | "busy" | "ready" | "error" | "manual";

export type UpdateAction = "check" | "update" | "install" | "open" | "none";

export interface UpdateView {
  tone: UpdateTone;
  /** Short text next to the badge icon; empty = icon only. */
  badge: string;
  /** Tooltip / popover headline. */
  headline: string;
  /** One-sentence explanation under the headline. */
  detail: string;
  primary: { action: UpdateAction; label: string; disabled: boolean };
  /** 0–100 while downloading, otherwise null. */
  progress: number | null;
  /** True when a new version waits for the user (badge dot, toast). */
  attention: boolean;
}

export const DISMISS_KEY = "cvc-update-dismissed";

const clampPct = (value: unknown) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

/** Numeric semver compare: 1 if a > b, -1 if a < b, 0 if equal. Pre-release tags rank below the release. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (v: string | null | undefined) => {
    const [core, pre = ""] = String(v || "0").replace(/^v/i, "").split("-", 2);
    const nums = core.split(".").map((part) => Number.parseInt(part, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.nums[i] !== right.nums[i]) return left.nums[i] > right.nums[i] ? 1 : -1;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre > right.pre ? 1 : -1;
}

export function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes) || 0;
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))} КБ`;
  const mb = n / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} МБ`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  const n = Number(bytesPerSecond) || 0;
  return n > 0 ? `${formatBytes(n)}/с` : "";
}

export function updateView(state: ComposeVCUpdateStatus | null | undefined): UpdateView {
  const status = state?.status || "idle";
  const version = state?.version || "";
  const current = state?.currentVersion || "";
  const manual = state?.installMode === "manual";
  const pct = clampPct(state?.percent);

  switch (status) {
    case "available":
      return {
        tone: manual ? "manual" : "available",
        badge: "обновить",
        headline: `Доступна версия ${version}`,
        detail: manual
          ? state?.manualReason || "Скачайте новую версию со страницы релизов."
          : "Скачается, установится и ComposeVC перезапустится сам.",
        primary: manual
          ? { action: "open", label: "Скачать с GitHub", disabled: false }
          : { action: "update", label: "Обновить", disabled: false },
        progress: null,
        attention: true,
      };
    case "downloading":
      return {
        tone: "busy",
        badge: `${pct}%`,
        headline: `Загрузка ${version}`.trim(),
        detail: `${formatBytes(state?.transferred)} из ${formatBytes(state?.total)}`,
        primary: { action: "none", label: "Загрузка…", disabled: true },
        progress: pct,
        attention: true,
      };
    case "downloaded":
      return {
        tone: "ready",
        badge: "перезапуск",
        headline: `Версия ${version} готова`,
        detail: "ComposeVC закроется, установит обновление и откроется снова.",
        primary: { action: "install", label: "Перезапустить и обновить", disabled: false },
        progress: 100,
        attention: true,
      };
    case "installing":
      return {
        tone: "ready",
        badge: "установка",
        headline: `Устанавливаем ${version}`.trim(),
        detail: "Приложение перезапустится через пару секунд.",
        primary: { action: "none", label: "Перезапуск…", disabled: true },
        progress: 100,
        attention: true,
      };
    case "checking":
      return {
        tone: "checking",
        badge: "",
        headline: "Проверяем обновления",
        detail: "Смотрим последний релиз на GitHub.",
        primary: { action: "none", label: "Проверяем…", disabled: true },
        progress: null,
        attention: false,
      };
    case "error":
      return {
        tone: "error",
        badge: "",
        headline: "Не удалось обновиться",
        detail: state?.error || "Попробуйте ещё раз чуть позже.",
        primary: { action: "check", label: "Повторить", disabled: false },
        progress: null,
        attention: false,
      };
    case "dev":
      return {
        tone: "quiet",
        badge: "dev",
        headline: "Режим разработки",
        detail: "Автообновление работает в установленной версии (exe / AppImage).",
        primary: { action: "none", label: "Недоступно в dev", disabled: true },
        progress: null,
        attention: false,
      };
    case "up-to-date":
      return {
        tone: "quiet",
        badge: current ? `v${current}` : "",
        headline: "Последняя версия",
        detail: current ? `Установлена v${current}.` : "Установлена последняя версия.",
        primary: { action: "check", label: "Проверить ещё раз", disabled: false },
        progress: null,
        attention: false,
      };
    default:
      return {
        tone: "quiet",
        badge: current ? `v${current}` : "",
        headline: "Обновления ComposeVC",
        detail: "Новые версии приходят с GitHub автоматически.",
        primary: { action: "check", label: "Проверить обновления", disabled: false },
        progress: null,
        attention: false,
      };
  }
}

/**
 * Toast rule: a new version the user has not waved off, or an update already in
 * motion (so progress stays visible wherever the user is).
 */
export function shouldShowToast(state: ComposeVCUpdateStatus | null | undefined, dismissedVersion: string | null): boolean {
  if (!state) return false;
  if (state.status === "downloading" || state.status === "downloaded" || state.status === "installing") return true;
  if (state.status !== "available" || !state.version) return false;
  return !dismissedVersion || compareVersions(state.version, dismissedVersion) > 0;
}
