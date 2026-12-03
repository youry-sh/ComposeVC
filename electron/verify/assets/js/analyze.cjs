const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function loadTypeScript() {
  const candidates = [];
  if (process.env.VERIFY_TS_PATH) candidates.push(process.env.VERIFY_TS_PATH);
  const dirs = String(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) candidates.push(path.join(dir, "typescript"));
  candidates.push("typescript");
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      continue;
    }
  }
  throw new Error("typescript module is not resolvable; set NODE_PATH to the engine toolchain node_modules");
}

const ts = loadTypeScript();

const MONEY = /(amount|price|balance|money|fee|total|sum|cents|currency|rate|cost|debit|credit|payment|payout|refund|salary|tax)/i;
const REGEX_RISK = /\([^)]*[+*][^)]*\)[+*]|\(\.\*\)[+*]|\.\*\.\*|\[[^\]]*\][+*][+*]/;
const NONDETERMINISTIC = [/Math\.random/, /Date\.now/, /new Date\(\)/, /performance\.now/, /crypto\.randomUUID/];
const IO_PATTERNS = [/require\(['"]fs['"]\)/, /from ['"]fs['"]/, /readFileSync/, /writeFileSync/, /process\.env/];
const NETWORK_PATTERNS = [/fetch\(/, /axios/, /https?\.request/, /net\.connect/, /WebSocket/];

function tagsOf(node) {
  const tags = {};
  const groups = ts.getJSDocTags(node) || [];
  for (const tag of groups) {
    const name = String(tag.tagName && tag.tagName.escapedText ? tag.tagName.escapedText : tag.tagName || "").toLowerCase();
    const text = typeof tag.comment === "string" ? tag.comment : Array.isArray(tag.comment) ? tag.comment.map((part) => part.text || "").join(" ") : "";
    if (!tags[name]) tags[name] = [];
    tags[name].push(text.trim());
  }
  return tags;
}

function contractsFromTags(tags) {
  return {
    pre: tags.pre || [],
    post: tags.post || [],
    invariant: tags.invariant || [],
    raises: tags.raises || [],
    idempotent: Boolean(tags.idempotent && !/false|no|0/i.test(tags.idempotent.join(" "))),
    pure: Boolean(tags.pure && !/false|no|0/i.test(tags.pure.join(" "))),
    deterministic: Boolean(tags.deterministic && !/false|no|0/i.test(tags.deterministic.join(" "))),
    roundtrip: tags.roundtrip && tags.roundtrip.length ? String(tags.roundtrip[0]).split(",").map((part) => part.trim()) : null,
  };
}

function textOf(node, sourceFile) {
  try {
    return node.getText(sourceFile);
  } catch (error) {
    return "";
  }
}

function bindingLeafNames(name) {
  const names = [];
  if (!name) return names;
  if (ts.isIdentifier(name)) {
    names.push(name.text);
    return names;
  }
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue;
      if (element.name) names.push(...bindingLeafNames(element.name));
    }
  }
  return names;
}

function paramsOf(node) {
  return (node.parameters || []).map((param) => {
    const name = param.name && param.name.getText ? param.name.getText() : "arg";
    const type = param.type ? param.type.getText() : null;
    let defaultValue = null;
    if (param.initializer) defaultValue = param.initializer.getText();
    const optional = Boolean(param.questionToken) || defaultValue !== null;
    return { name, annotation: type, default: defaultValue, optional, kind: param.dotDotDotToken ? "vararg" : "positional", binding_names: bindingLeafNames(param.name) };
  });
}

function analyzeFunction(node, sourceFile, moduleRel, className = null) {
  const source = textOf(node, sourceFile);
  const tags = tagsOf(node);
  let complexity = 1;
  let branches = 0;
  const calls = new Set();
  const regexes = [];
  const raises = new Set();
  let loops = 0;
  let maxLoopDepth = 0;
  let loopDepth = 0;
  let returns = 0;

  const visit = (child) => {
    if (ts.isIfStatement(child) || ts.isConditionalExpression(child) || ts.isCaseClause(child) || ts.isCatchClause(child)) branches += 1;
    if (ts.isBinaryExpression(child) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(child.operatorToken.kind)) branches += 1;
    if (ts.isForStatement(child) || ts.isForOfStatement(child) || ts.isForInStatement(child) || ts.isWhileStatement(child) || ts.isDoStatement(child)) {
      branches += 1;
      loops += 1;
      loopDepth += 1;
      maxLoopDepth = Math.max(maxLoopDepth, loopDepth);
    }
    if (ts.isReturnStatement(child)) returns += 1;
    if (ts.isCallExpression(child)) {
      const callee = child.expression.getText(sourceFile);
      calls.add(callee);
      if (callee === "require" && child.arguments.length) {
        const argument = child.arguments[0];
        if (ts.isStringLiteral(argument)) calls.add(`require:${argument.text}`);
      }
    }
    if (ts.isThrowStatement(child) && child.expression) {
      const text = child.expression.getText(sourceFile);
      const match = text.match(/new\s+([A-Za-z_$][\w$]*)/);
      raises.add(match ? match[1] : "Error");
    }
    if (ts.isRegularExpressionLiteral(child)) {
      const pattern = child.getText(sourceFile).replace(/^\/|\/[a-z]*$/g, "");
      regexes.push({ line: sourceFile.getLineAndCharacterOfPosition(child.getStart(sourceFile)).line + 1, function: "literal", pattern, risk: REGEX_RISK.test(pattern) ? "high" : "low" });
    }
    if (ts.isNewExpression(child) && child.expression.getText(sourceFile) === "RegExp" && child.arguments && child.arguments.length) {
      const argument = child.arguments[0];
      if (ts.isStringLiteral(argument)) {
        regexes.push({ line: sourceFile.getLineAndCharacterOfPosition(child.getStart(sourceFile)).line + 1, function: "RegExp", pattern: argument.text, risk: REGEX_RISK.test(argument.text) ? "high" : "low" });
      }
    }
    ts.forEachChild(child, (inner) => {
      if (ts.isForStatement(inner) || ts.isForOfStatement(inner) || ts.isForInStatement(inner) || ts.isWhileStatement(inner) || ts.isDoStatement(inner)) loopDepth += 1;
      visit(inner);
    });
    loopDepth = Math.max(0, loopDepth - 1);
  };
  if (node.body) ts.forEachChild(node.body, visit);

  const nondeterminism = [];
  for (const pattern of NONDETERMINISTIC) if (pattern.test(source)) nondeterminism.push(pattern.source.replace(/\\/g, ""));
  const io = IO_PATTERNS.filter((pattern) => pattern.test(source)).map((pattern) => pattern.source);
  const network = NETWORK_PATTERNS.filter((pattern) => pattern.test(source)).map((pattern) => pattern.source);
  const params = paramsOf(node);
  const moneyNames = params.flatMap((param) => param.binding_names || []).filter((name) => MONEY.test(name));
  const floatMoney = [];
  if (moneyNames.length && /[*/]/.test(source) && !/BigInt|Decimal|toFixed|Math\.round/.test(source)) {
    floatMoney.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1, expression: `monetary parameters ${moneyNames.join(", ")} with raw * or / arithmetic`, reason: "IEEE-754 float arithmetic on money without an integer/decimal representation" });
  }

  return {
    name: node.name ? node.name.getText(sourceFile) : "anonymous",
    qualname: className ? `${className}.${node.name.getText(sourceFile)}` : node.name ? node.name.getText(sourceFile) : "anonymous",
    class: className,
    module: moduleRel,
    lineno: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    end_lineno: sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
    is_async: Boolean(node.modifiers && node.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)),
    decorators: [],
    params: params.filter((param) => param.kind !== "vararg"),
    returns: node.type ? node.type.getText() : null,
    docstring: "",
    contracts: contractsFromTags(tags),
    complexity: branches + 1,
    branches,
    max_loop_depth: maxLoopDepth,
    loops,
    returns_count: returns,
    raises: [...raises],
    calls: [...calls].slice(0, 80),
    nondeterminism,
    io,
    network,
    concurrency: /worker_threads|Worker\(|cluster|SharedArrayBuffer|Atomics/.test(source) ? ["worker"] : [],
    float_money: floatMoney,
    regexes,
    globals_mutated: [],
    assertions: [],
    source,
    lines: source.split("\n").length,
  };
}

