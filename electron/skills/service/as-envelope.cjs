const { path, crypto, catalog } = require("./00-requires.cjs");
const { TRASH_DIR_NAME, AGENT_CATALOG_LIMITS } = require("./progress-channel.cjs");
const { okEnvelope, describeError, errorEnvelope } = require("./contract-codes.cjs");


/**
 * Pass an installer answer through unchanged when it already speaks M6, wrap a
 * legacy flat payload into `data`, and never leak a bare string.
 */
function asEnvelope(result, label) {
  if (result && typeof result === "object" && typeof result.ok === "boolean") {
    if (result.ok === true) {
      if (typeof result.data !== "undefined") return result;
      return okEnvelope(result);
    }
    if (result.error && typeof result.error === "object") return result;
    const legacy = describeError(result.error, "IO_ERROR");
    return errorEnvelope(legacy.code, legacy.message, {
      ...legacy.details,
      reason: legacy.details.reason || "legacy-error",
      field: label,
    });
  }
  return errorEnvelope("IO_ERROR", `${label}: обработчик вернул пустой результат`, {
    field: label,
    reason: "empty-payload",
  });
}


function readOnlyRefusal(snapshot) {
  if (!snapshot || snapshot.readOnly !== true) return null;
  const reason =
    typeof snapshot.readOnlyReason === "string" && snapshot.readOnlyReason.trim()
      ? snapshot.readOnlyReason.trim()
      : "unknown-version";
  return errorEnvelope(
    "READ_ONLY",
    `Индекс навыков открыт только для чтения (${reason}) — изменения запрещены`,
    { reason, field: "skills.json" }
  );
}


/**
 * Same refusal from the raw index read (`skillsStore.readMeta`) — the cheap path
 * for handlers that do not need the full folder snapshot (toggle, removeRecord).
 */
function readOnlyRefusalFromMeta(meta) {
  if (!meta || meta.readOnly !== true) return null;
  return readOnlyRefusal({
    readOnly: true,
    readOnlyReason: meta.readOnlyReason,
  });
}


/* ------------------------------------------------------------ path helpers */

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}


function trashRootFor(userDataPath) {
  return path.join(path.resolve(userDataPath), TRASH_DIR_NAME);
}


/** Filesystem-safe id: `<slug>-<id>` must not collide with a second delete. */
function makeTrashJobId() {
  return `${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}


/* ------------------------------------------------------- skills catalog */

/**
 * `catalog` half of `skills:list` (M13/A18, scope='agent'): the catalog the
 * agent's prompt actually receives, reduced to what the monospace counter shows.
 *
 * `chars` is `text.length` (D2) — the same number the 1500 budget is applied to
 * and the same one the prompt contains, so the counter cannot disagree with
 * reality. Computed in main only; the renderer just prints it (A4).
 *
 * @param {object} snapshot D5 snapshot
 * @param {string[]} agentSkills the agent's stored slugs, in storage order
 * @returns {{included: string[], chars: number, limitCount: number, limitChars: number}}
 */
function buildAgentCatalogCounter(snapshot, agentSkills) {
  const built = catalog.buildSkillsCatalog(snapshot, {
    scope: "agent",
    agentSkills: Array.isArray(agentSkills) ? agentSkills : [],
    limitCount: AGENT_CATALOG_LIMITS.limitCount,
    limitChars: AGENT_CATALOG_LIMITS.limitChars,
  });
  return {
    included: Array.isArray(built.included) ? built.included.map((item) => item.slug) : [],
    chars: typeof built.text === "string" ? built.text.length : 0,
    limitCount: AGENT_CATALOG_LIMITS.limitCount,
    limitChars: AGENT_CATALOG_LIMITS.limitChars,
  };
}
module.exports = { asEnvelope, readOnlyRefusal, readOnlyRefusalFromMeta, isInside, trashRootFor, makeTrashJobId, buildAgentCatalogCounter };
