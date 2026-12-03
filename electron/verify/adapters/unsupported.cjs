const path = require("path");
const toolchain = require("../core/toolchain.cjs");

function makeAdapter(spec) {
  const tools = spec.tools;
  return {
    language: spec.language,
    extensions: spec.extensions,
    label: spec.label,
    toolchainProbes: tools,
    detect(files) {
      return files.filter((file) => spec.extensions.some((extension) => file.endsWith(extension))).length;
    },
    capabilities(ctx) {
      const system = toolchain.systemTools();
      const installed = tools.filter((tool) => system[tool]?.status === "ok");
      const reason = installed.length
        ? `this build has no ${spec.label} adapter: the compiler/analyzer (${installed.join(", ")}) is present but no analysis, harness, coverage or mutation integration is implemented for ${spec.label}`
        : `this build has no ${spec.label} adapter and none of the required tools are installed (${tools.join(", ")})`;
      const unavailable = { available: false, tool: installed[0] || null, reason };
      return {
        analyze: unavailable,
        property: unavailable,
        boundary: unavailable,
        metamorphic: unavailable,
        coverage: unavailable,
        coverageGuidedFuzzing: unavailable,
        symbolic: unavailable,
        mutation: unavailable,
        sanitizers: unavailable,
        concurrency: unavailable,
        performance: unavailable,
      };
    },
    async analyze(ctx) {
      const system = toolchain.systemTools();
      const probes = tools.map((tool) => ({ tool, ...(system[tool] || { status: "unavailable", reason: "not probed" }) }));
      return {
        status: "unavailable",
        reason: `no ${spec.label} adapter in this build`,
        map: { tool: "none", functions: 0, modules: [], probes },
        findings: [],
        unverified: [`${spec.label}: no adapter; ${probes.map((probe) => `${probe.tool}=${probe.status}`).join(", ")}`],
      };
    },
    async prepare() {
      return { status: "not_applicable", reason: "no adapter" };
    },
    async collect() {
      return { findings: [], cases: {} };
    },
    writeRepro() {
      throw new Error(`no ${spec.label} repro generator in this build`);
    },
  };
}

module.exports = {
  makeAdapter,
  go: makeAdapter({ language: "go", label: "Go", extensions: [".go"], tools: ["go"] }),
  rust: makeAdapter({ language: "rust", label: "Rust", extensions: [".rs"], tools: ["cargo"] }),
  java: makeAdapter({ language: "java", label: "Java", extensions: [".java"], tools: ["javac", "java", "mvn", "gradle"] }),
  csharp: makeAdapter({ language: "csharp", label: "C#", extensions: [".cs"], tools: ["dotnet"] }),
  cpp: makeAdapter({ language: "cpp", label: "C/C++", extensions: [".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hxx"], tools: ["clang", "clang++", "gcc", "g++"] }),
  php: makeAdapter({ language: "php", label: "PHP", extensions: [".php"], tools: ["php"] }),
};
