import ast
import hashlib
import json
import os
import re
import sys

MONEY_HINT = re.compile(r"(amount|price|balance|money|fee|cents|currency|cost|debit|credit|payment|payout|refund|salary|tax|total)", re.I)
NONDET_CALLS = {
    "time.time": "wall-clock",
    "time.monotonic": "monotonic-clock",
    "time.perf_counter": "monotonic-clock",
    "time.sleep": "delay",
    "datetime.datetime.now": "clock",
    "datetime.datetime.utcnow": "clock",
    "datetime.datetime.today": "clock",
    "datetime.date.today": "clock",
    "random.random": "prng",
    "random.randint": "prng",
    "random.choice": "prng",
    "random.uniform": "prng",
    "random.shuffle": "prng",
    "secrets.token_hex": "prng",
    "secrets.randbelow": "prng",
    "uuid.uuid4": "uuid",
    "os.urandom": "entropy",
}
NET_PREFIXES = ("socket.", "requests.", "httpx.", "urllib.", "aiohttp.", "http.client.", "ftplib.", "smtplib.", "urllib3.")
IO_PREFIXES = ("open", "io.", "os.open", "pathlib.", "shutil.", "tempfile.", "json.dump", "json.load", "csv.")
CONC_PREFIXES = ("threading.", "asyncio.", "multiprocessing.", "concurrent.futures.", "queue.")
REGEX_FUNCS = {"compile", "match", "search", "sub", "subn", "fullmatch", "findall", "finditer", "split"}
RISKY_REGEX = re.compile(r"\([^)]*[+*][^)]*\)[+*]|\(\.\*\)[+*]|\((?:\w+\|)+\w*\)[+*]")
REPEATED_WILDCARD = re.compile(r"\.[*+][*+]|\[[^\]]*\][*+][*+]")


def dotted(node):
    parts = []
    current = node
    while isinstance(current, ast.Attribute):
        parts.append(current.attr)
        current = current.value
    if isinstance(current, ast.Name):
        parts.append(current.id)
    elif isinstance(current, ast.Call):
        inner = dotted(current.func)
        if inner:
            parts.append(inner + "()")
    return ".".join(reversed(parts))


def source_segment(source, node):
    try:
        return ast.get_source_segment(source, node) or ""
    except Exception:
        return ""


def parse_contracts(docstring):
    contracts = {"pre": [], "post": [], "invariant": [], "raises": [], "idempotent": False, "pure": False, "deterministic": False, "roundtrip": None}
    if not docstring:
        return contracts
    for raw in docstring.splitlines():
        line = raw.strip().lstrip("-*").strip()
        lowered = line.lower()
        if lowered.startswith("pre:"):
            contracts["pre"].append(line.split(":", 1)[1].strip())
        elif lowered.startswith("post:"):
            contracts["post"].append(line.split(":", 1)[1].strip())
        elif lowered.startswith("invariant:"):
            contracts["invariant"].append(line.split(":", 1)[1].strip())
        elif lowered.startswith("raises:"):
            contracts["raises"].append(line.split(":", 1)[1].strip())
        elif lowered.startswith("idempotent:"):
            contracts["idempotent"] = lowered.split(":", 1)[1].strip().lower() not in ("false", "no", "0")
        elif lowered.startswith("pure:"):
            contracts["pure"] = lowered.split(":", 1)[1].strip().lower() not in ("false", "no", "0")
        elif lowered.startswith("deterministic:"):
            contracts["deterministic"] = lowered.split(":", 1)[1].strip().lower() not in ("false", "no", "0")
        elif lowered.startswith("roundtrip:"):
            parts = [part.strip() for part in line.split(":", 1)[1].split(",")]
            if len(parts) == 2:
                contracts["roundtrip"] = parts
    return contracts


def annotations(function):
    params = []
    spec = function.args
    positional = list(spec.posonlyargs) + list(spec.args)
    defaults = [None] * (len(positional) - len(spec.defaults)) + list(spec.defaults)
    for index, arg in enumerate(positional):
        params.append(
            {
                "name": arg.arg,
                "annotation": ast.unparse(arg.annotation) if arg.annotation else None,
                "default": ast.unparse(defaults[index]) if defaults[index] is not None else None,
                "kind": "positional",
            }
        )
    for arg, default in zip(spec.kwonlyargs, spec.kw_defaults):
        params.append(
            {
                "name": arg.arg,
                "annotation": ast.unparse(arg.annotation) if arg.annotation else None,
                "default": ast.unparse(default) if default is not None else None,
                "kind": "keyword",
            }
        )
    if spec.vararg:
        params.append({"name": spec.vararg.arg, "annotation": ast.unparse(spec.vararg.annotation) if spec.vararg.annotation else None, "default": None, "kind": "vararg"})
    if spec.kwarg:
        params.append({"name": spec.kwarg.arg, "annotation": ast.unparse(spec.kwarg.annotation) if spec.kwarg.annotation else None, "default": None, "kind": "kwarg"})
    return params


