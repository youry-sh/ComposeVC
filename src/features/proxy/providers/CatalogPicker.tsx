import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { CATEGORY_LABELS, PROVIDER_CATALOG, type CatalogCategory, type CatalogProvider } from "./catalog";
import "./providers.css";

interface Props {
  open: boolean;
  onClose: () => void;
  onPick: (provider: CatalogProvider) => void;
  /** Names already in routing — shown as added. */
  existing: string[];
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as CatalogCategory[];

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export const CatalogPicker: React.FC<Props> = ({ open, onClose, onPick, existing }) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CatalogCategory | "all">("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const taken = useMemo(() => new Set(existing.map((n) => n.trim().toLowerCase())), [existing]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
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
  }, [open, onClose]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: PROVIDER_CATALOG.length };
    for (const p of PROVIDER_CATALOG) c[p.category] = (c[p.category] ?? 0) + 1;
    return c;
  }, []);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROVIDER_CATALOG.filter(
      (p) =>
        (category === "all" || p.category === category) &&
        (!q || p.name.toLowerCase().includes(q) || p.baseUrl.toLowerCase().includes(q))
    );
  }, [query, category]);

  if (!open) return null;

  return (
    <div className="pv-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pv-sheet pv-sheet-wide" role="dialog" aria-modal="true" aria-label="Каталог провайдеров">
        <header className="pv-head">
          <div>
            <h3 className="pv-title">Каталог провайдеров</h3>
            <p className="pv-sub">
              {PROVIDER_CATALOG.length} провайдеров · добавляются напрямую, без прокси
            </p>
          </div>
          <button type="button" className="pv-icon" onClick={onClose} aria-label="Закрыть">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="pv-search">
          <Search className="h-4 w-4" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по названию или адресу…"
          />
          {query && (
            <button type="button" className="pv-icon is-sm" onClick={() => setQuery("")} aria-label="Очистить">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="pv-chips">
          {(["all", ...CATEGORIES] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={`pv-chip${category === c ? " is-on" : ""}`}
              onClick={() => setCategory(c)}
            >
              {c === "all" ? "Все" : CATEGORY_LABELS[c]}
              <span>{counts[c] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="pv-grid scrollbar-thin">
          {list.length === 0 && <div className="pv-empty">Ничего не найдено</div>}
          {list.map((p) => {
            const added = taken.has(p.name.toLowerCase());
            const host = hostOf(p.baseUrl);
            return (
              <button
                key={p.id}
                type="button"
                className={`pv-card${added ? " is-added" : ""}`}
                onClick={() => onPick(p)}
                title={p.baseUrl || "Адрес задаётся вручную"}
              >
                <span className="pv-mark">{p.name.slice(0, 1).toUpperCase()}</span>
                <span className="pv-card-text">
                  <span className="pv-card-name">{p.name}</span>
                  <span className="pv-card-meta">{host || "свой endpoint"}</span>
                </span>
                <span className="pv-card-act">
                  {added ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
