import json
import os
import re
import sys
import textwrap

MAX_BOUNDARY_COMBINATIONS = 64

RUNTIME = r'''
import copy
import importlib.util
import json
import math
import os
import sys
import traceback

HARNESS_DIR = os.path.dirname(os.path.abspath(__file__))
META = json.load(open(os.path.join(HARNESS_DIR, "_vc_meta.json"), "r", encoding="utf-8"))
ROOT = META["root"]
FINDINGS = META["findings_path"]
CASES = {}
CURRENT = {"stage": "unknown", "seed": META.get("seed")}
STRICT = os.environ.get("VC_STRICT_ORACLES") == "1"
SILENT = os.environ.get("VC_SILENT_FINDINGS") == "1"

for path in (ROOT, META["harness_dir"]):
    if path not in sys.path:
        sys.path.insert(0, path)

_modules = {}


def load_module(rel_path):
    if rel_path in _modules:
        return _modules[rel_path]
    absolute = os.path.join(ROOT, rel_path)
    name = "vc_target_" + rel_path.replace("/", "_").replace("\\", "_").replace(".", "_")
    spec = importlib.util.spec_from_file_location(name, absolute)
    if spec is None or spec.loader is None:
        raise ImportError("cannot load " + absolute)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    _modules[rel_path] = module
    return module


def resolve(meta):
    module = load_module(meta["module"])
    target = module
    for part in meta["qualname"].split("."):
        target = getattr(target, part)
    return target


def jsonable(value, depth=0):
    if depth > 4:
        return repr(value)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        if math.isnan(value):
            return "NaN"
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        return value
    if isinstance(value, bytes):
        return {"__bytes__": value.hex()}
    if isinstance(value, (list, tuple, set)):
        return [jsonable(item, depth + 1) for item in value]
    if isinstance(value, dict):
        return {str(key): jsonable(item, depth + 1) for key, item in value.items()}
    try:
        import decimal
        if isinstance(value, decimal.Decimal):
            return {"__decimal__": str(value)}
    except Exception:
        pass
    try:
        return repr(value)[:2000]
    except Exception:
        return "<unrepr>"


def record(payload):
    payload.setdefault("seed", CURRENT.get("seed"))
    payload.setdefault("stage", CURRENT.get("stage"))
    if SILENT:
        return payload
    signature = "|".join(str(payload.get(key, "")) for key in ("function", "type", "contract", "description", "exception") )
    if not hasattr(record, "seen"):
        record.seen = set()
    if signature in record.seen or len(record.seen) >= 500:
        CASES["suppressed_findings"] = CASES.get("suppressed_findings", 0) + 1
        return payload
    record.seen.add(signature)
    line = json.dumps(payload, ensure_ascii=False, default=str)
    with open(FINDINGS, "a", encoding="utf-8") as handle:
        handle.write(line + "\n")
    return payload


def bump(kind):
    CASES[kind] = CASES.get(kind, 0) + 1


def flush_cases():
    path = os.path.join(HARNESS_DIR, "_vc_cases.json")
    payload = {"cases": CASES, "stage": CURRENT.get("stage")}
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle)


def describe_exception(error):
    return {
        "type": type(error).__name__,
        "module": type(error).__module__,
        "message": str(error)[:2000],
        "stack": "".join(traceback.format_exception(type(error), error, error.__traceback__))[-8000:],
        "line": None,
    }


def expected_exceptions(meta, args, kwargs):
    expected = set()
    for spec in meta["contracts"].get("raises", []):
        text = spec
        condition = None
        if " if " in spec:
            text, condition = spec.split(" if ", 1)
        try:
            if condition is not None and not eval(condition, {"__builtins__": __builtins__}, dict(zip([p["name"] for p in meta["params"]], args))):
                continue
        except Exception:
            continue
        expected.add(text.strip())
    return expected


def contract_locals(meta, args, kwargs, result=None, before=None):
    names = [p["name"] for p in meta["params"]]
    local = {name: value for name, value in zip(names, args)}
    local.update(kwargs or {})
    local["result"] = result
    local["before"] = before if before is not None else {}
    local["old"] = before if before is not None else {}
    local["math"] = math
    local["Decimal"] = __import__("decimal").Decimal
    local["abs"] = abs
    local["sum"] = sum
    local["len"] = len
    local["min"] = min
    local["max"] = max
    local["round"] = round
    local["isinstance"] = isinstance
    local["str"] = str
    try:
        import decimal
        local["decimal"] = decimal
    except Exception:
        pass
    return local


def evaluate_contracts(meta, args, kwargs, result, before):
    failures = []
    for key in ("post", "invariant"):
        for expression in meta["contracts"].get(key, []):
            local = contract_locals(meta, args, kwargs, result, before)
            try:
                ok = bool(eval(expression, {"__builtins__": __builtins__}, local))
            except Exception as error:
                failures.append({"contract": expression, "kind": key, "error": f"{type(error).__name__}: {error}", "evaluation_error": True})
                continue
            if not ok:
                failures.append({"contract": expression, "kind": key})
    return failures


def violates_pre(meta, args, kwargs):
    for expression in meta["contracts"].get("pre", []):
        local = contract_locals(meta, args, kwargs)
        try:
            if not eval(expression, {"__builtins__": __builtins__}, local):
                return True
        except Exception:
            return False
    return False


def snapshot(args, kwargs):
    try:
        return {"args": copy.deepcopy(args), "kwargs": copy.deepcopy(kwargs or {})}
    except Exception:
        return {"args": [], "kwargs": {}}


def execute(meta, args, kwargs):
    target = resolve(meta)
    saved = snapshot(args, kwargs)
    try:
        result = target(*args, **(kwargs or {}))
        return {"ok": True, "result": result, "before": saved, "args": args, "kwargs": kwargs}
    except BaseException as error:
        return {"ok": False, "error": error, "before": saved, "args": args, "kwargs": kwargs}


def run_case(meta, args, kwargs, oracle):
    bump("cases")
    outcome = execute(meta, args, kwargs)
    expected = expected_exceptions(meta, args, kwargs)
    payload = {
        "function": meta["qualname"],
        "module": meta["module"],
        "line": meta["lineno"],
        "oracle": oracle,
        "input": {"args": [jsonable(value) for value in args], "kwargs": {key: jsonable(value) for key, value in (kwargs or {}).items()}},
        "input_repr": repr((args, kwargs))[:2000],
        "expected_exceptions": sorted(expected),
    }
    if not outcome["ok"]:
        error = outcome["error"]
        name = type(error).__name__
        if name in expected:
            return None
        payload.update(
            {
                "type": "uncaught_exception",
                "severity": "high",
                "title": f"{meta['qualname']} raises {name} for a generated input",
                "description": f"{name}: {str(error)[:500]}",
                "exception": describe_exception(error),
            }
        )
        recorded = record(payload)
        if STRICT:
            raise AssertionError(f"{meta['qualname']} raises {name}: {str(error)[:300]}")
        return recorded
    before = {}
    for name, value in zip([p["name"] for p in meta["params"]], outcome["before"]["args"]):
        before[name] = value
    failures = evaluate_contracts(meta, args, kwargs, outcome["result"], before)
    for failure in failures:
        if failure.get("evaluation_error"):
            record({**payload, "type": "contract_evaluation_error", "severity": "low", "title": f"contract could not be evaluated for {meta['qualname']}", "description": failure["error"], "contract": failure["contract"]})
            continue
        payload_copy = dict(payload)
        payload_copy.update(
            {
                "type": "contract_violation",
                "severity": "critical" if failure["kind"] == "invariant" else "high",
                "title": f"{meta['qualname']} violates {failure['kind']} contract",
                "description": f"{failure['kind']} failed: {failure['contract']}",
                "contract": failure["contract"],
            }
        )
        record(payload_copy)
        if STRICT:
            raise AssertionError(f"{meta['qualname']} violates {failure['kind']} contract: {failure['contract']}")
    return outcome


def result_equivalent(left, right):
    try:
        if isinstance(left, float) and isinstance(right, float) and math.isnan(left) and math.isnan(right):
            return True
        return left == right
    except Exception:
        return repr(left) == repr(right)


def run_determinism(meta, args, kwargs):
    bump("determinism")
    first = execute(meta, args, kwargs)
    second = execute(meta, copy.deepcopy(args), copy.deepcopy(kwargs or {}))
    if not first["ok"] or not second["ok"]:
        return
    if not result_equivalent(first["result"], second["result"]):
        record(
            {
                "function": meta["qualname"],
                "module": meta["module"],
                "line": meta["lineno"],
                "oracle": "determinism",
                "type": "nondeterminism",
                "severity": "medium",
                "title": f"{meta['qualname']} is not deterministic",
                "description": f"two identical calls returned {jsonable(first['result'])} and {jsonable(second['result'])}",
                "input": {"args": [jsonable(value) for value in args], "kwargs": {key: jsonable(value) for key, value in (kwargs or {}).items()}},
                "input_repr": repr((args, kwargs))[:2000],
            }
        )


def run_idempotence(meta, args, kwargs):
    bump("idempotence")
    first = execute(meta, args, kwargs)
    second = execute(meta, *copy.deepcopy((args, kwargs or {})))
    if not first["ok"] or not second["ok"]:
        return
    same_result = result_equivalent(first["result"], second["result"])
    same_state = True
    try:
        same_state = copy.deepcopy(first["args"]) == copy.deepcopy(second["args"]) and copy.deepcopy(first["kwargs"]) == copy.deepcopy(second["kwargs"])
    except Exception:
        same_state = True
    if not same_result or not same_state:
        record(
            {
                "function": meta["qualname"],
                "module": meta["module"],
                "line": meta["lineno"],
                "oracle": "idempotency",
                "type": "idempotency_violation",
                "severity": "critical",
                "title": f"{meta['qualname']} is not idempotent",
                "description": "repeating the same operation changed the result or the state",
                "input": {"args": [jsonable(value) for value in args], "kwargs": {key: jsonable(value) for key, value in (kwargs or {}).items()}},
                "input_repr": repr((args, kwargs))[:2000],
            }
        )


def write_repro(meta, args, kwargs, finding_id, root, stage):
    import base64
    import pickle
    target_dir = os.path.join(root, "artifacts", "findings", finding_id)
    os.makedirs(target_dir, exist_ok=True)
    blob = base64.b64encode(pickle.dumps((args, kwargs or {}))).decode("ascii")
    script = (
        "import base64, pickle, sys\n"
        f"sys.path.insert(0, {ROOT!r})\n"
        f"sys.path.insert(0, {META['harness_dir']!r})\n"
        f"import os\nos.environ.setdefault('VC_ALLOW_NETWORK', '0')\n"
        "sys.path.insert(0, os.path.join(%r, 'netblock'))\n"
        "from vc_runtime import load_module\n"
        f"target = load_module({meta['module']!r})\n"
        f"for part in {meta['qualname']!r}.split('.'):\n    target = getattr(target, part)\n"
        f"args, kwargs = pickle.loads(base64.b64decode({blob!r}))\n"
        "print(target(*args, **kwargs))\n"
    ) % (root,)
    path = os.path.join(target_dir, "repro.py")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(script)
    return path
'''


