import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Bot,
  Camera,
  Code2,
  Cpu,
  GitBranch,
  Globe,
  RefreshCw,
  Search,
  Snowflake,
  Terminal,
  Trash2,
  User,
} from "lucide-react";
import { CliAgentIcon } from "../clifast/CliAgentIcon";
import {
  DonutRingChart,
  RadarBalanceChart,
  SmoothAreaChart,
  VerticalBarHistogram,
} from "./ProfileCharts";
import type { ProfileSnapshot } from "../../types/profile";
import {
  BarHistogram,
  BubblePack,
  DotMatrix,
  FlowBands,
  HourClock,
  Mosaic,
  RadialBurst,
  SegBars,
  WireTerrain,
  YearDots,
  fmtShortNum,
} from "./ProfileViz";
import "./profileDash.css";
import HubBackButton from "../hub/HubBackButton";

type SubTabId = "tree" | "overview" | "clifast" | "proxy" | "coding";

interface TelemetrySnapshot {
  firstSeenAt: number;
  updatedAt: number;
  bio: string;
  appStarts: number;
  proxyStarts: number;
  cliFastOpens: number;
  cliFastTerminalsCreated: number;
  codingOpens: number;
  chatRuns: number;
  hourlyActivity: number[];
  topAgents: Array<{ id: string; name: string; accent: string; count: number; lastAt: number }>;
  topCommands: Array<{ command: string; count: number; lastAt: number }>;
  daily: Record<
    string,
    { proxyStarts: number; cliCommands: number; cliAgents: number; chatRuns: number; opens: number }
  >;
}

interface UsageCountersSnapshot {
  counters?: {
    filesCreated?: number;
    linesAdded?: number;
    linesRemoved?: number;
    terminalsOpened?: number;
    toolCalls?: number;
    toolErrors?: number;
    userPromptChars?: number;
    userPrompts?: number;
  };
  tools?: Array<{ name: string; calls: number; errors: number }> | Record<string, { calls: number; errors: number }>;
  daily?: Record<
    string,
    {
      toolCalls: number;
      promptChars: number;
      filesCreated: number;
      linesAdded: number;
      linesRemoved: number;
      terminals: number;
    }
  >;
}

interface ProxyUsageSnapshot {
  totals?: {
    requests?: number;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  byModel?: Record<
    string,
    {
      requests?: number;
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }
  >;
  byProvider?: Record<
    string,
    {
      requests?: number;
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }
  >;
  byDay?: Record<
    string,
    {
      requests?: number;
      totalTokens?: number;
    }
  >;
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("ru-RU");
}

function fmtShort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtAgo(ts?: number): string {
  if (!ts) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return "только что";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} мин назад`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} ч назад`;
  return `${Math.floor(hr / 24)} дн назад`;
}

/** Monochrome subtle winter snowfall overlay (zero bright colors) */
const SNOWFLAKES = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  left: `${((i * 47 + 13) % 98) + 1}%`,
  delay: `${((i * 1.37) % 9).toFixed(2)}s`,
  dur: `${(11 + (i % 7) * 2.2).toFixed(1)}s`,
  size: `${2 + (i % 3)}px`,
  opacity: 0.14 + (i % 4) * 0.07,
}));

const WinterFrostLayer: React.FC = () => (
  <div className="ph-snow-layer" aria-hidden="true">
    {SNOWFLAKES.map((f) => (
      <span
        key={f.id}
        className="ph-snowflake"
        style={{
          left: f.left,
          width: f.size,
          height: f.size,
          opacity: f.opacity,
          animationDelay: f.delay,
          animationDuration: f.dur,
        }}
      />
    ))}
  </div>
);

