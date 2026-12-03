// Release pipeline: version resolution + the workflow/builder config the updater depends on.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let mod;
test.before(async () => {
  mod = await import(path.join(root, "scripts/release-version.mjs"));
});

test("explicit versions", () => {
  assert.deepEqual(mod.resolveVersion("1.0.0", []), { ok: true, version: "1.0.0" });
  assert.deepEqual(mod.resolveVersion("v1.2.3", ["v1.2.2"]), { ok: true, version: "1.2.3" });
  assert.deepEqual(mod.resolveVersion(" 2.0.0-beta.1 ", ["v1.9.0"]), { ok: true, version: "2.0.0-beta.1" });
});

test("bumps from the newest tag", () => {
  const tags = ["v1.0.0", "v1.0.10", "v1.0.9", "junk", "v0.9.0"];
  assert.equal(mod.resolveVersion("", tags).version, "1.0.11", "numeric, not lexical");
  assert.equal(mod.resolveVersion("patch", tags).version, "1.0.11");
  assert.equal(mod.resolveVersion("minor", tags).version, "1.1.0");
  assert.equal(mod.resolveVersion("MAJOR", tags).version, "2.0.0");
  assert.equal(mod.resolveVersion("", []).version, "1.0.0", "first release");
  assert.equal(mod.resolveVersion("", ["v1.1.0-beta.1"]).version, "1.1.0", "pre-release → its release");
});

test("rejects duplicates, downgrades and garbage", () => {
  assert.match(mod.resolveVersion("1.0.0", ["v1.0.0"]).error, /already exists/);
  assert.match(mod.resolveVersion("0.9.0", ["v1.0.0"]).error, /older/);
  assert.match(mod.resolveVersion("1.0", []).error, /not a version/);
  assert.match(mod.resolveVersion("1.0.0; rm -rf /", []).error, /not a version/);
  assert.match(mod.resolveVersion("latest", []).error, /not a version/);
});

test("CLI prints the version and fails with a GitHub error annotation", () => {
  const out = execFileSync(process.execPath, ["scripts/release-version.mjs", "7.7.7"], { cwd: root, encoding: "utf8" });
  assert.equal(out.trim(), "7.7.7");
  assert.throws(
    () => execFileSync(process.execPath, ["scripts/release-version.mjs", "nope"], { cwd: root, stdio: "pipe" }),
    (error) => /::error::/.test(String(error.stderr))
  );
});

test("release workflow: manual, owner-only, least privilege, both platforms", () => {
  const wf = read(".github/workflows/release.yml");
  const triggers = wf.slice(wf.indexOf("\non:"), wf.indexOf("\npermissions:"));
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(triggers, /\b(push|pull_request|pull_request_target|schedule|issue_comment):/);
  assert.match(wf, /if: github\.actor == github\.repository_owner/);
  assert.match(wf, /^permissions:\n  contents: read/m);
  assert.equal((wf.match(/contents: write/g) || []).length, 1, "write only in publish");
  assert.match(wf, /persist-credentials: false/);
  assert.match(wf, /os: windows-latest/);
  assert.match(wf, /os: ubuntu-latest/);
  assert.match(wf, /package-dist\.mjs \$\{\{ matrix\.flag \}\}/);
  assert.match(wf, /latest\.yml/);
  assert.match(wf, /latest-linux\.yml/);
  assert.match(wf, /release-version\.mjs "\$INPUT_VERSION"/, "input passed via env, never interpolated into the script");
  const secrets = [...wf.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(secrets)], ["COMPOSEVC_OAUTH_CLIENTS"], "only the OAuth client secret");
});

test("CI workflow is read-only", () => {
  const wf = read(".github/workflows/ci.yml");
  assert.match(wf, /^permissions:\n  contents: read/m);
  assert.doesNotMatch(wf, /pull_request_target|contents: write|secrets\./);
});

test("electron-builder: feed = public repo, Windows NSIS + Linux AppImage, no token file", () => {
  const yml = read("electron-builder.yml");
  assert.match(yml, /publish:\n  provider: github\n  owner: youry-sh\n  repo: ComposeVC\n/);
  assert.match(yml, /target: nsis/);
  assert.match(yml, /target: AppImage/);
  assert.doesNotMatch(yml, /update-token|ComposeVC-releases/);
});

test("package.json: version 1.0.x line, repo link, no local publish scripts", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.version, /^\d+\.\d+\.\d+/);
  assert.equal(pkg.repository.url, "https://github.com/youry-sh/ComposeVC.git");
  assert.equal(pkg.scripts["dist:linux"], "node scripts/package-dist.mjs --linux");
  for (const key of Object.keys(pkg.scripts)) assert.doesNotMatch(key, /publish/);
  assert.ok(pkg.dependencies["electron-updater"], "updater ships in the app");
  assert.equal(fs.existsSync(path.join(root, "scripts/publish-update.mjs")), false);
});

test(".gitignore keeps secrets and build output out of the repo", () => {
  const gi = read(".gitignore");
  for (const rule of ["oauth-clients.local.json", "node_modules/", "dist/", "release/", "release-assets/", ".env", "*.pem", "mcp-agent/.env", "mcp-agent/audit.log", "docs/litellm-hunt/"]) {
    assert.ok(gi.split(/\r?\n/).includes(rule), `missing ${rule}`);
  }
  assert.ok(gi.includes("!.env.example"));
});

test("no third-party OAuth secrets in tracked source", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "electron", "src", "scripts"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(c?js|mjs|tsx?)$/.test(f));
  const leak = /GOCSPX-[A-Za-z0-9_-]{10,}|\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{32,}/;
  for (const file of files) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    assert.doesNotMatch(fs.readFileSync(full, "utf8"), leak, file);
  }
});

test("oauthClients: env beats packaged file beats local file; missing → empty", () => {
  const os = require("node:os");
  const { getOAuthClient } = require(path.join(root, "electron/proxy/oauth/oauthClients.cjs"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-oauth-"));
  const packaged = path.join(dir, "oauth-clients.json");
  const local = path.join(dir, "oauth-clients.local.json");
  fs.writeFileSync(packaged, JSON.stringify({ gemini: { clientId: "pkg-id" } }));
  fs.writeFileSync(local, JSON.stringify({ gemini: { clientId: "local-id", clientSecret: "local-secret" } }));
  assert.deepEqual(getOAuthClient("gemini", { env: {}, files: [packaged, local] }), { clientId: "pkg-id", clientSecret: "local-secret" });
  assert.equal(getOAuthClient("gemini", { env: { GEMINI_OAUTH_CLIENT_ID: "env-id" }, files: [packaged] }).clientId, "env-id");
  assert.deepEqual(getOAuthClient("copilot", { env: {}, files: [path.join(dir, "missing.json")] }), { clientId: "", clientSecret: "" });
  fs.writeFileSync(packaged, "{not json");
  assert.deepEqual(getOAuthClient("windsurf", { env: {}, files: [packaged] }), { clientId: "", firebaseApiKey: "" });
  fs.rmSync(dir, { recursive: true, force: true });
});
