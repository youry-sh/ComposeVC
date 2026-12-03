const { store } = require("./00-requires.cjs");
const { guard, fail, TRASH_TTL_DAYS } = require("./runners-dir-name.cjs");
const { purgeTrash } = require("./do-hard-delete-trash-entry.cjs");
const p13 = require("./do-restore.cjs");
const { setOpenPathDelegate } = require("./restore.cjs");

// In-flight init belongs to this module; the delegates live in their owners.
let initPromise = null;


async function doInit(opts = {}) {
  return guard(async () => {
    if (opts && opts.userDataPath) {
      try {
        store.start({ userDataPath: String(opts.userDataPath) });
      } catch (error) {
        fail("UNAVAILABLE", "Не удалось инициализировать хранилище раннера", {
          cause: error && error.message ? String(error.message) : String(error),
        });
      }
    }
    if (opts && typeof opts.openPath === "function") setOpenPathDelegate(opts.openPath);
    if (opts && typeof opts.notify === "function") p13.setNotifyDelegate(opts.notify);
    // Единица задана явно: дни, а не «число, которое store угадывает».
    const trash = await purgeTrash({ maxAgeDays: TRASH_TTL_DAYS });
    return { initialized: true, trashTtlDays: TRASH_TTL_DAYS, trash };
  });
}


function init(opts = {}) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const result = await doInit(opts || {});
    if (!result.ok) initPromise = null; // неудачная инициализация не кэшируется
    return result;
  })();
  return initPromise;
}
module.exports = { doInit, init };
