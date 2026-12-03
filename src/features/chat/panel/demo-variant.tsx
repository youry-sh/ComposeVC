

type DemoVariant = { index: number; name: string; description: string; html?: string; path?: string };

type DemoDesignResult = {
  title?: string;
  gallery?: string;
  variants?: Array<{ index: number; name: string; description?: string; path?: string }>;
  chosen?: { index: number; name: string } | null;
  rejected?: boolean;
  comment?: string;
};


/** selected[0] for «Ничего не подошло» — demo_design reads it as "reject all". */
const DEMO_REJECT_ALL = "__reject_all__";


const DEMO_VARIANT_KEYS = ["variants", "demos", "designs", "options", "items", "list", "html_variants"];


const demoString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;


const demoDocTitle = (html: string): string | undefined => {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? match[1].replace(/\s+/g, " ").trim().slice(0, 48) || undefined : undefined;
};


/**
 * Whatever the model put into the tool input (a real array, a JSON string with
 * raw newlines, an object map {name: html}, a wrapper {demos: …}) → variant list.
 * Mirrors resolveDesignInput in electron/tools/demoDesign.cjs; without it a
 * mangled payload renders an empty card with nothing to click.
 */
function coerceVariantList(value: unknown, depth = 0): Array<Record<string, unknown> | string> {
  if (value == null || depth > 3) return [];
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    if (/^<(!doctype|html)/i.test(text)) return [text];
    let decoded: unknown = null;
    try {
      decoded = JSON.parse(text);
    } catch {
      try {
        // Raw newlines inside the JSON string are the usual breakage.
        decoded = JSON.parse(text.replace(/\r?\n/g, "\\n"));
      } catch {
        decoded = null;
      }
    }
    return decoded === null ? [] : coerceVariantList(decoded, depth + 1);
  }
  if (Array.isArray(value)) return value as Array<Record<string, unknown> | string>;
  if (typeof value !== "object") return [];
  const obj = value as Record<string, unknown>;
  if (demoString(obj.html) || demoString(obj.code) || demoString(obj.content)) return [obj];
  for (const key of DEMO_VARIANT_KEYS) {
    const inner = coerceVariantList(obj[key], depth + 1);
    if (inner.length) return inner;
  }
  // An object map {name: html} — only values that really are documents.
  const entries = Object.entries(obj).filter(
    ([, inner]) =>
      (typeof inner === "string" && /^<(!doctype|html)/i.test(inner.trim())) ||
      (Boolean(inner) &&
        typeof inner === "object" &&
        Boolean(demoString((inner as Record<string, unknown>).html) || demoString((inner as Record<string, unknown>).code)))
  );
  return entries.map(([name, inner]) =>
    typeof inner === "string" ? { name, html: inner } : { name, ...(inner as Record<string, unknown>) }
  );
}


/** Variants come from the tool input while it waits; afterwards from the files it wrote. */
function demoVariants(input: Record<string, unknown>, result?: DemoDesignResult): DemoVariant[] {
  const source = [
    ...DEMO_VARIANT_KEYS.map((key) => input[key]),
    ...(Array.isArray(input) ? [input] : []),
  ].find((value) => value !== undefined && value !== null && value !== "");
  // Same fallbacks as the tool: title/label for the name, code/content for the html.
  const fromInput = coerceVariantList(source).map((item) => {
    if (typeof item === "string") return { name: demoDocTitle(item), description: undefined, html: item };
    return {
      name: demoString(item?.name) || demoString(item?.title) || demoString(item?.label),
      description: demoString(item?.description) || demoString(item?.desc) || demoString(item?.summary),
      html: demoString(item?.html) || demoString(item?.code) || demoString(item?.content) || demoString(item?.document),
    };
  });
  const fromResult = Array.isArray(result?.variants) ? result!.variants! : [];
  const count = Math.max(fromInput.length, fromResult.length);
  const list: DemoVariant[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = fromInput[i] || {};
    const b = fromResult[i];
    list.push({
      index: i + 1,
      name: String(a.name || b?.name || `Вариант ${i + 1}`),
      description: String(a.description || b?.description || ""),
      html: typeof a.html === "string" && a.html.trim() ? a.html : undefined,
      path: b?.path,
    });
  }
  return list;
}
export { DEMO_REJECT_ALL, DEMO_VARIANT_KEYS, demoString, demoDocTitle, coerceVariantList, demoVariants };
export type { DemoVariant, DemoDesignResult };
