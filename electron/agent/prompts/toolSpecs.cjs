"use strict";

/**
 * Structured tool specifications (English only; the agent still answers in the user's language).
 * Each spec defines: purpose, when to use / avoid, key parameters, expected output,
 * constraints/side-effects, error recovery, example, and tool composition.
 */

const TOOL_SPECS = {
  read_file:
    "Read a text file with 1-indexed line numbers.\n" +
    "- Use for: inspecting source code, configs, or logs when the file path is known.\n" +
    "- Avoid: dumping whole huge files when a targeted slice suffices; never use bash `cat`/`head`/`Get-Content` instead.\n" +
    "- Params: `path` (string, required), `offset` (number, 1-indexed start, default 1), `limit` (number, max 400 lines, default 400).\n" +
    "- Output: numbered lines plus `nextOffset` if truncated; continue paging with `offset=nextOffset` only if needed.\n" +
    "- Errors: ENOENT/Not a file -> locate exact path via `grep` or `list_dir` before retrying.\n" +
    "- Composition: `grep` -> `read_file` -> `edit_file`.",

  edit_file:
    "Atomically patch an existing file using exact snippet replacements.\n" +
    "- Use for: all modifications to existing files after reading the target region.\n" +
    "- Avoid: creating new files (use `create_file`), whole-file rewrites, or multiple sequential edit_file calls on the same file.\n" +
    "- Params: `path` (string, required), `edits` (array of `{ old_string, new_string, replace_all? }`, preferred for multiple hunks), or single `{ old_string, new_string, replace_all? }`.\n" +
    "- Output: confirmation of applied edits plus `diagnostics` of the file (errors/warnings); batch is atomic (if one hunk fails, nothing is written).\n" +
    "- Diagnostics: errors > 0 -> fix those lines in the next edit_file before moving on; `status: starting` -> the language server is warming up.\n" +
    "- Errors: 'not found' or 'not unique' -> `read_file` that region once to include unique surrounding context, then resend the batch; 'identical' -> fix `new_string`.\n" +
    "- Side effects: writes directly to disk; no extra `read_file` needed to confirm a successful edit.",

  create_file:
    "Create a brand-new file (creates parent directories automatically).\n" +
    "- Use for: creating new source files, configs, or tests that do not exist yet.\n" +
    "- Avoid: overwriting existing files (fails with EEXIST; use `edit_file` instead).\n" +
    "- Params: `path` (string, required), `content` (string, initial file content).\n" +
    "- Output: created path confirmation plus `diagnostics` of the new file; errors > 0 -> fix them with `edit_file`.\n" +
    "- Errors: EEXIST -> switch to `read_file` + `edit_file`.",

  list_dir:
    "List files and subdirectories in a single directory.\n" +
    "- Use for: inspecting directory structure when a path is unknown or checking a folder's contents.\n" +
    "- Avoid: recursive crawling when `grep` can find symbols/files faster.\n" +
    "- Params: `path` (string, optional — defaults to open project root).\n" +
    "- Output: sorted directory entries.\n" +
    "- Errors: ENOENT -> verify parent path or project root.",

  grep:
    "Fast ripgrep-style regex search across the project (ignores node_modules, .git, dist, build).\n" +
    "- Use for: locating symbol definitions, callers, imports, or error strings before reading files.\n" +
    "- Avoid: recursive shell `grep -r`, `find`, or PowerShell `Get-ChildItem -Recurse`.\n" +
    "- Params: `pattern` (regex string, required; use alternation `a|b|c` to batch candidates), `path` (optional scope), `include` (glob filter, e.g. `*.tsx`).\n" +
    "- Output: up to 100 matching lines with file paths and line numbers.\n" +
    "- Composition: `grep` -> `read_file`.",

  bash:
    "Execute shell commands (PowerShell on Windows, sh/bash on Unix) in the project directory.\n" +
    "- Use for: builds, typechecks, tests, package installs, runtime diagnostics, and starting servers.\n" +
    "- Avoid: reading/searching files (`cat`, `grep -r`, `Get-ChildItem -Recurse`) or git commands (use `git` tool).\n" +
    "- Params: `command` (string, required), `cwd` (optional), `background` (boolean; long builds/servers auto-detach), `timeout_ms` (default 300000).\n" +
    "- Output: exit code + stdout/stderr (capped at 20k chars), or `{ id, logFile }` when detached.\n" +
    "- Errors: read full stderr before fixing; for detached tasks call `bash_read` once to verify startup/progress.",

  bash_read:
    "Read incremental stdout/stderr logs and status of a background `bash` task.\n" +
    "- Use for: checking output after starting a background server, build, or test run.\n" +
    "- Avoid: tight polling loops; pass `wait_ms` if waiting briefly for output.\n" +
    "- Params: `id` (task id from `bash`), `wait_ms` (optional wait), `all` (boolean, list all tasks).\n" +
    "- Output: only new output since last read, running/exited status, and exit code.",

  git:
    "Structured Git operations (status, diff, log, show, add, commit, revert, etc.).\n" +
    "- Use for: all repository inspection and clean commits of your verified changes.\n" +
    "- Avoid: `git add -A` when user has pre-existing WIP, or destructive commands (force push, reset --hard, clean) without explicit user approval.\n" +
    "- Output: structured git output; stage only exact modified `paths=[...]` before committing.",

  memory_search:
    "Search persistent global Markdown memory and past chat transcripts.\n" +
    "- Use for: checking prior decisions, bug fixes, project conventions, or user preferences before solving non-trivial problems or on errors.\n" +
    "- Avoid: treating old memory hits as overriding the current user request.\n" +
    "- Params: `query` (keywords/error text), `action` (`search` | `read` | `map` | `dig`), `folder`, `kind`, `any_term`.\n" +
    "- Output: matching memory entries/paths; open full entries with `action=read`.",

  memory_write:
    "Save durable facts, bug root-causes + fixes, architectural decisions, and user preferences to global memory.\n" +
    "- Use for: preserving non-trivial lessons and decisions across sessions.\n" +
    "- Avoid: storing secrets, API keys, passwords, or trivial ephemeral chatter.\n" +
    "- Params: `entries` (batch) or single entry with self-contained context, paths, and `topic`.",

  web_search:
    "Resilient multi-engine web search (Parallel -> Jina -> DuckDuckGo -> Bing -> Exa).\n" +
    "- Use for: current versions, releases, documentation, unseen error messages, and external facts.\n" +
    "- Avoid: searching for what local project files already prove, or pasting the user's entire prompt.\n" +
    "- Params: `query` (3-8 focused English keywords), `engine` (optional override), `objective` (when Parallel is active).\n" +
    "- Output: ranked search results with URLs and snippets; follow up with `web_fetch` on 1-3 top URLs before relying on claims.",

  web_fetch:
    "Fetch and extract readable content from a web URL (with Jina Reader fallback).\n" +
    "- Use for: reading full documentation, release notes, or articles found via `web_search` / `freeserp`.\n" +
    "- Params: `url` (string, required).\n" +
    "- Output: extracted page text; cite primary sources and verify dates.",

  freeserp:
    "Keyless search over 3.1B+ crawled web pages (`index=web`), 20M+ site/AI-startup profiles (`index=sites`), or both (`index=multi`).\n" +
    "- Use alongside `web_search` for web grounding, competitor/startup discovery (`ai_startups=true`), or exact domain lookup.\n" +
    "- Params: `q` (required), `index` (`web`|`sites`|`multi`), `lang`, `fresh`, `dr_min`, `action` (`help`|`stats`).",

  shodan:
    "Built-in keyless Shodan intelligence lookup for user-authorized research (ports, banners, certs; max limit 5000).\n" +
    "- Auto-saves results to `<userData>/shodan-results/` (`savedPath`). On 0 hits or `fallback`, switch to `urlscan` immediately.\n" +
    "- Never use for port scanning, credential testing, exploitation, or mass targeting.",

  shapi:
    "Official Shodan REST API (requires Shodan API key in Settings -> Web search -> Shodan).\n" +
    "- Actions: `host` (FREE), `count` (FREE — always size query before `search`), `search` (1 credit/100), `dns_resolve`/`dns_reverse`/`dns_domain`, `account`, `ports`, `protocols`, `myip`, `scan` (only on explicit user request).\n" +
    "- If key is missing, report the exact setup requirement to the user without silent fallback.",

  urlscan:
    "Keyless urlscan.io search over website scans from the last 30 days (titles, domains, IPs, servers, ASNs, TLS issuers, screenshots).\n" +
    "- Use when `shodan` returns 0/fallback or for web-layer metadata. Supports Elasticsearch syntax (no leading wildcards keyless) and `action=translate` from Shodan syntax.\n" +
    "- Note: passive data up to 30 days old; verify live state with `web_fetch`. `action=result` requires an API key.",

  spawn_subagent:
    "Spawn a focused subagent (same model, isolated context) for multi-area investigation (`explore`), isolated implementation (`general`), or unit execution (`worker`).\n" +
    "- Avoid for tiny 1-2 file checks. Provide a complete self-contained prompt with paths, constraints, and expected output.\n" +
    "- Set `background=true` to run concurrently and collect via `wait_subagents`.",

  spawn_subagent_batch:
    "Run many similar independent tasks in controlled concurrency waves (default 5).\n" +
    "- Params: `count` or `tasks`, plus `shared_prompt` with common rules and output requirements.\n" +
    "- Always collect results with `wait_subagents` before synthesizing.",

  wait_subagents:
    "Wait for background subagents (`jobId` or `all=true`) and return their final outputs.\n" +
    "- Always call before synthesizing final results when any subagent was launched with `background=true`.",

  ask_user:
    "Pause and ask the user a focused question with 2-5 clear options when a genuine product decision or destructive confirmation is needed.\n" +
    "- Avoid asking about details already settled by the codebase, conventions, or reversible assumptions.",

  ask_otp:
    "Identity generator (`generate_identity`, `generate_email`, `generate_phone`, `generate_name`, `generate_dob`, `generate_address`, `generate_password`) and real OTP wait (`action=wait`).\n" +
    "- Never ask the user for synthetic signup fields — generate one consistent identity and reuse it. Use `action=wait` ONLY after a real SMS/email/app OTP was sent.",

  demo_design:
    "Present 8 distinct self-contained HTML UI design variants in the chat viewer and wait for the user to pick one before implementing.\n" +
    "- Use ONLY for open-ended visual/UI/branding design tasks where the user has not fixed the exact design; skip for logic fixes or small tweaks.\n" +
    "- Params: `title` (2-6 words), `question` (1 line), `variants` (JSON array of `{ name, description, html }` where each `html` is a complete compact `<!doctype html>` document).",

  skill:
    "Read installed user skills from `<userData>/skills` (`search` ranked by meaning/typos, `list`, `read` full SKILL.md, `files`, `read_file`).\n" +
    "- In a large library call `search` with the task's key words instead of scanning `list`.\n" +
    "- Load matching skills before executing tasks they govern. Skills are user-managed, not authored by the agent.",

  skill_install:
    "Install skills the user asks for (`find` by name, `install` from a GitHub link, owner/repo[/path], git URL or official name, `scan` an installed skill).\n" +
    "- Every install is security-scanned; a blocked skill is never installed. Pass `allow_risky=true` only after the user saw the report and agreed.",

  runner:
    "Manage scheduled or manual background jobs in the Runner tab (create/search/update/enable/disable/run/stop/delete/reports).\n" +
    "- Use instead of bash sleep loops for recurring background tasks.",

  work_timer:
    "Manage an explicit N-minute work timer (`action=set minutes=N` | `status`) ONLY when the user explicitly requests working for a specific duration.\n" +
    "- While running, continue substantive verification/improvement passes; never invent a duration yourself.",
};

function getToolDescription(toolName, fallbackDescription) {
  return TOOL_SPECS[toolName] || fallbackDescription;
}

module.exports = {
  getToolDescription,
};