def strategy_for(param):
    annotation = (param.get("annotation") or "").strip()
    name = param.get("name", "value")
    base = annotation
    if base.startswith("Optional[") and base.endswith("]"):
        inner = base[len("Optional[") : -1]
        return f"st.one_of(st.none(), {strategy_for({**param, 'annotation': inner})})"
    if base.startswith("Union[") and base.endswith("]"):
        parts = [part.strip() for part in base[len("Union[") : -1].split(",") if part.strip()]
        inner = ", ".join(strategy_for({**param, "annotation": part}) for part in parts)
        return f"st.one_of({inner})" if inner else "st.none()"
    lowered = base.lower()
    if lowered in ("int", "builtins.int"):
        return "st.integers(min_value=-10**9, max_value=10**9)"
    if lowered in ("float", "builtins.float"):
        return "st.floats(allow_nan=True, allow_infinity=True)"
    if lowered in ("str", "builtins.str"):
        return "st.text(max_size=64)"
    if lowered in ("bool", "builtins.bool"):
        return "st.booleans()"
    if lowered in ("bytes", "builtins.bytes"):
        return "st.binary(max_size=64)"
    if lowered in ("decimal.decimal", "decimal", "Decimal"):
        return "st.integers(min_value=-10**9, max_value=10**9).map(Decimal)"
    if lowered.startswith("list[") or lowered.startswith("list"):
        inner = base[base.find("[") + 1 : -1] if "[" in base else ""
        return f"st.lists({strategy_for({'name': name, 'annotation': inner}) if inner else 'st.integers()'}, max_size=16)"
    if lowered.startswith("dict[") or lowered.startswith("dict"):
        return "st.dictionaries(st.text(max_size=8), st.integers(), max_size=8)"
    if lowered.startswith("tuple") or lowered.startswith("set"):
        return "st.lists(st.integers(), max_size=8).map(tuple)"
    if lowered in ("none", "nonetype"):
        return "st.none()"
    lowered_name = name.lower()
    if any(token in lowered_name for token in ("count", "amount", "index", "size", "length", "quantity", "qty", "id", "age", "num")):
        return "st.integers(min_value=-10**6, max_value=10**6)"
    if any(token in lowered_name for token in ("name", "text", "label", "message", "code", "currency")):
        return "st.text(max_size=32)"
    return "st.one_of(st.integers(min_value=-10**6, max_value=10**6), st.floats(allow_nan=True, allow_infinity=True), st.text(max_size=32), st.booleans(), st.none())"


