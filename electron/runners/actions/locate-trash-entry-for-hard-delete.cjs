const { fail } = require("./runners-dir-name.cjs");
const { firstNonEmptyString, assertSegment } = require("./runners-root.cjs");
const { listTrashEntries, TRASH_ENTRY_SUFFIX_PATTERN } = require("./require-store-fn.cjs");


/**
 * Поиск записи корзины по адресу `{entryName}` или `{id}`.
 * Порядок: точное имя записи -> точный id задачи / имя записи, переданное как id ->
 * `<id>-<deletedAt>` (адрес записи в поле id). Несколько записей с одним id
 * (удалили -> восстановили -> удалили снова) — берётся самая свежая, остальные
 * возвращаются как candidates для отчёта.
 *
 * @returns {Promise<{entry: object|null, candidates: object[], requestedEntryName: string|null, requestedId: string|null}>}
 */
async function locateTrashEntryForHardDelete(input = {}) {
  const requestedEntryName = firstNonEmptyString(input.entryName, input.entry, input.entry_name);
  const requestedId = firstNonEmptyString(
    input.id,
    input.runnerId,
    input.runner_id,
    input.runner,
    input.name
  );
  const entryName = requestedEntryName ? assertSegment(requestedEntryName, "entryName") : null;
  if (!entryName && !requestedId) {
    fail("VALIDATION", "Укажите запись корзины (entryName) или id задачи", { field: "entryName" });
  }

  const entries = await listTrashEntries();
  let matches = [];
  if (entryName) {
    const exact = entries.find((entry) => entry.entryName === entryName);
    if (exact) matches = [exact];
  }
  if (!matches.length && requestedId) {
    const key = requestedId;
    const exactId = entries.filter((entry) => (entry.id && entry.id === key) || entry.entryName === key);
    if (exactId.length) {
      matches = exactId;
    } else {
      // Адрес записи (`<id>-<deletedAt>`) мог быть передан в поле id — принимаем только
      // собственный хвост записи, чтобы не зацепить чужой id, начинающийся так же.
      matches = entries.filter((entry) => {
        const prefix = `${key}-`;
        if (!entry.entryName.startsWith(prefix)) return false;
        return TRASH_ENTRY_SUFFIX_PATTERN.test(entry.entryName.slice(prefix.length));
      });
    }
  }

  matches.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  return {
    entry: matches.length ? matches[0] : null,
    candidates: matches,
    requestedEntryName: entryName,
    requestedId: requestedId || null,
  };
}


/** Короткое описание кандидатов для details (без абсолютных путей). */
function trashCandidates(candidates) {
  return (Array.isArray(candidates) ? candidates : []).map((entry) => ({
    entryName: entry.entryName,
    id: entry.id || null,
    name: entry.name || null,
    deletedAt: entry.deletedAt || null,
    reportCount: entry.reportCount || 0,
  }));
}
module.exports = { locateTrashEntryForHardDelete, trashCandidates };
