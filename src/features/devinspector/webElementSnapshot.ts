/**
 * Web Engine (dev-ai): converts the snapshot produced INSIDE the guest page
 * (`<webview>` → executeJavaScript) into the same `DevInspectElement` shape the
 * IDE picker produces, so both modes share one modal, one agent and one prompt.
 */
import type { DevInspectCssRule, DevInspectElement } from "./types";

/** Raw payload of the `__CVC_IC__` console marker (guest page). */
export type GuestElementInfo = {
  sel?: string;
  tag?: string;
  id?: string;
  cls?: string;
  html?: string;
  text?: string;
  fullHtml?: string;
  role?: string;
  classes?: string[];
  styles?: Record<string, string>;
  attrs?: Record<string, string>;
  ancestors?: string[];
  rules?: Array<{ selector?: string; css?: string; href?: string }>;
  rect?: { x?: number; y?: number; width?: number; height?: number };
  page?: { width?: number; height?: number };
};

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function stringMap(value: unknown, maxEntries: number, maxChars: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== "object") return out;
  let count = 0;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (count >= maxEntries) break;
    if (typeof raw !== "string" || !raw) continue;
    out[key] = raw.slice(0, maxChars);
    count += 1;
  }
  return out;
}

function cssRules(value: unknown): DevInspectCssRule[] {
  if (!Array.isArray(value)) return [];
  const out: DevInspectCssRule[] = [];
  for (const item of value.slice(0, 14)) {
    if (!item || typeof item !== "object") continue;
    const rule = item as { selector?: unknown; css?: unknown; href?: unknown };
    if (typeof rule.selector !== "string" || !rule.selector) continue;
    out.push({
      selector: rule.selector.slice(0, 300),
      css: typeof rule.css === "string" ? rule.css.slice(0, 420) : "",
      href: typeof rule.href === "string" ? rule.href.slice(0, 200) : undefined,
    });
  }
  return out;
}

export function fromGuestElement(info: GuestElementInfo, pageUrl: string): DevInspectElement {
  const classes = Array.isArray(info.classes)
    ? info.classes.filter((name): name is string => typeof name === "string" && name.length <= 48).slice(0, 12)
    : typeof info.cls === "string"
      ? info.cls.split(".").filter(Boolean).slice(0, 12)
      : [];
  const rect = info.rect || {};
  return {
    selector: text(info.sel, 300) || text(info.tag, 40) || "element",
    tag: text(info.tag, 40) || "div",
    id: typeof info.id === "string" && info.id ? info.id : undefined,
    classes,
    role: typeof info.role === "string" && info.role ? info.role : undefined,
    text: text(info.text, 220),
    // The guest caps fullHtml at 20k for the copy action; the prompt needs less.
    html: text(info.html, 1400),
    rect: {
      x: num(rect.x),
      y: num(rect.y),
      width: Math.max(1, num(rect.width, 1)),
      height: Math.max(1, num(rect.height, 1)),
    },
    attributes: stringMap(info.attrs, 16, 140),
    computed: stringMap(info.styles, 32, 160),
    ancestors: Array.isArray(info.ancestors)
      ? info.ancestors.filter((item): item is string => typeof item === "string").slice(0, 6)
      : [],
    componentChain: [],
    cssRules: cssRules(info.rules),
    sourceHits: [],
    page: {
      width: num(info.page?.width, 0),
      height: num(info.page?.height, 0),
    },
    pageUrl,
  };
}