def boundary_literals(param):
    annotation = (param.get("annotation") or "").strip()
    name = (param.get("name") or "").lower()
    optional = annotation.startswith("Optional[") or "None" in annotation or annotation == ""
    lowered = annotation.lower()
    if lowered.startswith("optional[") and lowered.endswith("]"):
        return boundary_literals({**param, "annotation": annotation[len("Optional[") : -1]})
    values = []
    if lowered.startswith("list") or lowered.startswith("tuple") or lowered.startswith("set") or lowered.startswith("sequence"):
        values = ["[]", "[0]", "[1, -1]", "[0] * 2048"]
    elif lowered.startswith("dict") or lowered.startswith("mapping"):
        values = ["{}", "{'a': 0}", "{'a': 1, 'b': -1}"]
    elif "decimal" in lowered:
        values = ["Decimal('0')", "Decimal('0.01')", "Decimal('-1')", "Decimal('0.1') + Decimal('0.2')"]
    elif lowered in ("int", "builtins.int"):
        values = ["0", "1", "-1", "2", "2**63 - 1", "-2**63", "10**18"]
    elif lowered in ("float", "builtins.float"):
        values = ["0.0", "-0.0", "0.1", "1e308", "-1e308", "float('inf')", "float('-inf')", "float('nan')"]
    elif lowered in ("str", "builtins.str"):
        values = ['""', '"a"', '"\\x00"', '"\\u2603"', '"a" * 512', '"\\r\\n"']
    elif lowered in ("bytes", "builtins.bytes"):
        values = ["b\"\"", "b\"a\"", "b\"\\x00\"", "b\"a\" * 512"]
    elif lowered in ("bool", "builtins.bool"):
        values = ["True", "False"]
    else:
        values = ["0", "1", "-1", '""', "None", "True", "[]", "{}"]
        optional = True
    if name in ("count", "n", "size", "length", "qty", "quantity"):
        values = list(dict.fromkeys(values + ["10**9"]))
    if optional and "None" not in values:
        values.append("None")
    return values


