/**
 * Puter monthly limits: GET /metering/usage (monthly allowance + add-on credits).
 *
 * Amounts are unit-agnostic for the UI bar: usedPercent is computed from the
 * allowance pair, absolute used/total are only exposed when the server declares
 * the unit, so a units change can never render a wrong number.
 */

const API_ORIGIN = "https://api.puter.com";
const REQUEST_TIMEOUT_MS = 30000;

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function nextMonthStart() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0).toISOString();
}

function money(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  if (n > 0 && n < 0.01) return n.toFixed(4);
  return n.toFixed(2).replace(/0$/, "");
}

function makeQuota(name, used, total, resetAt) {
  const usedNumber = number(used);
  const totalNumber = number(total);
  if (usedNumber === null || totalNumber === null) return null;
  const usedPercent =
    totalNumber > 0
      ? Math.max(0, Math.min(100, (usedNumber / totalNumber) * 100))
      : usedNumber > 0
        ? 100
        : 0;
  return {
    name,
    usedPercent,
    remainingPercent: Math.max(0, 100 - usedPercent),
    used: usedNumber,
    total: totalNumber,
    resetAt,
  };
}

async function fetchPuterUsage(accessToken) {
  const token = String(accessToken || "").trim();
  if (!token) throw new Error("Puter auth token missing");
  const response = await fetch(`${API_ORIGIN}/metering/usage`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const raw = await response.text().catch(() => "");
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = {};
  }
  if (!response.ok) {
    const detail = data?.error?.message || data?.message || raw.slice(0, 200);
    throw new Error(`Puter usage failed (${response.status}): ${detail}`);
  }

  const usage = object(data.usage);
  const allowance = object(data.allowanceInfo);
  const addons = object(allowance.addons);
  // Metering stores microcents ($0.01 = 1,000,000); deployments with a credit
  // multiplier report the scaled figure tagged `unit: "credits"` instead.
  const creditsMode = String(allowance.unit || data.unit || "").toLowerCase() === "credits";
  const scale = creditsMode ? 1 : 100000000;
  const unitLabel = creditsMode ? "cr" : "USD";
  const capacity = number(allowance.monthUsageAllowance);
  const total = number(usage.total);
  const used = number(usage.allowanceUsed) ?? total;
  const remaining = number(allowance.remaining);
  const resetAt = nextMonthStart();
  const quotas = {};

  const monthly = makeQuota("monthly", used, capacity, resetAt);
  if (monthly) {
    // The bar carries the exact share; absolute numbers live in `detail` as
    // money (the generic quota cell renders integers only).
    delete monthly.used;
    delete monthly.total;
    quotas.monthly = monthly;
  }

  const purchased = number(addons.purchasedCredits);
  if (purchased && purchased > 0) {
    const consumed = number(addons.consumedPurchaseCredits) || 0;
    const credits = makeQuota("credits", consumed, purchased, null);
    if (credits) quotas.credits = credits;
  }

  const ai = object(usage.ai);
  const aiUnits = number(ai.units);
  const aiCalls = number(ai.count);
  const usedMoney = used != null ? used / scale : null;
  const allowanceMoney = capacity != null ? capacity / scale : null;
  const remainingMoney = remaining != null ? remaining / scale : null;

  return {
    plan: "Puter",
    limitReached: monthly ? monthly.usedPercent >= 100 : false,
    quotas,
    ...(remainingMoney != null ? { balance: remainingMoney, remaining: remainingMoney, unit: unitLabel } : {}),
    note:
      [
        usedMoney != null && allowanceMoney != null
          ? `${money(usedMoney)} / ${money(allowanceMoney)} ${unitLabel} of the monthly allowance`
          : null,
        aiCalls != null ? `${aiCalls} AI calls` : null,
        purchased ? "add-on credits tracked separately" : null,
      ]
        .filter(Boolean)
        .join(" · ") || "Puter monthly allowance",
    detail: {
      totalTokens: aiUnits,
      usageRecords: aiCalls,
      resetAt,
      used: usedMoney,
      allowance: allowanceMoney,
      remaining: remainingMoney,
      unit: unitLabel,
    },
  };
}

module.exports = { fetchPuterUsage };