/** Clean monochrome SVG Wave / Area chart */
const WaveLineChart: React.FC<{
  values: number[];
  labels: string[];
  height?: number;
  unit?: string;
}> = ({ values, labels, height = 170, unit = "" }) => {
  const width = 760;
  const padX = 28;
  const padY = 20;
  const maxVal = Math.max(1, ...values);

  const pts = values.map((v, idx) => {
    const x = padX + (idx / Math.max(1, values.length - 1)) * (width - padX * 2);
    const y = height - padY - (v / maxVal) * (height - padY * 2);
    return { x, y, v, label: labels[idx] || "" };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L ${pts[pts.length - 1]?.x.toFixed(1) || padX} ${height - padY} L ${padX} ${height - padY} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="ph-wave-svg" preserveAspectRatio="none">
      <defs>
        <linearGradient id="ph-wave-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
          <stop offset="100%" stopColor="rgba(255,255,255,0.0)" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((r) => {
        const y = height - padY - r * (height - padY * 2);
        return (
          <line
            key={r}
            x1={padX}
            y1={y}
            x2={width - padX}
            y2={y}
            stroke="rgba(255,255,255,0.06)"
            strokeDasharray="3 5"
          />
        );
      })}
      <path d={areaPath} fill="url(#ph-wave-fill)" />
      <path d={linePath} fill="none" stroke="#f1f1f0" strokeWidth="1.8" />
      {pts.map((p, i) => (
        <g key={i}>
          {p.v > 0 && (
            <circle cx={p.x} cy={p.y} r="2.6" fill="#f1f1f0" stroke="#141413" strokeWidth="1" />
          )}
          {(i % Math.max(1, Math.floor(pts.length / 8)) === 0 || i === pts.length - 1) && (
            <text
              x={p.x}
              y={height - 4}
              textAnchor="middle"
              className="ph-wave-axis"
            >
              {p.label}
            </text>
          )}
        </g>
      ))}
      <text x={padX} y={13} className="ph-wave-axis">
        {`max: ${fmtShort(maxVal)}${unit ? ` ${unit}` : ""}`}
      </text>
    </svg>
  );
};

