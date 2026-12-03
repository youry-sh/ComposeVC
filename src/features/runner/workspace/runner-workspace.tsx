import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Satellite,
  Play,
  Send,
  Square,
  Pencil,
  Trash2,
  RefreshCw,
  Plus,
  Power,
  PowerOff,
  FileText,
  X,
  Loader2,
  Clock,
  AlertTriangle,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  CheckCircle2,
  Timer,
  MoreHorizontal,
  RotateCcw,
} from "lucide-react";
import type {
  ProviderConfig,
  RunnerJob,
  RunnerProgressPayload,
  RunnerReport,
  RunnerReportSummary,
} from "../../../types";
import {
  countErrors,
  countQueued,
  countRunsToday,
  countRunning,
  formatAgo,
  formatDuration,
  formatWhen,
  shortPath,
  statusClass,
  statusLabel,
  triggerLabel,
} from "../lib/runnerFormat";
import {
  isStale,
  isTerminal,
  normalizeReportStatus,
  staleReasonLabel,
  type StatusNormalizeContext,
} from "../lib/runnerStatus";
import { runnerActions } from "../lib/runnerActions";
import { RunnerEditorModal } from "../RunnerEditorModal";
import { RunnerDeleteDialog } from "../RunnerDeleteDialog";
import { ReportView } from "../ReportView";
import { RunnerInlineError, RunnerLoadError } from "../RunnerErrors";
import type { ActionOutcome, ConfirmState, CreateInput, EditForm, EditorState, TrashRow } from "../runnerTypes";
import { clampRetries, nameFromPrompt, numberOrNull, plural, statusChipClass } from "../runnerViewHelpers";
import { buildReportFile, downloadTextFile, reportFileName, reportTextTotal, sanitizeReportText } from "../reportHelpers";
import { reasonOf, STEP_RING, PROGRESS_LIMIT, LAUNCH_FALLBACK_MS, isConflictError, DELETE_TOAST_MS, HIDE_TOAST_MS, STALE_MS, STUCK_MS, clock } from "./props";
import { toTrashRow, isNotFoundError, fetchRunnerReport } from "./trash-list-reply";
import type { Props, LoadError, ToastState, ProgressEntry, ReportOwner, ToastAction, LooseBridge } from "./props";
import type { TrashListReply } from "./trash-list-reply";


