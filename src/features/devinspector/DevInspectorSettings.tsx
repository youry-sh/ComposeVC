import React, { useEffect, useMemo, useState } from "react";
import type { AIModel, AIProvider } from "../../types";

/**
 * Settings → AI → Dev Inspector.
 *
 * One preference only: which model the inspector uses by default. Empty means
 * «модель чата». It lives in the inspector's own userData store
 * (`dev-inspector.json`), so changing it never rewrites the chat configuration.
 * The skills the inspector should follow are ticked in the modal itself.
 */
const DevInspectorSettings: React.FC<{
  providers: AIProvider[];
  models: AIModel[];
  chatModelId?: string;
}> = ({ providers, models, chatModelId }) => {
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.lopster?.devInspectSettingsGet?.();
        if (!alive) return;
        setValue(res?.settings?.modelId || "");
      } catch {
        /* keep the chat-model default */
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const providerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const provider of providers) map.set(provider.id, provider.name);
    return map;
  }, [providers]);

  const groups = useMemo(() => {
    const byProvider = new Map<string, AIModel[]>();
    for (const model of models) {
      const list = byProvider.get(model.providerId) || [];
      list.push(model);
      byProvider.set(model.providerId, list);
    }
    return Array.from(byProvider, ([providerId, list]) => ({
      name: providerNameById.get(providerId) || providerId,
      models: list,
    }));
  }, [models, providerNameById]);

  const chatModel = models.find((model) => model.id === chatModelId || model.name === chatModelId) || null;

  const change = async (next: string) => {
    setValue(next);
    setSaving(true);
    try {
      await window.lopster?.devInspectSettingsSet?.({ modelId: next });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-card">
      <div className="settings-card-title">Dev Inspector</div>
      <p className="mb-2 text-[11px] leading-snug text-ink-500">
        Модель для «мышки» в верхней панели: она правит выбранный элемент по короткому запросу. Пустое значение —
        модель активного чата.
      </p>
      <select
        className="devins-settings-select"
        value={value}
        disabled={!loaded || saving}
        aria-label="Dev Inspector model"
        onChange={(event) => void change(event.target.value)}
      >
        <option value="">{chatModel ? `Как в чате · ${chatModel.name}` : "Как в чате"}</option>
        {groups.map((group) => (
          <optgroup key={group.name} label={group.name}>
            {group.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name || model.id}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <p className="devins-settings-hint">Скиллы для инспектора отмечаются галочками в его модалке.</p>
    </div>
  );
};

export default DevInspectorSettings;
