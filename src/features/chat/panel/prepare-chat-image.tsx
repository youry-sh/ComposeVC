import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";
import { readFileAsDataUrl, MAX_CHAT_IMAGE_DATA_URL_LENGTH, MAX_CHAT_IMAGE_DIMENSION, MAX_CHAT_IMAGE_BYTES } from "./chat-image-lightbox";


async function prepareChatImage(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const original = await readFileAsDataUrl(file);
  if (original.length <= MAX_CHAT_IMAGE_DATA_URL_LENGTH) {
    return { dataUrl: original, mimeType: file.type || "image/*" };
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_CHAT_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return { dataUrl: original, mimeType: file.type || "image/*" };
    context.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    return { dataUrl, mimeType: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}


async function filesToChatImages(files: FileList | File[]): Promise<ChatImageAttachment[]> {
  const list = Array.from(files || []).filter((f) => f && f.type.startsWith("image/"));
  const out: ChatImageAttachment[] = [];
  for (const file of list) {
    if (file.size > MAX_CHAT_IMAGE_BYTES) continue;
    try {
      const prepared = await prepareChatImage(file);
      if (!prepared.dataUrl.startsWith("data:image/")) continue;
      out.push({
        id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        url: prepared.dataUrl,
        dataUrl: prepared.dataUrl,
        mimeType: prepared.mimeType,
        name: file.name || "image",
      });
    } catch {
      /* skip unreadable */
    }
  }
  return out;
}


/** Timeline stamp: HH:MM for a new minute, ":SS" inside the same minute. */
function timelineStamp(timestamp: number | undefined, previous: number | undefined): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  if (previous && Math.floor(previous / 60000) === Math.floor(timestamp / 60000)) {
    return `:${pad(date.getSeconds())}`;
  }
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export { prepareChatImage, filesToChatImages, timelineStamp };