def analyze_function(node, source, module, class_name=None):
    calls = set()
    branches = 0
    raises = set()
    assertions = []
    regexes = []
    float_money = []
    loop_depth = 0
    max_loop_depth = 0
    unbounded_while = []
    globals_mutated = set()
    returns = 0
    comprehensions = 0
    mutated_attributes = set()

    for child in ast.walk(node):
        if isinstance(child, (ast.If, ast.IfExp, ast.Match)):
            branches += 1
        elif isinstance(child, (ast.While, ast.For, ast.AsyncFor)):
            branches += 1
            loop_depth += 1
            max_loop_depth = max(max_loop_depth, loop_depth)
            if isinstance(child, ast.While) and isinstance(child.test, ast.Constant) and child.test.value is True:
                has_break = any(isinstance(inner, ast.Break) for inner in ast.walk(child))
                if not has_break:
                    unbounded_while.append(child.lineno)
        elif isinstance(child, (ast.Try, ast.ExceptHandler)):
            branches += 1
        elif isinstance(child, ast.BoolOp):
            branches += len(child.values) - 1
        elif isinstance(child, ast.Assert):
            assertions.append({"line": child.lineno, "test": source_segment(source, child.test)})
        elif isinstance(child, ast.Return):
            returns += 1
        elif isinstance(child, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            comprehensions += 1
        elif isinstance(child, ast.Global):
            globals_mutated.update(child.names)
        elif isinstance(child, ast.Call):
            name = dotted(child.func)
            if name:
                calls.add(name)
            if isinstance(child.func, ast.Name) and child.func.id in ("raise", "RuntimeError", "ValueError", "TypeError"):
                pass
            if isinstance(child.func, ast.Attribute):
                if child.func.attr in REGEX_FUNCS and isinstance(child.func.value, ast.Name) and child.func.value.id == "re":
                    pattern = child.args[0] if child.args else None
                    if isinstance(pattern, ast.Constant) and isinstance(pattern.value, str):
                        regexes.append({"line": child.lineno, "function": child.func.attr, "pattern": pattern.value, "risk": "high" if (RISKY_REGEX.search(pattern.value) or REPEATED_WILDCARD.search(pattern.value)) else "low"})
            if name == "re.compile" and child.args and isinstance(child.args[0], ast.Constant) and isinstance(child.args[0].value, str):
                regexes.append({"line": child.lineno, "function": "compile", "pattern": child.args[0].value, "risk": "high" if (RISKY_REGEX.search(child.args[0].value) or REPEATED_WILDCARD.search(child.args[0].value)) else "low"})
        elif isinstance(child, ast.Raise):
            if child.exc is not None:
                if isinstance(child.exc, ast.Call):
                    raises.add(dotted(child.exc.func) or "Exception")
                elif isinstance(child.exc, ast.Name):
                    raises.add(child.exc.id)
                else:
                    raises.add("Exception")
            else:
                raises.add("re-raise")
        elif isinstance(child, ast.ExceptHandler):
            if child.type is None:
                raises.add("bare-except")
        elif isinstance(child, ast.Attribute):
            if isinstance(child.ctx, ast.Store):
                mutated_attributes.add(dotted(child))

    calls_list = sorted(calls)
    nondeterminism = sorted({label for call, label in NONDET_CALLS.items() if call in calls} | ({"random-module"} if any(c == "random" or c.startswith("random.") for c in calls) else set()))
    network = sorted({prefix.rstrip(".") for prefix in NET_PREFIXES if any(c.startswith(prefix) for c in calls)})
    io = sorted({prefix.rstrip(".") for prefix in IO_PREFIXES if any(c == prefix or c.startswith(prefix + ".") for c in calls)})
    concurrency = sorted({prefix.rstrip(".") for prefix in CONC_PREFIXES if any(c.startswith(prefix) for c in calls)})

    float_params = [p["name"] for p in annotations(node) if (p["annotation"] or "") in ("float", "Optional[float]")]
    money_params = [p["name"] for p in annotations(node) if MONEY_HINT.search(p["name"])]
    if money_params:
        for child in ast.walk(node):
            if isinstance(child, ast.BinOp) and isinstance(child.op, (ast.Mult, ast.Div, ast.FloorDiv)):
                names = {dotted(n) for n in ast.walk(child) if isinstance(n, ast.Name)}
                if any(name in money_params for name in names):
                    float_money.append({"line": child.lineno, "expression": source_segment(source, child), "reason": "monetary parameter divided or multiplied without explicit fixed-point handling"})
    if float_params and money_params:
        float_money.append({"line": node.lineno, "expression": f"params {float_params} are float while {money_params} are monetary", "reason": "float used for money"})

    docstring = ast.get_docstring(node) or ""
    return {
        "name": node.name,
        "qualname": f"{class_name}.{node.name}" if class_name else node.name,
        "class": class_name,
        "module": module,
        "lineno": node.lineno,
        "end_lineno": getattr(node, "end_lineno", node.lineno),
        "is_async": isinstance(node, ast.AsyncFunctionDef),
        "decorators": [ast.unparse(d) for d in node.decorator_list],
        "params": annotations(node),
        "returns": ast.unparse(node.returns) if node.returns else None,
        "docstring": docstring,
        "contracts": parse_contracts(docstring),
        "complexity": branches + 1,
        "branches": branches,
        "max_loop_depth": max_loop_depth,
        "unbounded_while_lines": unbounded_while,
        "return_count": returns,
        "comprehensions": comprehensions,
        "raises": sorted(raises),
        "assertions": assertions,
        "calls": calls_list[:80],
        "call_count": len(calls_list),
        "nondeterminism": nondeterminism,
        "network": network,
        "io": io,
        "concurrency": concurrency,
        "float_money": float_money,
        "regexes": regexes,
        "globals_mutated": sorted(globals_mutated),
        "mutated_attributes": sorted(mutated_attributes)[:60],
        "source": source_segment(source, node) or "",
        "lines": (getattr(node, "end_lineno", node.lineno) or node.lineno) - node.lineno + 1,
    }


def analyze_module(file_path, root):
    source = open(file_path, "r", encoding="utf-8", errors="replace").read()
    tree = ast.parse(source, filename=file_path)
    module = os.path.relpath(file_path, root).replace(os.sep, "/")
    functions = []
    classes = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions.append(analyze_function(node, source, module))
        elif isinstance(node, ast.ClassDef):
            methods = []
            for child in node.body:
                if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    methods.append(analyze_function(child, source, module, node.name))
            classes.append(
                {
                    "name": node.name,
                    "bases": [ast.unparse(b) for b in node.bases],
                    "lineno": node.lineno,
                    "methods": [m["name"] for m in methods],
                    "is_dataclass": any(ast.unparse(d).startswith("dataclass") for d in node.decorator_list),
                }
            )
            functions.extend(methods)

    module_doc = ast.get_docstring(tree) or ""
    imports = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imports.append(node.module)
    schema_hints = [imp for imp in sorted(set(imports)) if imp in ("jsonschema", "pydantic", "dataclasses", "decimal", "openapi_schema_validator")]
    return {
        "path": module,
        "sha256": hashlib.sha256(source.encode("utf-8")).hexdigest(),
        "bytes": len(source.encode("utf-8")),
        "docstring": module_doc,
        "contracts": parse_contracts(module_doc),
        "imports": sorted(set(imports)),
        "schema_hints": schema_hints,
        "functions": functions,
        "classes": classes,
        "has_assertions": any(f["assertions"] for f in functions),
        "syntax_ok": True,
    }


def main():
    args = sys.argv[1:]
    out_path = None
    root = None
    files = []
    index = 0
    while index < len(args):
        value = args[index]
        if value == "--out":
            out_path = args[index + 1]
            index += 2
            continue
        if value == "--root":
            root = args[index + 1]
            index += 2
            continue
        files.append(value)
        index += 1
    root = root or os.getcwd()
    modules = []
    errors = []
    for file_path in files:
        try:
            modules.append(analyze_module(file_path, root))
        except SyntaxError as error:
            errors.append({"path": file_path, "error": f"SyntaxError: {error.msg}", "line": error.lineno})
        except Exception as error:
            errors.append({"path": file_path, "error": f"{type(error).__name__}: {error}"})
    payload = {"root": root, "modules": modules, "errors": errors, "python": sys.version.split()[0]}
    text = json.dumps(payload, ensure_ascii=False, indent=1)
    if out_path:
        with open(out_path, "w", encoding="utf-8") as handle:
            handle.write(text)
    else:
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
