const { store } = require("./00-requires.cjs");
const { activeRunIds, bus, state } = require("./poll-ms.cjs");
const { publicReport } = require("./duration-ms-of.cjs");
const { listReportOwnerIds } = require("./drain-queue.cjs");


/**
 * M2: восстановление «зависших» ранов на инициализации (один проход, без расписания).
 * Отчётам `status:"running"` без `finishedAt`, которых НЕТ в activeRunIds этого
 * процесса, ставится `interrupted` + `finishedAt` + `error:"app restart"`.
 * Файлы read-only (version>2) пропускаются (M15). Запись — атомарная, через store
 * (он же обновляет `_index.json`).
 */
async function recoverInterruptedReports() {
  const ownerIds = await listReportOwnerIds();
  let recovered = 0;
  let skipped = 0;
  for (const ownerId of ownerIds) {
    const files = await store.listReportFiles(ownerId);
    for (const file of files) {
      const reportId = String(file || "").replace(/\.json$/i, "");
      if (!reportId) continue;
      if (activeRunIds.has(reportId)) continue; // ран этого процесса жив — не трогаем
      const record = await store.readReportRecord(ownerId, reportId);
      const report = record?.data;
      if (!report || typeof report !== "object") continue;
      if (report.status !== "running" || report.finishedAt != null) continue;
      if (record.readOnly) {
        skipped += 1;
        continue;
      }
      const at = Date.now();
      const next = {
        ...report,
        id: report.id || reportId,
        runnerId: report.runnerId || ownerId,
        status: "interrupted",
        finishedAt: at,
        heartbeatAt: Number(report.heartbeatAt) || at,
        error: "app restart",
      };
      try {
        await store.writeReportFile(next);
        recovered += 1;
      } catch (error) {
        skipped += 1;
        console.error(
          "[runnerEngine] recovery write failed",
          ownerId,
          reportId,
          error?.message || error
        );
        continue;
      }
      bus.emit("report", publicReport(next, { full: true }));
    }
  }
  if (recovered || skipped) {
    console.log(
      `[runnerEngine] recovery (boot ${state.bootId || "-"}): ${recovered} interrupted, ${skipped} skipped`
    );
  }
  return { recovered, skipped };
}


async function listRunnerReports({ runnerId = null, limit = 500 } = {}) {
  // M9: список строится по каталогам reports/<runnerId>/ (включая отчёты без задачи)
  // и читается из индекса `_index.json` — тела отчётов не открываются (M11/A7).
  // A7: ретеншен раннера — 300 отчётов (store.MAX_REPORTS_PER_RUNNER), поэтому дефолт
  // списка не может быть меньше 300: иначе часть хранимых отчётов молча недоступна.
  // 500 — максимум и дефолт сразу; вход клампится в тот же диапазон.
  const ownerIds = runnerId ? [String(runnerId)] : await listReportOwnerIds();
  const items = [];
  for (const ownerId of ownerIds) {
    let entries = [];
    try {
      const index = await store.readReportIndex(ownerId);
      entries = Array.isArray(index?.entries) ? index.entries : [];
    } catch (error) {
      console.error(
        "[runnerEngine] report index unavailable",
        ownerId,
        error?.message || error
      );
      continue;
    }
    for (const entry of entries) {
      if (!entry || entry.hidden === true) continue; // M8/D4: скрытые только через reports:get
      const reportId = String(entry.id || "").trim();
      if (!reportId) continue;
      items.push(
        publicReport({
          id: reportId, // reportId = имя файла (M9)
          runnerId: ownerId, // runnerId из имени каталога, если в теле нет (M9)
          status: entry.status,
          startedAt: Number(entry.startedAt) || null,
          finishedAt: Number(entry.finishedAt) || null,
          modelName: entry.modelName,
          toolCount: entry.toolCount,
          hidden: entry.hidden === true,
        })
      );
    }
  }
  items.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return items.slice(0, Math.max(1, Math.min(500, Number(limit) || 500)));
}
module.exports = { recoverInterruptedReports, listRunnerReports };