function walkFunctions(sourceFile, moduleRel) {
  const functions = [];
  const classes = [];
  for (const node of sourceFile.statements) {
    if (ts.isFunctionDeclaration(node) && node.name) {
      functions.push(analyzeFunction(node, sourceFile, moduleRel));
    } else if (ts.isClassDeclaration(node) && node.name) {
      const className = node.name.getText(sourceFile);
      classes.push({ name: className, lineno: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1, methods: node.members.filter(ts.isMethodDeclaration).map((member) => member.name.getText(sourceFile)) });
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && member.name) functions.push(analyzeFunction(member, sourceFile, moduleRel, className));
      }
    } else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
          // Object spread drops the TypeScript Node prototype, so getStart/getEnd/getText would be missing.
          const synthetic = Object.assign(Object.create(Object.getPrototypeOf(initializer)), initializer, { name: declaration.name });
          functions.push(analyzeFunction(synthetic, sourceFile, moduleRel));
        }
      }
    }
  }
  return { functions, classes };
}

function main() {
  const args = process.argv.slice(2);
  let root = process.cwd();
  let out = null;
  const files = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--root") {
      root = args[index + 1];
      index += 1;
    } else if (args[index] === "--out") {
      out = args[index + 1];
      index += 1;
    } else {
      files.push(args[index]);
    }
  }
  const modules = [];
  const errors = [];
  for (const file of files) {
    try {
      const absolute = path.isAbsolute(file) ? file : path.join(root, file);
      const content = fs.readFileSync(absolute, "utf8");
      const kind = absolute.endsWith(".tsx") ? ts.ScriptKind.TSX : absolute.endsWith(".ts") ? ts.ScriptKind.TS : absolute.endsWith(".jsx") ? ts.ScriptKind.JSX : absolute.endsWith(".mjs") || absolute.endsWith(".cjs") ? ts.ScriptKind.JS : ts.ScriptKind.JS;
      const sourceFile = ts.createSourceFile(absolute, content, ts.ScriptTarget.Latest, true, kind);
      const rel = path.relative(root, absolute).split(path.sep).join("/");
      const { functions, classes } = walkFunctions(sourceFile, rel);
      modules.push({
        path: rel,
        sha256: crypto.createHash("sha256").update(content).digest("hex"),
        bytes: Buffer.byteLength(content),
        docstring: "",
        imports: [],
        functions,
        classes,
        syntax_ok: true,
      });
    } catch (error) {
      errors.push({ path: file, error: `${error.name}: ${error.message}` });
    }
  }
  const payload = { root, modules, errors, parser: `typescript ${ts.version}`, node: process.versions.node };
  const text = JSON.stringify(payload, null, 1);
  if (out) fs.writeFileSync(out, text, "utf8");
  else process.stdout.write(text);
}

main();
