import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import { formatKeyCreated, type ProxyKey, type ProxySettingsData } from "./useProxySettingsData";

/* ── shared bits ─────────────────────────────────────────────────────────────────────── */

/** Legacy admin head — still used by the Logs tab. */
function PanelHead({ title, tag, children }: { title: string; tag?: string; children?: React.ReactNode }) {
  return (
    <div className="proxy-panel-head">
      <span className="text-[11px] font-medium text-ink-900">{title}</span>
      {tag ? <span className="pxa-tag">{tag}</span> : null}
      {children}
    </div>
  );
}

/** Card shell of the "vibe" settings layout (see vibeSettings.css). */
export function VbCard({
  title,
  sub,
  tools,
  accent,
  foot,
  children,
}: {
  /** Kept for API compatibility — cards render without icon tiles. */
  icon?: React.ReactNode;
  title: string;
  sub?: React.ReactNode;
  tools?: React.ReactNode;
  accent?: boolean;
  foot?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className={`vb-card ${accent ? "is-accent" : ""}`}>
      <header className="vb-card-head">
        <div className="vb-card-titles">
          <span className="vb-card-title">{title}</span>
          {sub ? <span className="vb-card-sub">{sub}</span> : null}
        </div>
        {tools ? <div className="vb-card-tools">{tools}</div> : null}
      </header>
      {children ? <div className="vb-card-body">{children}</div> : null}
      {foot ? <div className="vb-card-foot">{foot}</div> : null}
    </section>
  );
}

export function VbSwitch({
  on,
  label,
  hint,
  onChange,
  disabled,
}: {
  on: boolean;
  label: string;
  hint?: string;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="vb-switch-row">
      <div>
        <b>{label}</b>
        {hint ? <small>{hint}</small> : null}
      </div>
      <button
        type="button"
        className="vb-switch"
        aria-pressed={on}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!on)}
      >
        <i aria-hidden="true" />
      </button>
    </div>
  );
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied((cur) => (cur === id ? null : cur)), 1400);
    } catch {
      /* clipboard unavailable */
    }
  };
  return { copied, copy };
}

export function proxyBaseUrl(data: ProxySettingsData) {
  const cfg = data.config;
  return data.status?.baseUrl || cfg?.baseUrl || `http://${cfg?.host ?? "127.0.0.1"}:${cfg?.port ?? 8787}/v1`;
}

/* ── API keys ────────────────────────────────────────────────────────────────────────── */