def build_meta(analysis, options):
    functions = []
    excluded = []
    for module in analysis["modules"]:
        for function in module["functions"]:
            if function["name"].startswith("_"):
                continue
            params = [param for param in function["params"] if param["kind"] in ("positional", "keyword")]
            if function.get("class"):
                excluded.append({"function": function["qualname"], "module": module["path"], "reason": "instance-method"})
                continue
            if function.get("is_async"):
                excluded.append({"function": function["qualname"], "module": module["path"], "reason": "async-function"})
                continue
            if any(param["kind"] in ("vararg", "kwarg") for param in function["params"]):
                excluded.append({"function": function["qualname"], "module": module["path"], "reason": "variadic-parameters"})
                continue
            if len(params) > 6:
                excluded.append({"function": function["qualname"], "module": module["path"], "reason": "too-many-parameters"})
                continue
            functions.append(
                {
                    "id": f"{module['path']}::{function['qualname']}".replace("/", "_").replace("\\", "_").replace("::", "__"),
                    "name": function["name"],
                    "module": module["path"],
                    "qualname": function["qualname"],
                    "class": function.get("class"),
                    "params": params,
                    "returns": function.get("returns"),
                    "contracts": function.get("contracts", {}),
                    "lineno": function["lineno"],
                    "calls": function.get("calls", [])[:40],
                    "nondeterminism": function.get("nondeterminism", []),
                    "io": function.get("io", []),
                    "network": function.get("network", []),
                    "concurrency": function.get("concurrency", []),
                    "raises": function.get("raises", []),
                    "regexes": function.get("regexes", []),
                    "assertions": function.get("assertions", []),
                    "strategies": [strategy_for(param) for param in params],
                    "boundaries": [boundary_literals(param) for param in params],
                }
            )
    by_module = {}
    for entry in functions:
        by_module.setdefault(entry["module"], {})[entry["name"]] = entry
    pairs = []
    names = {
        "serialize": "deserialize",
        "encode": "decode",
        "dumps": "loads",
        "to_json": "from_json",
        "to_dict": "from_dict",
        "pack": "unpack",
        "marshal": "unmarshal",
    }
    for module, entries in by_module.items():
        for left, right in names.items():
            left_matches = [name for name in entries if name.lower() == left or name.lower().endswith(left) or name.lower().startswith(left)]
            right_matches = [name for name in entries if name.lower() == right or name.lower().endswith(right) or name.lower().startswith(right)]
            for left_name in left_matches:
                for right_name in right_matches:
                    if left_name == right_name:
                        continue
                    pairs.append({"serializer": entries[left_name]["id"], "deserializer": entries[right_name]["id"]})
    analysis["excluded_functions"] = excluded
    return functions, pairs


