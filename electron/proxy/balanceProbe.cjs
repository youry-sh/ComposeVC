function apiRootOf(baseUrl) {
  return String(baseUrl || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(
      /\/(?:chat\/completions|responses|messages\/count_tokens|messages|models|user\/balance|credits|key|usage)$/i,
      ""
    );
}

function balanceProbeUrls(baseUrl) {
  const root = apiRootOf(baseUrl);
  if (!root) return [];
  const versioned = /\/v\d+(?:\.\d+)?$/i.test(root) ? root : `${root}/v1`;
  const bare = root.replace(/\/v\d+(?:\.\d+)?$/i, "");
  return [...new Set([
    `${versioned}/key`,
    `${versioned}/credits`,
    `${versioned}/limits`,
    `${bare}/user/balance`,
    `${bare}/key`,
    `${bare}/credits`,
    `${versioned}/usage`,
    `${bare}/usage`,
  ])];
}

function toFiniteNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

/**
 * DeepSeek-style wallets: { balance_infos: [{ currency, total_balance, … }] }.
 * Without this the richest shape returned by /user/balance parsed as "unknown
 * balance schema" and the account row showed no balance at all.
 */
function balanceInfoCandidates(container) {
  const out = [];
  if (!container || typeof container !== "object" || Array.isArray(container)) return out;
  for (const infos of [container.balance_infos, container.balanceInfos]) {
    if (!Array.isArray(infos)) continue;
    for (const info of infos) {
      if (!info || typeof info !== "object") continue;
      const unit = info.currency || info.unit;
      out.push([info.total_balance, unit], [info.balance, unit], [info.remaining, unit]);
    }
  }
  return out;
}

function creditsBalanceCandidates(data) {
  const out = [];
  const credits = data.credits && typeof data.credits === "object" ? data.credits : null;
  const topup =
    data.topup_credits && typeof data.topup_credits === "object" ? data.topup_credits : null;
  const unit = data.currency || data.unit || credits?.currency || credits?.unit || "USD";
  if (credits || topup) {
    const paid = toFiniteNumber(credits?.remaining ?? credits?.balance);
    const bonus = toFiniteNumber(topup?.remaining ?? topup?.balance);
    if (paid != null || bonus != null) out.push([(paid ?? 0) + (bonus ?? 0), unit]);
    if (paid != null) out.push([paid, unit]);
  }
  const totalCredits = toFiniteNumber(data.data?.total_credits ?? data.total_credits);
  const totalUsage = toFiniteNumber(data.data?.total_usage ?? data.total_usage);
  if (totalCredits != null && totalUsage != null) out.push([totalCredits - totalUsage, unit]);
  return out;
}

function parseGenericBalanceUsage(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const unavailable = Boolean(
    data.is_available === false ||
      (data.data && typeof data.data === "object" && data.data.is_available === false)
  );
  const plan = String(data.plan || data.data?.plan || "").trim();
  const candidates = [
    ...creditsBalanceCandidates(data).map(([value, unit]) => ({ value, unit, credits: true })),
    { value: data.remaining, unit: data.unit || data.currency },
    { value: data.balance, unit: data.unit || data.currency },
    { value: data.total_balance, unit: data.currency || data.unit },
    { value: data.data?.remaining, unit: data.data?.unit || data.data?.currency },
    { value: data.data?.balance, unit: data.data?.unit || data.data?.currency },
    { value: data.data?.total_balance, unit: data.data?.currency || data.data?.unit },
    ...balanceInfoCandidates(data).map(([value, unit]) => ({ value, unit })),
    ...balanceInfoCandidates(data.data).map(([value, unit]) => ({ value, unit })),
  ];
  for (const candidate of candidates) {
    const remaining = toFiniteNumber(candidate.value);
    if (remaining == null) continue;
    const unitText = String(candidate.unit || "USD");
    return {
      plan: plan || "api_key_balance",
      remaining,
      unit: unitText,
      limitReached: candidate.credits ? unavailable : remaining <= 0 || unavailable,
      creditsEmpty: Boolean(candidate.credits) && remaining <= 0,
      note: `${unitText} ${remaining.toFixed(5)}${plan ? ` · ${plan}` : ""}`,
    };
  }
  return null;
}

function windowLabel(name) {
  if (name === "five_hour") return "5h";
  if (name === "weekly") return "wk";
  if (name === "monthly") return "mo";
  return name;
}

function parseLimitsWindows(data) {  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const windows = data.windows && typeof data.windows === "object" ? data.windows : null;
  if (!windows) return null;
  const plan = String(data.plan || "").trim();
  const rows = [];
  for (const [name, win] of Object.entries(windows)) {
    if (!win || typeof win !== "object") continue;
    const remaining = toFiniteNumber(win.remaining);
    if (remaining == null) continue;
    rows.push({ name, remaining, limit: toFiniteNumber(win.limit), resetAt: win.resets_at || null });
  }
  if (!rows.length) return null;
  const widest = rows.find((r) => r.name === "monthly") || rows.find((r) => r.name === "weekly") || rows[0];
  return {
    plan: plan || "api_key_limits",
    remaining: widest.remaining,
    unit: "USD",
    limitReached: data.limited === true || rows.every((r) => r.remaining <= 0),
    note: `${plan ? `${plan} · ` : ""}${rows
      .map((r) => `${windowLabel(r.name)} ${r.remaining.toFixed(2)}`)
      .join(" · ")} USD left`,
    detail: { balances: [{ currency: "USD", remaining: widest.remaining }], windows: rows },
  };
}

module.exports = {
  balanceProbeUrls,
  parseGenericBalanceUsage,
  parseLimitsWindows,
};
