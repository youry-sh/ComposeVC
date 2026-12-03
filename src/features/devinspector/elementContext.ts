import type { DevInspectElement } from "./types";

/** Tokens worth grepping in the project sources for this element. */
export function locateTokens(element: DevInspectElement): string[] {
  const tokens: string[] = [];
  const push = (value?: string) => {
    const text = (value || "").trim();
    if (!text || text.length < 3 || text.length > 60) return;
    if (!/^[A-Za-z_$][\w$-]*$/.test(text)) return;
    if (tokens.includes(text)) return;
    tokens.push(text);
  };
  for (const name of element.classes.slice(0, 5)) push(name);
  for (const name of element.componentChain.slice(0, 3)) push(name);
  push(element.id);
  return tokens.slice(0, 6);
}