const RunnerWorkspace: React.FC<Props> = ({
  providerConfig,
  rootPath,
  projectName,
  onSendToRunner,
}) => {
  const [runners, setRunners] = useState<RunnerJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<LoadError | null>(null);
  const [tab, setTab] = useState<"runners" | "reports">("runners");
  const [selectedRunnerId, setSelectedRunnerId] = useState<string | null>(null);
  const [reports, setReports] = useState<RunnerReportSummary[]>([]);
  const [reportsError, setReportsError] = useState<LoadError | null>(null);
  const [selectedReport, setSelectedReport] = useState<RunnerReport | null>(null);
  const [editor, setEditor] = useState<EditorState>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [progress, setProgress] = useState<Map<string, ProgressEntry>>(() => new Map());
  const [launching, setLaunching] = useState<Set<string>>(() => new Set());
  const [runErrors, setRunErrors] = useState<Record<string, string>>({});
  const [inflight, setInflight] = useState<Set<string>>(() => new Set());
  const [trash, setTrash] = useState<TrashRow[]>([]);
  const [trashError, setTrashError] = useState<LoadError | null>(null);
  const [trashOpen, setTrashOpen] = useState(true);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [menu, setMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Каталоги `reports/<id>/` — источник строки «N отчётов без задачи» (M9/7.3). */
  const [reportOwners, setReportOwners] = useState<ReportOwner[]>([]);
  /** Посчитанные по индексу числа отчётов, когда `runner.reportCount` нет (M7/п.6). */
  const [reportCounts, setReportCounts] = useState<Record<string, number>>({});
  /** Ошибка открытия отчёта (M6: причина + повтор вместо пустой панели). */
  const [reportError, setReportError] = useState<LoadError | null>(null);
  /** Полный текст отчёта: появляется только после отдельного запроса (M10/A6). */
  const [textFull, setTextFull] = useState<string | null>(null);
  const [textTotal, setTextTotal] = useState<number | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [savingTxt, setSavingTxt] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const runnersRef = useRef<RunnerJob[]>([]);
  /** Открытый отчёт без переподписки на `runner:report-changed`. */
  const selectedReportRef = useRef<RunnerReport | null>(null);
  const inflightRef = useRef<Set<string>>(new Set());
  const launchTimers = useRef<Map<string, number>>(new Map());
  const refreshTimer = useRef<number | null>(null);
  const toastSeq = useRef(0);
  /**
   * M4/7.6: watermark `seq` по раннеру, живёт ОТДЕЛЬНО от `progress`.
   * Терминальное событие удаляет запись прогресса (строка гаснет), но watermark
   * остаётся — иначе запоздавшее событие с меньшим `seq` проходит guard и снова
   * показывает «Работает». Чистится только при удалении раннера или когда его
   * больше нет в перечитанном списке (`loadRunners`).
   */
  const progressSeqRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    runnersRef.current = runners;
  }, [runners]);

  useEffect(() => {
    selectedReportRef.current = selectedReport;
  }, [selectedReport]);

  const showToast = useCallback(
    (text: string, options?: { tone?: "success" | "error"; actions?: ToastAction[]; ttl?: number }) => {
      toastSeq.current += 1;
      setToast({
        id: toastSeq.current,
        text,
        tone: options?.tone ?? "success",
        actions: options?.actions ?? [],
        ttl: options?.ttl ?? 3200,
      });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const id = toast.id;
    const timer = window.setTimeout(() => {
      setToast((current) => (current && current.id === id ? null : current));
    }, toast.ttl);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /** 7.5: одна мутация на ключ — повторный клик игнорируется, кнопка disabled. */
  const startInflight = useCallback((key: string) => {
    if (inflightRef.current.has(key)) return false;
    inflightRef.current.add(key);
    setInflight(new Set(inflightRef.current));
    return true;
  }, []);

  const finishInflight = useCallback((key: string) => {
    if (!inflightRef.current.delete(key)) return;
    setInflight(new Set(inflightRef.current));
  }, []);

  // --- загрузка списка / корзины (M6: причина + повторы вместо пустого списка) ---
  const loadRunners = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    if (!silent) setLoading(true);
    try {
      const bridge = window.lopster;
      if (!bridge || typeof bridge.listRunners !== "function") {
        setListError({ error: "Не удалось загрузить раннеры", reason: "Окно не подключено к главному процессу." });
        return;
      }
      const res = await bridge.listRunners();
      if (!res || res.ok === false) {
        // Прежний список не затирается — ошибка показывается над данными (A2).
        setListError({ error: "Не удалось загрузить раннеры", reason: res?.error?.trim() || "Главный процесс не ответил." });
        return;
      }
      const list = Array.isArray(res.runners) ? res.runners : [];
      setRunners(list);
      setListError(null);
      // Watermark `seq` живёт на раннер: держим только тех, кто есть в списке
      // (удалённый/перечитанный раннер начинает отсчёт заново — M4/7.6).
      if (progressSeqRef.current.size > 0) {
        const alive = new Set(list.map((runner) => runner.id));
        for (const id of Array.from(progressSeqRef.current.keys())) {
          if (!alive.has(id)) progressSeqRef.current.delete(id);
        }
      }
    } catch (error) {
      setListError({ error: "Не удалось загрузить раннеры", reason: reasonOf(error) || "Неизвестная ошибка чтения списка." });
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  /**
   * Корзина: читаем ответ моста как есть, чтобы сохранить `entryName` —
   * без него безвозвратное удаление записи не адресуется (M7/п.7).
   */
  const loadTrash = useCallback(async () => {
    const api = (window.lopster ?? null) as unknown as LooseBridge | null;
    if (!api) {
      setTrash([]);
      setTrashError({
        error: "Не удалось загрузить удалённые раннеры",
        reason: "Окно не подключено к главному процессу.",
      });
      return;
    }
    const method = api.listDeletedRunners;
    if (typeof method !== "function") {
      setTrash([]);
      setTrashError({
        error: "Не удалось загрузить удалённые раннеры",
        reason: "Окно не подключено к главному процессу.",
      });
      return;
    }
    try {
      const reply = await (
        method as (this: LooseBridge) => Promise<TrashListReply | null | undefined>
      ).call(api);
      const res: TrashListReply = reply ?? {};
      if (res.ok === false) {
        setTrash([]);
        setTrashError({
          error: "Не удалось загрузить удалённые раннеры",
          reason: String(res.error ?? "").trim() || "Главный процесс не ответил.",
        });
        return;
      }
      const raw = Array.isArray(res.entries) ? res.entries : Array.isArray(res.runners) ? res.runners : [];
      const rows: TrashRow[] = [];
      for (const item of raw) {
        const row = toTrashRow(item);
        if (row) rows.push(row);
      }
      setTrash(rows);
      setTrashError(null);
    } catch (error) {
      setTrash([]);
      setTrashError({
        error: "Не удалось загрузить удалённые раннеры",
        reason: reasonOf(error) || "Неизвестная ошибка чтения корзины.",
      });
    }
  }, []);

  /**
   * Все каталоги `reports/<id>/` одним запросом по индексу (тел не читаем, M11/A7).
   * Нужны для строки «N отчётов без задачи» (M9/7.3).
   */
  const loadReportOwners = useCallback(async () => {
    const api = (window.lopster ?? null) as unknown as LooseBridge | null;
    if (!api) return;
    const method = api.listRunnerReports;
    if (typeof method !== "function") return;
    try {
      const reply = await (
        method as (this: LooseBridge, opts: { limit?: number }) => Promise<{
          ok?: boolean;
          reports?: RunnerReportSummary[];
        } | null | undefined>
      ).call(api, { limit: 500 });
      const res: { ok?: boolean; reports?: RunnerReportSummary[] } = reply ?? {};
      if (res.ok === false || !Array.isArray(res.reports)) return;
      const byOwner = new Map<string, ReportOwner>();
      for (const report of res.reports) {
        const ownerId = String(report?.runnerId ?? "").trim();
        if (!ownerId) continue;
        const current = byOwner.get(ownerId);
        if (!current) {
          byOwner.set(ownerId, { id: ownerId, count: 1, newest: report });
          continue;
        }
        current.count += 1;
        if ((report.startedAt || 0) > (current.newest?.startedAt || 0)) current.newest = report;
      }
      setReportOwners(Array.from(byOwner.values()));
    } catch {
      // Строка сирот — надстройка: ошибку самого списка покажет основной блок (M6).
    }
  }, []);

  /** Точечная правка одной строки — без перезагрузки списка (M4). */
  const patchRunner = useCallback((id: string, patch: (runner: RunnerJob) => RunnerJob) => {
    setRunners((prev) => {
      let changed = false;
      const next = prev.map((runner) => {
        if (runner.id !== id) return runner;
        changed = true;
        return patch(runner);
      });
      return changed ? next : prev;
    });
  }, []);

  /**
   * Список из события `runner:changed`: строки без изменений сохраняют identity,
   * поэтому перерисовывается только затронутый ранер (и никакого IPC).
   */
  const applyRunnerList = useCallback((list: RunnerJob[]) => {
    setListError(null);
    setRunners((prev) => {
      if (prev.length === 0) return list;
      const known = new Map(prev.map((runner) => [runner.id, runner]));
      let changed = prev.length !== list.length;
      const next = list.map((runner) => {
        const existing = known.get(runner.id);
        if (existing && JSON.stringify(existing) === JSON.stringify(runner)) return existing;
        changed = true;
        return runner;
      });
      return changed ? next : prev;
    });
  }, []);

  /** Один отложенный refresh вместо полного на каждое событие (M4). */
  const scheduleRefresh = useCallback(
    (delay = 500) => {
      if (refreshTimer.current != null) return;
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void loadRunners({ silent: true });
        // Новый отчёт мог появиться в каталоге без задачи — обновляем и владельцев.
        void loadReportOwners();
      }, delay);
    },
    [loadReportOwners, loadRunners]
  );

  /**
   * M4: снапшот `runner:progress`, защита по `seq` (watermark в отдельной Map),
   * кольцо последних 20 шагов.
   */
  const handleProgress = useCallback(
    (payload: RunnerProgressPayload) => {
      const runnerId = String(payload?.runnerId ?? "").trim();
      if (!runnerId) return;
      // Чужой runnerId (другое окно / неизвестный ран) — молча игнорируем.
      if (!runnersRef.current.some((runner) => runner.id === runnerId)) return;

      const status = String(payload?.status ?? "").trim();
      const seq = numberOrNull(payload?.seq);
      const at = Date.now();
      const terminal = isTerminal(status);

      // Guard по отдельному watermark: удаление записи прогресса на терминале
      // больше не обнуляет счётчик, поэтому запоздавшее событие отбрасывается.
      if (seq != null) {
        const watermark = progressSeqRef.current.get(runnerId);
        if (watermark != null && seq <= watermark) return; // устаревшее событие
        progressSeqRef.current.set(runnerId, seq);
      }

      setProgress((prev) => {
        const current = prev.get(runnerId);
        if (terminal) {
          // 7.6: на завершении запись уходит, статус остаётся в списке.
          if (!prev.has(runnerId)) return prev;
          const next = new Map(prev);
          next.delete(runnerId);
          return next;
        }
        const steps = current ? [...current.steps] : [];
        if (payload?.lastToolName) {
          steps.push(String(payload.lastToolName));
          if (steps.length > STEP_RING) steps.splice(0, steps.length - STEP_RING);
        }
        const reportId = String(payload?.reportId ?? "").trim() || current?.reportId || null;
        const entry: ProgressEntry = {
          seq: seq ?? (current?.seq ?? 0) + 1,
          reportId,
          status: status || current?.status || "running",
          startedAt: numberOrNull(payload?.startedAt) ?? current?.startedAt ?? null,
          finishedAt: numberOrNull(payload?.finishedAt),
          toolCount: numberOrNull(payload?.toolCount) ?? current?.toolCount ?? steps.length,
          lastToolName: payload?.lastToolName ?? current?.lastToolName ?? null,
          attempt: numberOrNull(payload?.attempt) ?? current?.attempt ?? null,
          lastEventAt: at,
          steps,
        };
        const next = new Map(prev);
        next.delete(runnerId);
        next.set(runnerId, entry);
        while (next.size > PROGRESS_LIMIT) {
          const oldest = next.keys().next().value;
          if (oldest == null) break;
          next.delete(oldest);
        }
        return next;
      });

      // «Запускается…» снимается первым же событием прогресса (7.5).
      const timer = launchTimers.current.get(runnerId);
      if (timer != null) {
        window.clearTimeout(timer);
        launchTimers.current.delete(runnerId);
      }
      setLaunching((prev) => {
        if (!prev.has(runnerId)) return prev;
        const next = new Set(prev);
        next.delete(runnerId);
        return next;
      });

      patchRunner(runnerId, (runner) => ({
        ...runner,
        running: !terminal,
        lastStatus: status || runner.lastStatus,
        lastReportId: String(payload?.reportId ?? "").trim() || runner.lastReportId,
        lastRunAt: numberOrNull(payload?.startedAt) ?? runner.lastRunAt,
      }));
      if (terminal) scheduleRefresh(700);
    },
    [patchRunner, scheduleRefresh]
  );

  useEffect(() => {
    void loadRunners();
    void loadTrash();
    void loadReportOwners();
    // Повторный список при монтировании вкладки (M4) — без поллинга.

    const offChanged = window.lopster?.onRunnersChanged?.((payload) => {
      if (Array.isArray(payload?.runners)) {
        // main прислал снапшот — применяем строки без IPC, чужие не перерисовываем.
        applyRunnerList(payload.runners);
        return;
      }
      if (payload?.deleted && payload.id) {
        const id = payload.id;
        setRunners((prev) => prev.filter((runner) => runner.id !== id));
        setProgress((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Map(prev);
          next.delete(id);
          return next;
        });
        // Удалённого раннера больше нет: watermark `seq` для него не нужен.
        progressSeqRef.current.delete(id);
        void loadTrash();
        // Отчёты удалённого ранера теперь либо в `.trash`, либо сироты (7.3).
        void loadReportOwners();
        return;
      }
      if (payload?.restored) {
        void loadTrash();
        void loadReportOwners();
        scheduleRefresh(400);
        return;
      }
      // Одиночный отложенный refresh по «соседним» изменениям.
      scheduleRefresh(400);
    });

    const offStatus = window.lopster?.onRunnerStatus?.((payload) => {
      const id = String(payload?.runnerId ?? "").trim();
      if (!id) return;
      const status = payload?.status ?? null;
      patchRunner(id, (runner) => ({
        ...runner,
        lastStatus: status ?? runner.lastStatus,
        // id текущего рана — им строка отчёта сверяется с живым набором (M1):
        // между `status` и первым `progress` других сигналов у рендерера нет.
        lastReportId: String(payload?.reportId ?? "").trim() || runner.lastReportId,
        running: status === "running" ? true : isTerminal(status) ? false : runner.running,
        nextRunAt: payload?.nextRunAt ?? runner.nextRunAt,
      }));
      if (isTerminal(status)) scheduleRefresh(700);
    });

    const offProgress = window.lopster?.onRunnerProgress?.((payload) => handleProgress(payload));

    return () => {
      offChanged?.();
      offStatus?.();
      offProgress?.();
    };
  }, [applyRunnerList, handleProgress, loadReportOwners, loadRunners, loadTrash, patchRunner, scheduleRefresh]);

  // Часы живой строки: тикают только пока есть активный ран (это не опрос IPC).
  useEffect(() => {
    if (progress.size === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [progress]);

  /**
   * M1: живой набор runId (`reportId`) по данным рендерера — из прогресса и из
   * записей раннеров, чей ран идёт. Нужен строке отчёта: `_index.json` хранит
   * только `status`, поэтому `running` записи честно проверяется на «ран жив».
   */
  const activeReportIds = useMemo(() => {
    const ids = new Set<string>();
    progress.forEach((entry) => {
      if (entry.reportId) ids.add(entry.reportId);
    });
    for (const runner of runners) {
      if (!runner.running) continue;
      const reportId = String(runner.lastReportId ?? "").trim();
      if (reportId) ids.add(reportId);
    }
    return ids;
  }, [progress, runners]);

  /**
   * Контекст `normalizeReportStatus` (M1). `bootId` рендереру не выдаётся (D1),
   * поэтому проверка «чужая сессия» остаётся в main: пустая строка её отключает,
   * а `not-active` продолжает работать по живому набору выше.
   */
  const reportStatusCtx = useMemo<StatusNormalizeContext>(
    () => ({ activeRunIds: activeReportIds, currentBootId: "" }),
    [activeReportIds]
  );

  // Таблица и карточки рендерятся вместе, переключение делает CSS
  // (`@media (max-width: 959.98px)` + `.runner-content:has(.runner-cards)`, M12):
  // в узком окне видна одна колонка карточек, от 960px — таблица.

  useEffect(
    () => () => {
      if (refreshTimer.current != null) window.clearTimeout(refreshTimer.current);
      launchTimers.current.forEach((timer) => window.clearTimeout(timer));
      launchTimers.current.clear();
    },
    []
  );

  // Меню «⋯» позиционируется fixed: закрываем по клику вне, Esc, скроллу и ресайзу.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const selectedRunner = useMemo(
    () => runners.find((r) => r.id === selectedRunnerId) || null,
    [runners, selectedRunnerId]
  );

  /**
   * 7.3: каталог отчётов без файла задачи и без записи в `.trash` — это сироты,
   * а не отчёты скрытого ранера. Считаем по индексу, тела не читаем.
   */
  const orphanOwners = useMemo(() => {
    const alive = new Set(runners.map((runner) => runner.id));
    return reportOwners.filter((owner) => {
      if (alive.has(owner.id)) return false;
      return !trash.some(
        (entry) =>
          entry.id === owner.id ||
          entry.entryName === owner.id ||
          (entry.entryName ? entry.entryName.startsWith(`${owner.id}-`) : false)
      );
    });
  }, [reportOwners, runners, trash]);

  const orphanReportsTotal = useMemo(
    () => orphanOwners.reduce((sum, owner) => sum + owner.count, 0),
    [orphanOwners]
  );

  /** Самый новый отчёт без задачи — то, что открывает «Открыть» (7.3). */
  const newestOrphan = useMemo(() => {
    let best: { ownerId: string; report: RunnerReportSummary } | null = null;
    for (const owner of orphanOwners) {
      if (!owner.newest) continue;
      if (!best || (owner.newest.startedAt || 0) > (best.report.startedAt || 0)) {
        best = { ownerId: owner.id, report: owner.newest };
      }
    }
    return best;
  }, [orphanOwners]);

  /** Закрыть открытый отчёт и выбросить загруженный полный текст (A6/A7). */
  const closeReport = useCallback(() => {
    setSelectedReport(null);
    setTextFull(null);
    setTextTotal(null);
    setTextLoading(false);
    setReportError(null);
  }, []);

  const loadReports = useCallback(async (runnerId: string) => {
    setReportsLoading(true);
    try {
      const bridge = window.lopster;
      if (!bridge || typeof bridge.listRunnerReports !== "function") {
        setReportsError({ error: "Не удалось загрузить отчёты", reason: "Окно не подключено к главному процессу." });
        return;
      }
      const res = await bridge.listRunnerReports({ runnerId, limit: 300 });
      if (!res || res.ok === false) {
        setReportsError({ error: "Не удалось загрузить отчёты", reason: res?.error?.trim() || "Главный процесс не ответил." });
        return;
      }
      const list = Array.isArray(res.reports) ? res.reports : [];
      setReports(list);
      // Число отчётов из индекса — для диалога удаления, когда `reportCount` нет.
      setReportCounts((prev) => ({ ...prev, [runnerId]: list.length }));
      setReportsError(null);
    } catch (error) {
      setReportsError({ error: "Не удалось загрузить отчёты", reason: reasonOf(error) || "Неизвестная ошибка чтения отчётов." });
    } finally {
      setReportsLoading(false);
    }
  }, []);

  // Смена владельца/вкладки: список отчётов перечитывается, чужой открытый отчёт
  // закрывается (свой — остаётся, чтобы «Открыть» из строки сирот не сбрасывался).
  useEffect(() => {
    if (tab !== "reports" || !selectedRunnerId) return;
    if (selectedReportRef.current && selectedReportRef.current.runnerId !== selectedRunnerId) {
      closeReport();
    }
    void loadReports(selectedRunnerId);
  }, [tab, selectedRunnerId, closeReport, loadReports]);

  // `runner:report-changed`: main присылает и `{hidden}`, и совместимый `{deleted}` —
  // трактуем скрытие (M8): из списка убираем, файл на диске остаётся.
  useEffect(() => {
    if (tab !== "reports" || !selectedRunnerId) return;
    const ownerId = selectedRunnerId;
    const unsubReport = window.lopster?.onRunnerReportChanged?.((rawPayload) => {
      const payload = rawPayload as {
        hidden?: boolean;
        deleted?: boolean;
        id?: string;
        report?: RunnerReport;
      } | null;
      const removedId = String(payload?.id ?? payload?.report?.id ?? "").trim();
      if (payload?.hidden === true || payload?.deleted === true) {
        if (removedId) {
          setReports((prev) => prev.filter((report) => report.id !== removedId));
          if (selectedReportRef.current?.id === removedId) closeReport();
        }
        void loadReports(ownerId);
        void loadReportOwners();
        return;
      }
      const incoming = payload?.report;
      if (!incoming) return;
      if (incoming.runnerId && incoming.runnerId !== ownerId) {
        void loadReportOwners();
        return;
      }
      if (selectedReportRef.current?.id === incoming.id) {
        // Тот же отчёт обновился (финал/прогресс): полный текст не перезапрашиваем.
        setSelectedReport((prev) =>
          prev && prev.id === incoming.id
            ? { ...prev, ...incoming, text: prev.text ?? incoming.text }
            : prev
        );
        return;
      }
      void loadReports(ownerId);
    });
    return () => unsubReport?.();
  }, [tab, selectedRunnerId, closeReport, loadReportOwners, loadReports]);

  const modelLabel = useCallback(
    (modelId: string) => {
      const model = providerConfig.models.find((m) => m.id === modelId);
      return model?.name || modelId || "—";
    },
    [providerConfig.models]
  );

  /** Снять «запускается…» у строки: таймер-фолбэк и запись `launching` (7.5). */
  const clearLaunching = useCallback((runnerId: string) => {
    const timer = launchTimers.current.get(runnerId);
    if (timer != null) {
      window.clearTimeout(timer);
      launchTimers.current.delete(runnerId);
    }
    setLaunching((prev) => {
      if (!prev.has(runnerId)) return prev;
      const next = new Set(prev);
      next.delete(runnerId);
      return next;
    });
  }, []);

  /**
   * Единственная точка ошибки запуска (M6/A13): причина пишется в строку ранера
   * и «запускается…» снимается — и для `{ok:false}` из моста, и для исключения.
   */
  const failLaunch = useCallback(
    (runnerId: string, reason: string) => {
      setRunErrors((prev) => ({
        ...prev,
        [runnerId]: reason.trim() || "Главный процесс не ответил.",
      }));
      clearLaunching(runnerId);
    },
    [clearLaunching]
  );

  /** M6/A13: ошибка запуска живёт в строке ранера, повтор не дублирует текст. */
  const handleRun = useCallback(
    async (runner: RunnerJob) => {
      const key = `run:${runner.id}`;
      if (!startInflight(key)) return;
      setLaunching((prev) => new Set(prev).add(runner.id));
      const fallback = window.setTimeout(() => clearLaunching(runner.id), LAUNCH_FALLBACK_MS);
      launchTimers.current.set(runner.id, fallback);

      try {
        // D2: единственная обёртка — `runnerActions.runRunner` (мост, отсутствие
        // метода и исключения нормализуются в `{ok:false,error}` в одном месте).
        const res = await runnerActions.runRunner(runner.id, {});
        if (!res.ok) {
          failLaunch(runner.id, res.error);
          return;
        }
        setRunErrors((prev) => {
          if (!(runner.id in prev)) return prev;
          const next = { ...prev };
          delete next[runner.id];
          return next;
        });
        if (res.data.queued === true) showToast(`${runner.name}: уже работает — запрос в очереди`);
        patchRunner(runner.id, (item) => ({
          ...item,
          running: true,
          lastStatus: "running",
          lastRunAt: item.lastRunAt ?? Date.now(),
        }));
      } catch (error) {
        failLaunch(runner.id, reasonOf(error));
      } finally {
        finishInflight(key);
      }
    },
    [clearLaunching, failLaunch, finishInflight, patchRunner, showToast, startInflight]
  );

  const handleStop = useCallback(
    async (runner: RunnerJob) => {
      const key = `stop:${runner.id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.stopRunner(runner.id);
        if (!res.ok) {
          showToast(res.error, { tone: "error" });
          return;
        }
        patchRunner(runner.id, (item) => ({ ...item, running: false, lastStatus: "stopped" }));
        setProgress((prev) => {
          if (!prev.has(runner.id)) return prev;
          const next = new Map(prev);
          next.delete(runner.id);
          return next;
        });
        showToast(`${runner.name}: остановлен`);
        scheduleRefresh(700);
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, patchRunner, scheduleRefresh, showToast, startInflight]
  );

  const handleToggleEnabled = useCallback(
    async (runner: RunnerJob) => {
      const key = `toggle:${runner.id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.updateRunner(runner.id, { enabled: !runner.enabled });
        if (!res.ok) {
          showToast(res.error, { tone: "error" });
          return;
        }
        patchRunner(runner.id, (item) => ({ ...item, enabled: !runner.enabled }));
        showToast(runner.enabled ? `${runner.name}: выключен` : `${runner.name}: включён`);
        scheduleRefresh(700);
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, patchRunner, scheduleRefresh, showToast, startInflight]
  );

  /** D5/M7: восстановление из `.trash`; занятый id показывается отдельной фразой. */
  const handleRestore = useCallback(
    async (id: string, name: string) => {
      const key = `restore:${id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.restoreRunner(id);
        if (!res.ok) {
          showToast(
            isConflictError(res.error) ? "Нельзя восстановить: id занят" : `Не удалось восстановить «${name}»: ${res.error}`,
            { tone: "error", ttl: 7000 }
          );
          return;
        }
        showToast(`«${name}» восстановлен`);
        await Promise.all([loadRunners({ silent: true }), loadTrash(), loadReportOwners()]);
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, loadReportOwners, loadRunners, loadTrash, showToast, startInflight]
  );

  /** M7: soft-delete + тост «Восстановить» на 12 с. */
  const performSoftDelete = useCallback(
    async (runner: RunnerJob) => {
      const key = `delete:${runner.id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.deleteRunner(runner.id);
        if (!res.ok) {
          setConfirm((prev) =>
            prev && prev.kind === "delete-runner" ? { ...prev, error: res.error } : prev
          );
          return;
        }
        setConfirm(null);
        setRunners((prev) => prev.filter((item) => item.id !== runner.id));
        setProgress((prev) => {
          if (!prev.has(runner.id)) return prev;
          const next = new Map(prev);
          next.delete(runner.id);
          return next;
        });
        // Раннер удалён — watermark `seq` больше не к чему привязывать (M4/7.6).
        progressSeqRef.current.delete(runner.id);
        if (selectedRunnerId === runner.id) {
          setSelectedRunnerId(null);
          closeReport();
        }
        showToast(`«${runner.name}» удалён. Отчёты сохранятся 30 дней`, {
          ttl: DELETE_TOAST_MS,
          actions: [{ label: "Восстановить", onClick: () => void handleRestore(runner.id, runner.name) }],
        });
        void loadTrash();
        void loadReportOwners();
        scheduleRefresh(500);
      } finally {
        finishInflight(key);
      }
    },
    [
      closeReport,
      finishInflight,
      handleRestore,
      loadReportOwners,
      loadTrash,
      scheduleRefresh,
      selectedRunnerId,
      showToast,
      startInflight,
    ]
  );

  /** Безвозвратное удаление установленного ранера — только по второй кнопке диалога. */
  const performHardDeleteRunner = useCallback(
    async (id: string, name: string) => {
      const key = `delete:${id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.hardDeleteRunner(id);
        if (!res.ok) {
          setConfirm((prev) =>
            prev && prev.kind === "delete-runner" && prev.runner.id === id
              ? { ...prev, error: res.error }
              : prev
          );
          return;
        }
        setConfirm(null);
        setRunners((prev) => prev.filter((item) => item.id !== id));
        if (selectedRunnerId === id) {
          setSelectedRunnerId(null);
          closeReport();
        }
        showToast(`«${name}» удалён навсегда`);
        await Promise.all([loadTrash(), loadRunners({ silent: true }), loadReportOwners()]);
      } finally {
        finishInflight(key);
      }
    },
    [closeReport, finishInflight, loadReportOwners, loadRunners, loadTrash, selectedRunnerId, showToast, startInflight]
  );

  /**
   * M7/п.7: безвозвратное удаление записи корзины — единственный контракт моста
   * `deleteRunner(id, { hard: true, entryName })`, обёрнутый в `runnerActions.hardDeleteTrash`.
   * Первым аргументом уходит ТОЛЬКО `id` строки (строка), `entryName` — вторым (в opts):
   * объект в первом аргументе main приводил к id=`[object Object]`, пустым opts и soft-пути
   * («не найдено», запись оставалась). Прямого вызова моста здесь нет намеренно.
   * `entry.id` — из ответа `runner:trash:list` (см. `toTrashRow`), `entryName` — как есть.
   * `NOT_FOUND` — не молчание: запись уже удалена, показываем строку и обновляем корзину.
   */
  const performHardDeleteTrash = useCallback(
    async (entry: TrashRow) => {
      const key = `delete:${entry.id}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.hardDeleteTrash({ id: entry.id, entryName: entry.entryName });
        if (!res.ok) {
          const reason = res.error;
          if (isNotFoundError(reason)) {
            setConfirm(null);
            showToast(`Запись «${entry.name}» уже удалена — список обновлён`, {
              tone: "error",
              ttl: 8_000,
            });
            await loadTrash();
            return;
          }
          setConfirm((prev) =>
            prev && prev.kind === "delete-trash"
              ? { ...prev, error: reason || "Не удалось удалить запись" }
              : prev
          );
          return;
        }
        setConfirm(null);
        showToast(`«${entry.name}» удалён навсегда`);
        await Promise.all([loadTrash(), loadReportOwners()]);
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, loadReportOwners, loadTrash, showToast, startInflight]
  );

  const openReports = (runner: RunnerJob) => {
    setSelectedRunnerId(runner.id);
    closeReport();
    setTab("reports");
  };

  /** Открыть меню «⋯»: fixed-координаты под кнопкой, чтобы его не резал скролл таблицы. */
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, runnerId: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 208;
    setMenu({
      id: runnerId,
      top: Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - 176)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  };

  /**
   * M7/п.6: число отчётов в диалоге удаления. `runner.reportCount` есть не всегда —
   * тогда по клику считаем длину `runner:reports:list` этого ранера (тела не читаем).
   * Пока числа нет, диалог честно показывает «Считаем отчёты…» и не рисует 0.
   */
  const openDeleteRunner = useCallback(
    async (runner: RunnerJob) => {
      const declared =
        typeof runner.reportCount === "number" && Number.isFinite(runner.reportCount)
          ? Math.max(0, runner.reportCount)
          : null;
      setConfirm({
        kind: "delete-runner",
        runner,
        stage: "soft",
        error: null,
        reportCount: declared,
        counting: declared == null,
      });
      if (declared != null) return;

      const key = `count:${runner.id}`;
      if (!startInflight(key)) return;
      try {
        let count: number | null = null;
        const api = (window.lopster ?? null) as unknown as LooseBridge | null;
        const method = api ? api.listRunnerReports : null;
        if (api && typeof method === "function") {
          const res = await (method as (this: LooseBridge, opts: { runnerId?: string; limit?: number }) => Promise<{
            ok?: boolean;
            reports?: RunnerReportSummary[];
          } | null | undefined>).call(api, { runnerId: runner.id, limit: 500 });
          if (res && res.ok !== false && Array.isArray(res.reports)) count = res.reports.length;
        }
        if (count != null) {
          const total = count;
          setReportCounts((prev) => ({ ...prev, [runner.id]: total }));
        }
        setConfirm((prev) =>
          prev && prev.kind === "delete-runner" && prev.runner.id === runner.id
            ? { ...prev, reportCount: count, counting: false }
            : prev
        );
      } catch {
        setConfirm((prev) =>
          prev && prev.kind === "delete-runner" && prev.runner.id === runner.id
            ? { ...prev, counting: false }
            : prev
        );
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, startInflight]
  );

  /** M13: создание одной модалкой, ошибка возвращается в неё (prompt не теряется). */
  const handleCreateRunner = useCallback(
    async (input: CreateInput): Promise<ActionOutcome> => {
      if (!startInflight("create")) return { ok: false, error: "Создание уже выполняется." };
      try {
        const prompt = input.prompt.trim();
        if (!prompt) return { ok: false, error: "Опишите задачу: поле «Что делать» пустое." };
        if (!input.modelId) return { ok: false, error: "Выберите модель." };
        const res = await runnerActions.createRunner({
          name: input.name.trim() || nameFromPrompt(prompt),
          prompt,
          modelId: input.modelId,
          enabled: true,
          trigger: input.trigger,
          maxRetries: clampRetries(input.maxRetries),
          rootPath: rootPath || null,
          projectName: projectName || null,
        });
        if (!res.ok) return { ok: false, error: res.error };

        const created = res.data.runner ?? null;
        setEditor(null);
        setRunners((prev) =>
          created && !prev.some((runner) => runner.id === created.id) ? [...prev, created] : prev
        );
        scheduleRefresh(500);
        showToast("Ранер создан.", {
          ttl: 15_000,
          actions: created
            ? [
                { label: "Запустить сейчас", onClick: () => void handleRun(created) },
                { label: "Закрыть", onClick: () => setToast(null) },
              ]
            : [{ label: "Закрыть", onClick: () => setToast(null) }],
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: reasonOf(error) || "Не удалось создать ранера." };
      } finally {
        finishInflight("create");
      }
    },
    [finishInflight, handleRun, projectName, rootPath, scheduleRefresh, showToast, startInflight]
  );

  const handleSaveEditor = useCallback(
    async (runner: RunnerJob, form: EditForm): Promise<ActionOutcome> => {
      const key = `update:${runner.id}`;
      if (!startInflight(key)) return { ok: false, error: "Сохранение уже выполняется." };
      try {
        if (!form.prompt.trim()) return { ok: false, error: "Опишите задачу: поле пустое." };
        if (!form.modelId) return { ok: false, error: "Выберите модель." };
        const res = await runnerActions.updateRunner(runner.id, {
          name: form.name.trim() || nameFromPrompt(form.prompt),
          prompt: form.prompt.trim(),
          modelId: form.modelId,
          enabled: form.enabled,
          trigger: form.trigger,
          maxRetries: clampRetries(form.maxRetries),
          rootPath: form.useCurrentFolder && rootPath ? rootPath : null,
          projectName: form.useCurrentFolder && projectName ? projectName : null,
        });
        if (!res.ok) return { ok: false, error: res.error };
        setEditor(null);
        showToast("Настройки ранера сохранены");
        await loadRunners({ silent: true });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: reasonOf(error) || "Не удалось сохранить настройки." };
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, loadRunners, projectName, rootPath, showToast, startInflight]
  );

  /** Undo к скрытию (M8/7.8): `unhideReport` не скрытого — «Отчёт уже виден». */
  const undoHideReport = useCallback(
    async (runnerId: string, reportId: string) => {
      const key = `unhide-report:${reportId}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.unhideReport(runnerId, reportId);
        if (!res.ok) {
          showToast(res.error, { tone: "error", ttl: 7_000 });
          return;
        }
        const data = res.data as Record<string, unknown>;
        if (data.changed === false || data.alreadyVisible === true || data.unchanged === true) {
          showToast("Отчёт уже виден");
        }
        if (selectedRunnerId === runnerId) void loadReports(runnerId);
        void loadReportOwners();
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, loadReportOwners, loadReports, selectedRunnerId, showToast, startInflight]
  );

  /**
   * M8/A16: «Удалить отчёт» = скрытие. Файл на диске остаётся, из списка отчёт
   * уходит, тост даёт «Отменить» на 10 секунд.
   */
  const hideReportWithUndo = useCallback(
    async (runnerId: string, reportId: string) => {
      const key = `hide-report:${reportId}`;
      if (!startInflight(key)) return;
      try {
        const res = await runnerActions.hideReport(runnerId, reportId);
        if (!res.ok) {
          showToast(res.error, { tone: "error", ttl: 7_000 });
          return;
        }
        setReports((prev) => prev.filter((item) => item.id !== reportId));
        if (selectedReportRef.current?.id === reportId) closeReport();
        setReportCounts((prev) =>
          typeof prev[runnerId] === "number"
            ? { ...prev, [runnerId]: Math.max(0, prev[runnerId] - 1) }
            : prev
        );
        setReportOwners((prev) =>
          prev.map((owner) =>
            owner.id === runnerId ? { ...owner, count: Math.max(0, owner.count - 1) } : owner
          )
        );
        showToast("Отчёт скрыт. Файл на диске сохранён", {
          ttl: HIDE_TOAST_MS,
          actions: [{ label: "Отменить", onClick: () => void undoHideReport(runnerId, reportId) }],
        });
        void loadReportOwners();
      } finally {
        finishInflight(key);
      }
    },
    [closeReport, finishInflight, loadReportOwners, showToast, startInflight, undoHideReport]
  );

  /** Undo к «Удалить» в строке сирот: возвращаем все скрытые отчёты (7.3). */
  const undoHideMany = useCallback(
    async (targets: Array<{ runnerId: string; reportId: string }>) => {
      const key = "unhide-orphans";
      if (!startInflight(key)) return;
      try {
        let restored = 0;
        for (const target of targets) {
          const res = await runnerActions.unhideReport(target.runnerId, target.reportId);
          if (res.ok) restored += 1;
        }
        showToast(
          restored
            ? `Возвращено ${plural(restored, ["отчёт", "отчёта", "отчётов"])}`
            : "Не удалось вернуть отчёты",
          restored ? undefined : { tone: "error", ttl: 7_000 }
        );
        if (selectedRunnerId) void loadReports(selectedRunnerId);
        void loadReportOwners();
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, loadReportOwners, loadReports, selectedRunnerId, showToast, startInflight]
  );

  /** 7.3: «Удалить» у строки сирот — скрытие всех отчётов без задачи, один тост с undo. */
  const hideOrphanReports = useCallback(async () => {
    const key = "hide-orphans";
    if (!startInflight(key)) return;
    try {
      const api = (window.lopster ?? null) as unknown as LooseBridge | null;
      if (!api) {
        showToast("Не удалось загрузить отчёты без задачи", { tone: "error", ttl: 7_000 });
        return;
      }
      const method = api.listRunnerReports;
      if (typeof method !== "function") {
        showToast("Не удалось загрузить отчёты без задачи", { tone: "error", ttl: 7_000 });
        return;
      }
      const targets: Array<{ runnerId: string; reportId: string }> = [];
      for (const owner of orphanOwners) {
        try {
          const res = await (method as (this: LooseBridge, opts: { runnerId?: string; limit?: number }) => Promise<{
            ok?: boolean;
            reports?: RunnerReportSummary[];
          } | null | undefined>).call(api, { runnerId: owner.id, limit: 300 });
          if (!res || res.ok === false || !Array.isArray(res.reports)) continue;
          for (const report of res.reports) {
            targets.push({ runnerId: owner.id, reportId: report.id });
          }
        } catch {
          // Один недоступный каталог не блокирует остальные.
        }
      }
      if (targets.length === 0) {
        showToast("Отчётов без задачи нет");
        return;
      }
      const hidden: Array<{ runnerId: string; reportId: string }> = [];
      for (const target of targets) {
        const res = await runnerActions.hideReport(target.runnerId, target.reportId);
        if (res.ok) hidden.push(target);
      }
      if (hidden.length === 0) {
        showToast("Не удалось скрыть отчёты без задачи", { tone: "error", ttl: 7_000 });
        return;
      }
      const openId = selectedReportRef.current?.id ?? "";
      if (openId && hidden.some((target) => target.reportId === openId)) closeReport();
      showToast(`Скрыто ${plural(hidden.length, ["отчёт", "отчёта", "отчётов"])}`, {
        ttl: HIDE_TOAST_MS,
        actions: [{ label: "Отменить", onClick: () => void undoHideMany(hidden) }],
      });
      if (selectedRunnerId) void loadReports(selectedRunnerId);
      void loadReportOwners();
    } finally {
      finishInflight(key);
    }
  }, [
    closeReport,
    finishInflight,
    loadReportOwners,
    loadReports,
    orphanOwners,
    selectedRunnerId,
    showToast,
    startInflight,
    undoHideMany,
  ]);

  /** Детали отчёта: первый экран без полного текста (M10/A6/A7). */
  const handleOpenReport = useCallback(
    async (runnerId: string, reportId: string) => {
      const key = `report:${runnerId}:${reportId}`;
      if (!startInflight(key)) return;
      setReportError(null);
      setTextFull(null);
      setTextTotal(null);
      setTextLoading(false);
      try {
        const report = await fetchRunnerReport(runnerId, reportId, false);
        setSelectedReport(report);
        setTextTotal(reportTextTotal(report));
      } catch (error) {
        setSelectedReport(null);
        setReportError({
          error: "Не удалось открыть отчёт",
          reason: reasonOf(error) || "Главный процесс не ответил.",
        });
      } finally {
        finishInflight(key);
      }
    },
    [finishInflight, startInflight]
  );

  /** «Открыть» у строки сирот: самый новый отчёт + переключение в «Отчёты» (7.3). */
  const openNewestOrphan = useCallback(() => {
    if (!newestOrphan) {
      showToast("Отчётов без задачи нет");
      return;
    }
    setSelectedRunnerId(newestOrphan.ownerId);
    setTab("reports");
    void handleOpenReport(newestOrphan.ownerId, newestOrphan.report.id);
  }, [handleOpenReport, newestOrphan, showToast]);


  /** Полный текст — отдельным запросом по клику; рендер идёт чанками (M10). */
  const handleLoadFullText = useCallback(async () => {
    const report = selectedReport;
    if (!report || textLoading) return;
    const key = `report-text:${report.runnerId}:${report.id}`;
    if (!startInflight(key)) return;
    setTextLoading(true);
    try {
      const full = await fetchRunnerReport(report.runnerId, report.id, true);
      const text = String(full.text ?? "");
      setTextFull(text);
      setTextTotal(Math.max(reportTextTotal(full), text.length));
      setSelectedReport((prev) => {
        if (!prev || prev.id !== report.id) return prev;
        return { ...prev, ...full, text: text || prev.text };
      });
    } catch (error) {
      showToast(`Не удалось загрузить текст: ${reasonOf(error) || "главный процесс не ответил"}`, {
        tone: "error",
        ttl: 8_000,
      });
    } finally {
      setTextLoading(false);
      finishInflight(key);
    }
  }, [finishInflight, selectedReport, showToast, startInflight, textLoading]);

  /**
   * M14/7.9: `.txt` с маскировкой секретов и путей. Полный текст при необходимости
   * забирается тем же отдельным запросом; сбой записи → «Не удалось сохранить файл» + причина.
   */
  const handleDownloadTxt = useCallback(async () => {
    const report = selectedReport;
    if (!report || savingTxt) return;
    const key = `report-save:${report.runnerId}:${report.id}`;
    if (!startInflight(key)) return;
    setSavingTxt(true);
    try {
      let text = textFull;
      if (text == null) {
        try {
          const full = await fetchRunnerReport(report.runnerId, report.id, true);
          text = String(full.text ?? "");
          setTextFull(text);
          setTextTotal(Math.max(reportTextTotal(full), text.length));
        } catch {
          // Нет полного текста — сохраняем хотя бы то, что уже показано.
          text = String(report.text ?? "");
        }
      }
      const content = sanitizeReportText(buildReportFile(report, text ?? ""));
      downloadTextFile(reportFileName(report), content);
    } catch (error) {
      showToast(
        `Не удалось сохранить файл: ${reasonOf(error) || "системный диалог сохранения недоступен"}`,
        { tone: "error", ttl: 8_000 }
      );
    } finally {
      setSavingTxt(false);
      finishInflight(key);
    }
  }, [finishInflight, savingTxt, selectedReport, showToast, startInflight, textFull]);

  const handleOpenLogs = useCallback(async () => {
    const res = await runnerActions.openLogs();
    if (!res.ok) showToast(res.error, { tone: "error" });
  }, [showToast]);

  // D6/5.1: счётчики только через runnerFormat.
  const runningNow = countRunning(runners);
  const queuedNow = countQueued(runners);
  const startedToday = countRunsToday(runners.map((runner) => ({ startedAt: runner.lastRunAt ?? null })));
  const errorsNow = countErrors(runners.map((runner) => ({ status: runner.lastStatus ?? null })));
  const countersTitle = `в очереди: ${queuedNow} · запускались сегодня: ${startedToday} · ошибок: ${errorsNow}`;

  const menuRunner = menu ? runners.find((runner) => runner.id === menu.id) ?? null : null;

  /** 7.3: владелец отчётов может быть каталогом без задачи. */
  const ownerIsOrphan = useCallback(
    (id: string) => !runners.some((runner) => runner.id === id) && orphanOwners.some((owner) => owner.id === id),
    [orphanOwners, runners]
  );

  const ownerLabel = useCallback(
    (id: string) => {
      const runner = runners.find((item) => item.id === id);
      if (runner) return runner.name;
      return orphanOwners.some((owner) => owner.id === id) ? "без задачи" : id;
    },
    [orphanOwners, runners]
  );

  /** Длина текста для «Показать полностью (N)»: превью + объявленная длина (M10). */
  const selectedTextTotal = selectedReport
    ? textTotal ?? reportTextTotal(selectedReport)
    : 0;

  /** Имя + задача: одна и та же подача в таблице и в карточках. */
  const renderIdentity = (runner: RunnerJob) => {
    const running = !!progress.get(runner.id) || runner.running === true;
    return (
      <div className="flex min-w-0 items-start gap-2">
        <span
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${
            running ? "bg-sky-500/15" : "bg-ink-100"
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${running ? "animate-pulse bg-sky-400" : "bg-ink-400"}`} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-ink-950">
            {runner.name}
            {runner.enabled === false && (
              <span className="ml-1.5 rounded bg-ink-100 px-1 py-0.5 text-[9px] text-ink-500">выкл</span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[10px] text-ink-500" title={runner.prompt}>
            {runner.prompt}
          </div>
          {runner.stats?.lastMessage && (
            <div className="mt-0.5 flex items-center gap-1 truncate text-[10px] theme-accent-soft">
              <MessageSquare className="h-2.5 w-2.5 shrink-0" />
              {runner.stats.lastMessage}
            </div>
          )}
        </div>
      </div>
    );
  };

  /** M5: «Работает · шаг · mm:ss», тишина > 30 с и «Похоже, завис» > 2 мин. */
  const renderStatus = (runner: RunnerJob) => {
    const live = progress.get(runner.id);
    const running = !!live || runner.running === true;
    const startedAt = live?.startedAt ?? runner.lastRunAt ?? null;
    const silentMs = live ? Math.max(0, now - live.lastEventAt) : 0;
    const stale = !!live && isStale(live.lastEventAt, now, STALE_MS);
    const stuck = !!live && isStale(live.lastEventAt, now, STUCK_MS);
    return (
      <div className="flex min-w-0 flex-col gap-0.5">
        {running ? (
          <span className="flex min-w-0 items-center gap-1 text-[11px] font-medium text-sky-400">
            <span className="shrink-0">Работает</span>
            <span
              className="truncate text-ink-700"
              title={live?.steps.length ? `Последние инструменты: ${live.steps.join(" · ")}` : undefined}
            >
              · {live?.lastToolName || "шаг не сообщён"}
            </span>
            <span className="shrink-0 tabular-nums text-ink-500">
              · {clock(startedAt ? now - startedAt : 0)}
            </span>
          </span>
        ) : (
          <span className={`text-[11px] font-medium ${statusClass(runner.lastStatus)}`}>
            {statusLabel(runner.lastStatus)}
          </span>
        )}
        {running && stale && (
          <span className="text-[9px] text-ink-400">нет сигнала {formatAgo(silentMs)}</span>
        )}
        {running && stuck && (
          <span className="flex items-center gap-1 text-[9px] text-amber-500">
            <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
            Похоже, завис
          </span>
        )}
        {!running && runner.queued && <span className="text-[10px] text-amber-500">+ в очереди</span>}
        {!running && runner.lastError && (
          <span className="max-w-[190px] truncate text-[9px] text-rose-400" title={runner.lastError}>
            {runner.lastError}
          </span>
        )}
        {runErrors[runner.id] && (
          <span className="flex max-w-[240px] items-start gap-1 text-[9px] text-rose-400">
            <AlertTriangle className="mt-px h-2.5 w-2.5 shrink-0" />
            <span className="min-w-0">
              <span className="block">Не удалось запустить «{runner.name}». Задача не создана.</span>
              <span className="mt-0.5 flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleRun(runner)}
                  className="shrink-0 underline decoration-dotted underline-offset-2 hover:text-rose-300"
                >
                  Повторить
                </button>
                <span className="truncate text-ink-400" title={runErrors[runner.id]}>
                  {runErrors[runner.id]}
                </span>
              </span>
            </span>
          </span>
        )}
      </div>
    );
  };

  /** M12/A17: ровно три элемента — запуск/стоп, «Отчёт», «⋯». */
  const renderActions = (runner: RunnerJob) => {
    const live = progress.get(runner.id);
    const running = !!live || runner.running === true;
    const stuck = !!live && isStale(live.lastEventAt, now, STUCK_MS);
    const starting = launching.has(runner.id) || inflight.has(`run:${runner.id}`);
    const stopBusy = inflight.has(`stop:${runner.id}`);
    return (
      <div className="flex items-center justify-end gap-1 whitespace-nowrap">
        {starting ? (
          <button
            type="button"
            disabled
            title="Запускается…"
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[10px] text-emerald-500/70"
          >
            <Loader2 className="h-3 w-3 animate-spin" />
            Запускается…
          </button>
        ) : running ? (
          <button
            type="button"
            onClick={() => void handleStop(runner)}
            disabled={stopBusy}
            title={stuck ? "Нет сигнала больше 2 минут — остановите ран" : "Остановить"}
            className={`flex h-7 items-center gap-1 rounded-md px-1.5 text-[10px] disabled:cursor-not-allowed disabled:opacity-50 ${
              stuck
                ? "border border-amber-500/60 bg-amber-500/10 text-amber-500"
                : "text-rose-500 hover:bg-rose-500/10"
            }`}
          >
            {stopBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
            Остановить
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleRun(runner)}
            title="Запустить сейчас"
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[10px] text-emerald-500 hover:bg-emerald-500/10"
          >
            <Play className="h-3 w-3" />
            Запустить
          </button>
        )}
        <button
          type="button"
          onClick={() => openReports(runner)}
          title="Отчёты ранера"
          className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[10px] text-ink-600 hover:bg-ink-100"
        >
          <FileText className="h-3 w-3" />
          Отчёт
        </button>
        <span className="runner-menu-anchor">
          <button
            type="button"
            onClick={(event) => openMenu(event, runner.id)}
            className="runner-menu-btn"
            title="Ещё"
            aria-haspopup="menu"
            aria-expanded={menu?.id === runner.id}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="runner-workspace flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <header className="runner-header flex shrink-0 flex-col border-b border-ink-200">
        <div className="flex h-12 items-center justify-between gap-3 px-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink-950">
              <Satellite className="h-4 w-4 text-accent" />
              Runner
              <span className="rounded-full bg-accent-muted px-2 py-0.5 text-[10px] font-medium text-accent">
                фоновая автономия
              </span>
            </div>
            {/* M12: одна строка ценности + одно число (`.runner-head-value*` из index.css). */}
            <div className="runner-head-value" title={countersTitle}>
              <span className="runner-head-value-text">
                Автопилот: задачи, которые работают без вашего участия
              </span>
              <span className="runner-head-value-num">{runningNow}</span>
              <span className="runner-head-value-text">
                {runningNow > 0 ? "работает" : "не запущено"}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRunners()}
              className="grid h-8 w-8 place-items-center rounded-md text-ink-500 hover:bg-ink-100"
              title="Обновить"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setEditor({ mode: "create" })}
              className="flex h-8 items-center gap-1 rounded-md border border-ink-300 px-3 text-[11px] text-ink-800 hover:bg-ink-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Новый ранер
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1 border-t border-ink-100 px-2">
          <button
            type="button"
            onClick={() => setTab("runners")}
            className={`flex h-8 items-center gap-1.5 rounded-t-md px-3 text-[11px] ${
              tab === "runners"
                ? "border-b-2 border-accent font-medium text-ink-950"
                : "text-ink-500 hover:text-ink-800"
            }`}
          >
            <Satellite className="h-3.5 w-3.5" />
            Ранеры
          </button>
          <button
            type="button"
            onClick={() => {
              if (!selectedRunnerId) {
                if (runners.length) setSelectedRunnerId(runners[0].id);
                else if (newestOrphan) setSelectedRunnerId(newestOrphan.ownerId);
              }
              setTab("reports");
            }}
            className={`flex h-8 items-center gap-1.5 rounded-t-md px-3 text-[11px] ${
              tab === "reports"
                ? "border-b-2 border-accent font-medium text-ink-950"
                : "text-ink-500 hover:text-ink-800"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Отчёты
            {selectedRunnerId ? ` · ${ownerLabel(selectedRunnerId)}` : ""}
          </button>
        </div>
      </header>

      {toast && (
        <div className="runner-toast-stack" role="status" aria-live="polite">
          <div
            key={toast.id}
            className={`runner-toast ${toast.tone === "error" ? "is-error" : "is-success"}`}
          >
            {toast.tone === "error" ? (
              <AlertTriangle className="runner-toast-icon" />
            ) : (
              <CheckCircle2 className="runner-toast-icon" />
            )}
            <span className="runner-toast-text" title={toast.text}>
              {toast.text}
            </span>
            {toast.actions.map((action) => (
              <button
                key={action.label}
                type="button"
                onClick={() => {
                  action.onClick();
                  setToast(null);
                }}
                className="runner-toast-action"
              >
                {action.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="runner-toast-close"
              aria-label="Закрыть сообщение"
            >
              <X />
            </button>
          </div>
        </div>
      )}

      <div className="runner-content flex-1 min-h-0 overflow-auto scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-8 text-[12px] text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Загрузка…
          </div>
        ) : tab === "runners" ? (
          <>
            {listError && runners.length > 0 && (
              <RunnerInlineError
                error={listError.error}
                reason={listError.reason}
                onRetry={() => void loadRunners()}
                onOpenLogs={() => void handleOpenLogs()}
              />
            )}
            {runners.length === 0 ? (
              listError ? (
                <RunnerLoadError
                  error={listError.error}
                  reason={listError.reason}
                  onRetry={() => void loadRunners()}
                  onOpenLogs={() => void handleOpenLogs()}
                />
              ) : (
                <div className="p-10 text-center">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-dashed border-ink-300 text-accent">
                    <Satellite className="h-5 w-5" />
                  </div>
                  <div className="mt-3 text-[13px] font-medium text-ink-800">Пока нет ни одного ранера</div>
                  <div className="mx-auto mt-1 max-w-sm text-[11px] text-ink-500">
                    Ранер — это бесконечный фоновый агент со своим промтом и моделью. Он запускается сам по
                    интервалу (минуты) и по твоему запросу через Ctrl+R. Всё, что он делает, попадает в отчёты.
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditor({ mode: "create" })}
                    className="theme-primary mt-4 inline-flex h-9 items-center gap-1.5 rounded-md px-4 text-[12px] font-medium"
                  >
                    <Plus className="h-4 w-4" />
                    Новый ранер
                  </button>
                </div>
              )
            ) : (
              <>
                {/* <960px: одна колонка карточек, таблицу скрывает CSS (M12). */}
                <div className="runner-cards">
                  {runners.map((runner) => {
                    const live = progress.get(runner.id);
                    const running = !!live || runner.running === true;
                    const interrupted =
                      !running && String(runner.lastStatus ?? "").toLowerCase() === "interrupted";
                    return (
                      <div
                        key={runner.id}
                        className={`runner-card${running ? " is-running" : ""}${
                          interrupted ? " is-interrupted" : ""
                        }`}
                      >
                        <div className="runner-card-head">
                          <span className="runner-card-name" title={runner.name}>
                            {runner.name}
                            {runner.enabled === false && (
                              <span className="runner-card-badge">выкл</span>
                            )}
                          </span>
                          <span
                            className={`runner-card-status runner-status ${
                              running ? "text-sky-400" : statusClass(runner.lastStatus)
                            }`}
                          >
                            {running ? "работает" : statusLabel(runner.lastStatus)}
                          </span>
                        </div>
                        <div className="runner-card-meta" title={runner.prompt}>
                          {triggerLabel(runner)} · модель {modelLabel(runner.modelId)}
                          {runner.enabled !== false && runner.nextRunAt
                            ? ` · следующий ${formatWhen(runner.nextRunAt)}`
                            : ""}
                        </div>
                        <div className="runner-card-run">
                          последний запуск {formatWhen(runner.lastRunAt)} · запуски{" "}
                          {runner.stats?.totalRuns || 0} / ошибки {runner.stats?.totalErrors || 0}
                        </div>
                        <div className="mt-1 min-w-0">{renderStatus(runner)}</div>
                        <div className="runner-card-actions">{renderActions(runner)}</div>
                      </div>
                    );
                  })}
                </div>
                <div className="runner-table-wrap min-w-0">
                  <table className="runner-table w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 bg-ink-100">
                  <tr className="border-b border-ink-200 text-[10px] uppercase tracking-wide text-ink-500">
                    <th className="px-4 py-2 font-medium">Ранер</th>
                    <th className="px-3 py-2 font-medium">Модель</th>
                    <th className="px-3 py-2 font-medium">Как часто</th>
                    <th className="px-3 py-2 font-medium">Статус</th>
                    <th className="px-3 py-2 font-medium">Последний запуск</th>
                    <th className="px-3 py-2 font-medium">Следующий</th>
                    <th className="px-3 py-2 font-medium">Запуски / Ошибки</th>
                    <th className="px-3 py-2 text-right font-medium">Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {runners.map((runner) => (
                    <tr
                      key={runner.id}
                      className={`border-b border-ink-100 align-top transition-colors hover:bg-ink-50 ${
                        runner.running ? "bg-sky-500/5" : ""
                      }`}
                    >
                      <td className="max-w-[280px] px-3 py-1.5">{renderIdentity(runner)}</td>
                    <td className="max-w-[140px] px-3 py-1.5">
                      <div className="truncate text-[11px] text-ink-700" title={runner.modelId}>
                        {modelLabel(runner.modelId)}
                      </div>
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-1 text-[11px] text-ink-700">
                        {runner.trigger && runner.trigger.type !== "off" ? (
                          <>
                            <Timer className="h-3 w-3 text-ink-400" />
                            {triggerLabel(runner)}
                          </>
                        ) : (
                          <span className="text-ink-500">вручную</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[9px] text-ink-400">
                        повторов при сбое: {runner.maxRetries ?? 2}
                      </div>
                    </td>
                    <td className="px-3 py-1.5">{renderStatus(runner)}</td>
                    <td className="px-3 py-1.5 text-[10px] text-ink-600">
                      {runner.running ? (
                        <span className="text-sky-500">{formatWhen(runner.lastRunAt)}</span>
                      ) : (
                        formatWhen(runner.lastRunAt)
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-[10px] text-ink-600">
                      {runner.enabled === false || !runner.nextRunAt ? (
                        "—"
                      ) : (
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3 text-ink-400" />
                          {formatWhen(runner.nextRunAt)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="text-[11px] text-ink-700">
                        {runner.stats?.totalRuns || 0}
                        <span className="mx-1 text-ink-300">/</span>
                        <span className={runner.stats?.totalErrors ? "text-rose-500" : "text-ink-500"}>
                          {runner.stats?.totalErrors || 0}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5">{renderActions(runner)}</td>
                  </tr>
                ))}
                </tbody>
                  </table>
                </div>
              </>
            )}
            {/* M9/7.3: отчёты каталогов без задачи — открыть самый новый / скрыть все. */}
            {orphanOwners.length > 0 && (
              <div className="runner-orphans">
                <div className="runner-orphans-row">
                  <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="runner-orphans-num">{orphanReportsTotal}</span>
                  <span
                    className="runner-orphans-label"
                    title={orphanOwners.map((owner) => owner.id).join(" · ")}
                  >
                    {plural(orphanReportsTotal, ["отчёт", "отчёта", "отчётов"])} без задачи ·{" "}
                    {orphanOwners.length} {plural(orphanOwners.length, ["каталог", "каталога", "каталогов"])} без
                    файла ранера
                  </span>
                  <button
                    type="button"
                    onClick={() => openNewestOrphan()}
                    disabled={!newestOrphan}
                    className="runner-row-action"
                    title="Открыть самый новый отчёт без задачи"
                  >
                    <FileText aria-hidden="true" />
                    Открыть
                  </button>
                  <button
                    type="button"
                    onClick={() => void hideOrphanReports()}
                    disabled={inflight.has("hide-orphans")}
                    className="runner-row-action is-danger"
                    title="Скрыть все отчёты без задачи (файлы останутся на диске)"
                  >
                    {inflight.has("hide-orphans") ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 aria-hidden="true" />
                    )}
                    Удалить
                  </button>
                </div>
              </div>
            )}
            <div className="runner-trash">
              <button
                type="button"
                onClick={() => setTrashOpen((value) => !value)}
                className="runner-trash-head"
                aria-expanded={trashOpen}
              >
                <ChevronRight aria-hidden="true" />
                Недавно удалённые
                <span className="runner-trash-head-count">{trash.length}</span>
              </button>
              {trashOpen &&
                (trashError ? (
                  <RunnerInlineError
                    error={trashError.error}
                    reason={trashError.reason}
                    onRetry={() => void loadTrash()}
                    onOpenLogs={() => void handleOpenLogs()}
                  />
                ) : trash.length === 0 ? (
                  <div className="runner-trash-empty">
                    Пусто. Удалённые раннеры и их отчёты хранятся 30 дней.
                  </div>
                ) : (
                  <div className="runner-trash-list">
                    {/* Ключ строки — адрес записи: main хранит НЕСКОЛЬКО записей с одним id
                        (удалили → восстановили → удалили снова), и `key={entry.id}` давал дубли. */}
                    {trash.map((entry) => (
                      <div className="runner-trash-row" key={entry.entryName || entry.id}>
                        <span className="runner-trash-name" title={entry.name}>
                          {entry.name}
                        </span>
                        <span className="runner-trash-meta">{formatWhen(entry.deletedAt)}</span>
                        <span className="runner-trash-meta">
                          · {entry.reportCount} {plural(entry.reportCount, ["отчёт", "отчёта", "отчётов"])}
                        </span>
                        <span className="runner-trash-actions">
                          <button
                            type="button"
                            onClick={() => void handleRestore(entry.id, entry.name)}
                            disabled={inflight.has(`restore:${entry.id}`)}
                            className="runner-row-action"
                          >
                            {inflight.has(`restore:${entry.id}`) ? (
                              <Loader2 className="animate-spin" aria-hidden="true" />
                            ) : (
                              <RotateCcw aria-hidden="true" />
                            )}
                            Восстановить
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirm({ kind: "delete-trash", entry, error: null })}
                            disabled={inflight.has(`delete:${entry.id}`)}
                            className="runner-row-action is-danger"
                          >
                            <Trash2 aria-hidden="true" />
                            Удалить навсегда
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          </>
        ) : (
          <div className="runner-reports flex h-full min-h-0 flex-col">
            <div className="flex items-center gap-2 border-b border-ink-200 px-4 py-2">
              <button
                type="button"
                onClick={() => setTab("runners")}
                className="flex h-7 items-center gap-1 rounded-md border border-ink-300 px-2 text-[10px] text-ink-700 hover:bg-ink-100"
              >
                <ChevronLeft className="h-3 w-3" />
                Ранеры
              </button>
              <div className="min-w-0 flex-1">
                <select
                  value={selectedRunnerId || ""}
                  onChange={(event) => {
                    const id = event.target.value;
                    if (!id) return;
                    setSelectedRunnerId(id);
                    closeReport();
                  }}
                  className="theme-input h-7 max-w-[300px] rounded-md px-2 text-[11px] outline-none"
                  aria-label="Владелец отчётов"
                >
                  {!selectedRunnerId && <option value="">— выберите ранера —</option>}
                  {runners.length > 0 && (
                    <optgroup label="Раннеры">
                      {runners.map((runner) => (
                        <option key={runner.id} value={runner.id}>
                          {runner.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {orphanOwners.length > 0 && (
                    <optgroup label="Отчёты без задачи">
                      {orphanOwners.map((owner) => (
                        <option key={owner.id} value={owner.id}>
                          Без задачи · {owner.id} · {owner.count}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => selectedRunnerId && void loadReports(selectedRunnerId)}
                className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100"
                title="Обновить отчёты"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
            {reportsError && reports.length > 0 && (
              <RunnerInlineError
                error={reportsError.error}
                reason={reportsError.reason}
                onRetry={() => selectedRunnerId && void loadReports(selectedRunnerId)}
                onOpenLogs={() => void handleOpenLogs()}
              />
            )}
            {reportsLoading ? (
              <div className="flex items-center justify-center gap-2 p-8 text-[12px] text-ink-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Загрузка отчётов…
              </div>
            ) : reportsError && reports.length === 0 ? (
              <RunnerLoadError
                error={reportsError.error}
                reason={reportsError.reason}
                onRetry={() => selectedRunnerId && void loadReports(selectedRunnerId)}
                onOpenLogs={() => void handleOpenLogs()}
              />
            ) : reports.length === 0 ? (
              <div className="p-10 text-center">
                <div className="text-[13px] font-medium text-ink-800">Отчётов пока нет</div>
                <div className="mx-auto mt-1 max-w-sm text-[11px] text-ink-500">
                  {selectedRunnerId
                    ? ownerIsOrphan(selectedRunnerId)
                      ? "В каталоге без задачи отчётов нет — он появится после первого запуска."
                      : `Ранер «${ownerLabel(selectedRunnerId)}» ещё не запускался. Отчёт появится после первого запуска.`
                    : "Выберите ранера, чтобы увидеть его отчёты"}
                </div>
                {selectedRunner && (
                  <button
                    type="button"
                    onClick={() => void handleRun(selectedRunner)}
                    className="theme-primary mt-4 inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[11px] font-medium"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Запустить сейчас
                  </button>
                )}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <div className="min-h-0 flex-1 overflow-auto border-r border-ink-200 lg:max-w-[46%] scrollbar-thin">
                  {/*
                    M11/A7: список строится по `_index.json`, где есть только
                    id/status/startedAt/finishedAt/toolCount/modelName. `summary`,
                    `trigger` и `message` в индексе отсутствуют — строка их не
                    читает (иначе каждая строка была бы «пустым отчётом»).
                    Статус нормализуется по M1 (`normalizeReportStatus`).
                  */}
                  {reports.map((report) => {
                    const normalized = normalizeReportStatus(report, reportStatusCtx);
                    const status = normalized.status;
                    const startedAt = numberOrNull(report.startedAt);
                    const finishedAt = numberOrNull(report.finishedAt);
                    const toolCount = numberOrNull(report.toolCount) ?? 0;
                    const modelName = String(report.modelName ?? "").trim();
                    // Индекс main подставляет `startedAt: 0`, когда времени в теле нет:
                    // длительность считаем только по настоящей отметке (иначе 0 дал бы «XXч»).
                    const durationMs =
                      startedAt != null && startedAt > 0 && finishedAt != null
                        ? Math.max(0, finishedAt - startedAt)
                        : null;
                    // `unknown` — дефолт индекса main для записи без статуса:
                    // «идёт…» показываем только для незавершённого известного статуса.
                    const live =
                      durationMs == null && !isTerminal(status) && status !== "unknown";
                    const stale = staleReasonLabel(normalized.staleReason);
                    return (
                      <button
                        key={report.id}
                        type="button"
                        onClick={() => void handleOpenReport(report.runnerId, report.id)}
                        className={`block w-full border-b border-ink-100 px-3 py-1.5 text-left transition-colors hover:bg-ink-50 ${
                          selectedReport?.id === report.id ? "bg-accent-muted" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`runner-chip ${statusChipClass(status)}`.trim()}
                            title={stale || undefined}
                          >
                            {statusLabel(status)}
                          </span>
                          {modelName && (
                            <span
                              className="runner-chip min-w-0 max-w-[60%] truncate text-ink-500"
                              title={modelName}
                            >
                              {modelName}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[9px] text-ink-400">
                          <span title="Начало">{formatWhen(startedAt)}</span>
                          {durationMs != null ? (
                            <span>· {formatDuration(durationMs)}</span>
                          ) : live ? (
                            <span className="text-sky-500">· идёт…</span>
                          ) : null}
                          <span>· инструментов: {toolCount}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="min-h-0 flex-1 overflow-auto scrollbar-thin">
                  {reportError ? (
                    <RunnerInlineError
                      error={reportError.error}
                      reason={reportError.reason}
                      onRetry={() => {
                        if (!selectedReport && reports[0]) {
                          void handleOpenReport(reports[0].runnerId, reports[0].id);
                        }
                      }}
                      onOpenLogs={() => void handleOpenLogs()}
                    />
                  ) : selectedReport ? (
                    <ReportView
                      key={`${selectedReport.runnerId}:${selectedReport.id}`}
                      report={selectedReport}
                      textTotal={selectedTextTotal}
                      fullText={textFull}
                      loadingFull={textLoading}
                      savingTxt={savingTxt}
                      hiding={inflight.has(`hide-report:${selectedReport.id}`)}
                      onLoadFull={() => void handleLoadFullText()}
                      onDownload={() => void handleDownloadTxt()}
                      onHide={() => void hideReportWithUndo(selectedReport.runnerId, selectedReport.id)}
                    />
                  ) : (
                    <div className="p-10 text-center text-[12px] text-ink-500">
                      Выберите отчёт слева
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {menu && menuRunner &&
        createPortal(
          <div
            role="menu"
            ref={menuRef}
            style={{ top: menu.top, left: menu.left }}
            className="runner-menu is-fixed"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>("button[role='menuitem']")
              );
              if (items.length === 0) return;
              const index = items.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                event.key === "ArrowDown"
                  ? (index + 1) % items.length
                  : (index - 1 + items.length) % items.length;
              items[next]?.focus();
            }}
          >
            <button
              type="button"
              role="menuitem"
              autoFocus
              onClick={() => {
                setMenu(null);
                setEditor({ mode: "edit", runner: menuRunner });
              }}
              className="runner-menu-item"
            >
              <Pencil className="h-3 w-3" />
              Изменить
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                void handleToggleEnabled(menuRunner);
              }}
              disabled={inflight.has(`toggle:${menuRunner.id}`)}
              className="runner-menu-item"
            >
              {menuRunner.enabled ? <Power className="h-3 w-3" /> : <PowerOff className="h-3 w-3" />}
              {menuRunner.enabled ? "Выключить" : "Включить"}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onSendToRunner?.(menuRunner.id);
              }}
              disabled={!onSendToRunner}
              className="runner-menu-item"
            >
              <Send className="h-3 w-3" />
              Отправить запрос
              <span className="ml-auto text-[9px] text-ink-500">Ctrl+R</span>
            </button>
            <div className="runner-menu-sep" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                void openDeleteRunner(menuRunner);
              }}
              className="runner-menu-item is-danger"
            >
              <Trash2 className="h-3 w-3" />
              Удалить
            </button>
          </div>,
          document.body
        )}

      {confirm && (
        <RunnerDeleteDialog
          state={confirm}
          reportCount={confirm.kind === "delete-runner" ? confirm.reportCount : confirm.entry.reportCount}
          counting={confirm.kind === "delete-runner" ? confirm.counting : false}
          busy={inflight.has(
            confirm.kind === "delete-runner" ? `delete:${confirm.runner.id}` : `delete:${confirm.entry.id}`
          )}
          onCancel={() => setConfirm(null)}
          onSoft={() => {
            if (confirm.kind === "delete-runner") void performSoftDelete(confirm.runner);
          }}
          onHard={() => {
            if (confirm.kind === "delete-runner") {
              if (confirm.stage === "soft") {
                setConfirm({ ...confirm, stage: "hard" });
                return;
              }
              void performHardDeleteRunner(confirm.runner.id, confirm.runner.name);
              return;
            }
            void performHardDeleteTrash(confirm.entry);
          }}
          onBack={() => {
            if (confirm.kind === "delete-runner") setConfirm({ ...confirm, stage: "soft" });
          }}
        />
      )}

      {editor && (
        <RunnerEditorModal
          editor={editor}
          models={providerConfig.models}
          defaultModelId={providerConfig.selectedModelId || ""}
          rootPath={rootPath}
          projectName={projectName}
          creating={inflight.has("create")}
          onClose={() => setEditor(null)}
          onCreate={handleCreateRunner}
          onSave={handleSaveEditor}
        />
      )}
    </div>
  );
};
export { RunnerWorkspace };
