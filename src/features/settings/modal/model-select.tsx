import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  Bot,
  Box,
  BrainCircuit,
  Check,
  FolderOpen,
  ChevronDown,
  Cpu,
  Download,
  Eye,
  Globe,
  Keyboard,
  Layers,
  Loader2,
  Mail,
  Mouse,
  Palette,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import ChatMonoScroll from "../../chat/ui/ChatMonoScroll";
import { uid } from "./settings-modal-props";
import { INHERIT_MODEL_LABEL, providerAccent } from "./model-choice";
import type { ModelChoice } from "./model-choice";


const ModelSelect: React.FC<{
  value: string;
  choices: ModelChoice[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
}> = ({ value, choices, onChange, ariaLabel, placeholder }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hot, setHot] = useState(0);
  const [isUp, setIsUp] = useState(false);
  const [isEnd, setIsEnd] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listIdRef = useRef(`settings-model-${uid()}`);
  const selected = choices.find((choice) => choice.value === value) || null;
  const inheritLabel = placeholder || INHERIT_MODEL_LABEL;

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? choices.filter((choice) =>
          `${choice.label} ${choice.providerName} ${choice.modelName}`.toLowerCase().includes(needle)
        )
      : choices;
    const map = new Map<string, ModelChoice[]>();
    filtered.forEach((choice) => {
      const bucket = map.get(choice.providerName);
      if (bucket) bucket.push(choice);
      else map.set(choice.providerName, [choice]);
    });
    return Array.from(map, ([name, items]) => ({ name, items }));
  }, [choices, query]);

  const flat = useMemo(
    () => [{ value: "", label: inheritLabel }, ...groups.flatMap((group) => group.items)],
    [groups, inheritLabel]
  );

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>('[data-hot="true"]');
    node?.scrollIntoView({ block: "nearest" });
  }, [open, hot]);

  const openPopup = () => {
    if (typeof window !== "undefined") {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) {
        setIsUp(window.innerHeight - rect.bottom < 300);
        setIsEnd(rect.right + 420 > window.innerWidth - 24);
      }
    }
    const index = flat.findIndex((option) => option.value === value);
    setHot(index > -1 ? index : 0);
    setQuery("");
    setOpen(true);
  };

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openPopup();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHot((index) => Math.min(index + 1, flat.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHot((index) => Math.max(index - 1, 0));
    } else if (event.key === "Home") {
      event.preventDefault();
      setHot(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setHot(flat.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(flat[hot]?.value ?? "");
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="settings-model-select" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPopup())}
        className="settings-model-trigger"
      >
        <span
          className="settings-model-dot"
          style={{ background: selected ? providerAccent(selected.providerId) : "var(--accent)" }}
        />
        <span className={`settings-model-trigger-label ${selected ? "" : "is-empty"}`}>
          {selected ? selected.modelName : inheritLabel}
        </span>
        {selected?.contextLabel ? <span className="settings-model-ctx">{selected.contextLabel}</span> : null}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-600 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`settings-model-popup ${isUp ? "is-up" : ""} ${isEnd ? "is-end" : ""}`}
        >
          <div className="settings-model-search-wrap">
            <Search className="settings-model-search-icon" />
            <input
              className="settings-model-search"
              value={query}
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={listIdRef.current}
              aria-activedescendant={flat[hot] ? `${listIdRef.current}-${hot}` : undefined}
              placeholder="Search models or providers"
              onChange={(event) => {
                setQuery(event.target.value);
                setHot(event.target.value.trim() && flat.length > 1 ? 1 : 0);
              }}
            />
          </div>

          <ChatMonoScroll className="settings-model-list">
            <div ref={listRef} id={listIdRef.current} className="settings-model-list-inner">
              <button
                type="button"
                role="option"
                id={`${listIdRef.current}-0`}
                aria-selected={value === ""}
                data-hot={hot === 0}
                onMouseEnter={() => setHot(0)}
                onClick={() => pick("")}
                className={`settings-model-option ${value === "" ? "is-selected" : ""} ${hot === 0 ? "is-hot" : ""}`}
              >
                <span className="settings-model-option-label">{inheritLabel}</span>
                {value === "" ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
              </button>

              {groups.map((group) => (
                <div key={group.name} className="settings-model-group">
                  <div className="settings-model-group-head">
                    <span
                      className="settings-model-group-dot"
                      style={{ background: providerAccent(group.items[0]?.providerId || "") }}
                    />
                    <span className="min-w-0 flex-1 truncate">{group.name}</span>
                    <span className="settings-model-group-count">{group.items.length}</span>
                  </div>
                  {group.items.map((choice) => {
                    const index = flat.findIndex((option) => option.value === choice.value);
                    const isSelected = choice.value === value;
                    return (
                      <button
                        key={choice.value}
                        type="button"
                        role="option"
                        id={`${listIdRef.current}-${index}`}
                        aria-selected={isSelected}
                        data-hot={hot === index}
                        onMouseEnter={() => setHot(index)}
                        onClick={() => pick(choice.value)}
                        className={`settings-model-option ${isSelected ? "is-selected" : ""} ${hot === index ? "is-hot" : ""}`}
                      >
                        <span className="settings-model-option-label">{choice.modelName}</span>
                        {choice.contextLabel ? <span className="settings-model-meta">{choice.contextLabel}</span> : null}
                        {isSelected ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                      </button>
                    );
                  })}
                </div>
              ))}

              {groups.length === 0 ? (
                <div className="settings-model-empty">No models match “{query.trim()}”.</div>
              ) : null}
            </div>
          </ChatMonoScroll>
        </div>
      )}
    </div>
  );
};
export { ModelSelect };
