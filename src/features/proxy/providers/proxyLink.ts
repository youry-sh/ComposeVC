/**
 * Reads what the local ComposeVC proxy exposes: its OpenAI-compatible endpoint,
 * the active API key and the model list. Used by the routing modal so a provider
 * can be pointed at the proxy in one click.
 */
export interface ProxyLink {
  baseUrl: string;
  apiKey: string;
  keyLabel: string;
  running: boolean;
}

export interface ProxyModel {
  id: string;
  ownedBy: string;
  kind: string;
  /** "catalog" = the provider gave no live list; the id comes from the built-in catalog. */
  fromCatalog: boolean;
}

interface ProxyKeyRecord {
  id?: string;
  key?: string;
  label?: string;
  enabled?: boolean;
  disabled?: boolean;
}

export async function readProxyLink(): Promise<ProxyLink> {
  const res = await window.lopster?.proxyGetConfig?.();
  if (!res?.ok) throw new Error("Прокси недоступен: не удалось прочитать конфигурацию");
  const cfg = res.config ?? {};
  const status = res.status ?? (await window.lopster?.proxyStatus?.())?.status ?? {};
  const baseUrl: string =
    status?.baseUrl || cfg?.baseUrl || `http://${cfg?.host ?? "127.0.0.1"}:${cfg?.port ?? 8787}/v1`;
  const keys: ProxyKeyRecord[] = Array.isArray(cfg?.keys) ? cfg.keys : [];
  const active = keys.find((k) => k?.key && k.enabled !== false && !k.disabled) ?? keys.find((k) => k?.key);
  return {
    baseUrl,
    apiKey: active?.key ?? "",
    keyLabel: active?.label ?? "",
    running: Boolean(status?.running),
  };
}

/** Only models the proxy can route: providers with a connected account, live list first. */
export async function readProxyModels(): Promise<ProxyModel[]> {
  const res = await window.lopster?.proxyServedModels?.();
  if (!res?.ok) throw new Error(res?.error || "Прокси не вернул список моделей");
  if ((res.providers ?? []).length === 0) {
    throw new Error("В прокси нет подключённых аккаунтов — подключите провайдера во вкладке Proxy");
  }
  return (res.models ?? [])
    .map((m) => ({
      id: m.id,
      ownedBy: m.owned_by || "",
      kind: m.kind || "chat",
      fromCatalog: m.source === "catalog",
    }))
    .sort((a, b) => a.ownedBy.localeCompare(b.ownedBy) || a.id.localeCompare(b.id));
}
