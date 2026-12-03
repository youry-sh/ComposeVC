

function tokenizeQuery(q) {
  // extract only path-like / identifier / tool-like tokens — drop prose & cyrillic chat
  const raw = String(q ?? "").split(/[\s,;|]+/);
  const out = [];
  for (let t of raw) {
    t = t.trim().replace(/^['"`]+|['"`]+$/g, "");
    if (!t || t.length < 2) continue;
    // skip pure cyrillic user words
    if (/^[а-яёїієґА-ЯЁЇІЄҐ]+$/.test(t)) continue;
    // skip stop-ish english chat
    if (/^(the|and|with|from|that|this|please|fix|add|make|сделай|додай)$/i.test(t)) continue;
    if (t.includes("/") || t.includes(".") || t.includes(":") || t.includes("_") || /[A-Z]/.test(t)) {
      out.push(t);
      continue;
    }
    // camel or long ascii id
    if (/^[A-Za-z_$][\w$]{2,}$/.test(t)) out.push(t);
  }
  return out;
}
module.exports = { tokenizeQuery };
