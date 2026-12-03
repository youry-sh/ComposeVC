"use strict";
const p01 = require("./actions/runners-dir-name.cjs");
const p02 = require("./actions/runners-root.cjs");
const p03 = require("./actions/require-store-fn.cjs");
const p04 = require("./actions/locate-trash-entry-for-hard-delete.cjs");
const p05 = require("./actions/do-hard-delete-trash-entry.cjs");
const p06 = require("./actions/move-runner-to-trash.cjs");
const p07 = require("./actions/evict-runner-from-engine.cjs");
const p08 = require("./actions/list-models.cjs");
const p09 = require("./actions/report-key-part.cjs");
const p10 = require("./actions/build-update-patch.cjs");
const p11 = require("./actions/do-run.cjs");
const p12 = require("./actions/do-remove.cjs");
const p13 = require("./actions/do-restore.cjs");
const p14 = require("./actions/notify.cjs");
const p15 = require("./actions/restore.cjs");
const p16 = require("./actions/do-init.cjs");
const { clampMaxRetries } = require("./actions/00-requires.cjs");
module.exports = {
  // действия (единственная реализация, M17/D2)
  create: p14.create,
  update: p14.update,
  run: p14.run,
  stop: p14.stop,
  delete: p14.remove,
  remove: p14.remove,
  restore: p15.restore,
  hideReport: p15.hideReport,
  unhideReport: p15.unhideReport,
  listTrash: p15.listTrash,
  openLogs: p15.openLogs,
  purgeTrash: p05.purgeTrash,
  // инициализация
  init: p16.init,
  // вспомогательные (для main и runnerTool)
  resolveRunner: p09.resolveRunner,
  listModels: p08.listModels,
  clampMaxRetries,
  // диагностика / контракт ошибок
  RunnerActionError: p01.RunnerActionError,
  toErrorPayload: p01.toErrorPayload,
  errorResult: p01.errorResult,
  inflightKeys: p01.inflightKeys,
  isInflight: p01.isInflight,
  TRASH_TTL_DAYS: p01.TRASH_TTL_DAYS,
};
