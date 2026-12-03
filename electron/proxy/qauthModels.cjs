function modelId(value) {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  return String(value.id || value.model || value.modelId || value.name || "").trim();
}

/** Keep vendor/model paths intact; only remove ComposeVC's QAuth route tag. */
function normalizeQauthModelId(value) {
  let id = String(value || "").trim();
  while (/^(?:qauth|cline)\//i.test(id)) id = id.slice(id.indexOf("/") + 1);
  return id;
}

/**
 * Normalize both OpenAI-style model payloads and Cline's categorized catalog.
 * Cline has used top-level and data-wrapped variants of these shapes.
 */
function modelsFromQauthPayload(payload) {
  const rows = [];
  const seenContainers = new Set();

  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (seenContainers.has(value)) return;
    seenContainers.add(value);

    if (Array.isArray(value)) {
      for (const row of value) {
        const id = normalizeQauthModelId(modelId(row));
        if (id) {
          rows.push(row && typeof row === "object" && !Array.isArray(row) ? { ...row, id } : { id });
          continue;
        }
        // A categorized catalog nests its model lists inside array elements
        // ({ group, models: [...] }) — descend instead of dropping the category.
        if (row && typeof row === "object") visit(row);
      }
      return;
    }

    for (const key of ["models", "recommended", "free", "clinePass", "cline_pass"]) {
      if (value[key] && typeof value[key] === "object") visit(value[key]);
    }
    if (value.data && typeof value.data === "object") visit(value.data);
  }

  visit(payload);

  const byId = new Map();
  for (const row of rows) {
    const key = row.id.toLowerCase();
    const existing = byId.get(key);
    // The first occurrence is not always the richest one: a bare id string and a
    // full object can describe the same model, so merge instead of discarding.
    byId.set(key, existing ? { ...existing, ...row } : row);
  }
  return [...byId.values()];
}

module.exports = { modelId, normalizeQauthModelId, modelsFromQauthPayload };
