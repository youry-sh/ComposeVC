import { consolePath } from "./compaction-banner";


/**
 * Resolve glob tool match count for the "N matches" chip.
 * Live path: slim object with matchCount (see summarizeToolResultForLive).
 * Historical path: dense __toolText string (files N/M … | content hits N/M …).
 * Collapsed key-list string from older live summaries → 0 (unknown).
 */
function extractGrepMatchCount(result: unknown): number {
  if (result == null) return 0;
  if (typeof result === "number" && Number.isFinite(result)) return Math.max(0, Math.floor(result));

  if (typeof result === "object" && !Array.isArray(result)) {
    const rec = result as Record<string, unknown>;
    if (typeof rec.matchCount === "number" && Number.isFinite(rec.matchCount)) {
      return Math.max(0, Math.floor(rec.matchCount));
    }
    if (typeof rec.totalFound === "number" && Number.isFinite(rec.totalFound)) {
      return Math.max(0, Math.floor(rec.totalFound));
    }
    if (rec.metadata && typeof rec.metadata === "object") {
      const metadata = rec.metadata as Record<string, unknown>;
      if (typeof metadata.matches === "number" && Number.isFinite(metadata.matches)) {
        return Math.max(0, Math.floor(metadata.matches));
      }
    }
    if (typeof rec.__toolText === "string") return extractGrepMatchCount(rec.__toolText);
    if (Array.isArray(rec.matches)) return rec.matches.length;
    return 0;
  }

  if (typeof result === "string") {
    const text = result.trim();
    if (!text) return 0;
    // Dense format from globTool.__toolText
    const contentHits = text.match(/content hits\s+(\d+)\s*\/\s*(\d+)/i);
    if (contentHits) return Math.max(0, parseInt(contentHits[1], 10) || 0);
    const filesHits = text.match(/files\s+(\d+)\s*\/\s*(\d+)/i);
    if (filesHits) return Math.max(0, parseInt(filesHits[1], 10) || 0);
    const found = text.match(/found\s+(\d+)\s+matches?/i);
    if (found) return Math.max(0, parseInt(found[1], 10) || 0);
    // Compact JSON string (if ever stored as JSON)
    if (text.startsWith("{") || text.startsWith("[")) {
      try {
        return extractGrepMatchCount(JSON.parse(text) as unknown);
      } catch {
        /* ignore */
      }
    }
    return 0;
  }

  return 0;
}


function shortPath(p?: string): string {
  if (!p) return "";
  // Console rows show a bit more path context than a bare basename.
  const s = consolePath(p);
  const parts = s.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parts.join("/") || s;
  return parts.slice(-2).join("/");
}


function getDomain(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}


function openExternalLink(url: string) {
  void window.lopster?.openExternal(url);
}


const WEB_SEARCH_COLLAPSED_COUNT = 2;
export { extractGrepMatchCount, shortPath, getDomain, openExternalLink, WEB_SEARCH_COLLAPSED_COUNT };
