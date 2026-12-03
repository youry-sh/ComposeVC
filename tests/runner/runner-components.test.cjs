const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "../..");
const workspacePath = path.join(root, "src/features/runner/RunnerWorkspace.tsx");
const cache = new Map();
// Compile in memory with the repo's existing TypeScript dependency. No build files,
// module-loader mutation, DOM dependency or extra test dependency is needed.
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const localRequire = (id) => {
    if (!id.startsWith(".")) return require(id);
    const base = path.resolve(path.dirname(file), id);
    const source = [base, `${base}.ts`, `${base}.tsx`].find((candidate) => fs.existsSync(candidate));
    if (!source) throw new Error(`Unresolved import ${id} in ${file}`);
    return load(source);
  };
  new Function("require", "module", "exports", output)(localRequire, module, module.exports);
  return module.exports;
}
const component = (name) => load(path.join(root, `src/features/runner/${name}`));
const helpers = component("runnerViewHelpers.ts");
const reports = component("reportHelpers.ts");
const noop = () => {};

test("retry normalization retains renderer contract for invalid and boundary inputs", () => {
  for (const value of [undefined, null, true, false, {}, "", "  ", "bad", NaN, Infinity]) {
    assert.equal(helpers.clampRetries(value), 2);
  }
  for (const [value, expected] of [[-2, 0], [0, 0], [1.9, 1], [" 3.9 ", 3], [5, 5], [100, 5]]) {
    assert.equal(helpers.clampRetries(value), expected);
  }
});

test("model selection, prompt names, counts and chip tones preserve fallbacks", () => {
  const models = [{ id: "a" }, { id: "b" }];
  assert.equal(helpers.initialModelId(" b ", models), "b");
  assert.equal(helpers.initialModelId("missing", models), "a");
  assert.equal(helpers.initialModelId(null, []), "");
  assert.equal(helpers.nameFromPrompt(" \n "), "Ранер");
  assert.equal(helpers.nameFromPrompt("  first   line\r\nsecond"), "first line");
  assert.equal(helpers.nameFromPrompt("x".repeat(49)), "x".repeat(47) + "…");
  assert.equal(helpers.numberOrNull("1"), null);
  assert.equal(helpers.numberOrNull(Infinity), null);
  assert.equal(helpers.numberOrNull(0), 0);
  for (const [count, expected] of [[1, "a"], [2, "b"], [5, "c"], [11, "c"], [21, "a"], [-22, "b"], [114, "c"]]) {
    assert.equal(helpers.plural(count, ["a", "b", "c"]), expected);
  }
  for (const [status, expected] of [["SUCCESS", "is-ok"], ["error", "is-err"], ["queued", "is-warn"], ["stopped", "is-warn"], ["interrupted", "is-warn"], ["running", ""]]) {
    assert.equal(helpers.statusChipClass(status), expected);
  }
});

test("report preview lengths and chunks keep content and declared-length precedence", () => {
  assert.deepEqual(reports.chunkText(""), []);
  assert.deepEqual(reports.chunkText("abcde", 2), ["ab", "cd", "e"]);
  assert.deepEqual(reports.chunkText("abc", 0), ["a", "b", "c"]);
  const long = "x".repeat(50001);
  assert.deepEqual(reports.chunkText(long).map((part) => part.length), [25000, 25000, 1]);
  assert.equal(reports.chunkText(long).join(""), long);
  assert.equal(reports.reportTextTotal(null), 0);
  assert.equal(reports.reportTextTotal({ text: "abc", textLength: 1 }), 3);
  assert.equal(reports.reportTextTotal({ text: "abc", textLength: 20, textTotal: 30 }), 20);
  assert.equal(reports.reportTextTotal({ text: "abc", textLength: "20", textTotal: 30 }), 30);
});

test("download formatting keeps masking, basename handling, file names and section order", () => {
  const masked = reports.sanitizeReportText('sk-123456789 token=abc password="def" /home/user/report.txt C:\\Users\\user\\file.txt userData/reports/last.txt');
  assert.equal(masked, '*** token=*** password="***" report.txt file.txt last.txt');
  const report = { id: "r1", runnerId: "runner", runnerName: "Мой ранер!", status: "error", startedAt: Date.UTC(2026, 10, 13), error: "failure", summary: "summary", prompt: "task", toolSteps: [{ name: "tool", ok: false, error: "bad" }] };
  assert.equal(reports.reportFileName(report), "runner-report-мой-ранер-2026-11-13.txt");
  assert.equal(reports.reportFileName({ runnerName: "!!!" }), "runner-report-report-report.txt");
  const text = reports.buildReportFile(report, "body");
  const sections = ["=== Ошибка ===", "=== Сводка ===", "=== Запрос ===", "=== Текст ===", "=== Инструменты (1) ==="];
  sections.forEach((section, index) => {
    assert.ok(text.includes(section));
    if (index) assert.ok(text.indexOf(section) > text.indexOf(sections[index - 1]));
  });
  assert.match(text, /! tool :: bad/);
});

