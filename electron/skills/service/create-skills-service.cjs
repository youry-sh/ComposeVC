const { path, BrowserWindow, store, fs, ipcMain, catalog, installer, shell } = require("./00-requires.cjs");
const { PROGRESS_CHANNEL, pickString, SCOUT_MAX_CHUNK, SCOUT_DEFAULT_CHUNK, SCOUT_MAX_KEYWORDS, agentIdArgument, slugArgument, asObject, pickBoolean, jobIdArgument, PREVIEW_LEASE_MS, CHANNELS } = require("./progress-channel.cjs");
const { contractCode, envelopeFromError, errorEnvelope, okEnvelope, describeError } = require("./contract-codes.cjs");
const { buildAgentCatalogCounter, asEnvelope, readOnlyRefusalFromMeta, isInside, trashRootFor, makeTrashJobId } = require("./as-envelope.cjs");
const { readSkillContentHash, invalidatePromptCache } = require("./invalidate-prompt-cache.cjs");
const search = require("../search.cjs");

/** `skills:mention` — files listed per mentioned skill. */
const MENTION_MAX_FILES = 200;


function createSkillsService(options = {}) {
  const appRef = options.app && typeof options.app.getPath === "function" ? options.app : null;
  const fixedUserDataPath =
    typeof options.userDataPath === "string" && options.userDataPath.trim()
      ? path.resolve(options.userDataPath.trim())
      : null;

  let registered = false;

  function userDataPath() {
    if (fixedUserDataPath) return fixedUserDataPath;
    if (appRef) {
      const value = appRef.getPath("userData");
      if (typeof value === "string" && value.trim()) return path.resolve(value.trim());
    }
    throw new Error("Skills требуют Electron app или userDataPath");
  }

  function failResult(error, fallbackCode) {
    const code =
      error && typeof error.code === "string" && error.code ? error.code : fallbackCode || "error";
    return { ok: false, code, error: error instanceof Error ? error.message : String(error) };
  }

  function broadcast(event) {
    const payload = event && typeof event === "object" ? event : {};
    let windows = [];
    try {
      windows =
        BrowserWindow && typeof BrowserWindow.getAllWindows === "function"
          ? BrowserWindow.getAllWindows()
          : [];
    } catch {
      windows = [];
    }
    for (const win of windows) {
      try {
        if (!win.isDestroyed()) win.webContents.send(PROGRESS_CHANNEL, payload);
      } catch {
        // A dead window must not break an install.
      }
    }
  }

  /**
   * `skills:progress` payload (M9): `{jobId, installId, phase, message, line?,
   * slug?}`. The installer already emits in that shape — this only normalizes
   * the types and the length caps so a renderer never gets `undefined`.
   */
  function progressSink(event) {
    const payload = event && typeof event === "object" ? event : {};
    const jobId = pickString(payload.jobId, payload.installId);
    const out = {
      jobId,
      installId: pickString(payload.installId, payload.jobId) || jobId,
      phase: pickString(payload.phase) || "error",
      message: typeof payload.message === "string" ? payload.message.slice(0, 1000) : "",
    };
    if (typeof payload.line === "string" && payload.line) out.line = payload.line.slice(0, 400);
    const slug = pickString(payload.slug);
    if (slug) out.slug = slug;
    broadcast(out);
  }

  /* --------------------------------------------------------- preview lease */

  /**
   * `skills:previewLock` — a 120 s advisory lease per slug (M7).
   *
   * `open` sets or refreshes it for the calling renderer (a second window takes
   * it over instead of being locked out for two minutes after a crash), `close`
   * only releases the caller's own lease — anyone else gets
   * `CONFLICT details.reason='preview-owner'`. An expired lease never blocks
   * anything: it is dropped on the next read.
   */
  const previewLeases = new Map();

  function leaseOwnerId(event) {
    const sender = event && event.sender ? event.sender : null;
    const id = sender ? sender.id : undefined;
    if (id === undefined || id === null || id === "") return "unknown";
    return String(id);
  }

  function activeLease(slug) {
    const lease = previewLeases.get(slug);
    if (!lease) return null;
    if (!(Number(lease.expiresAt) > Date.now())) {
      previewLeases.delete(slug);
      return null;
    }
    return lease;
  }

  /* ----------------------------------------------------------- skill scout */

  const SCOUT_STOP_WORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "into", "your", "you",
    "are", "was", "were", "have", "has", "had", "not", "but", "all", "any",
    "can", "will", "should", "must", "need", "needs", "make", "made", "use",
    "uses", "using", "add", "adds", "new", "file", "files", "code", "please",
    "как", "что", "для", "это", "или", "все", "его", "еще", "если", "быть",
    "мне", "мой", "она", "они", "так", "там", "тут", "уже", "чтобы", "когда",
    "надо", "нужно", "сделай", "сделать", "просто", "очень", "который",
  ]);

  function tokenizeText(value) {
    const text = typeof value === "string" ? value.toLowerCase() : "";
    if (!text) return [];
    const out = [];
    const seen = new Set();
    const matched = text.match(/[\p{L}\p{N}][\p{L}\p{N}+#._-]*/gu);
    if (!matched) return out;
    for (const raw of matched) {
      const token = raw.replace(/^[._-]+|[._-]+$/g, "");
      if (token.length < 2) continue;
      if (SCOUT_STOP_WORDS.has(token)) continue;
      if (seen.has(token)) continue;
      seen.add(token);
      out.push(token);
    }
    return out;
  }

  function skillTags(summary) {
    const frontmatter = summary && summary.frontmatter && typeof summary.frontmatter === "object"
      ? summary.frontmatter
      : {};
    const tags = [];
    for (const key of ["tags", "keywords", "category", "categories"]) {
      const value = frontmatter[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item.trim()) tags.push(item.trim());
        }
      } else if (typeof value === "string" && value.trim()) {
        for (const item of value.split(/[,;]/)) {
          if (item.trim()) tags.push(item.trim());
        }
      }
    }
    return tags;
  }

  function scoreSkill(summary, taskTokens) {
    const slug = String(summary.slug || "").toLowerCase();
    const name = String(summary.name || "").toLowerCase();
    const description = String(summary.description || "").toLowerCase();
    const tags = skillTags(summary);
    const tagTokens = new Set();
    for (const tag of tags) {
      for (const token of tokenizeText(tag)) tagTokens.add(token);
    }
    const slugTokens = new Set(tokenizeText(slug));
    const nameTokens = new Set(tokenizeText(name));
    const descriptionTokens = new Set(tokenizeText(description));

    let score = 0;
    const matched = [];
    for (const token of taskTokens) {
      let hit = 0;
      if (slugTokens.has(token)) hit += 5;
      if (nameTokens.has(token)) hit += 4;
      if (tagTokens.has(token)) hit += 3;
      if (descriptionTokens.has(token)) hit += 2;
      if (hit === 0 && description.includes(token) && token.length >= 4) hit += 1;
      if (hit > 0) {
        score += hit;
        matched.push(token);
      }
    }
    return { score, matched };
  }

  function buildSkillScoutReport(snapshot, task, requestedChunk) {
    const chunkSize = Math.min(
      SCOUT_MAX_CHUNK,
      Math.max(1, Number.isFinite(requestedChunk) && requestedChunk > 0 ? Math.floor(requestedChunk) : SCOUT_DEFAULT_CHUNK)
    );
    const all = Array.isArray(snapshot.skills) ? snapshot.skills : [];
    const taskTokens = tokenizeText(task).slice(0, SCOUT_MAX_KEYWORDS);
    // Nothing is filtered out of the accounting: disabled and invalid skills are
    // still read (their text is on disk) and still counted in `total`.
    const scored = [];
    let considered = 0;
    let disabled = 0;
    let invalid = 0;
    let chunks = 0;

    for (let start = 0; start < all.length; start += chunkSize) {
      const chunk = all.slice(start, start + chunkSize);
      chunks += 1;
      for (const summary of chunk) {
        if (!summary || typeof summary.slug !== "string" || !summary.slug) continue;
        considered += 1;
        if (summary.enabled === false) disabled += 1;
        if (summary.valid === false) invalid += 1;
        const { score, matched } = scoreSkill(summary, taskTokens);
        scored.push({ summary, score, matched });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.summary.enabled !== b.summary.enabled) return a.summary.enabled === false ? 1 : -1;
      return a.summary.slug < b.summary.slug ? -1 : a.summary.slug > b.summary.slug ? 1 : 0;
    });

    const matchedWord = (count) =>
      count === 1 ? "совпадение" : count >= 2 && count <= 4 ? "совпадения" : "совпадений";

    const recommended = scored.map((item) => {
      const summary = item.summary;
      const entry = {
        slug: summary.slug,
        name: summary.name || summary.slug,
        description: summary.description || "",
        enabled: summary.enabled !== false,
        valid: summary.valid !== false,
        score: item.score,
        tags: skillTags(summary),
        why:
          item.matched.length > 0
            ? `совпадает с задачей: ${item.matched.slice(0, 8).join(", ")} (${item.matched.length} ${matchedWord(item.matched.length)})`
            : "нет прямых совпадений с текстом задачи",
      };
      if (summary.error) entry.error = summary.error;
      return entry;
    });

    return {
      recommended,
      considered,
      total: all.length,
      chunks,
      chunkSize,
      disabled,
      invalid,
      taskTokens: taskTokens.length,
      root: typeof snapshot.root === "string" ? snapshot.root : "",
    };
  }

  /* ---------------------------------------------------------- index record */

  /**
   * Delete one entry from `skills.json` only (M5: `skills:removeRecord`).
   * `readMeta` + `writeMeta` are synchronous and run back to back, so no other
   * handler can interleave between the read and the atomic write.
   * @returns {boolean} whether a record existed.
   */
  function deleteIndexRecord(userData, slug) {
    const meta = store.readMeta(userData);
    if (meta && meta.readOnly === true) {
      const reason = meta.readOnlyReason || "unknown-version";
      const error = new Error(`Индекс навыков открыт только для чтения (${reason})`);
      error.code = "READ_ONLY";
      error.details = { reason };
      throw error;
    }
    const entries = meta && meta.entries && typeof meta.entries === "object" ? meta.entries : null;
    if (!entries || !Object.prototype.hasOwnProperty.call(entries, slug)) return false;
    delete entries[slug];
    store.writeMeta(userData, { version: store.STORE_VERSION, entries });
    return true;
  }

  /** `lstat` without throwing; `null` for a missing path. */
  async function lstatOrNull(target) {
    try {
      return await fs.promises.lstat(target);
    } catch {
      return null;
    }
  }

  /** Trash cleanup (M11 step 5). A failure is logged and never fails the delete. */
  async function removeTrashDir(dir) {
    try {
      const stats = await lstatOrNull(dir);
      if (!stats) return;
      if (stats.isSymbolicLink()) await fs.promises.unlink(dir);
      else await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      console.error(`[skills] Не удалось удалить ${dir}:`, error?.message || error);
    }
  }

  /**
   * Undo of the delete transaction (M11): the folder comes back first, then the
   * index record itself.
   *
   * The record restore is attempted whenever a "before" entry exists — the write
   * is idempotent, and it also covers a `writeMeta` that failed after the file
   * had already been replaced.
   * @returns {string[]} what could not be restored — reported in `details.problems`.
   */
  async function rollbackRemoval({ userData, safe, trashDir, skillDir, previousEntry }) {
    const problems = [];

    try {
      await fs.promises.rename(trashDir, skillDir);
    } catch (error) {
      problems.push(`rename: ${error?.message || error}`);
    }

    if (previousEntry) {
      try {
        store.setSkillMeta(userData, safe, previousEntry);
      } catch (error) {
        problems.push(`index: ${error?.message || error}`);
      }
    }

    return problems;
  }

  /** Relative file list of a skill folder (no symlinks, bounded). */
  function listMentionFiles(dir) {
    const out = [];
    const walk = (current, rel, depth) => {
      if (out.length >= MENTION_MAX_FILES || depth > 6) return;
      let entries = [];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (out.length >= MENTION_MAX_FILES) return;
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(current, entry.name), childRel, depth + 1);
        else if (entry.isFile()) out.push(childRel);
      }
    };
    walk(dir, "", 0);
    return out;
  }

  function register() {
    if (registered) dispose();

    /**
     * `skills:list` | `skills:list({agentId})` — the library snapshot plus the
     * additive v2 fields (M3/M7). With `agentId` the answer also carries
     * `catalog` (M13/A18): the agent-scope catalog reduced to
     * `{included, chars, limitCount, limitChars}`, i.e. the exact numbers of the
     * «N/8 · M/1500» counter. Without `agentId` the field is absent — the
     * all-skills scope has no agent budget.
     */
    ipcMain.handle("skills:list", (_event, first) => {
      try {
        const userData = userDataPath();
        const snapshot = store.getSnapshot(userData);
        const root =
          typeof snapshot.root === "string" && snapshot.root.trim()
            ? snapshot.root
            : store.skillsRoot(userData);
        const requestedAgentId = agentIdArgument(first);

        // Usage is computed here and nowhere else (M3/A4).
        let usage = {};
        try {
          usage = catalog.buildSkillsUsage(snapshot, []);
        } catch (error) {
          console.error("[skills] buildSkillsUsage:", error?.message || error);
          usage = {};
        }

        // `getSnapshot` already took the once-per-session corrupt notice.
        let reconcileReport = { missing: [], hidden: [], changed: [] };
        try {
          const report = store.reconcile(snapshot, root) || {};
          reconcileReport = {
            missing: Array.isArray(report.missing) ? report.missing : [],
            hidden: Array.isArray(report.hidden) ? report.hidden : [],
            changed: Array.isArray(report.changed) ? report.changed : [],
          };
          if (report.warning) reconcileReport.warning = report.warning;
        } catch (error) {
          // A reconcile failure must not hide the library: report it beside the
          // empty report instead of failing the whole list (M5).
          reconcileReport.warning = {
            code: contractCode(error && error.code, "IO_ERROR"),
            message: `Не удалось сверить индекс с папками: ${error?.message || error}`,
          };
        }

        const payload = {
          ok: true,
          root,
          // `skills` and `root` keep their old shape (A37) — everything below is
          // additive and only read by the v2 panel.
          skills: Array.isArray(snapshot.skills) ? snapshot.skills : [],
          version: snapshot.version,
          readOnly: snapshot.readOnly === true,
          entries: snapshot.entries && typeof snapshot.entries === "object" ? snapshot.entries : {},
          usage,
          reconcile: reconcileReport,
        };
        if (snapshot.readOnlyReason) payload.readOnlyReason = snapshot.readOnlyReason;
        if (snapshot.notice) payload.notice = snapshot.notice;

        if (requestedAgentId) {
          // No agent library in this build: the scope still answers a counter,
          // with an empty skill list. A counter failure must not cost the whole
          // list: log it, answer `catalog: null` and let the panel fall back.
          try {
            payload.catalog = buildAgentCatalogCounter(snapshot, []);
          } catch (error) {
            console.error("[skills] buildSkillsCatalog:", error?.message || error);
            payload.catalog = null;
          }
        }

        return payload;
      } catch (error) {
        return { ok: false, skills: [], ...failResult(error) };
      }
    });

    ipcMain.handle("skills:get", (_event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const result = store.getSkill(userDataPath(), slug);
        return {
          ok: true,
          slug: result.slug,
          summary: result.summary,
          markdown: result.markdown,
          frontmatter: result.frontmatter,
          body: result.body,
          errors: result.errors,
        };
      } catch (error) {
        return failResult(error);
      }
    });

    ipcMain.handle("skills:file", (_event, first, second) => {
      try {
        const object = asObject(first);
        const slug = object ? pickString(object.slug, object.id) : pickString(first);
        const relPath = object
          ? pickString(object.relPath, object.path, object.file)
          : typeof second === "string"
            ? second
            : "";
        const result = store.readSkillFile(userDataPath(), slug, relPath);
        return {
          ok: true,
          slug: result.slug,
          relPath: result.relPath,
          path: result.path,
          content: result.content,
          size: result.size,
          binary: result.binary,
          truncated: result.truncated,
        };
      } catch (error) {
        return failResult(error);
      }
    });

    ipcMain.handle("skills:tree", (_event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const tree = store.skillTree(userDataPath(), slug);
        return { ok: true, slug, tree };
      } catch (error) {
        return failResult(error);
      }
    });

    /**
     * `skills:search({query, limit})` — the composer's `@skill` picker. Ranked by
     * the shared search engine; an empty query lists ready skills by name.
     */
    ipcMain.handle("skills:search", (_event, first) => {
      try {
        const object = asObject(first) || {};
        const query = pickString(object.query);
        const limit = Math.min(200, Math.max(1, Number(object.limit) || 50));
        const ready = (store.getSnapshot(userDataPath()).skills || []).filter(
          (skill) => skill && skill.slug && skill.enabled !== false && skill.valid !== false
        );
        const bySlug = new Map(ready.map((skill) => [skill.slug, skill]));
        const ordered = query.trim()
          ? search.searchDocs(ready.map((skill) => search.skillDoc(skill)), query, { limit }).map((hit) => bySlug.get(hit.id))
          : ready
              .slice()
              .sort((a, b) => String(a.name || a.slug).localeCompare(String(b.name || b.slug)))
              .slice(0, limit);
        return {
          ok: true,
          results: ordered.map((skill) => ({
            slug: skill.slug,
            name: String(skill.name || skill.slug),
            description: String(skill.description || "").replace(/\s+/g, " ").trim(),
          })),
        };
      } catch (error) {
        return { ok: false, results: [], ...failResult(error) };
      }
    });

    /**
     * `skills:mention({slugs})` — the blocks a `@skill` mention puts into the
     * user turn: full SKILL.md plus the folder's file list, so the model has the
     * skill in context without a tool call.
     */
    ipcMain.handle("skills:mention", (_event, first) => {
      try {
        const object = asObject(first) || {};
        const slugs = [...new Set((Array.isArray(object.slugs) ? object.slugs : []).map((slug) => pickString(slug)))]
          .filter(Boolean)
          .slice(0, 8);
        const userData = userDataPath();
        const root = store.skillsRoot(userData);
        const skills = [];
        for (const slug of slugs) {
          try {
            const detail = store.getSkill(userData, slug);
            skills.push({
              slug: detail.slug,
              name: String((detail.summary && detail.summary.name) || detail.slug),
              root: path.join(root, detail.slug),
              markdown: String(detail.markdown || ""),
              files: listMentionFiles(path.join(root, detail.slug)),
            });
          } catch (error) {
            skills.push({ slug, error: describeError(error) });
          }
        }
        return { ok: true, skills };
      } catch (error) {
        return { ok: false, skills: [], ...failResult(error) };
      }
    });

    // M7/M8: PREPARATION only — clone into the quarantine, validate, show the
    // text. Nothing reaches `skills/` before `skills:installCommit`.
    ipcMain.handle("skills:install", async (_event, first, second) => {
      const object = asObject(first);
      const url = object
        ? pickString(object.url, object.repoUrl, object.repo, object.gitUrl)
        : typeof first === "string"
          ? first
          : "";
      const subpath = object
        ? pickString(object.subpath, object.path)
        : typeof second === "string"
          ? second
          : "";
      const jobId = object ? pickString(object.jobId, object.installId, object.id) : "";
      const overwrite = object ? pickBoolean(object.overwrite, object.replace) === true : false;
      try {
        const result = await installer.prepare({
          userDataPath: userDataPath(),
          url,
          subpath,
          jobId: jobId || undefined,
          overwrite,
          onProgress: progressSink,
        });
        return asEnvelope(result, "skills:install");
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /** M8 step 2: quarantine → `skills/<slug>` + one atomic index write. */
    ipcMain.handle("skills:installCommit", async (_event, first) => {
      const object = asObject(first);
      const jobId = jobIdArgument(first);
      // Explicit `true` only: a missing flag must never auto-enable (M8).
      const enable = object ? object.enable === true : false;
      try {
        const result = await installer.commit({ jobId, enable });
        return asEnvelope(result, "skills:installCommit");
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    // Both call forms: `{jobId}` (M7) and the legacy positional id.
    ipcMain.handle("skills:installCancel", async (_event, first, second) => {
      const jobId = jobIdArgument(first, second);
      try {
        const result = await installer.cancel(jobId);
        if (!result || result.ok !== true) {
          const failure = asEnvelope(result, "skills:installCancel");
          // `cancelled:false` stays for the flat reader of the old modal.
          return { cancelled: false, ...failure };
        }
        const data = result.data && typeof result.data === "object" ? result.data : {};
        const ackJobId = pickString(data.jobId, jobId);
        return {
          ok: true,
          cancelled: data.cancelled !== false,
          installId: ackJobId,
          data: { cancelled: true, jobId: ackJobId },
        };
      } catch (error) {
        return { cancelled: false, ...envelopeFromError(error, "IO_ERROR") };
      }
    });

    /** M7: folder import (the picker itself lives in main). */
    ipcMain.handle("skills:importFolder", async (_event, first) => {
      const object = asObject(first);
      const jobId = jobIdArgument(first);
      const overwrite = object ? object.overwrite === true : false;
      try {
        const result = await installer.importFolder({
          userDataPath: userDataPath(),
          jobId: jobId || undefined,
          overwrite,
          onProgress: progressSink,
        });
        return asEnvelope(result, "skills:importFolder");
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /** M7: full text of one quarantined file (≤ 2 MB, TOO_BIG above). */
    ipcMain.handle("skills:previewFile", async (_event, first, second) => {
      const object = asObject(first);
      const jobId = object ? pickString(object.jobId, object.installId, object.id) : pickString(first);
      const relPath = object
        ? pickString(object.relPath, object.path, object.file)
        : typeof second === "string"
          ? second
          : "";
      try {
        const result = await installer.previewFile({ jobId, relPath });
        return asEnvelope(result, "skills:previewFile");
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /**
     * M7: 120 s preview lease. `open` takes/refreshes it for the calling
     * renderer, `close` releases only the caller's own lease.
     */
    ipcMain.handle("skills:previewLock", (event, first, second) => {
      try {
        const object = asObject(first);
        const action = (
          object
            ? pickString(object.action, object.mode)
            : typeof second === "string"
              ? second
              : ""
        ).toLowerCase();
        const slug = object
          ? pickString(object.slug, object.id)
          : pickString(first, typeof second === "string" ? second : "");
        if (!slug) {
          return errorEnvelope("INVALID_SLUG", "Не указан slug навыка", {
            field: "slug",
            value: "",
            expected: "a-z0-9 and dashes",
          });
        }
        const safe = store.requireSlug(slug);
        const owner = leaseOwnerId(event);

        if (action === "close") {
          const lease = activeLease(safe);
          if (!lease) return okEnvelope({ slug: safe, owner, expiresAt: 0, released: false });
          if (lease.owner !== owner) {
            return errorEnvelope("CONFLICT", `Предпросмотр «${safe}» удерживает другое окно`, {
              reason: "preview-owner",
              field: "slug",
              value: safe,
              owner: lease.owner,
              expiresAt: lease.expiresAt,
            });
          }
          previewLeases.delete(safe);
          return okEnvelope({ slug: safe, owner, expiresAt: 0, released: true });
        }

        const expiresAt = Date.now() + PREVIEW_LEASE_MS;
        previewLeases.set(safe, { owner, expiresAt });
        return okEnvelope({ slug: safe, owner, expiresAt });
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /**
     * M7/A41: adopt a folder that is already on disk. Only the index record is
     * written — no copy and no folder walk; the one file that is read is
     * `<skills>/<slug>/SKILL.md`, whose current hash becomes `contentHash`
     * (`skillsCore.hashContent`, the same function reconcile compares against).
     *
     * Without that hash the fresh record would carry `contentHash:null`, and
     * `skillsSignature` (M4) would not move until the first reconcile — i.e. an
     * edit of SKILL.md would keep serving the cached prompt. Writing the real
     * hash (plus `lastCheckedAt = now`) closes that window.
     *
     * An unreadable/absent SKILL.md is not an error: `contentHash` and
     * `lastCheckedAt` are written as `null` (logged), and the next reconcile
     * adopts the real bytes — exactly as for a fresh install.
     */
    ipcMain.handle("skills:addToIndex", async (_event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const userData = userDataPath();
        const meta = store.readMeta(userData);
        const refusal = readOnlyRefusalFromMeta(meta);
        if (refusal) return refusal;

        const safe = store.requireSlug(slug);
        // One lstat: the folder must exist; nothing else inside it is listed.
        const stats = await lstatOrNull(store.skillDir(userData, safe));
        if (!stats || !stats.isDirectory()) {
          return errorEnvelope(
            "NOT_FOUND",
            `Папка навыка "${safe}" не найдена в skills/`,
            { field: "slug", value: safe, reason: "folder-missing" }
          );
        }

        // A41: the bytes of SKILL.md as they are now — one file, one read.
        const measured = await readSkillContentHash(userData, safe);
        const entry = store.setSkillMeta(userData, safe, {
          contentHash: measured.contentHash,
          lastCheckedAt: measured.lastCheckedAt,
        });
        return okEnvelope({ slug: safe, entry });
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /** M7: drop one index record only — the folder stays on disk (M5). */
    ipcMain.handle("skills:removeRecord", (_event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const userData = userDataPath();
        // Cheap guard: this channel touches the index and nothing else.
        const refusal = readOnlyRefusalFromMeta(store.readMeta(userData));
        if (refusal) return refusal;

        const safe = store.requireSlug(slug);
        const removed = deleteIndexRecord(userData, safe);
        return okEnvelope({ slug: safe, removed });
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    /**
     * M11 — transactional delete.
     *
     *   0. refuse while a preview lease is live (CONFLICT `preview-open`) —
     *      before anything moves, so the folder stays intact while the panel
     *      still shows it. The UI releases its lease and retries exactly once
     *      (A29); a lease of another window cannot be released by this one, so
     *      the second attempt fails the same way and the user sees why;
     *   1. rename `skills/<slug>` → `skills-trash/<slug>-<jobId>` (same FS);
     *   2. detach the slug from every agent, remembering the "before" snapshot;
     *   3. delete the index record (atomic tmp → rename);
     *   4. drop the cached system prompts;
     *   5. delete the trash folder — failures here are only logged.
     *
     * Any failure of 1–4 is rolled back (rename back, `restoreAgentSkills`,
     * record restored) and answered as `IO_ERROR` with `details.step`.
     *
     * Success stays flat (`{ok, slug, removed, usedBy}`); the failure half is the
     * M6 envelope, because only `{ok:false, error:{…details}}` survives the
     * renderer normalizers with `details.reason` / `details.step` intact.
     */
    ipcMain.handle("skills:remove", async (event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const userData = userDataPath();
        // The index alone answers both questions asked here — no folder snapshot,
        // and no `getSnapshot` (it would consume the one-per-session notice).
        const meta = store.readMeta(userData);
        const refusal = readOnlyRefusalFromMeta(meta);
        if (refusal) return refusal;

        const safe = store.requireSlug(slug);

        const lease = activeLease(safe);
        const owner = leaseOwnerId(event);
        if (lease) {
          return errorEnvelope(
            "CONFLICT",
            `Навык "${safe}" открыт в предпросмотре — закройте превью и повторите`,
            {
              step: "lease",
              reason: "preview-open",
              field: "slug",
              value: safe,
              owner: lease.owner,
              own: lease.owner === owner,
              expiresAt: lease.expiresAt,
            }
          );
        }

        const root = store.skillsRoot(userData);
        const skillDir = path.join(root, safe);
        if (!isInside(root, skillDir)) {
          return errorEnvelope("INVALID_PATH", "Путь навыка вне папки навыков", {
            field: "slug",
            value: safe,
          });
        }

        const stats = await lstatOrNull(skillDir);
        if (!stats || (!stats.isDirectory() && !stats.isSymbolicLink())) {
          return errorEnvelope("NOT_FOUND", `Скил "${safe}" не найден`, {
            field: "slug",
            value: safe,
          });
        }

        const trashRoot = trashRootFor(userData);
        const trashDir = path.join(trashRoot, `${safe}-${makeTrashJobId()}`);
        if (!isInside(trashRoot, trashDir)) {
          return errorEnvelope("INVALID_PATH", "Путь корзины навыков некорректен", {
            field: "slug",
            value: safe,
          });
        }

        const usedBy = [];
        const previousEntry =
          meta.entries && Object.prototype.hasOwnProperty.call(meta.entries, safe)
            ? meta.entries[safe]
            : null;

        // ── 1. the folder leaves skills/ atomically ─────────────────────────
        try {
          await fs.promises.mkdir(trashRoot, { recursive: true });
          await fs.promises.rename(skillDir, trashDir);
        } catch (error) {
          return errorEnvelope(
            "IO_ERROR",
            `Не удалось переместить навык "${safe}" в корзину: ${error?.message || error}`,
            { step: "move", reason: error?.code || "rename-failed", field: "slug", value: safe }
          );
        }

        // ── 2. the index record ─────────────────────────────────────────────
        try {
          deleteIndexRecord(userData, safe);
        } catch (error) {
          const problems = await rollbackRemoval({
            userData,
            safe,
            trashDir,
            skillDir,
            previousEntry,
          });
          return errorEnvelope(
            "IO_ERROR",
            `Не удалось удалить запись индекса: ${error?.message || error}`,
            {
              step: "index",
              reason: error?.code === "READ_ONLY" ? "read-only" : "index-write-failed",
              field: "slug",
              value: safe,
              rolledBack: problems.length === 0,
              problems,
            }
          );
        }

        // ── 3. the cached system prompt ─────────────────────────────────────
        try {
          invalidatePromptCache();
        } catch (error) {
          const problems = await rollbackRemoval({
            userData,
            safe,
            trashDir,
            skillDir,
            previousEntry,
          });
          return errorEnvelope(
            "IO_ERROR",
            `Не удалось пересобрать кеш промпта: ${error?.message || error}`,
            {
              step: "invalidate-cache",
              reason: "cache-invalidate-failed",
              field: "slug",
              value: safe,
              rolledBack: problems.length === 0,
              problems,
            }
          );
        }

        // ── 4. the trash folder — log only (A9) ─────────────────────────────
        await removeTrashDir(trashDir);
        // Nothing can hold a lease here (step 0 refuses while one is alive).
        previewLeases.delete(safe);

        return { ok: true, slug: safe, removed: true, usedBy };
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    // Flat reply kept (A37). A read-only index refuses the flip and the reason
    // travels in `details.reason` (A42) instead of only in the message.
    ipcMain.handle("skills:toggle", (_event, first, second) => {
      try {
        const object = asObject(first);
        const slug = object ? pickString(object.slug, object.id) : pickString(first);
        const requested = object
          ? pickBoolean(object.enabled, object.value, object.active)
          : pickBoolean(second);
        const userData = userDataPath();
        // Cheap guard first: a read-only index needs no folder snapshot at all.
        const refusal = readOnlyRefusalFromMeta(store.readMeta(userData));
        if (refusal) {
          return {
            ok: false,
            code: refusal.error.code,
            error: refusal.error.message,
            details: refusal.error.details,
          };
        }
        let enabled = requested;
        if (enabled === undefined) {
          // No value passed → flip the current state (menu item behaviour).
          const { skills } = store.listSkills(userData);
          const current = skills.find((item) => item.slug === slug);
          if (!current) {
            return { ok: false, code: "not-found", error: `Скил "${slug}" не найден` };
          }
          enabled = !current.enabled;
        }
        const summary = store.setEnabled(userData, slug, enabled);
        return { ok: true, summary };
      } catch (error) {
        const described = describeError(error, "IO_ERROR");
        return {
          ok: false,
          code: error && typeof error.code === "string" && error.code ? error.code : "error",
          error: described.message,
          details: described.details,
        };
      }
    });

    ipcMain.handle("skills:openFolder", async (_event, first, second) => {
      try {
        const slug = slugArgument(first, second);
        const userData = userDataPath();
        const root = store.skillsRoot(userData);
        let target = root;
        if (slug) {
          target = store.skillDir(userData, slug);
          let stats = null;
          try {
            // lstat: never follow a symlinked skill folder anywhere.
            stats = await fs.promises.lstat(target);
          } catch {
            stats = null;
          }
          if (!stats || !stats.isDirectory()) {
            return { ok: false, code: "not-found", error: `Скил "${slug}" не найден` };
          }
        } else {
          await fs.promises.mkdir(root, { recursive: true });
        }
        const resolved = path.resolve(target);
        const relative = path.relative(root, resolved);
        if (relative !== "" && (relative.startsWith("..") || path.isAbsolute(relative))) {
          return { ok: false, code: "invalid-path", error: "Можно открывать только папки скилов" };
        }
        const failure = await shell.openPath(resolved);
        return failure ? { ok: false, error: failure, path: resolved } : { ok: true, path: resolved };
      } catch (error) {
        return failResult(error);
      }
    });

    ipcMain.handle("skills:gitCheck", async () => {
      try {
        return await installer.checkGit();
      } catch (error) {
        return { ok: false, installed: false, code: "no-git", ...failResult(error, "no-git") };
      }
    });

    /**
     * `skills:scout` — score the FULL skill library against the task text.
     * `{task|query, rootPath?, sessionId?, panelId?, chunkSize?}` → M6
     * `{ok, data:{recommended, considered, total, chunks, …}}`. Every skill on
     * disk is read, not just the first N: the library is iterated in chunks and
     * `total`/`considered` account for all of them.
     */
    ipcMain.handle("skills:scout", async (_event, first) => {
      const object = asObject(first) || {};
      const task = pickString(object.task, object.query, object.text, object.prompt, typeof first === "string" ? first : "");
      const rootPath = pickString(object.rootPath, object.root);
      const sessionId = pickString(object.sessionId, object.session);
      const panelId = pickString(object.panelId, object.panel);
      const requestedChunk = Number(object.chunkSize);
      try {
        const userData = userDataPath();
        const snapshot = store.getSnapshot(userData);
        const report = buildSkillScoutReport(snapshot, task, requestedChunk);
        if (!report.root) report.root = store.skillsRoot(userData);
        report.rootPath = rootPath;
        report.sessionId = sessionId;
        report.panelId = panelId;
        if (!task) {
          report.note = "Текст задачи пуст — скилы перечислены без оценки соответствия";
        } else if (!report.recommended.some((item) => item.score > 0)) {
          report.note = "Ни один скил не совпал с текстом задачи";
        }
        if (snapshot.readOnly) report.readOnly = true;
        return okEnvelope(report);
      } catch (error) {
        return envelopeFromError(error, "IO_ERROR");
      }
    });

    registered = true;
    return { ok: true };
  }

  function dispose() {
    for (const channel of CHANNELS) {
      try {
        ipcMain.removeHandler(channel);
      } catch {
        // Handler was never registered.
      }
    }
    registered = false;
    return { ok: true };
  }

  /**
   * The installed library as plain inventory for the agent's prompt: one entry
   * per skill with the fields a model can reason about (slug / name /
   * description / enabled / valid). No scoring, no chunking, no matching — the
   * agent decides itself which skills a task needs. Best-effort: a broken
   * library answers an empty list instead of failing the turn.
   */
  async function listLibrary() {
    try {
      const snapshot = store.getSnapshot(userDataPath());
      const skills = Array.isArray(snapshot?.skills) ? snapshot.skills : [];
      return {
        ok: true,
        skills: skills
          .filter((skill) => skill && typeof skill.slug === "string" && skill.slug)
          .map((skill) => ({
            slug: skill.slug,
            name: typeof skill.name === "string" ? skill.name : skill.slug,
            description: typeof skill.description === "string" ? skill.description : "",
            enabled: skill.enabled !== false,
            valid: skill.valid !== false,
          })),
      };
    } catch (error) {
      console.error("[skills] listLibrary:", error?.message || error);
      return { ok: false, skills: [] };
    }
  }

  /**
   * In-process counterpart of `skills:scout` — same input
   * `{task|query, rootPath?, sessionId?, panelId?, chunkSize?}` and the same
   * `{ok, data|error}` envelope, usable without an IPC round trip.
   */
  async function scout(first) {
    const object = asObject(first) || {};
    const task = pickString(object.task, object.query, object.text, object.prompt, typeof first === "string" ? first : "");
    const rootPath = pickString(object.rootPath, object.root);
    const sessionId = pickString(object.sessionId, object.session);
    const panelId = pickString(object.panelId, object.panel);
    const requestedChunk = Number(object.chunkSize);
    try {
      const userData = userDataPath();
      const snapshot = store.getSnapshot(userData);
      const report = buildSkillScoutReport(snapshot, task, requestedChunk);
      if (!report.root) report.root = store.skillsRoot(userData);
      report.rootPath = rootPath;
      report.sessionId = sessionId;
      report.panelId = panelId;
      if (!task) {
        report.note = "Текст задачи пуст — скилы перечислены без оценки соответствия";
      } else if (!report.recommended.some((item) => item.score > 0)) {
        report.note = "Ни один скил не совпал с текстом задачи";
      }
      if (snapshot.readOnly) report.readOnly = true;
      return okEnvelope(report);
    } catch (error) {
      return envelopeFromError(error, "IO_ERROR");
    }
  }

  return {
    register,
    dispose,
    scout,
    listLibrary,
    userDataPath,
    broadcast,
    channels: CHANNELS.slice(),
    // Exposed for diagnostics/tests: the live preview leases (slug → owner).
    previewLeases,
  };
}
module.exports = { createSkillsService };