def generate(analysis_path, out_dir, root, project_root, options):
    analysis = json.load(open(analysis_path, "r", encoding="utf-8"))
    os.makedirs(out_dir, exist_ok=True)
    functions, pairs = build_meta(analysis, options)
    findings_path = os.path.join(out_dir, "_vc_findings.ndjson")
    if os.path.exists(findings_path):
        os.remove(findings_path)
    meta = {
        "root": project_root,
        "harness_dir": out_dir,
        "findings_path": findings_path,
        "seed": options.get("seed"),
        "functions": functions,
        "roundtrip_pairs": pairs,
        "excluded_functions": analysis.get("excluded_functions", []),
        "options": options,
    }
    with open(os.path.join(out_dir, "_vc_meta.json"), "w", encoding="utf-8") as handle:
        json.dump(meta, handle, indent=1)
    with open(os.path.join(out_dir, "vc_runtime.py"), "w", encoding="utf-8") as handle:
        handle.write(RUNTIME)
    with open(os.path.join(out_dir, "conftest.py"), "w", encoding="utf-8") as handle:
        handle.write(f"import os, sys\nsys.path.insert(0, {out_dir!r})\nsys.path.insert(0, {project_root!r})\n")
    with open(os.path.join(out_dir, "test_vc_property.py"), "w", encoding="utf-8") as handle:
        handle.write(PROPERTY_TEMPLATE)
    with open(os.path.join(out_dir, "test_vc_boundary.py"), "w", encoding="utf-8") as handle:
        handle.write(BOUNDARY_TEMPLATE)
    with open(os.path.join(out_dir, "test_vc_metamorphic.py"), "w", encoding="utf-8") as handle:
        handle.write(METAMORPHIC_TEMPLATE)
    symbolic, symbolic_map = generate_symbolic(meta)
    with open(os.path.join(out_dir, "_vc_symbolic.py"), "w", encoding="utf-8") as handle:
        handle.write(symbolic)
    with open(os.path.join(out_dir, "_vc_symbolic_map.json"), "w", encoding="utf-8") as handle:
        json.dump(symbolic_map, handle, indent=1)
    return {
        "meta_path": os.path.join(out_dir, "_vc_meta.json"),
        "functions": len(functions),
        "roundtrip_pairs": len(pairs),
        "excluded_functions": analysis.get("excluded_functions", []),
        "findings_path": findings_path,
        "symbolic_path": os.path.join(out_dir, "_vc_symbolic.py"),
    }


