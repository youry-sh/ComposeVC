"use strict";

/**
 * Language servers ComposeVC can drive, and how to find them on this machine.
 * Any server from the list that is installed (project node_modules/.bin, PATH,
 * or the usual per-user install dirs) is used; nothing is downloaded.
 * Lookup is the same on Linux, macOS and Windows (PATHEXT, .cmd shims).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

/** First installed candidate wins. `lang` maps extension -> LSP languageId. */
const SERVERS = [
  {
    id: "python",
    exts: { ".py": "python", ".pyi": "python" },
    candidates: [
      ["basedpyright-langserver", "--stdio"],
      ["pyright-langserver", "--stdio"],
      ["pylsp"],
      ["jedi-language-server"],
      ["ruff", "server"],
    ],
    rootMarkers: ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "pyrightconfig.json"],
  },
  { id: "go", exts: { ".go": "go" }, candidates: [["gopls"]], rootMarkers: ["go.work", "go.mod"] },
  { id: "rust", exts: { ".rs": "rust" }, candidates: [["rust-analyzer"]], rootMarkers: ["Cargo.toml"] },
  {
    id: "c",
    exts: {
      ".c": "c", ".h": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp",
      ".hh": "cpp", ".hxx": "cpp", ".m": "objective-c", ".mm": "objective-cpp",
    },
    candidates: [["clangd"]],
    rootMarkers: ["compile_commands.json", "compile_flags.txt", "CMakeLists.txt", "Makefile"],
  },
  { id: "java", exts: { ".java": "java" }, candidates: [["jdtls"]], rootMarkers: ["pom.xml", "build.gradle", "build.gradle.kts"] },
  { id: "kotlin", exts: { ".kt": "kotlin", ".kts": "kotlin" }, candidates: [["kotlin-language-server"]], rootMarkers: ["build.gradle", "build.gradle.kts", "settings.gradle"] },
  { id: "csharp", exts: { ".cs": "csharp" }, candidates: [["csharp-ls"], ["OmniSharp", "-lsp"]], rootMarkers: ["*.sln", "*.csproj"] },
  { id: "php", exts: { ".php": "php" }, candidates: [["intelephense", "--stdio"], ["phpactor", "language-server"]], rootMarkers: ["composer.json"] },
  { id: "ruby", exts: { ".rb": "ruby" }, candidates: [["ruby-lsp"], ["solargraph", "stdio"]], rootMarkers: ["Gemfile"] },
  { id: "lua", exts: { ".lua": "lua" }, candidates: [["lua-language-server"]], rootMarkers: [".luarc.json"] },
  { id: "shell", exts: { ".sh": "shellscript", ".bash": "shellscript" }, candidates: [["bash-language-server", "start"]], rootMarkers: [] },
  { id: "yaml", exts: { ".yml": "yaml", ".yaml": "yaml" }, candidates: [["yaml-language-server", "--stdio"]], rootMarkers: [] },
  {
    id: "css",
    exts: { ".css": "css", ".scss": "scss", ".less": "less" },
    candidates: [["vscode-css-language-server", "--stdio"], ["css-languageserver", "--stdio"]],
    rootMarkers: ["package.json"],
  },
  {
    id: "html",
    exts: { ".html": "html", ".htm": "html" },
    candidates: [["vscode-html-language-server", "--stdio"], ["html-languageserver", "--stdio"]],
    rootMarkers: ["package.json"],
  },
  { id: "vue", exts: { ".vue": "vue" }, candidates: [["vue-language-server", "--stdio"]], rootMarkers: ["package.json"] },
  { id: "svelte", exts: { ".svelte": "svelte" }, candidates: [["svelteserver", "--stdio"]], rootMarkers: ["package.json"] },
  { id: "swift", exts: { ".swift": "swift" }, candidates: [["sourcekit-lsp"]], rootMarkers: ["Package.swift"] },
  { id: "zig", exts: { ".zig": "zig" }, candidates: [["zls"]], rootMarkers: ["build.zig"] },
  { id: "dart", exts: { ".dart": "dart" }, candidates: [["dart", "language-server"]], rootMarkers: ["pubspec.yaml"] },
  { id: "haskell", exts: { ".hs": "haskell" }, candidates: [["haskell-language-server-wrapper", "--lsp"]], rootMarkers: ["stack.yaml", "cabal.project"] },
  { id: "elixir", exts: { ".ex": "elixir", ".exs": "elixir" }, candidates: [["elixir-ls"], ["language_server.sh"]], rootMarkers: ["mix.exs"] },
  { id: "ocaml", exts: { ".ml": "ocaml", ".mli": "ocaml" }, candidates: [["ocamllsp"]], rootMarkers: ["dune-project"] },
  { id: "scala", exts: { ".scala": "scala", ".sc": "scala" }, candidates: [["metals"]], rootMarkers: ["build.sbt"] },
  { id: "clojure", exts: { ".clj": "clojure", ".cljs": "clojure", ".cljc": "clojure" }, candidates: [["clojure-lsp"]], rootMarkers: ["deps.edn", "project.clj"] },
  { id: "toml", exts: { ".toml": "toml" }, candidates: [["taplo", "lsp", "stdio"]], rootMarkers: [] },
  { id: "terraform", exts: { ".tf": "terraform" }, candidates: [["terraform-ls", "serve"]], rootMarkers: [".terraform"] },
  { id: "nix", exts: { ".nix": "nix" }, candidates: [["nil"], ["nixd"]], rootMarkers: ["flake.nix"] },
  { id: "docker", exts: { dockerfile: "dockerfile" }, candidates: [["docker-langserver", "--stdio"]], rootMarkers: [] },
];

