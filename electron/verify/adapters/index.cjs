const python = require("./python.cjs");
const javascript = require("./javascript.cjs");
const unsupported = require("./unsupported.cjs");

const list = [python, javascript, unsupported.go, unsupported.rust, unsupported.java, unsupported.csharp, unsupported.cpp, unsupported.php];

function byLanguage(language) {
  return list.find((adapter) => adapter.language === language) || null;
}

function extensions() {
  return [...new Set(list.flatMap((adapter) => adapter.extensions))];
}

function doctorMatrix() {
  return list.map((adapter) => ({
    language: adapter.language,
    label: adapter.label || adapter.language,
    implemented: ["python", "javascript"].includes(adapter.language),
    extensions: adapter.extensions,
    tools: adapter.toolchainProbes || null,
  }));
}

module.exports = { list, byLanguage, extensions, doctorMatrix };
