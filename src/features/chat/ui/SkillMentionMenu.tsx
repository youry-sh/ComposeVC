import React, { useEffect, useRef } from "react";
import { BookOpen } from "lucide-react";
import "./skillMention.css";

export interface SkillMentionOption {
  slug: string;
  name: string;
  description: string;
}

interface SkillMentionMenuProps {
  query: string;
  options: SkillMentionOption[];
  activeIndex: number;
  loading: boolean;
  onHover: (index: number) => void;
  onPick: (option: SkillMentionOption) => void;
  labels: { title: string; empty: string; hint: string };
}

/** Highlights the characters of `text` that start a word matching the typed query. */
function highlight(text: string, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return text;
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="skill-mention-hit">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
}

/**
 * IDE-style `@skill` completion list above the composer: same popover, rows and
 * active state as the model picker, keyboard-driven from the textarea.
 */
const SkillMentionMenu: React.FC<SkillMentionMenuProps> = ({
  query,
  options,
  activeIndex,
  loading,
  onHover,
  onPick,
  labels,
}) => {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, options]);

  return (
    <div className="model-picker-menu skill-mention-menu animate-fade-in" role="listbox" aria-label={labels.title}>
      <div className="skill-mention-head">
        <span>{labels.title}</span>
        <span className="skill-mention-keys">{labels.hint}</span>
      </div>
      <div ref={listRef} className="skill-mention-list scrollbar-chat">
        {options.length === 0 ? (
          <div className="skill-mention-empty">{loading ? "…" : labels.empty}</div>
        ) : (
          options.map((option, index) => (
            <button
              key={option.slug}
              type="button"
              data-index={index}
              role="option"
              aria-selected={index === activeIndex}
              className={`model-picker-item skill-mention-item${index === activeIndex ? " is-active" : ""}`}
              // mousedown keeps the textarea focused (no blur → no menu flicker).
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(option);
              }}
              onMouseEnter={() => onHover(index)}
            >
              <BookOpen className="skill-mention-icon" />
              <span className="model-picker-item-main">
                <span className="model-picker-item-name">
                  {highlight(option.name, query)}
                  {option.name !== option.slug ? (
                    <span className="skill-mention-slug">@{highlight(option.slug, query)}</span>
                  ) : null}
                </span>
                {option.description ? <span className="model-picker-item-meta skill-mention-desc">{option.description}</span> : null}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};

export default SkillMentionMenu;
