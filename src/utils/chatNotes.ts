/**
 * Hand-written chat notes — the one line under a chat's header that says what
 * this chat is about.
 *
 * A note belongs to a CHAT, not to a panel: the key is the project folder plus
 * the session id, so the label follows the chat between panels and survives a
 * restart. A chat that has not been sent yet has no session id, so it keys by
 * its panel slot until the first turn claims it.
 *
 * The whole store is one localStorage object and every writer broadcasts
 * `composevc-chat-notes`: localStorage fires no event inside the same document,
 * and several chat panels (plus the rail) are mounted at once, so they all have
 * to re-read the map instead of showing a stale line.
 */

/** localStorage record: note key → note. */
export const CHAT_NOTES_KEY = "lopster-chat-labels";

/** Longest note accepted; anything past it is dropped, never wrapped. */
export const CHAT_LABEL_MAX = 120;

/** Muted hues only — distinguishable side by side, never a highlight. */
const CHAT_LABEL_HUES = [14, 32, 50, 74, 96, 150, 172, 194, 212, 232, 258, 282, 306, 330];

export type ChatNote = { text: string; hue: number };

export const pickChatNoteHue = (): number =>
  CHAT_LABEL_HUES[Math.floor(Math.random() * CHAT_LABEL_HUES.length)];

/** 45% saturation at 68% lightness reads on the dark panel without glowing. */
export const chatNoteTint = (hue: number): string => `hsl(${hue} 45% 68%)`;

/** Unsent chats have no session id yet — they key by slot until the first turn. */
export const chatNoteKey = (
  rootPath: string | null | undefined,
  sessionId: string | null | undefined,
  slotIndex?: number | null
): { key: string; draft: boolean } =>
  sessionId
    ? { key: `${rootPath || ""}\u0000${sessionId}`, draft: false }
    : { key: `draft\u0000${slotIndex ?? 0}`, draft: true };

/** Fired after every write so the rail and the other panels re-read the map. */
export const CHAT_NOTES_EVENT = "composevc-chat-notes";

export function readChatNotes(): Record<string, ChatNote> {
  try {
    const raw = window.localStorage.getItem(CHAT_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ChatNote>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, ChatNote> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value.text !== "string") continue;
      const text = value.text.trim().slice(0, CHAT_LABEL_MAX);
      if (!text) continue;
      const hue = Number(value.hue);
      out[key] = { text, hue: Number.isFinite(hue) ? hue : pickChatNoteHue() };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeChatNotes(map: Record<string, ChatNote>) {
  try {
    window.localStorage.setItem(CHAT_NOTES_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable — the note still lives in the panel's own state */
  }
  try {
    window.dispatchEvent(new CustomEvent(CHAT_NOTES_EVENT, { detail: { notes: map } }));
  } catch {
    /* no window — nothing to broadcast */
  }
}