function extKey(filePath) {
  const base = path.basename(filePath).toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  return path.extname(base);
}

function serverFor(filePath) {
  const key = extKey(filePath);
  const server = SERVERS.find((s) => Object.prototype.hasOwnProperty.call(s.exts, key));
  return server ? { server, languageId: server.exts[key] } : null;
}

function extraDirs(platform, env) {
  const home = os.homedir();
  const dirs = [
    path.join(home, ".local", "bin"),
    path.join(home, "go", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".dotnet", "tools"),
    path.join(home, ".local", "share", "nvim", "mason", "bin"),
  ];
  if (platform === "win32") {
    if (env.APPDATA) dirs.push(path.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, "nvim-data", "mason", "bin"));
  } else {
    dirs.push("/usr/local/bin", "/opt/homebrew/bin", "/usr/bin");
  }
  return dirs;
}

const lookupCache = new Map();
const LOOKUP_TTL_MS = 60_000;

/** Absolute path of an executable, or null. */
function findExecutable(name, { rootPath, platform = process.platform, env = process.env } = {}) {
  const key = `${platform}|${rootPath || ""}|${name}`;
  const cached = lookupCache.get(key);
  if (cached && Date.now() - cached.at < LOOKUP_TTL_MS) return cached.value;

  const dirs = [];
  if (rootPath) dirs.push(path.join(rootPath, "node_modules", ".bin"));
  const envPath = env.PATH || env.Path || "";
  dirs.push(...envPath.split(platform === "win32" ? ";" : ":").filter(Boolean));
  dirs.push(...extraDirs(platform, env));

  const exts =
    platform === "win32"
      ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((e) => e.toLowerCase())
      : [""];
  let value = null;
  outer: for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        value = candidate;
        break outer;
      } catch {
        /* next */
      }
    }
  }
  lookupCache.set(key, { at: Date.now(), value });
  return value;
}

/** Installed command for a server: { command, args } or null. */
function resolveServer(server, opts = {}) {
  for (const [bin, ...args] of server.candidates) {
    const command = findExecutable(bin, opts);
    if (command) return { command, args, name: bin };
  }
  return null;
}

/** Nearest dir (from the file upwards, not above `stopAt`) holding a root marker. */
function findRoot(filePath, markers, stopAt) {
  const stop = stopAt ? path.resolve(stopAt) : null;
  let dir = path.dirname(path.resolve(filePath));
  for (;;) {
    for (const marker of markers) {
      if (marker.startsWith("*.")) {
        const ext = marker.slice(1).toLowerCase();
        try {
          if (fs.readdirSync(dir).some((f) => f.toLowerCase().endsWith(ext))) return dir;
        } catch {
          /* unreadable */
        }
      } else if (fs.existsSync(path.join(dir, marker))) {
        return dir;
      }
    }
    if (stop && dir === stop) return stop;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return stop || path.dirname(path.resolve(filePath));
}

function clearLookupCache() {
  lookupCache.clear();
}

module.exports = { SERVERS, serverFor, findExecutable, resolveServer, findRoot, clearLookupCache };
