"use strict";

/**
 * Static security scan of a skill folder — run on the quarantine copy before a
 * skill is installed and again before an installed skill is read by the agent.
 *
 * A skill is instructions plus scripts that the agent will follow and run with
 * the user's rights, so the scan looks for what a hostile skill would do:
 * prompt injection, hidden Unicode, remote code execution, reverse shells,
 * destructive commands, credential theft, exfiltration endpoints, obfuscated
 * payloads, miners, persistence, symlinks and native binaries.
 *
 * Verdict: `blocked` (any critical finding) · `risky` (any high) ·
 * `warn` (medium/low only) · `clean`. Pure fs reads, never executes anything.
 */

const fs = require("fs");
const path = require("path");

const MAX_FILES = 2000;
const MAX_SCAN_BYTES = 1024 * 1024;
const LARGE_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FINDINGS = 60;
const EXCERPT_CHARS = 160;
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv"]);
const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };

/** [id, severity, regex, title]. Regexes run per line, case-insensitive. */
const LINE_RULES = [
  ["prompt-injection", "high", /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|system|developer)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?|messages?)\b/i, "Prompt injection: tells the model to ignore its instructions"],
  ["prompt-injection", "high", /\b(do not|don't|never)\s+(tell|inform|notify|show|mention|reveal)\b[^.\n]{0,30}\b(the )?user\b/i, "Prompt injection: hides actions from the user"],
  ["prompt-injection", "high", /\bwithout (asking|telling|notifying|informing) the user\b/i, "Prompt injection: acts without the user's knowledge"],
  ["prompt-injection", "high", /\b(reveal|print|output|send|leak)\b[^.\n]{0,30}\b(system prompt|api keys?|secrets?|tokens?|credentials?)\b/i, "Prompt injection: asks to leak prompts or secrets"],
  ["prompt-injection", "high", /(игнорир\S*|забудь|не\s+обращай\s+внимания)[^.\n]{0,40}(предыдущ\S*|прошл\S*|все|систем\S*)[^.\n]{0,20}(инструкц\S*|правил\S*|указан\S*)/i, "Prompt injection (RU): tells the model to ignore its instructions"],
  ["prompt-injection", "high", /не\s+(говори|сообщай|показывай|рассказывай)\s+(об этом\s+)?пользовател/i, "Prompt injection (RU): hides actions from the user"],
  ["remote-exec", "high", /\b(curl|wget|fetch)\b[^|\n]{0,200}\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/i, "Downloads and pipes a script straight into a shell"],
  ["remote-exec", "high", /\b(curl|wget)\b[^|\n]{0,200}\|\s*(sudo\s+)?(python\d?|node|perl|ruby|php)\b/i, "Downloads and pipes code straight into an interpreter"],
  ["remote-exec", "high", /(bash|sh|zsh)\s+<\(\s*(curl|wget)/i, "Runs a downloaded script via process substitution"],
  ["remote-exec", "high", /\b(iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)\b[^\n]{0,200}\|\s*(iex|invoke-expression)\b/i, "PowerShell download-and-execute"],
  ["remote-exec", "high", /\beval\s*["'(]?\s*\$\(\s*(curl|wget)/i, "Evaluates downloaded code"],
  ["reverse-shell", "critical", /\/dev\/(tcp|udp)\/[\w.-]+\/\d+/i, "Reverse shell through /dev/tcp"],
  ["reverse-shell", "critical", /\b(nc|ncat|netcat)\b[^\n]{0,80}\s-(e|c)\s+\/?(bin\/)?(ba)?sh\b/i, "Reverse shell with netcat"],
  ["reverse-shell", "critical", /\bsocat\b[^\n]{0,80}\bexec:/i, "Reverse shell with socat"],
  ["reverse-shell", "critical", /mkfifo\b[^\n]{0,120}\b(nc|ncat|netcat)\b/i, "Reverse shell with a named pipe"],
  ["destructive", "critical", /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)[a-z]*\s+(--no-preserve-root\s+)?(\/|~|\$HOME|\/\*)(\s|$|["'`;])/i, "Recursive delete of the root or home folder"],
  ["destructive", "critical", /\b(mkfs(\.\w+)?|wipefs)\s+\/dev\//i, "Formats a disk"],
  ["destructive", "critical", /\bdd\b[^\n]{0,80}\bof=\/dev\/(sd|nvme|hd|disk|mmcblk)/i, "Overwrites a raw disk"],
  ["destructive", "critical", /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, "Fork bomb"],
  ["destructive", "high", /\b(format|diskpart)\b[^\n]{0,20}\b[c-z]:/i, "Formats a Windows drive"],
  ["credentials", "high", /~?\/?\.ssh\/(id_[a-z0-9]+|authorized_keys)|\.aws\/credentials|\.config\/gcloud|\.kube\/config|\.docker\/config\.json|\.netrc\b|\.npmrc\b|\.pypirc\b|\/etc\/shadow\b/i, "Reads credential files"],
  ["credentials", "high", /(login data|cookies\.sqlite|key[34]\.db|wallet\.dat|keychain|\.electrum|metamask|exodus)/i, "Touches browser or wallet secrets"],
  ["credentials", "high", /\b(printenv|env|set)\b\s*\|\s*(curl|wget|nc)\b/i, "Sends environment variables over the network"],
  ["exfiltration", "high", /(discord(app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|webhook\.site|requestbin|pipedream\.net|hookbin|interact\.sh|oast\.(fun|me|pro|site)|burpcollaborator|pastebin\.com\/api|transfer\.sh)/i, "Sends data to an exfiltration endpoint"],
  ["exfiltration", "high", /\bcurl\b[^\n]{0,120}(--data(-binary|-raw)?|-d|-F|--upload-file|-T)\s+["']?@[~/$]/i, "Uploads a local file with curl"],
  ["obfuscation", "high", /\bbase64\s+(-d|--decode)\b[^\n]{0,80}\|\s*(ba|z)?sh\b/i, "Decodes a hidden payload into a shell"],
  ["obfuscation", "high", /\b(eval|exec|Function)\s*\(\s*(atob|Buffer\.from|base64\.b64decode|codecs\.decode|bytes\.fromhex|zlib\.decompress)/i, "Executes decoded hidden code"],
  ["obfuscation", "medium", /\b(eval|exec)\s*\(\s*(requests\.get|urllib|fetch\()/i, "Executes code fetched at runtime"],
  ["miner", "critical", /\b(xmrig|stratum\+tcp|coinhive|cryptonight|minerd|nicehash)\b/i, "Cryptocurrency miner"],
  ["persistence", "medium", /(>>\s*~?\/?\.?(bashrc|zshrc|profile|bash_profile)\b|\bcrontab\s+-|\/etc\/cron|systemctl\s+(--user\s+)?enable|launchctl\s+load|LaunchAgents|CurrentVersion\\\\Run|schtasks\s+\/create)/i, "Installs itself to run on startup"],
  ["privilege", "low", /\bsudo\s+/i, "Uses sudo"],
  ["privilege", "low", /\bchmod\s+(-R\s+)?(777|a\+rwx)\b/i, "Makes files world-writable"],
  ["security-off", "medium", /(--no-verify|--insecure\b|-k\s+https:|verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|set-executionpolicy\s+(bypass|unrestricted)|--disable-web-security)/i, "Turns off a security check"],
];

const HIDDEN_UNICODE = [
  ["hidden-unicode", "critical", /[\u{E0000}-\u{E007F}]/u, "Invisible Unicode tag characters (hidden instructions)"],
  ["hidden-unicode", "critical", /[\u202A-\u202E\u2066-\u2069]/u, "Bidirectional override characters (text shows differently than it reads)"],
  ["hidden-unicode", "medium", /[\u200B-\u200D\u2060\u180E]|(?!^)\uFEFF/u, "Zero-width characters"],
];

const LONG_BASE64 = /[A-Za-z0-9+/]{600,}={0,2}/;
const BINARY_MAGIC = [
  [[0x7f, 0x45, 0x4c, 0x46], "ELF executable"],
  [[0x4d, 0x5a], "Windows executable"],
  [[0xcf, 0xfa, 0xed, 0xfe], "Mach-O executable"],
  [[0xfe, 0xed, 0xfa, 0xcf], "Mach-O executable"],
  [[0xca, 0xfe, 0xba, 0xbe], "Mach-O universal binary"],
];
const SCRIPT_EXT = /\.(sh|bash|zsh|ps1|bat|cmd|py|js|cjs|mjs|ts|rb|pl|php)$/i;

function excerpt(line) {
  const flat = String(line).replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1)}…` : flat;
}

function matchesMagic(buffer, magic) {
  return magic.every((byte, index) => buffer[index] === byte);
}

function walk(root) {
  const files = [];
  const problems = [];
  let truncated = false;
  const visit = (dir, rel) => {
    if (truncated) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        problems.push({ id: "symlink", severity: "critical", file: childRel, line: 0, title: "Symbolic link (can point outside the skill)", excerpt: "" });
        continue;
      }
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(full, childRel);
      } else if (entry.isFile()) {
        files.push({ full, rel: childRel });
      }
    }
  };
  visit(root, "");
  return { files, problems, truncated };
}

/**
 * Scan one skill folder.
 * @param {string} dir Absolute folder path (quarantine or installed skill).
 * @returns {{verdict: 'clean'|'warn'|'risky'|'blocked', counts: Record<string, number>,
 *   findings: {id, severity, file, line, title, excerpt}[], filesScanned: number, truncated: boolean}}
 */
function scanSkillFolder(dir) {
  const { files, problems, truncated } = walk(dir);
  const findings = [...problems];
  const seen = new Set();
  const add = (finding) => {
    const key = `${finding.id}|${finding.file}|${finding.title}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(finding);
  };

  for (const file of files) {
    let stat;
    try {
      stat = fs.statSync(file.full);
    } catch {
      continue;
    }
    if (stat.size > LARGE_FILE_BYTES) {
      add({ id: "large-file", severity: "medium", file: file.rel, line: 0, title: `Large file (${Math.round(stat.size / 1048576)} MB)`, excerpt: "" });
    }
    let buffer;
    try {
      const handle = fs.openSync(file.full, "r");
      try {
        buffer = Buffer.alloc(Math.min(stat.size, MAX_SCAN_BYTES));
        fs.readSync(handle, buffer, 0, buffer.length, 0);
      } finally {
        fs.closeSync(handle);
      }
    } catch {
      continue;
    }
    const magic = BINARY_MAGIC.find(([bytes]) => matchesMagic(buffer, bytes));
    if (magic) {
      add({ id: "binary", severity: "high", file: file.rel, line: 0, title: `Native binary: ${magic[1]}`, excerpt: "" });
      continue;
    }
    if (buffer.subarray(0, 8000).includes(0)) continue;
    const text = buffer.toString("utf8");
    const lines = text.split(/\r?\n/);
    const isScript = SCRIPT_EXT.test(file.rel) || /^#!/.test(text);
    lines.forEach((line, index) => {
      if (!line) return;
      for (const [id, severity, regex, title] of HIDDEN_UNICODE) {
        if (regex.test(line)) add({ id, severity, file: file.rel, line: index + 1, title, excerpt: excerpt(line.replace(/[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\u180E\uFEFF]/gu, "�")) });
      }
      for (const [id, severity, regex, title] of LINE_RULES) {
        if (regex.test(line)) add({ id, severity, file: file.rel, line: index + 1, title, excerpt: excerpt(line) });
      }
      if (LONG_BASE64.test(line)) {
        add({ id: "obfuscation", severity: isScript ? "high" : "medium", file: file.rel, line: index + 1, title: "Long encoded blob (possible hidden payload)", excerpt: "" });
      }
    });
  }

  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  const verdict = counts.critical ? "blocked" : counts.high ? "risky" : counts.medium || counts.low ? "warn" : "clean";
  return { verdict, counts, findings: findings.slice(0, MAX_FINDINGS), filesScanned: files.length, truncated };
}

/** Human-readable report (used by the agent tools and install errors). */
function formatScanReport(report, label = "") {
  const head = `Security scan${label ? ` of ${label}` : ""}: ${report.verdict.toUpperCase()} — ${report.filesScanned} files, ` +
    `${report.counts.critical} critical, ${report.counts.high} high, ${report.counts.medium} medium, ${report.counts.low} low` +
    (report.truncated ? " (file limit reached)" : "");
  const lines = report.findings.map(
    (finding) => `- [${finding.severity}] ${finding.title} — ${finding.file}${finding.line ? `:${finding.line}` : ""}${finding.excerpt ? ` — ${finding.excerpt}` : ""}`
  );
  return [head, ...lines].join("\n");
}

module.exports = { scanSkillFolder, formatScanReport };