PROPERTY_TEMPLATE = r'''
import os
import sys
import hypothesis
import pytest
from hypothesis import strategies as st
from hypothesis import find, settings, HealthCheck
from hypothesis.errors import NoSuchExample, InvalidArgument, Unsatisfiable

import vc_runtime as runtime

runtime.CURRENT["stage"] = "property"
SKIP = {name for name in os.environ.get("VC_SKIP_FUNCTIONS", "").split(",") if name}
hypothesis.settings.register_profile("vc", settings(max_examples=200, deadline=None, database=None, suppress_health_check=list(HealthCheck)))
hypothesis.settings.load_profile("vc")


def build_strategy(meta):
    if not meta["params"]:
        return st.none()
    return st.tuples(*[eval(code, {"st": st, "Decimal": __import__("decimal").Decimal}) for code in meta["strategies"]])


def predicate_factory(meta):
    def predicate(values):
        args = list(values) if isinstance(values, tuple) else [values]
        if runtime.violates_pre(meta, args, {}):
            return False
        runtime.bump("property")
        outcome = runtime.execute(meta, args, {})
        expected = runtime.expected_exceptions(meta, args, {})
        if not outcome["ok"]:
            if type(outcome["error"]).__name__ in expected:
                return False
            return True
        if meta["contracts"].get("post") or meta["contracts"].get("invariant"):
            before = dict(zip([p["name"] for p in meta["params"]], outcome["before"]["args"]))
            failures = runtime.evaluate_contracts(meta, args, {}, outcome["result"], before)
            return any(not failure.get("evaluation_error") for failure in failures)
        return False
    return predicate


@pytest.mark.parametrize("index", list(range(len(runtime.META["functions"]))))
def test_property(index):
    meta = runtime.META["functions"][index]
    if meta["qualname"] in SKIP:
        runtime.flush_cases()
        return
    strategy = build_strategy(meta)
    predicate = predicate_factory(meta)
    if not meta["params"]:
        strategy = st.tuples()
    try:
        example = find(strategy, predicate, settings=settings(max_examples=int(os.environ.get("VC_MUTATION_EXAMPLES") or runtime.META["options"].get("examples", 200)), deadline=None, database=None, suppress_health_check=list(HealthCheck)))
    except (NoSuchExample, InvalidArgument, Unsatisfiable):
        runtime.flush_cases()
        return
    except Exception as error:
        runtime.record({
            "function": meta["qualname"],
            "module": meta["module"],
            "line": meta["lineno"],
            "oracle": "property-based",
            "type": "engine_stage_error",
            "severity": "low",
            "title": "hypothesis search failed for " + meta["qualname"],
            "description": type(error).__name__ + ": " + str(error)[:500],
        })
        runtime.flush_cases()
        return
    args = list(example) if isinstance(example, tuple) else [example]
    runtime.run_case(meta, args, {}, "property-based")
    runtime.flush_cases()
'''