export const ProfileHubWorkspace: React.FC<{ onBackToHub?: () => void }> = ({
  onBackToHub,
}) => {
  const [subTab, setSubTab] = useState<SubTabId>("tree");
  const [profile, setProfile] = useState<ProfileSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [usageStats, setUsageStats] = useState<UsageCountersSnapshot | null>(null);
  const [proxyUsage, setProxyUsage] = useState<ProxyUsageSnapshot | null>(null);
  const [cliFilter, setCliFilter] = useState("");
  const [toolFilter, setToolFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const [editingNick, setEditingNick] = useState(false);
  const [draftNick, setDraftNick] = useState("");
  const [editingBio, setEditingBio] = useState(false);
  const [draftBio, setDraftBio] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  const handleResetStats = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      window.setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    setConfirmReset(false);
    await window.lopster?.telemetryResetStats?.();
    await window.lopster?.proxyResetUsageStats?.().catch(() => null);
    void loadAll();
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, tRes, uRes] = await Promise.all([
        window.lopster?.profileGetSnapshot?.({ preset: "1y" }).catch(() => null),
        window.lopster?.telemetryGetFullStats?.().catch(() => null),
        window.lopster?.proxyGetUsageStats?.().catch(() => null),
      ]);
      if (pRes?.ok) setProfile(pRes);
      if (tRes?.ok && tRes.telemetry) setTelemetry(tRes.telemetry);
      if (tRes?.ok && tRes.usage) setUsageStats(tRes.usage as UsageCountersSnapshot);
      if (uRes?.ok && uRes.usage) setProxyUsage(uRes.usage as ProxyUsageSnapshot);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const unsub = window.lopster?.onProfileChanged?.(() => void loadAll());
    return () => unsub?.();
  }, [loadAll]);

  const nick = profile?.profile?.nick || "ComposeVC";
  const avatarObj = profile?.profile?.avatar;
  const bannerObj = profile?.profile?.banner;
  const avatarSrc = avatarObj && avatarObj.available && avatarObj.url ? avatarObj.url : null;
  const bannerSrc = bannerObj && bannerObj.available && bannerObj.url ? bannerObj.url : null;
  const bio = telemetry?.bio || "ComposeVC Engineer";

  const commitNick = async () => {
    setEditingNick(false);
    const clean = draftNick.trim();
    if (!clean || clean === nick) return;
    await window.lopster?.profileSetNick?.({ nick: clean });
    void loadAll();
  };

  const commitBio = async () => {
    setEditingBio(false);
    const clean = draftBio.trim();
    if (clean === bio) return;
    await window.lopster?.telemetrySetBio?.(clean);
    void loadAll();
  };

  // Aggregated metrics
  const totalTokens = Number(proxyUsage?.totals?.totalTokens || 0);
  const inputTokens = Number(proxyUsage?.totals?.inputTokens || 0);
  const outputTokens = Number(proxyUsage?.totals?.outputTokens || 0);
  const totalRequests = Number(proxyUsage?.totals?.requests || 0);
  const filesCreated = Number(usageStats?.counters?.filesCreated || 0);
  const linesAdded = Number(usageStats?.counters?.linesAdded || 0);
  const linesRemoved = Number(usageStats?.counters?.linesRemoved || 0);
  const userPromptChars = Number(usageStats?.counters?.userPromptChars || 0);
  const totalToolCalls = useMemo(() => {
    const fromUsage = Number(usageStats?.counters?.toolCalls || 0);
    if (fromUsage > 0) return fromUsage;
    const days = profile?.days || {};
    let sum = 0;
    for (const d of Object.values(days)) {
      sum += Number(d?.toolCalls || 0);
    }
    return sum;
  }, [profile, usageStats]);
  const topTools = useMemo(() => {
    const raw = usageStats?.tools;
    if (Array.isArray(raw)) {
      return raw
        .map((item) => ({
          name: String(item?.name || "unknown"),
          count: Number(item?.calls || 0),
          errors: Number(item?.errors || 0),
        }))
        .sort((a, b) => b.count - a.count);
    }
    const entries = Object.entries(raw || {});
    return entries
      .map(([name, v]) => ({
        name,
        count: Number(v?.calls || 0),
        errors: Number(v?.errors || 0),
      }))
      .sort((a, b) => b.count - a.count);
  }, [usageStats]);
  const activeDays = useMemo(() => {
    const keys = new Set([
      ...Object.keys(profile?.days || {}),
      ...Object.keys(telemetry?.daily || {}),
    ]);
    return Math.max(1, keys.size);
  }, [profile, telemetry]);
  const streakDays = useMemo(() => {
    let streak = 0;
    const now = new Date();
    for (let i = 0; i < 365; i += 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const hasP = Boolean(profile?.days?.[key]?.opens || profile?.days?.[key]?.toolCalls);
      const hasT = Boolean(telemetry?.daily?.[key]);
      if (hasP || hasT) streak += 1;
      else if (i > 0) break;
    }
    return Math.max(1, streak);
  }, [profile, telemetry]);

  const hourly = telemetry?.hourlyActivity || new Array(24).fill(0);
  const peakHour = useMemo(() => {
    let best = 0;
    for (let i = 1; i < hourly.length; i += 1) {
      if (hourly[i] > hourly[best]) best = i;
    }
    return best;
  }, [hourly]);

  const topProviders = useMemo(() => {
    const entries = Object.entries(proxyUsage?.byProvider || {});
    return entries
      .map(([name, v]) => ({
        name,
        tokens: Number(v?.totalTokens || 0),
        requests: Number(v?.requests || 0),
      }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 12);
  }, [proxyUsage]);

  const topModels = useMemo(() => {
    const entries = Object.entries(proxyUsage?.byModel || {});
    return entries
      .map(([name, v]) => ({
        name,
        tokens: Number(v?.totalTokens || 0),
        requests: Number(v?.requests || 0),
        input: Number(v?.inputTokens || 0),
        output: Number(v?.outputTokens || 0),
      }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 15);
  }, [proxyUsage]);

  // 365-day monochrome heatmap
  const heatmapDays = useMemo(() => {
    const days: Array<{ key: string; count: number }> = [];
    const opensSeries = profile?.series?.find((s) => s.id === "opens");
    const opensMap = new Map<string, number>();
    for (const pt of opensSeries?.points || []) {
      if (pt.date) opensMap.set(pt.date, Number(pt.value || 0));
    }

    const now = new Date();
    for (let i = 181; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const tDay = telemetry?.daily?.[key];
      const count =
        (opensMap.get(key) || 0) +
        (tDay ? tDay.cliCommands + tDay.cliAgents + tDay.proxyStarts + tDay.chatRuns : 0);
      days.push({ key, count });
    }
    return days;
  }, [profile, telemetry]);

  const heatmapMax = Math.max(1, ...heatmapDays.map((d) => d.count));

  // Daily trend (last 14 days across all subsystems)
  const last14Days = useMemo(() => {
    const usageDailyMap = new Map<string, { toolCalls: number; promptChars: number; filesCreated: number }>();
    const rawUsageDaily = usageStats?.daily;
    if (Array.isArray(rawUsageDaily)) {
      for (const item of rawUsageDaily as Array<{ date?: string; toolCalls?: number; promptChars?: number; filesCreated?: number }>) {
        if (item?.date) {
          usageDailyMap.set(item.date, {
            toolCalls: Number(item.toolCalls || 0),
            promptChars: Number(item.promptChars || 0),
            filesCreated: Number(item.filesCreated || 0),
          });
        }
      }
    } else if (rawUsageDaily && typeof rawUsageDaily === "object") {
      for (const [k, v] of Object.entries(rawUsageDaily)) {
        usageDailyMap.set(k, {
          toolCalls: Number(v?.toolCalls || 0),
          promptChars: Number(v?.promptChars || 0),
          filesCreated: Number(v?.filesCreated || 0),
        });
      }
    }

    const res: Array<{
      label: string;
      total: number;
      tokens: number;
      requests: number;
      cliCommands: number;
      cliAgents: number;
      chatRuns: number;
      toolCalls: number;
    }> = [];
    const now = new Date();
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const label = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
      const td = telemetry?.daily?.[key];
      const pd = proxyUsage?.byDay?.[key];
      const ud = usageDailyMap.get(key);
      res.push({
        label,
        total: (td ? td.opens + td.proxyStarts + td.cliCommands + td.chatRuns : 0) + (ud?.toolCalls || 0),
        tokens: Number(pd?.totalTokens || 0),
        requests: Number(pd?.requests || 0),
        cliCommands: Number(td?.cliCommands || 0),
        cliAgents: Number(td?.cliAgents || 0),
        chatRuns: Number(td?.chatRuns || 0),
        toolCalls: Number(ud?.toolCalls || 0),
      });
    }
    return res;
  }, [telemetry, proxyUsage, usageStats]);

  const toolCategorySlices = useMemo(() => {
    const buckets: Record<string, number> = {
      Файлы: 0,
      Поиск: 0,
      Терминал: 0,
      Память: 0,
      Сеть: 0,
      Прочее: 0,
    };
    for (const t of topTools) {
      const n = t.name.toLowerCase();
      if (["read_file", "edit_file", "create_file", "list_dir", "archive"].includes(n)) buckets["Файлы"] += t.count;
      else if (["grep"].includes(n)) buckets["Поиск"] += t.count;
      else if (["bash", "bash_read", "wsl", "git"].includes(n)) buckets["Терминал"] += t.count;
      else if (["memory_search", "memory_write", "think", "compact_history"].includes(n)) buckets["Память"] += t.count;
      else if (["web_search", "web_fetch", "freeserp", "http", "shodan", "shapi", "urlscan", "tor"].includes(n)) buckets["Сеть"] += t.count;
      else buckets["Прочее"] += t.count;
    }
    return Object.entries(buckets)
      .filter(([, v]) => v > 0)
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [topTools]);

  // ── Single-page dashboard data ──
  const providerFlows = useMemo(
    () =>
      Object.entries(proxyUsage?.byProvider || {})
        .map(([name, v]) => ({ name, input: Number(v?.inputTokens || 0), output: Number(v?.outputTokens || 0) }))
        .filter((p) => p.input + p.output > 0)
        .sort((a, b) => b.input + b.output - (a.input + a.output))
        .slice(0, 7),
    [proxyUsage]
  );
  const matrixRows = useMemo(
    () => [
      { label: "Токены", values: last14Days.map((d) => d.tokens) },
      { label: "Запросы", values: last14Days.map((d) => d.requests) },
      { label: "Чаты", values: last14Days.map((d) => d.chatRuns) },
      { label: "Туллы", values: last14Days.map((d) => d.toolCalls) },
      { label: "CLI команды", values: last14Days.map((d) => d.cliCommands) },
      { label: "CLI агенты", values: last14Days.map((d) => d.cliAgents) },
    ],
    [last14Days]
  );
  const tokensSeries = last14Days.map((d) => d.tokens);
  const histValues = tokensSeries.some((v) => v > 0) ? tokensSeries : last14Days.map((d) => d.total);
  const histUnit = tokensSeries.some((v) => v > 0) ? "токенов" : "событий";
  const modelSegments = topModels.slice(0, 7).map((m) => ({ label: m.name, value: m.tokens }));
  const filteredTools = topTools.filter((t) => t.name.toLowerCase().includes(toolFilter.trim().toLowerCase()));
  const agents = telemetry?.topAgents || [];
  const commands = (telemetry?.topCommands || []).filter((c) =>
    c.command.toLowerCase().includes(cliFilter.trim().toLowerCase())
  );
  const linesTotal = Math.max(1, linesAdded + linesRemoved);
  const sinceLabel = telemetry?.firstSeenAt
    ? new Date(telemetry.firstSeenAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })
    : "—";

  const sections = [
    { id: "overview", label: "Обзор" },
    { id: "activity", label: "Активность" },
    { id: "models", label: "Модели" },
    { id: "tools", label: "Туллы" },
    { id: "cli", label: "Терминал" },
    { id: "code", label: "Код" },
  ];
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [activeSection, setActiveSection] = useState("overview");
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const id = (vis[0]?.target as HTMLElement | undefined)?.dataset.section;
        if (id) setActiveSection(id);
      },
      { root, rootMargin: "-25% 0px -65% 0px" }
    );
    root.querySelectorAll<HTMLElement>("[data-section]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  const goTo = (id: string) =>
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-section="${id}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });

  const kpi = (label: string, value: string, sub?: string) => (
    <div className="pd-kpi" key={label}>
      <span className="pd-kpi-label">{label}</span>
      <span className="pd-kpi-value">{value}</span>
      {sub ? <span className="pd-kpi-sub">{sub}</span> : null}
    </div>
  );
  const secHead = (index: string, title: string, sub: string) => (
    <div className="pd-sec-head">
      <span className="pd-sec-index">{index}</span>
      <h2 className="pd-sec-title">{title}</h2>
      <span className="pd-sec-sub">{sub}</span>
    </div>
  );

  return (
    <div className="pd-root">
      <nav className="pd-topnav" aria-label="Разделы профиля">
        <div className="pd-brand">
          <span className="pd-brand-ava">
            {avatarSrc ? <img src={avatarSrc} alt="" /> : <User className="w-3.5 h-3.5 opacity-60" />}
          </span>
          <span className="pd-brand-name">{nick}</span>
        </div>
        <div className="pd-links">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`pd-link${activeSection === s.id ? " is-active" : ""}`}
              onClick={() => goTo(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="pd-nav-right">
          <button type="button" className="pd-btn" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw className={`w-3.5 h-3.5${loading ? " animate-spin" : ""}`} />
            Обновить
          </button>
          <button
            type="button"
            className={`pd-btn${confirmReset ? " is-confirm" : ""}`}
            disabled={loading}
            onClick={() => void handleResetStats()}
            title="Обнулить статистику (ник, био, аватар и баннер сохранятся)"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmReset ? "Точно сбросить?" : "Сбросить"}
          </button>
        </div>
      </nav>

      <div className="pd-scroll" ref={scrollRef}>
        {/* 01 — Overview */}
        <section className="pd-section pd-hero" data-section="overview">
          {bannerSrc ? <div className="pd-hero-banner" style={{ backgroundImage: `url(${bannerSrc})` }} /> : null}
          <div className="pd-identity">
            <button
              type="button"
              className="pd-avatar"
              title="Сменить аватар"
              onClick={() => void window.lopster?.profileSetAsset?.({ kind: "avatar" }).then(() => void loadAll())}
            >
              {avatarSrc ? <img src={avatarSrc} alt="" /> : <User className="w-6 h-6" />}
              <span className="pd-avatar-over">
                <Camera className="w-4 h-4" />
              </span>
            </button>
            <div className="min-w-0">
              <div className="pd-tagline">
                <span className="pd-tag">Profile</span>
                <span className="pd-tag is-ghost">с нами с {sinceLabel}</span>
              </div>
              {editingNick ? (
                <input
                  autoFocus
                  className="pd-edit pd-nick"
                  value={draftNick}
                  maxLength={40}
                  onChange={(e) => setDraftNick(e.target.value)}
                  onBlur={() => void commitNick()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitNick();
                    if (e.key === "Escape") setEditingNick(false);
                  }}
                />
              ) : (
                <h1
                  className="pd-nick"
                  title="Нажми, чтобы изменить ник"
                  onClick={() => {
                    setDraftNick(nick);
                    setEditingNick(true);
                  }}
                >
                  {nick}
                </h1>
              )}
              {editingBio ? (
                <input
                  autoFocus
                  className="pd-edit pd-bio"
                  value={draftBio}
                  maxLength={160}
                  onChange={(e) => setDraftBio(e.target.value)}
                  onBlur={() => void commitBio()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitBio();
                    if (e.key === "Escape") setEditingBio(false);
                  }}
                />
              ) : (
                <div
                  className="pd-bio"
                  title="Нажми, чтобы изменить описание"
                  onClick={() => {
                    setDraftBio(bio);
                    setEditingBio(true);
                  }}
                >
                  {bio}
                </div>
              )}
            </div>
            <div className="pd-banner-actions">
              <button
                type="button"
                className="pd-btn"
                onClick={() => void window.lopster?.profileSetAsset?.({ kind: "banner" }).then(() => void loadAll())}
              >
                <Camera className="w-3.5 h-3.5" />
                Баннер
              </button>
              {bannerSrc ? (
                <button
                  type="button"
                  className="pd-btn"
                  onClick={() => void window.lopster?.profileClearAsset?.({ kind: "banner" }).then(() => void loadAll())}
                >
                  Убрать
                </button>
              ) : null}
            </div>
          </div>

          <WireTerrain values={heatmapDays.map((d) => d.count)} cols={26} height={440}>
            <div className="pd-hud is-left">
              <div className="pd-hud-cap">Всего токенов</div>
              <div className="pd-hud-rule" />
              <div className="pd-hud-val">{fmtShortNum(totalTokens)}</div>
              <div className="pd-hud-note">
                {fmtShortNum(inputTokens)} input · {fmtShortNum(outputTokens)} output
              </div>
            </div>
            <div className="pd-hud is-right">
              <div className="pd-hud-cap">Рельеф активности · 26 недель</div>
              <div className="pd-hud-rule" />
              <div className="pd-hud-note">
                Каждая вершина — день. Высота — сколько ты работал: заходы, прокси, CLI и чаты.
              </div>
            </div>
          </WireTerrain>

          <div className="pd-kpis">
            {kpi("Токены", fmtShortNum(totalTokens), `${fmtNum(totalRequests)} запросов`)}
            {kpi("Туллы", fmtShortNum(totalToolCalls), `${topTools.length} разных`)}
            {kpi("Чаты", fmtShortNum(telemetry?.chatRuns || 0), `${fmtNum(telemetry?.codingOpens || 0)} открытий coding`)}
            {kpi("Активных дней", fmtNum(activeDays), `${fmtNum(telemetry?.appStarts || 0)} запусков IDE`)}
            {kpi("Серия", `${streakDays} дн`, "дней подряд")}
            {kpi("Пик", `${String(peakHour).padStart(2, "0")}:00`, "самый активный час")}
          </div>
        </section>

        {/* 02 — Activity */}
        <section className="pd-section" data-section="activity">
          {secHead("02", "Активность", "последние 14 дней и полгода")}
          <div className="pd-grid">
            <div className="pd-card span-7">
              <div className="pd-card-head">
                <span className="pd-card-title">Матрица дня</span>
                <span className="pd-card-meta">размер точки — объём, самая яркая — максимум</span>
              </div>
              <DotMatrix rows={matrixRows} colLabels={last14Days.map((d) => d.label)} />
            </div>
            <div className="pd-card span-5">
              <div className="pd-card-head">
                <span className="pd-card-title">По дням</span>
                <span className="pd-card-meta">{histUnit}</span>
              </div>
              <div className="pd-big">
                <span className="pd-big-value">{fmtShortNum(histValues.reduce((s, v) => s + v, 0))}</span>
                <span className="pd-big-delta">за 14 дней</span>
              </div>
              <BarHistogram values={histValues} labels={last14Days.map((d) => d.label)} unit={histUnit} height={170} />
            </div>
            <div className="pd-card span-8">
              <div className="pd-card-head">
                <span className="pd-card-title">Полгода</span>
                <span className="pd-card-meta">каждый квадрат — день</span>
              </div>
              <YearDots days={heatmapDays} />
            </div>
            <div className="pd-card span-4">
              <div className="pd-card-head">
                <span className="pd-card-title">Сутки</span>
                <span className="pd-card-meta">активность по часам</span>
              </div>
              <HourClock hourly={hourly} />
            </div>
          </div>
        </section>

        {/* 03 — Models */}
        <section className="pd-section" data-section="models">
          {secHead("03", "Модели и провайдеры", "куда уходят токены")}
          <div className="pd-grid">
            <div className="pd-card span-5">
              <div className="pd-card-head">
                <span className="pd-card-title">Доля моделей</span>
                <span className="pd-card-meta">по токенам</span>
              </div>
              <RadialBurst
                segments={modelSegments}
                height={300}
                center={
                  <div>
                    <div className="pd-burst-num">{fmtShortNum(totalTokens)}</div>
                    <div className="pd-burst-cap">токенов</div>
                  </div>
                }
              />
              <div className="pd-legend">
                {modelSegments.slice(0, 5).map((m, i) => (
                  <div key={m.label} className="pd-legend-row">
                    <span className="pd-legend-sw" style={{ background: ["#ecebe6", "#c9c8c2", "#a2a19c", "#7d7c77", "#5b5a56"][i] }} />
                    <span className="pd-legend-name">{m.label}</span>
                    <span className="pd-legend-val">{fmtShortNum(m.value)}</span>
                  </div>
                ))}
                {!modelSegments.length ? <div className="pd-empty">Пока нет запросов через прокси</div> : null}
              </div>
            </div>
            <div className="pd-card span-7">
              <div className="pd-card-head">
                <span className="pd-card-title">Мозаика моделей</span>
                <span className="pd-card-meta">площадь — токены</span>
              </div>
              <Mosaic
                items={topModels.slice(0, 12).map((m) => ({
                  name: m.name,
                  value: m.tokens,
                  sub: `${fmtNum(m.requests)} запр.`,
                }))}
                height={420}
              />
            </div>
            <div className="pd-card span-12">
              <div className="pd-card-head">
                <span className="pd-card-title">Поток токенов</span>
                <span className="pd-card-meta">провайдер → input / output</span>
              </div>
              <FlowBands nodes={providerFlows} />
            </div>
          </div>
        </section>

        {/* 04 — Tools */}
        <section className="pd-section" data-section="tools">
          {secHead("04", "Туллы", "что агент делает руками")}
          <div className="pd-grid">
            <div className="pd-card span-7">
              <div className="pd-card-head">
                <span className="pd-card-title">Облако туллов</span>
                <span className="pd-card-meta">пунктир — были ошибки</span>
              </div>
              <BubblePack items={topTools} max={18} />
            </div>
            <div className="pd-card span-5">
              <div className="pd-card-head">
                <span className="pd-card-title">Категории</span>
                <span className="pd-card-meta">{fmtNum(totalToolCalls)} вызовов</span>
              </div>
              <SegBars items={toolCategorySlices.map((s) => ({ key: s.label, label: s.label, value: s.value }))} />
              <div style={{ height: 16 }} />
              <input
                className="pd-filter"
                placeholder="Найти тулл…"
                value={toolFilter}
                onChange={(e) => setToolFilter(e.target.value)}
              />
              <div className="pd-list">
                {filteredTools.map((t) => (
                  <div key={t.name} className="pd-list-row">
                    <span className="pd-list-name">{t.name}</span>
                    <span className="pd-list-sub">{t.errors > 0 ? `${t.errors} ош.` : ""}</span>
                    <span className="pd-list-val">{fmtNum(t.count)}</span>
                  </div>
                ))}
                {!filteredTools.length ? <div className="pd-empty">Ничего не найдено</div> : null}
              </div>
            </div>
          </div>
        </section>

        {/* 05 — CLI */}
        <section className="pd-section" data-section="cli">
          {secHead("05", "Терминал", "Cli-fast, агенты и команды")}
          <div className="pd-grid">
            <div className="pd-card span-7">
              <div className="pd-card-head">
                <span className="pd-card-title">CLI-агенты</span>
                <span className="pd-card-meta">
                  {fmtNum(telemetry?.cliFastOpens || 0)} открытий · {fmtNum(telemetry?.cliFastTerminalsCreated || 0)} терминалов
                </span>
              </div>
              <SegBars
                items={agents.slice(0, 8).map((a) => ({
                  key: a.id,
                  label: (
                    <>
                      <CliAgentIcon id={a.id} name={a.name} accent={a.accent} />
                      <span>{a.name}</span>
                    </>
                  ),
                  value: a.count,
                }))}
              />
            </div>
            <div className="pd-card span-5">
              <div className="pd-card-head">
                <span className="pd-card-title">Команды</span>
                <span className="pd-card-meta">частые запуски</span>
              </div>
              <input
                className="pd-filter"
                placeholder="Найти команду…"
                value={cliFilter}
                onChange={(e) => setCliFilter(e.target.value)}
              />
              <div className="pd-list">
                {commands.slice(0, 40).map((c) => (
                  <div key={c.command} className="pd-list-row">
                    <span className="pd-list-name">{c.command}</span>
                    <span className="pd-list-sub">{fmtAgo(c.lastAt)}</span>
                    <span className="pd-list-val">{fmtNum(c.count)}</span>
                  </div>
                ))}
                {!commands.length ? <div className="pd-empty">Команд пока нет</div> : null}
              </div>
            </div>
          </div>
        </section>

        {/* 06 — Code */}
        <section className="pd-section" data-section="code">
          {secHead("06", "Код", "что изменилось в проектах")}
          <div className="pd-grid">
            <div className="pd-card span-8">
              <div className="pd-card-head">
                <span className="pd-card-title">Строки</span>
                <span className="pd-card-meta">добавлено и удалено агентами</span>
              </div>
              <div className="pd-big">
                <span className="pd-big-value">{fmtShortNum(linesAdded + linesRemoved)}</span>
                <span className="pd-big-delta">строк затронуто</span>
              </div>
              <div className="pd-split">
                <div className="pd-split-add" style={{ width: `${(linesAdded / linesTotal) * 100}%` }} />
                <div className="pd-split-del" style={{ width: `${(linesRemoved / linesTotal) * 100}%` }} />
              </div>
              <div className="pd-split-legend">
                <span>
                  Добавлено<b>+{fmtNum(linesAdded)}</b>
                </span>
                <span>
                  Удалено<b>−{fmtNum(linesRemoved)}</b>
                </span>
              </div>
            </div>
            <div className="pd-card span-4">
              <div className="pd-card-head">
                <span className="pd-card-title">Файлы и промты</span>
              </div>
              <div className="pd-list" style={{ maxHeight: "none" }}>
                <div className="pd-list-row">
                  <span className="pd-list-name">Создано файлов</span>
                  <span />
                  <span className="pd-list-val">{fmtNum(filesCreated)}</span>
                </div>
                <div className="pd-list-row">
                  <span className="pd-list-name">Промтов отправлено</span>
                  <span />
                  <span className="pd-list-val">{fmtNum(Number(usageStats?.counters?.userPrompts || 0))}</span>
                </div>
                <div className="pd-list-row">
                  <span className="pd-list-name">Символов в промтах</span>
                  <span />
                  <span className="pd-list-val">{fmtShortNum(userPromptChars)}</span>
                </div>
                <div className="pd-list-row">
                  <span className="pd-list-name">Запусков прокси</span>
                  <span />
                  <span className="pd-list-val">{fmtNum(telemetry?.proxyStarts || 0)}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <footer className="pd-foot">
          <span>ComposeVC · profile</span>
          <span>обновлено {fmtAgo(telemetry?.updatedAt)}</span>
        </footer>
      </div>
    </div>
  );
};
