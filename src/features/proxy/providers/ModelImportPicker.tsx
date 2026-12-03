import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Loader2, RotateCw, Search, X } from "lucide-react";
import { readProxyModels, type ProxyModel } from "./proxyLink";
import "./providers.css";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Model names the provider already has — preselected-off and marked. */
  existing: string[];
  onImport: (ids: string[]) => void;
}

export const ModelImportPicker: React.FC<Props> = ({ open, onClose, existing, onImport }) => {
  const [models, setModels] = useState<ProxyModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const have = useMemo(() => new Set(existing), [existing]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setModels(await readProxyModels());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setPicked(new Set());
    void load();
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => !q || m.id.toLowerCase().includes(q) || m.ownedBy.toLowerCase().includes(q));
  }, [models, query]);

  const selectable = list.filter((m) => !have.has(m.id));
  const allOn = selectable.length > 0 && selectable.every((m) => picked.has(m.id));

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const m of selectable) {
        if (allOn) next.delete(m.id);
        else next.add(m.id);
      }
      return next;
    });

  if (!open) return null;

  return (
    <div className="pv-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pv-sheet" role="dialog" aria-modal="true" aria-label="Импорт моделей из прокси">
        <header className="pv-head">
          <div>
            <h3 className="pv-title">Импорт моделей из прокси</h3>
            <p className="pv-sub">
              {loading ? "Загрузка…" : `${models.length} моделей в прокси · выбрано ${picked.size}`}
            </p>
          </div>
          <div className="pv-head-actions">
            <button type="button" className="pv-icon" onClick={() => void load()} title="Обновить список">
              <RotateCw className={`h-4 w-4${loading ? " animate-spin" : ""}`} />
            </button>
            <button type="button" className="pv-icon" onClick={onClose} aria-label="Закрыть">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="pv-search">
          <Search className="h-4 w-4" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск модели…"
          />
          <button type="button" className="pv-link" onClick={toggleAll} disabled={selectable.length === 0}>
            {allOn ? "Снять все" : "Выбрать все"}
          </button>
        </div>

        <div className="pv-list scrollbar-thin">
          {loading && models.length === 0 && (
            <div className="pv-empty">
              <Loader2 className="h-4 w-4 animate-spin" /> Получаю модели из прокси…
            </div>
          )}
          {error && <div className="pv-empty is-error">{error}</div>}
          {!loading && !error && list.length === 0 && <div className="pv-empty">Ничего не найдено</div>}
          {list.map((m) => {
            const already = have.has(m.id);
            const on = picked.has(m.id);
            return (
              <button
                key={m.id}
                type="button"
                className={`pv-row${on ? " is-on" : ""}${already ? " is-added" : ""}`}
                onClick={() => !already && toggle(m.id)}
                disabled={already}
              >
                <span className="pv-check">{(on || already) && <Check className="h-3 w-3" />}</span>
                <span className="pv-row-name">{m.id}</span>
                <span className="pv-row-meta">
                  {already ? "уже добавлена" : m.fromCatalog ? `${m.ownedBy} · каталог` : m.ownedBy}
                </span>
              </button>
            );
          })}
        </div>

        <footer className="pv-foot">
          <button type="button" className="pv-btn" onClick={onClose}>
            Отмена
          </button>
          <button
            type="button"
            className="pv-btn is-primary"
            disabled={picked.size === 0}
            onClick={() => {
              onImport([...picked]);
              onClose();
            }}
          >
            <Download className="h-3.5 w-3.5" />
            Импортировать {picked.size > 0 ? picked.size : ""}
          </button>
        </footer>
      </div>
    </div>
  );
};