BOUNDARY_TEMPLATE = r'''
import copy
import itertools
import os
import sys

import pytest

import vc_runtime as runtime

runtime.CURRENT["stage"] = "boundary"
SKIP = {name for name in os.environ.get("VC_SKIP_FUNCTIONS", "").split(",") if name}

CASES = []
for meta in runtime.META["functions"]:
    combos = []
    if meta["params"]:
        pools = [meta["boundaries"][i] if meta["boundaries"] else [] for i in range(len(meta["params"]))]
        for combination in list(itertools.product(*pools))[:64]:
            combos.append([eval(code, {"Decimal": __import__("decimal").Decimal, "float": float, "True": True, "False": False, "None": None}) for code in combination])
    else:
        combos = [[]]
    CASES.append((meta, combos))


@pytest.mark.parametrize("index", list(range(len(CASES))))
def test_boundary(index):
    meta, combinations = CASES[index]
    if meta["qualname"] in SKIP:
        runtime.flush_cases()
        return
    for args in combinations:
        if runtime.violates_pre(meta, args, {}):
            continue
        runtime.run_case(meta, copy.deepcopy(args), {}, "boundary-values")
    runtime.flush_cases()
'''

METAMORPHIC_TEMPLATE = r'''
import copy
import importlib
import sys

import pytest
from hypothesis import given, settings, HealthCheck
from hypothesis import strategies as st

import vc_runtime as runtime

runtime.CURRENT["stage"] = "metamorphic"

ROUNDTRIP_PAIRS = []
for pair in runtime.META.get("roundtrip_pairs", []):
    lookup = {entry["id"]: entry for entry in runtime.META["functions"]}
    if pair["serializer"] in lookup and pair["deserializer"] in lookup:
        ROUNDTRIP_PAIRS.append({"serializer": lookup[pair["serializer"]], "deserializer": lookup[pair["deserializer"]]})


@pytest.mark.parametrize("index", list(range(len(runtime.META["functions"]))))
def test_determinism(index):
    meta = runtime.META["functions"][index]
    if meta["nondeterminism"] or meta["io"] or meta["network"] or meta["concurrency"]:
        return
    args = []
    for _attempt in range(20):
        args = []
        for param, code in zip(meta["params"], meta["strategies"]):
            value = eval(code, {"st": st, "Decimal": __import__("decimal").Decimal}).example()
            args.append(value)
        if not runtime.violates_pre(meta, args, {}):
            break
    if runtime.violates_pre(meta, args, {}):
        return
    runtime.run_determinism(meta, args, {})
    if meta["contracts"].get("idempotent"):
        runtime.run_idempotence(meta, args, {})
    runtime.flush_cases()


@pytest.mark.parametrize("index", list(range(len(ROUNDTRIP_PAIRS))))
def test_roundtrip(index):
    pair = ROUNDTRIP_PAIRS[index]
    serializer = pair["serializer"]
    deserializer = pair["deserializer"]
    values = []
    for param, code in zip(serializer["params"], serializer["strategies"]):
        values.append(eval(code, {"st": st, "Decimal": __import__("decimal").Decimal}).example())
    runtime.bump("roundtrip")
    try:
        encoded = runtime.resolve(serializer)(*values)
        decoded = runtime.resolve(deserializer)(encoded)
    except Exception as error:
        runtime.record(
            {
                "function": serializer["qualname"] + " -> " + deserializer["qualname"],
                "module": serializer["module"],
                "line": serializer["lineno"],
                "oracle": "round-trip",
                "type": "roundtrip_error",
                "severity": "high",
                "title": "round-trip raised",
                "description": f"{type(error).__name__}: {error}",
                "input": {"args": [runtime.jsonable(value) for value in values], "kwargs": {}},
                "input_repr": repr(values)[:2000],
            }
        )
        return
    if values and decoded != values[0]:
        runtime.record(
            {
                "function": serializer["qualname"] + " -> " + deserializer["qualname"],
                "module": serializer["module"],
                "line": serializer["lineno"],
                "oracle": "round-trip",
                "type": "roundtrip_mismatch",
                "severity": "high",
                "title": "serialize/deserialize does not preserve the value",
                "description": f"original {runtime.jsonable(values[0])!r} != decoded {runtime.jsonable(decoded)!r}",
                "input": {"args": [runtime.jsonable(value) for value in values], "kwargs": {}},
                "input_repr": repr(values)[:2000],
            }
        )
    runtime.flush_cases()
'''


