const { fs, path, MAX_DESCRIPTION_CHARS } = require("./00-requires.cjs");
const { MAX_SIZE_ENTRIES } = require("./store-version.cjs");


/** Sum of regular file sizes inside a skill folder (`.git` excluded). */
function directorySize(dir) {
  let total = 0;
  let visited = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited += 1;
      if (visited > MAX_SIZE_ENTRIES) return total;
      if (entry.name === ".git") continue;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        total += fs.statSync(abs).size;
      } catch {
        /* unreadable file: not counted, folder still listed */
      }
    }
  }
  return total;
}


/* --------------------------------------------------------------- summary */

/** Human-readable message for one validator error (keeps the old wording). */
function describeValidationError(issue, slug) {
  if (issue.code === "NAME_MISMATCH") {
    return issue.value
      ? `frontmatter.name "${issue.value}" не совпадает со slug "${slug}"`
      : "frontmatter.name отсутствует";
  }
  if (issue.code === "INVALID_DESCRIPTION") {
    return `description длиннее ${MAX_DESCRIPTION_CHARS} символов (${issue.value})`;
  }
  return `Недопустимый slug скила: "${issue.value}"`;
}
module.exports = { directorySize, describeValidationError };
