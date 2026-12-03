const { fork } = require("child_process");
const path = require("path");

const engineRoot = path.resolve(__dirname, "..", "..");

function runEngine({ rootPath, target = ".", options = {}, userDataPath }) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(engineRoot, "electron", "verify", "worker.cjs"), [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
    const events = [];
    child.stdout.on("data", (chunk) => process.stderr.write(chunk));
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("message", (message) => {
      if (message.type === "event") events.push(message.event);
      if (message.type === "result") {
        setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch (error) {}
        }, 500);
        resolve({ report: message.report, events });
      }
      if (message.type === "error") {
        try {
          child.kill("SIGKILL");
        } catch (error) {}
        reject(new Error(message.error));
      }
    });
    child.on("exit", (code) => {
      if (code !== 0) reject(new Error(`worker exited ${code}`));
    });
    child.send({ type: "start", config: { userDataPath, rootPath, target, options } });
  });
}

module.exports = { runEngine, engineRoot };

if (require.main === module) {
  const [rootPath, target, budget, userDataArg] = process.argv.slice(2);
  const userDataPath = userDataArg || path.join(engineRoot, ".verify-userdata");
  runEngine({
    rootPath: path.resolve(rootPath),
    target: target || ".",
    options: Number(budget) > 0 ? { budgetSeconds: Number(budget) } : {},
    userDataPath,
  })
    .then(({ report }) => {
      process.stdout.write(
        JSON.stringify(
          {
            verdict: report.verdict,
            summary: report.summary,
            findings: report.findings.map((finding) => ({
              id: finding.id,
              type: finding.type,
              severity: finding.severity,
              title: finding.title,
              file: finding.file,
              line: finding.line,
              oracle: finding.oracle,
              tool: finding.tool,
              reproducible: finding.reproducible?.command || null,
            })),
            coverage: report.coverage,
            mutation: report.mutation,
            toolsExecuted: report.toolsExecuted.map((entry) => ({ mechanism: entry.mechanism, tool: entry.tool, status: entry.status, exitCode: entry.exitCode, reason: entry.reason, rawLog: entry.rawLog, command: entry.command })),
            needsSpec: report.needsSpec,
            whatNotVerified: report.whatNotVerified,
            integrity: report.isolation.integrity,
            reportPath: report.artifacts.report,
          },
          null,
          1
        )
      );
    })
    .catch((error) => {
      process.stderr.write(String(error.stack || error) + "\n");
      process.exit(1);
    });
}