def symbol_expression(expression):
    converted = expression.replace("result", "_")
    if "before" in converted or "old" in converted:
        return None
    return converted


def strip_contract_lines(source):
    kept = []
    pattern = re.compile(r"^\s*(pre|post|invariant|raises|idempotent|pure|deterministic|roundtrip)\s*:", re.I)
    for line in source.splitlines():
        if pattern.match(line):
            continue
        kept.append(line)
    return "\n".join(kept) + "\n"


def generate_symbolic(meta):
    modules = {}
    for function in meta["functions"]:
        if not (function["contracts"].get("post") or function["contracts"].get("invariant")):
            continue
        modules.setdefault(function["module"], []).append(function)
    lines = [
        "import sys",
        "import os",
        "import math",
        f"sys.path.insert(0, {meta['harness_dir']!r})",
        f"sys.path.insert(0, {meta['root']!r})",
        "from decimal import Decimal",
        "",
    ]
    copies = {}
    for module_path in modules:
        safe = "vc_target_" + "".join(character if character.isalnum() else "_" for character in module_path)
        source = open(os.path.join(meta["root"], module_path), "r", encoding="utf-8", errors="replace").read()
        copy_path = os.path.join(meta["harness_dir"], safe + ".py")
        with open(copy_path, "w", encoding="utf-8") as handle:
            handle.write(strip_contract_lines(source))
        copies[module_path] = safe
    for module_path, functions in modules.items():
        names = ", ".join(function["name"] for function in functions)
        lines.append(f"from {copies[module_path]} import {names}")
    lines.append("")
    mapping = {}
    for module_path, functions in modules.items():
        for function in functions:
            contracts = [symbol_expression(expression) for expression in function["contracts"].get("post", []) + function["contracts"].get("invariant", [])]
            contracts = [expression for expression in contracts if expression]
            if not contracts:
                continue
            safe = "".join(character if character.isalnum() else "_" for character in function["id"])
            wrapper = f"vc_symbolic__{safe}"
            params = ", ".join(f"{param['name']}: {param['annotation'] or 'int'}" for param in function["params"])
            arguments = ", ".join(param["name"] for param in function["params"])
            return_type = function.get("returns") or "object"
            lines.append(f"def {wrapper}({params}) -> {return_type}:")
            doc_lines = [f"pre: {expression}" for expression in function["contracts"].get("pre", [])]
            doc_lines.extend(f"post: {expression}" for expression in contracts)
            if doc_lines:
                lines.append('    """' + "\n    ".join(doc_lines) + '"""')
            lines.append(f"    return {function['qualname']}({arguments})")
            lines.append("")
            mapping[wrapper] = {"module": module_path, "qualname": function["qualname"], "line": function["lineno"], "contracts": contracts}
    return "\n".join(lines) + "\n", mapping


def main():
    config = json.loads(sys.argv[1])
    result = generate(
        config["analysis_path"],
        config["out_dir"],
        config["root"],
        config["project_root"],
        config.get("options", {}),
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
