

/**
 * ComposeVC Runner — единственная реализация действий над задачами Runner (M17 / D2).
 *
 * Контракт каждого действия:
 *   успех  -> { ok: true,  data: {...} }
 *   ошибка -> { ok: false, error: { code, message, details } }
 * Исключения наружу не выходят: любая ошибка нормализуется в error-конверт.
 *
 * Коды ошибок: VALIDATION | NOT_FOUND | CONFLICT | BUSY | CORRUPT | READ_ONLY |
 *              UNAVAILABLE | IO | INTERNAL
 *
 * Зона ответственности:
 *  - soft-delete раннера в `runners/.trash/<id>-<ts>/` через store.moveRunnerToTrash
 *    (`<id>.json` с deletedAt + проверенная копия `reports/<id>/`), с независимой сверкой
 *    числа файлов и откатом при расхождении (M7);
 *  - hard-delete: адресация `{hard:true, entryName}` И `{hard:true, id}` — сначала запись
 *    ищется в корзине по store.listTrash() и удаляется через store.hardDeleteTrashEntry()
 *    (с проверкой результата и исчезновения каталога); только если записи нет — прежний
 *    путь безвозвратного удаления установленного раннера;
 *  - restore из корзины с отказом при занятом id (D5);
 *  - скрытие отчёта вместо физического удаления (M8 / D4): тело пишется ТОЛЬКО через
 *    store.writeReportFile — собственных записей тела/`_index.json` здесь нет (M11);
 *  - in-flight Set по ключам, чтобы повторный вызов не создавал вторую операцию (7.5);
 *  - автоочистка корзины старше 30 дней при инициализации (M7) — с явной единицей
 *    (`store.purgeTrash({maxAgeDays:30})`), числа как дни поддержаны обёрткой;
 *  - все пользовательские тексты ошибок/сообщений на русском: они уходят прямо в UI,
 *    коды ошибок при этом не меняются.
 *
 * Внешние зависимости: runnerEngine.cjs (исполнение и память), runnerStore.cjs (ФС, корзина,
 * `_index.json`), runnerSchema.cjs (единственный clampMaxRetries, M16).
 */

const fs = require("fs");

const path = require("path");

const engine = require("../runnerEngine.cjs");

const store = require("../runnerStore.cjs");

// M16/A9: единственная функция приведения maxRetries — в runnerSchema.cjs.
const { clampMaxRetries } = require("../runnerSchema.cjs");

module.exports = { fs, path, engine, store, clampMaxRetries };
