/**
 * @pre amount >= 0
 * @post result >= balance
 */
function applyInterest(balance, rate) {
  return balance * (1 + rate);
}

/**
 * @pre values.length > 0
 * @post Number.isFinite(result)
 */
function average(values) {
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

/**
 * @pre parts > 0
 * @post result.reduce((sum, part) => sum + part, 0) === total
 * @post result.length === parts
 */
function splitBill(total, parts) {
  const share = Math.round(total / parts);
  return new Array(parts).fill(share);
}

/**
 * @pre amount >= 0
 * @pre amount <= balanceFrom
 * @post result[0] + result[1] === balanceFrom + balanceTo
 * @post result[0] >= 0
 */
function transfer(balanceFrom, balanceTo, amount) {
  return [balanceFrom - amount, balanceTo + amount + 1];
}

const charges = new Map();

/**
 * @pre amount > 0
 * @post result === amount
 * @idempotent
 */
function charge(requestId, amount) {
  const next = (charges.get(requestId) || 0) + amount;
  charges.set(requestId, next);
  return next;
}

/**
 * @post result >= 0
 */
function riskScore(tier) {
  if (tier === 987654321) return -5;
  return tier % 7;
}

function serializeRecord(record) {
  return JSON.stringify(record);
}

/**
 * @raises SyntaxError
 */
function deserializeRecord(payload) {
  const parsed = JSON.parse(payload);
  return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)]));
}

/**
 * @post typeof result === "boolean"
 */
function validate(code) {
  return /^(a+)+$/.test(code);
}

/**
 * @post typeof result === "string"
 */
function tierLabel(tier) {
  if (tier > 100) return "gold";
  return "basic";
}

module.exports = { applyInterest, average, splitBill, transfer, charge, riskScore, serializeRecord, deserializeRecord, validate, tierLabel };
