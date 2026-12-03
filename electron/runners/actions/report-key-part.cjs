const { engine, path, clampMaxRetries } = require("./00-requires.cjs");
const { fail, RunnerActionError } = require("./runners-dir-name.cjs");
const { isUsableSegment, readJsonFile, runnersRoot, normalizeRootPath } = require("./runners-root.cjs");
const { runnerRef, listModels, parseTrigger } = require("./list-models.cjs");


function reportKeyPart(payload) {
  return String((payload && (payload.reportId || payload.report_id)) || "")
    .trim()
    .replace(/\.json$/i, "");
}


/** Поиск задачи по id или имени. Ошибки типизированы (NOT_FOUND / CONFLICT). */
async function resolveRunner(input = {}) {
  const ref = runnerRef(input);
  if (!ref) fail("VALIDATION", "Не указана задача: передайте id или имя", { field: "id" });
  const byId = await engine.getRunner(ref);
  if (byId) return byId;
  const list = await engine.listRunners();
  const lower = ref.toLowerCase();
  const exact = list.filter((runner) => String(runner.name || "").toLowerCase() === lower);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    fail("CONFLICT", `Найдено несколько задач с именем «${ref}». Укажите id: ${exact.map((runner) => runner.id).join(", ")}`, {
      candidates: exact.map((runner) => ({ id: runner.id, name: runner.name })),
    });
  }
  const partial = list.filter((runner) => String(runner.name || "").toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    fail(
      "CONFLICT",
      `Неоднозначное имя «${ref}». Совпадения: ${partial.map((runner) => `${runner.name} (${runner.id})`).join("; ")}`,
      { candidates: partial.map((runner) => ({ id: runner.id, name: runner.name })) }
    );
  }
  fail("NOT_FOUND", `Задача не найдена: ${ref}`, { ref });
}


/** Удаление находит задачу и на диске, если движок её ещё/уже не держит в памяти. */
async function resolveRunnerForRemoval(input = {}) {
  try {
    return await resolveRunner(input);
  } catch (error) {
    const ref = runnerRef(input);
    if (!(error instanceof RunnerActionError) || error.code !== "NOT_FOUND" || !isUsableSegment(ref)) throw error;
    const raw = await readJsonFile(path.join(runnersRoot(), `${ref}.json`));
    if (!raw) throw error;
    return { ...raw, id: raw.id || ref, name: raw.name || null, running: false, queued: false };
  }
}


async function buildCreatePayload(input = {}, context = {}) {
  const prompt = String(input.prompt || input.task || input.instruction || "").trim();
  if (!prompt) fail("VALIDATION", "Не задана задача: опишите, что должен делать раннер", { field: "prompt" });

  const modelsInfo = await listModels();
  const modelId = String(
    input.modelId || input.model_id || input.model || (context && context.modelId) || modelsInfo.selectedModelId || ""
  ).trim();
  if (!modelId) {
    fail("VALIDATION", "Не выбрана модель.", { field: "modelId" });
  }

  const useCurrentFolder = input.useCurrentFolder !== false && input.use_current_folder !== false;
  const rootPath =
    input.rootPath != null
      ? normalizeRootPath(input.rootPath)
      : useCurrentFolder
        ? normalizeRootPath(context && context.rootPath)
        : null;
  const projectName =
    input.projectName != null
      ? input.projectName
        ? String(input.projectName)
        : null
      : useCurrentFolder
        ? (context && context.projectName) || null
        : null;

  return {
    name: String(input.name || "").trim() || "Runner",
    prompt,
    modelId,
    enabled: input.enabled !== false,
    trigger: parseTrigger(input, { required: true }),
    maxRetries: clampMaxRetries(input.maxRetries ?? input.max_retries),
    rootPath: rootPath || null,
    projectName: projectName || null,
  };
}
module.exports = { reportKeyPart, resolveRunner, resolveRunnerForRemoval, buildCreatePayload };
