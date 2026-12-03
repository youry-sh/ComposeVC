const fs = require("node:fs");
const path = require("node:path");
const visionBridge = require("../vision/index.cjs");
const imageTools = require("../vision/image.cjs");
const { modelSupportsImages } = require("../adapters/contentParts.cjs");

const DEFAULT_PROMPT =
  "Inspect this image/video frame in detail: evaluate visual composition, alignment, typography legibility, contrast, lighting, color balance, artifacts, overlapping elements, and any UI/design flaws. Be concrete and specific.";

function resolveImagePath(rawPath, context) {
  const p = String(rawPath || "").trim();
  if (!p) throw new Error("read_image requires a 'path' string.");
  if (path.isAbsolute(p)) return p;
  if (context?.rootPath) return path.resolve(context.rootPath, p);
  return path.resolve(p);
}

module.exports = {
  name: "read_image",
  description:
    "Read and visually inspect one or more image files (PNG, JPEG, WEBP, GIF, BMP) — including extracted video frames, styleframes, and UI screenshots. " +
    "Returns visual analysis and attaches the image for multimodal inspection.",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "Path to the image file to inspect (absolute or relative to rootPath).",
      },
      paths: {
        type: "array",
        items: { type: "string" },
        description: "Optional list of image paths to inspect or compare together.",
      },
      question: {
        type: "string",
        description: "Optional specific visual inspection focus or question about the image(s).",
      },
      detail: {
        type: "string",
        enum: ["auto", "high", "low"],
        description: "Inspection detail level (default 'auto').",
      },
    },
  },
  async execute(input = {}, context = {}) {
    const rawList = [];
    if (typeof input.path === "string" && input.path.trim()) rawList.push(input.path.trim());
    if (Array.isArray(input.paths)) {
      for (const item of input.paths) {
        if (typeof item === "string" && item.trim()) rawList.push(item.trim());
      }
    }
    if (rawList.length === 0) {
      throw new Error("read_image requires 'path' or 'paths'.");
    }

    const resolvedPaths = rawList.slice(0, 6).map((p) => resolveImagePath(p, context));
    for (const fp of resolvedPaths) {
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
        throw new Error(`Image file not found: ${fp}`);
      }
    }

    const maxSize = input.detail === "low" ? 1024 : 2048;
    const loadedImages = [];
    for (const fp of resolvedPaths) {
      const prepared = await imageTools.fileToDataUrl(fp, { maxSize });
      loadedImages.push(prepared);
    }

    const promptText =
      typeof input.question === "string" && input.question.trim()
        ? input.question.trim()
        : DEFAULT_PROMPT;

    const currentModelName = context?.model?.name || context?.model?.id || "";
    const currentSupportsImages = currentModelName
      ? modelSupportsImages(currentModelName, "openai")
      : false;

    // Fast path: if the active model already supports vision, attach image directly and also
    // run visionBridge only when requested or when current model is text-only.
    let analysisText = "";
    if (!currentSupportsImages || input.detail === "high") {
      try {
        const content = [
          { type: "text", text: promptText },
          ...loadedImages.map((img) => ({
            type: "image_url",
            image_url: { url: img.dataUrl, detail: input.detail === "low" ? "low" : "high" },
          })),
        ];
        const res = await visionBridge.requestVision({
          messages: [{ role: "user", content }],
          maxOutputTokens: 2048,
          timeoutMs: 60_000,
          fallbackModelId: context?.model?.id,
          signal: context?.signal,
        });
        analysisText = typeof res?.text === "string" ? res.text : "";
      } catch (err) {
        if (!currentSupportsImages) {
          throw err;
        }
      }
    }

    return {
      ok: true,
      paths: resolvedPaths,
      count: loadedImages.length,
      text:
        analysisText ||
        `Loaded ${loadedImages.length} image(s) (${resolvedPaths.map((p) => path.basename(p)).join(", ")}) for direct visual inspection.`,
      visionImages: loadedImages.map((img) => ({
        dataUrl: img.dataUrl,
        mimeType: img.mimeType,
        path: img.path,
      })),
    };
  },
};