export function KeysSection({ data }: { data: ProxySettingsData }) {
  const keys = data.config?.keys ?? [];
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  const { copied, copy } = useCopy();
  const baseUrl = proxyBaseUrl(data);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await window.lopster?.proxyCreateKey?.(label.trim() || "key");
      if (res?.ok && res.config) {
        data.setConfig(res.config);
        setLabel("");
      } else if (res?.error) {
        data.setError(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async (keyId: string) => {
    const res = await window.lopster?.proxyDeleteKey?.(keyId);
    if (res?.ok && res.config) data.setConfig(res.config);
  };

  const sampleKey = keys[0];
  const snippet = `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer ${sampleKey ? sampleKey.masked : "sk-…"}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"<model>","messages":[{"role":"user","content":"hi"}]}'`;
  const snippetCopy = sampleKey ? snippet.replace(sampleKey.masked, sampleKey.key) : snippet;

  return (
    <>
      <VbCard
        title="API keys"
        sub={`${keys.length} ${keys.length === 1 ? "key" : "keys"} · Authorization: Bearer sk-…`}
        accent
      >
        {keys.length === 0 ? (
          <div className="vb-empty">
            No keys yet — create the first one below.
          </div>
        ) : (
          <ChatMonoScroll className="vb-keys-scroll">
            <div className="vb-keys">
              {keys.map((k: ProxyKey) => (
                <div key={k.id} className="vb-key">
                  <div className="vb-key-main">
                    <b title={k.label}>{k.label}</b>
                    <code className={reveal[k.id] ? "is-revealed" : ""}>
                      {reveal[k.id] ? k.key : `${k.masked} · ${formatKeyCreated(k.createdAt)}`}
                    </code>
                  </div>
                  <span className="vb-key-actions">
                    <button
                      type="button"
                      className="vb-btn is-ghost is-icon is-sm"
                      title={reveal[k.id] ? "Hide key" : "Reveal key"}
                      onClick={() => setReveal((prev) => ({ ...prev, [k.id]: !prev[k.id] }))}
                    >
                      {reveal[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      className={`vb-btn is-ghost is-icon is-sm ${copied === k.id ? "is-ok" : ""}`}
                      title="Copy key"
                      onClick={() => void copy(k.key, k.id)}
                    >
                      {copied === k.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      className="vb-btn is-danger is-icon is-sm"
                      title="Delete key"
                      onClick={() => void remove(k.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </ChatMonoScroll>
        )}

        <div className="vb-divider" />

        <div className="vb-field">
          <span className="vb-label">New key</span>
          <div className="vb-inline">
            <input
              className="vb-input"
              value={label}
              placeholder="laptop, agent-2, ci-bot"
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void create();
              }}
            />
            <button type="button" disabled={busy} onClick={() => void create()} className="vb-btn is-primary">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Create key
            </button>
          </div>
        </div>
      </VbCard>

      <VbCard
        title="Quick start"
        sub="any OpenAI-compatible client"
        tools={
          <button
            type="button"
            className={`vb-btn is-sm ${copied === "snippet" ? "is-ok" : ""}`}
            onClick={() => void copy(snippetCopy, "snippet")}
            title={sampleKey ? "Copy with the real key of the first entry" : "Copy snippet"}
          >
            {copied === "snippet" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copied === "snippet" ? "Copied" : "Copy"}
          </button>
        }
      >
        <pre className="vb-code">
          <span className="t-cmd">curl</span> {baseUrl}/chat/completions \{"\n"}
          {"  "}-H <span className="t-str">"Authorization: Bearer {sampleKey ? sampleKey.masked : "sk-…"}"</span> \{"\n"}
          {"  "}-H <span className="t-str">"Content-Type: application/json"</span> \{"\n"}
          {"  "}-d <span className="t-str">'{"{"}"model":"&lt;model&gt;","messages":[…]{"}"}'</span>
        </pre>
        <div className="vb-note">
          Base URL + <code>Authorization: Bearer sk-…</code> — that's all a client needs.
        </div>
      </VbCard>
    </>
  );
}

/* ── Endpoints / Logs ─────────────────────────────────────────────────────────────────── */

export function EndpointsSection({ data }: { data: ProxySettingsData }) {
  const cfg = data.config;
  const [host, setHost] = useState(cfg?.host ?? "127.0.0.1");
  const [port, setPort] = useState(String(cfg?.port ?? 8787));
  const [token, setToken] = useState("");
  const [domain, setDomain] = useState(cfg?.ngrok?.domain ?? "");
  const [region, setRegion] = useState(cfg?.ngrok?.region ?? "");
  const [busy, setBusy] = useState(false);
  const { copied, copy } = useCopy();

  useEffect(() => {
    setHost(cfg?.host ?? "127.0.0.1");
    setPort(String(cfg?.port ?? 8787));
    setDomain(cfg?.ngrok?.domain ?? "");
    setRegion(cfg?.ngrok?.region ?? "");
  }, [cfg?.host, cfg?.port, cfg?.ngrok?.domain, cfg?.ngrok?.region]);

  const running = Boolean(data.status?.running);
  const baseUrl = data.status?.baseUrl || cfg?.baseUrl || `http://${host}:${port}/v1`;
  const tunnel = data.status?.ngrok;
  const publicUrl = tunnel?.publicBaseUrl || tunnel?.url || "";

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await window.lopster?.proxySaveConfig?.(patch);
      if (res?.ok && res.config) data.setConfig(res.config);
      else if (res?.error) data.setError(res.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <VbCard
        title="Local endpoint"
        sub={running ? "listening" : "stopped"}
        tools={<span className={`vb-chip ${running ? "is-on" : "is-off"}`}>{running ? "● live" : "○ idle"}</span>}
        foot="Host and port are locked while the server listens — stop it first."
      >
        <div className="vb-field">
          <span className="vb-label">Base URL</span>
          <div className="vb-inline">
            <input className="vb-input" value={baseUrl} readOnly />
            <button
              type="button"
              className={`vb-btn is-icon ${copied === "base" ? "is-ok" : ""}`}
              title="Copy base URL"
              onClick={() => void copy(baseUrl, "base")}
            >
              {copied === "base" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div className="vb-field">
          <span className="vb-label">Host / port</span>
          <div className="vb-inline">
            <div className="vb-split" style={{ flex: "1 1 220px" }}>
              <input
                className="vb-input"
                value={host}
                disabled={running}
                placeholder="127.0.0.1"
                onChange={(e) => setHost(e.target.value)}
              />
              <input
                className="vb-input"
                value={port}
                disabled={running}
                inputMode="numeric"
                placeholder="8787"
                onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <button
              type="button"
              className="vb-btn is-primary"
              disabled={running || busy}
              onClick={() => void save({ host: host.trim(), port: Number(port) || 8787 })}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Save
            </button>
          </div>
        </div>

        <VbSwitch
          on={Boolean(cfg?.autoStart)}
          label="Autostart"
          hint="Start the proxy together with ComposeVC"
          onChange={(next) => void save({ autoStart: next })}
        />
      </VbCard>

      <VbCard
        title="Public tunnel"
        sub={tunnel?.running ? publicUrl || "running" : "ngrok · expose the proxy"}
        tools={
          <span className={`vb-chip ${tunnel?.running ? "is-on" : cfg?.ngrok?.enabled ? "is-warn" : "is-off"}`}>
            {tunnel?.running ? "● online" : cfg?.ngrok?.enabled ? "◌ enabled" : "○ off"}
          </span>
        }
      >
        <VbSwitch
          on={Boolean(cfg?.ngrok?.enabled)}
          label={tunnel?.running ? "Tunnel is live" : "Expose publicly"}
          hint="Public HTTPS address in front of the local endpoint"
          onChange={(next) => void save({ ngrok: { enabled: next } })}
        />

        {tunnel?.running && publicUrl ? (
          <div className="vb-field">
            <span className="vb-label">Public URL</span>
            <div className="vb-inline">
              <input className="vb-input" value={publicUrl} readOnly />
              <button
                type="button"
                className={`vb-btn is-icon ${copied === "pub" ? "is-ok" : ""}`}
                title="Copy public URL"
                onClick={() => void copy(publicUrl, "pub")}
              >
                {copied === "pub" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        ) : null}

        <div className="vb-field">
          <span className="vb-label">Authtoken</span>
          <input
            className="vb-input"
            value={token}
            spellCheck={false}
            placeholder={cfg?.ngrok?.hasAuthtoken ? "saved — enter a new token to replace" : "ngrok authtoken"}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>

        <div className="vb-field">
          <span className="vb-label">Domain / region</span>
          <div className="vb-inline">
            <div className="vb-split" style={{ flex: "1 1 220px" }}>
              <input
                className="vb-input"
                value={domain}
                spellCheck={false}
                placeholder="my-proxy.ngrok-free.app"
                onChange={(e) => setDomain(e.target.value)}
              />
              <input
                className="vb-input"
                value={region}
                spellCheck={false}
                placeholder="region"
                onChange={(e) => setRegion(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="vb-btn is-primary"
              disabled={busy}
              onClick={() =>
                void save({
                  ngrok: {
                    enabled: true,
                    ...(token.trim() ? { authtoken: token.trim() } : {}),
                    domain: domain.trim(),
                    region: region.trim(),
                  },
                }).then(() => setToken(""))
              }
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Save
            </button>
          </div>
        </div>

        {tunnel?.error ? <div className="vb-banner is-error">{tunnel.error}</div> : null}
      </VbCard>
    </>
  );
}

export function LogsSection({ data }: { data: ProxySettingsData }) {
  const rows = data.logs.slice(-120);

  return (
    <section className="vb-card" style={{ flex: "1 1 auto", minHeight: 0 }}>
      <header className="vb-card-head">
        <div className="vb-card-titles">
          <span className="vb-card-title">Event stream</span>
          <span className="vb-card-sub">
            {rows.length} of {data.logs.length} events
          </span>
        </div>
        <div className="vb-card-tools">
          <button
            type="button"
            className="vb-btn is-ghost is-sm"
            disabled={data.logs.length === 0}
            title="Clear the local log buffer"
            onClick={() => data.feed.clear()}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </header>
      <ChatMonoScroll className="vb-log-scroll" showScrollToBottom>
        <div className="vb-logs">
          {rows.length === 0 ? (
            <div style={{ padding: 14 }}>
              <div className="vb-empty">No log lines yet.</div>
            </div>
          ) : (
            rows.map((row, idx) => {
              const d = new Date(row.ts);
              const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(
                d.getSeconds()
              ).padStart(2, "0")}`;
              return (
                <div key={`${row.ts}-${idx}`} className={`vb-log-row ${row.level === "error" ? "is-err" : ""}`}>
                  <time>{time}</time>
                  <span>{row.msg}</span>
                </div>
              );
            })
          )}
        </div>
      </ChatMonoScroll>
    </section>
  );
}
