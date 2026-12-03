import type React from "react";

export type HotkeyModifier = "ctrl" | "meta" | "alt" | "shift" | "mod";

export interface HotkeyDefinition {
  /** Physical KeyboardEvent.code, e.g. "KeyT", "KeyS", "Slash". Layout-independent. */
  code: string;
  modifiers?: HotkeyModifier[];
  preventDefault?: boolean;
  stopPropagation?: boolean;
}

/** Common aliases so a definition written as "cmd"/"option" is not silently treated as "mod". */
const MODIFIER_ALIASES: Record<string, HotkeyModifier> = {
  ctrl: "ctrl",
  control: "ctrl",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  super: "meta",
  win: "meta",
  windows: "meta",
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
  mod: "mod",
};

const hasModifier = (event: KeyboardEvent | React.KeyboardEvent, modifier: HotkeyModifier): boolean => {
  if (modifier === "ctrl") return event.ctrlKey;
  if (modifier === "meta") return event.metaKey;
  if (modifier === "alt") return event.altKey;
  if (modifier === "shift") return event.shiftKey;
  // Cross-platform command key: Ctrl on Windows/Linux, Cmd on macOS.
  return event.ctrlKey || event.metaKey;
};

/**
 * Matches shortcuts by KeyboardEvent.code instead of KeyboardEvent.key.
 * code is the physical key (KeyK, KeyS, Digit1), so Ctrl+K keeps working on
 * Russian/other layouts where event.key becomes a localized character.
 */
export function matchesHotkey(event: KeyboardEvent | React.KeyboardEvent, definition: HotkeyDefinition): boolean {
  if (!event || !definition) return false;
  // An empty code comes from IME/autofill/synthetic events — it must not match "anything".
  if (!definition.code || event.code !== definition.code) return false;

  const modifiers = Array.isArray(definition.modifiers) ? definition.modifiers : [];
  // Unknown modifier names resolve to null: they must not fall back to the "mod" branch.
  const wanted = new Set<HotkeyModifier>();
  for (const raw of modifiers) {
    const resolved = MODIFIER_ALIASES[String(raw || "").trim().toLowerCase()];
    if (resolved) wanted.add(resolved);
  }
  if (!wanted.size && modifiers.length) return false; // "Controll" style typos never match silently...

  for (const modifier of wanted) {
    if (!hasModifier(event, modifier)) return false;
  }

  // Extra modifiers must not be pressed: otherwise mod+B also fires for mod+shift+B
  // (and for mod+alt+B), swallowing unrelated app and OS shortcuts. "mod" already
  // accepts either Ctrl or Cmd, so only the unrequested keys are rejected here.
  const mod = wanted.has("mod");
  if (!wanted.has("ctrl") && !mod && event.ctrlKey) return false;
  if (!wanted.has("meta") && !mod && event.metaKey) return false;
  if (!wanted.has("alt") && event.altKey) return false;
  if (!wanted.has("shift") && event.shiftKey) return false;

  return true;
}

export function runHotkey(
  event: KeyboardEvent | React.KeyboardEvent,
  definition: HotkeyDefinition,
  handler: () => void,
): boolean {
  if (!matchesHotkey(event, definition)) return false;
  if (definition.preventDefault !== false) event.preventDefault();
  if (definition.stopPropagation) event.stopPropagation();
  handler();
  return true;
}
