import { useState } from "react";
import { AlertTriangle, Check, Copy, RefreshCw } from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import LocalAgentMcpPanel from "../mcp/LocalAgentMcpPanel";
import { useProxySettingsData } from "./useProxySettingsData";
import { EndpointsSection, KeysSection, LogsSection, proxyBaseUrl } from "./SettingsSections";
import type { ProxyUsageStats } from "./UsagePanels";
import "./settingsPanels.css";
import "./vibeSettings.css";

const PX_BTN = "proxy-action";

/** One header strip + one scrolling body — no rails, no nested tabs. */
function AdminView({ title, tag, children }: { title: string; tag?: string; children: React.ReactNode }) {
  return (
    <div className="pxa">
      <div className="pxa-main">
        <div className="pxa-top">
          <h2>{title}</h2>
          {tag ? <span className="pxa-top-sub">{tag}</span> : null}
        </div>
        <ChatMonoScroll className="pxa-scroll" showScrollToBottom>
          <div className="pxa-body">{children}</div>
        </ChatMonoScroll>
      </div>
    </div>
  );
}

/**
 * 03 · Settings — hero strip (status, base URL, quick stats) and a two-column
 * workbench: left = local endpoint + public tunnel, right = API keys + quick
 * start. Providers/accounts live in «Providers»; integrations have own tabs.
 */
export default function ProxySettingsPanels({
  onChanged,
}: {
  usage?: ProxyUsageStats | null;
  /** Fired after keys/config change so the workspace reloads providers + usage. */
  onChanged?: () => void;
}) {
  const data = useProxySettingsData();
  const [copied, setCopied] = useState(false);

  const cfg = data.config;
  const running = Boolean(data.status?.running);
  const external = Boolean(data.status?.external);
  const baseUrl = proxyBaseUrl(data);
  const tunnel = data.status?.ngrok;
  const keyCount = cfg?.keys?.length ?? 0;

  const copyBase = async () => {
    try {
      await navigator.clipboard.writeText(baseUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="vb">
      <ChatMonoScroll className="vb-scroll" showScrollToBottom>
        <div className="vb-page">
          <section className="vb-hero">
            <div className="vb-hero-top">
              <div className="vb-hero-text">
                <span className="vb-eyebrow">03 · Proxy settings</span>
                <h2 className="vb-hero-title">Endpoint &amp; keys</h2>
                <span className="vb-hero-sub">Where clients connect and how they authenticate</span>
              </div>
              <div className="vb-hero-actions">
                <span className="vb-status" data-tone={running ? "live" : "off"}>
                  <i />
                  {running ? "online" : "offline"}
                  {external ? " · external" : ""}
                </span>
                <button
                  type="button"
                  className="vb-btn is-icon"
                  onClick={() => {
                    void data.refresh();
                    onChanged?.();
                  }}
                  title="Reload settings"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${data.loading ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            <div className="vb-url">
              <span className="vb-url-label">Base URL</span>
              <span className="vb-url-value" title={baseUrl}>
                {baseUrl}
              </span>
              <button
                type="button"
                className={`vb-btn is-sm ${copied ? "is-ok" : ""}`}
                onClick={() => void copyBase()}
                title="Copy base URL"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <div className="vb-stats">
              <div className="vb-stat">
                <span className="vb-stat-label">Listen
                </span>
                <div className="vb-stat-value">
                  {cfg?.host ?? "127.0.0.1"}:{cfg?.port ?? 8787}
                </div>
                <div className="vb-stat-hint">{running ? "accepting requests" : "server stopped"}</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">API keys
                </span>
                <div className={`vb-stat-value ${keyCount ? "is-on" : "is-warn"}`}>{keyCount}</div>
                <div className="vb-stat-hint">{keyCount ? "Bearer sk-…" : "create one →"}</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Tunnel
                </span>
                <div className={`vb-stat-value ${tunnel?.running ? "is-on" : ""}`}>
                  {tunnel?.running ? "live" : cfg?.ngrok?.enabled ? "enabled" : "off"}
                </div>
                <div className="vb-stat-hint" title={tunnel?.publicBaseUrl || ""}>
                  {tunnel?.publicBaseUrl || "ngrok"}
                </div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Autostart
                </span>
                <div className={`vb-stat-value ${cfg?.autoStart ? "is-on" : ""}`}>{cfg?.autoStart ? "on" : "off"}</div>
                <div className="vb-stat-hint">with ComposeVC</div>
              </div>
            </div>
          </section>

          {data.error ? (
            <div className="vb-banner is-error">
              <AlertTriangle className="w-4 h-4" />
              <span style={{ flex: 1 }}>{String(data.error)}</span>
              <button type="button" className="vb-btn is-ghost is-sm" onClick={() => data.setError(null)}>
                Dismiss
              </button>
            </div>
          ) : null}

          <div className="vb-grid">
            <div className="vb-col">
              <EndpointsSection data={data} />
            </div>
            <div className="vb-col">
              <KeysSection data={data} />
            </div>
          </div>
        </div>
      </ChatMonoScroll>
    </div>
  );
}

/** 04 · Agent — the panel renders its own hero + two-column layout. */
export function ProxyAgentPanel() {
  return <LocalAgentMcpPanel pxBtn={PX_BTN} />;
}

export function ProxyLogsPanel() {
  const data = useProxySettingsData();
  const running = Boolean(data.status?.running);
  const errorCount = data.logs.filter((row) => row.level === "error").length;

  return (
    <div className="vb">
      <ChatMonoScroll className="vb-scroll" showScrollToBottom>
        <div className="vb-page">
          <section className="vb-hero">
            <div className="vb-hero-top">
              <div className="vb-hero-text">
                <span className="vb-eyebrow">05 · Proxy logs</span>
                <h2 className="vb-hero-title">Runtime stream</h2>
                <span className="vb-hero-sub">Live session events from the local proxy server</span>
              </div>
              <div className="vb-hero-actions">
                <span className={`vb-chip ${errorCount > 0 ? "is-warn" : "is-off"}`}>
                  {data.logs.length} events{errorCount > 0 ? ` · ${errorCount} err` : ""}
                </span>
                <button
                  type="button"
                  className="vb-btn is-danger is-sm"
                  disabled={data.logs.length === 0}
                  onClick={() => data.feed.clear()}
                  title="Clear log buffer"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="vb-stats">
              <div className="vb-stat">
                <span className="vb-stat-label">Server</span>
                <div className={`vb-stat-value ${running ? "is-on" : ""}`}>{running ? "online" : "offline"}</div>
                <div className="vb-stat-hint">{proxyBaseUrl(data)}</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Buffered</span>
                <div className="vb-stat-value">{data.logs.length}</div>
                <div className="vb-stat-hint">session events</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Errors</span>
                <div className={`vb-stat-value ${errorCount > 0 ? "is-warn" : ""}`}>{errorCount}</div>
                <div className="vb-stat-hint">{errorCount > 0 ? "check stream below" : "clean run"}</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Buffer</span>
                <div className="vb-stat-value">120</div>
                <div className="vb-stat-hint">latest lines shown</div>
              </div>
            </div>
          </section>

          <LogsSection data={data} />
        </div>
      </ChatMonoScroll>
    </div>
  );
}
