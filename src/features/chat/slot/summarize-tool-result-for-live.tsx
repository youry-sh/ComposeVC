

function summarizeToolResultForLive(value: unknown): unknown {
  if (value == null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.stdout === "string" || typeof record.stderr === "string") {
      return {
        stdout: typeof record.stdout === "string" ? record.stdout.slice(0, 4000) : undefined,
        stderr: typeof record.stderr === "string" ? record.stderr.slice(0, 4000) : undefined,
      };
    }
    // Background shell (bash background=true) and bash_read: keep pid/status/exit
    // and a bounded log tail. Losing them made the row show a generic {keys}
    // string, so the chat could not say which pid it was reading.
    if (
      typeof record.pid === "number" &&
      (typeof record.logFile === "string" || record.background === true)
    ) {
      return {
        id: typeof record.id === "string" ? record.id : undefined,
        pid: record.pid,
        status: typeof record.status === "string" ? record.status : record.background === true ? "running" : undefined,
        exitCode: typeof record.exitCode === "number" ? record.exitCode : null,
        command: typeof record.command === "string" ? record.command : undefined,
        totalBytes: typeof record.totalBytes === "number" ? record.totalBytes : undefined,
        newOutput: record.newOutput === true,
        autoBackgrounded: record.autoBackgrounded === true,
        output: typeof record.output === "string" ? record.output.slice(0, 4000) : undefined,
      };
    }
    if (typeof record.answer === "string") {
      return { ...record, answer: record.answer.slice(0, 2500) };
    }
    // demo_design: keep the pick and the variant files (the viewer reloads
    // them from disk); the HTML itself never rides along.
    if (typeof record.gallery === "string" && Array.isArray(record.variants)) {
      return {
        title: record.title,
        folder: record.folder,
        gallery: record.gallery,
        variants: (record.variants as unknown[]).slice(0, 8),
        chosen: record.chosen ?? null,
        rejected: record.rejected === true,
        comment: typeof record.comment === "string" ? record.comment.slice(0, 1000) : "",
      };
    }
    // A background spawn is only a scheduling acknowledgement. Preserve its
    // state instead of reducing it to a generic object-key string; otherwise
    // the UI cannot distinguish “scheduled” from a completed subagent.
    if (record.background === true && typeof record.jobId === "string") {
      return {
        jobId: record.jobId,
        description: typeof record.description === "string" ? record.description : undefined,
        background: true,
        status: typeof record.status === "string" ? record.status : "running",
      };
    }
    // vision results: keep compact image descriptors so the
    // chat row can render the inspected picture as a preview card. The base64
    // __images payload is intentionally dropped (it is huge and only needed by
    // the model), while path/url descriptors survive a chat reload.
    if (Array.isArray(record.previews)) {
      const previews = (record.previews as unknown[])
        .slice(0, 6)
        .map((entry) => {
          if (!entry || typeof entry !== "object") return null;
          const p = entry as Record<string, unknown>;
          const out = {
            name: typeof p.name === "string" ? p.name : undefined,
            path: typeof p.path === "string" ? p.path : undefined,
            url: typeof p.url === "string" ? p.url : undefined,
            mimeType: typeof p.mimeType === "string" ? p.mimeType : undefined,
            width: typeof p.width === "number" ? p.width : undefined,
            height: typeof p.height === "number" ? p.height : undefined,
          };
          return out.path || out.url ? out : null;
        })
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      return {
        text: typeof record.text === "string" ? record.text.slice(0, 4000) : undefined,
        model: typeof record.model === "string" ? record.model : undefined,
        previews,
      };
    }
    // read_file: keep line stats for console body (drop full content).
    if (
      typeof record.totalLines === "number" ||
      typeof record.returnedLines === "number" ||
      (typeof record.path === "string" && typeof record.content === "string")
    ) {
      return {
        path: typeof record.path === "string" ? record.path : undefined,
        totalLines: typeof record.totalLines === "number" ? record.totalLines : undefined,
        returnedLines: typeof record.returnedLines === "number" ? record.returnedLines : undefined,
        truncated: record.truncated === true,
        nextOffset: typeof record.nextOffset === "number" ? record.nextOffset : undefined,
        offset: typeof record.offset === "number" ? record.offset : undefined,
      };
    }
    // glob tool: keep match stats for the live "N matches" chip (do not collapse to key list).
    // Full matches[] can be huge — drop it; UI only needs counts + mode.
    if (
      record.mode === "files" ||
      record.mode === "content" ||
      typeof record.matchCount === "number" ||
      typeof record.totalFound === "number"
    ) {
      return {
        mode: record.mode,
        matchCount: typeof record.matchCount === "number" ? record.matchCount : undefined,
        totalFound: typeof record.totalFound === "number" ? record.totalFound : undefined,
        filesHit: typeof record.filesHit === "number" ? record.filesHit : undefined,
        truncated: record.truncated === true,
        pattern: typeof record.pattern === "string" ? record.pattern : undefined,
        content: typeof record.content === "string" ? record.content : undefined,
        engine: typeof record.engine === "string" ? record.engine : undefined,
      };
    }
    // Sub-agent results (spawn_subagent_batch / wait_subagents): their
    // `results` array is NOT a web search — keep the counters and a compact
    // copy of each unit, or the card shows "0/3 · joined 0 · failed 0".
    if (
      Array.isArray(record.results) &&
      (typeof record.total === "number" ||
        typeof record.ok_count === "number" ||
        typeof record.failed === "number" ||
        (record.results as unknown[]).some(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            ("jobId" in item || "agentId" in item || "status" in item)
        ))
    ) {
      const compactUnit = (value: unknown): unknown => {
        if (!value || typeof value !== "object") return value;
        const unit = value as Record<string, unknown>;
        return {
          agentId: unit.agentId,
          jobId: unit.jobId,
          index: unit.index,
          description: unit.description,
          status: unit.status,
          ok: unit.ok,
          stopped: unit.stopped,
          error: typeof unit.error === "string" ? unit.error.slice(0, 400) : unit.error,
          answer: typeof unit.answer === "string" ? unit.answer.slice(0, 1200) : undefined,
          result: unit.result && typeof unit.result === "object" ? compactUnit(unit.result) : undefined,
        };
      };
      return {
        ok: record.ok,
        total: record.total,
        failed: record.failed,
        ok_count: record.ok_count,
        fail_count: record.fail_count,
        stopped: record.stopped,
        description: record.description,
        mode: record.mode,
        summary: typeof record.summary === "string" ? record.summary.slice(0, 600) : undefined,
        answer: typeof record.answer === "string" ? record.answer.slice(0, 2500) : undefined,
        results: (record.results as unknown[]).slice(0, 50).map(compactUnit),
      };
    }
    // web_search: keep result count so UI can show it without full payload
    if (Array.isArray(record.results)) {
      return {
        engine: typeof record.engine === "string" ? record.engine : undefined,
        results: record.results.slice(0, 8),
      };
    }
    return `{${Object.keys(record).slice(0, 8).join(", ")}}`;
  }
  return String(value);
}
export { summarizeToolResultForLive };