test("public workspace exports retain formatter identity and default component", () => {
  const workspace = load(workspacePath);
  const format = load(path.join(root, "src/features/runner/lib/runnerFormat.ts"));
  assert.deepEqual(Object.keys(workspace).sort(), ["default", "formatDuration", "formatWhen", "shortPath", "statusClass", "statusLabel", "triggerLabel"].sort());
  assert.equal(typeof workspace.default, "function");
  for (const name of Object.keys(workspace).filter((name) => name !== "default")) assert.equal(workspace[name], format[name]);
});

test("leaf render smoke: create/edit, soft/hard/trash deletion, reports and both errors", () => {
  const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
  const { RunnerEditorModal } = component("RunnerEditorModal.tsx");
  const editorProps = { models: [{ id: "a", name: "Model A" }], defaultModelId: "a", creating: false, onClose: noop, onCreate: noop, onSave: noop };
  assert.match(render(RunnerEditorModal, { ...editorProps, editor: { mode: "create" } }), /runner-create-prompt/);
  assert.match(render(RunnerEditorModal, { ...editorProps, editor: { mode: "edit", runner: { name: "Task", prompt: "Prompt", modelId: "a", trigger: { type: "off" } } } }), /Сохранить/);
  const { RunnerDeleteDialog } = component("RunnerDeleteDialog.tsx");
  const dialogProps = { reportCount: 2, counting: false, busy: false, onCancel: noop, onSoft: noop, onHard: noop, onBack: noop };
  assert.match(render(RunnerDeleteDialog, { ...dialogProps, state: { kind: "delete-runner", runner: { name: "Task" }, stage: "soft" } }), /2 отчёта сохранятся 30 дней/);
  assert.match(render(RunnerDeleteDialog, { ...dialogProps, state: { kind: "delete-runner", runner: { name: "Task" }, stage: "hard" } }), /Это действие нельзя отменить/);
  assert.match(render(RunnerDeleteDialog, { ...dialogProps, state: { kind: "delete-trash", entry: { name: "Task" } } }), /Это действие нельзя отменить/);
  const { ReportView } = component("ReportView.tsx");
  const reportHtml = render(ReportView, { report: { id: "r", status: "success", text: "x".repeat(20001), toolSteps: Array.from({ length: 251 }, (_, i) => ({ name: `tool-${i}`, ok: true })) }, textTotal: 20001, fullText: null, loadingFull: false, savingTxt: false, hiding: false, onLoadFull: noop, onDownload: noop, onHide: noop });
  assert.match(reportHtml, /Показать полностью \(20001\)/);
  assert.match(reportHtml, /показаны последние 250/);
  assert.doesNotMatch(reportHtml, /title="tool-0"/);
  const errors = component("RunnerErrors.tsx");
  for (const name of ["RunnerInlineError", "RunnerLoadError"]) {
    const html = render(errors[name], { error: "Load failed", reason: "offline", onRetry: noop, onOpenLogs: noop });
    assert.match(html, /Load failed/);
    assert.match(html, /Открыть логи/);
  }
});

// Optional local mechanical-proof check against the user-provided pre-refactor
// snapshot. Portable CI still runs all behavior/export/render tests above.
const snapshot = path.join(root, ".maintenance/snapshots/pre-modularization-20261113/workspace.tar.gz");
test("snapshot proof: orchestration, extracted declarations and prop types are unchanged", { skip: !fs.existsSync(snapshot) }, () => {
  const original = execFileSync("tar", ["-xOzf", snapshot, "./src/features/runner/RunnerWorkspace.tsx"], { maxBuffer: 8 * 1024 * 1024 }).toString();
  function declarations(text, fileName) {
    const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const result = new Map();
    for (const node of source.statements) {
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) result.set(decl.name.getText(source), decl.getText(source));
      } else if (node.name) {
        result.set(node.name.getText(source), node.getText(source).replace(/^export\s+/, ""));
      }
    }
    return result;
  }
  const before = declarations(original, "original.tsx");
  const after = declarations(fs.readFileSync(workspacePath, "utf8"), "workspace.tsx");
  for (const file of fs.readdirSync(path.join(root, "src/features/runner"))) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const [name, text] of declarations(fs.readFileSync(path.join(root, "src/features/runner", file), "utf8"), file)) {
      assert.ok(!after.has(name), `duplicate declaration: ${name}`);
      after.set(name, text);
    }
  }
  for (const [name, text] of before) {
    assert.equal(after.get(name), text, `mechanical declaration equality: ${name}`);
  }
  const reduction = original.split("\n").length - fs.readFileSync(workspacePath, "utf8").split("\n").length;
  assert.ok(reduction >= 1000, `expected >=1000 lines removed; actual ${reduction}`);
});
