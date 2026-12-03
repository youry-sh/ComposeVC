# Machine verification engine (`verify` tool)

One tool in the existing Tools system. No new tab, no separate runner: the agent calls `verify`, the engine executes an isolated pipeline and returns a structured report.

## Layout

| Path | Responsibility |
| --- | --- |
| `electron/tools/verifyCode.cjs` | Tool surface: `run`, `doctor`, `artifacts`, `reproduce`, `purge`; spawns the worker, forwards live progress, condenses the report |
| `electron/verify/worker.cjs` | Orchestrator process. Builds the isolated copy, detects languages, enforces the stage plan and budget, merges findings |
| `electron/verify/core/util.cjs` | Long-path aware file IO, project copying, hashing, size accounting |
| `electron/verify/core/proc.cjs` | Process runner: command log, exit code, timeout, process-tree kill, output cap, memory sampler and guard env |
| `electron/verify/core/exec.cjs` | Records every executed tool (command, version, duration, exit code, raw log, peak memory) |
| `electron/verify/core/sandbox.cjs` | Run directory layout, event log, network/memory preloads, integrity hashes, rotation |
| `electron/verify/core/toolchain.cjs` | Pinned Python/JS toolchains in `userData/verify-toolchains`, hash verification, probes |
| `electron/verify/core/report.cjs` | Report schema, verdict rules, deduplication |
| `electron/verify/adapters/python.cjs` | Python pipeline |
| `electron/verify/adapters/javascript.cjs` | JavaScript/TypeScript pipeline |
| `electron/verify/adapters/unsupported.cjs` | Go/Rust/Java/C#/C/C++/PHP detection with an explicit "no adapter" result |
| `electron/verify/assets/python/*.py` | AST analyzer, harness generator, runtime used by generated tests |
| `electron/verify/assets/js/*.cjs` | TypeScript-API analyzer and fast-check/mocha harness generator |
| `electron/verify/toolchains.json` | Pinned versions, memory limits, minimum stage depths |

## Pipeline

1. `analyze` - AST, signatures, branches, loop depth, raises, call graph, nondeterminism, IO/network, concurrency, money/float arithmetic, regex risk. Python adds Bandit and mypy; JS adds the TypeScript compiler API and `tsc` for TS sources.
2. `prepare` - project dependencies (Python `requirements.txt` / existing `node_modules`) in the isolated copy.
3. `harness` - deterministic generator emits property, boundary, metamorphic and symbolic-check sources from the AST. Orphans: preconditions, postconditions, invariants, `raises`, `idempotent`, `pure`, `deterministic`, `roundtrip` parsed from docstrings/JSDoc; round-trip pairs detected by name suffix.
4. `property` - Hypothesis (`find` with shrinking) / fast-check (`fc.check`) over typed strategies, minimum 200 examples per function.
5. `boundary` - 0, +/-1, MIN/MAX, NaN/Infinity, empty, NUL, Unicode, oversized strings/lists per parameter, up to 64 combinations, preconditions enforced.
6. `metamorphic` - determinism, idempotency, round-trip, financial invariants expressed as contracts.
7. `coverage` - `coverage.py --branch` (statement + branch, missing lines/branches) or c8/V8 (`coverage-final.json`).
8. `fuzz` - Atheris (Python, unavailable on CPython 3.15 here) or Jazzer.js/libFuzzer (20 000 runs recorded).
9. `symbolic` - CrossHair + Z3 over generated postcondition wrappers; every counterexample is printed with its exact arguments. JS: no maintained SMT executor, recorded as unavailable.
10. `mutation` - cosmic-ray (Windows-compatible, capped sample, per-operator minimum) or Stryker. A baseline calibration first excludes functions whose generated oracles already fail on unmutated code; mutants inside excluded functions are not counted.
11. `sanitize` - Python `-X dev`, faulthandler, ResourceWarning-as-error, tracemalloc; ASan/UBSan/Valgrind are recorded as not applicable to the managed runtimes.
12. `concurrency` - static detection plus a threading stress run for Python; JS refuses to claim race detection without worker usage.
13. `performance` - timing at growing sizes, ReDoS timing confirmation, superlinear growth findings.

Every stage writes a raw log, its command, tool version, duration, exit code and peak memory. A stage that cannot run is recorded as `unavailable`/`skipped`/`failed` with a reason and an impact statement; silent skips do not exist.

## Verified toolchain (this build)

Python 3.15: pytest 9.2.0, coverage 7.17.5, Hypothesis 6.170.22, mutmut 3.8.1 (Windows-unsupported), cosmic-ray 8.9.0, crosshair-tool 0.0.114, z3-solver 5.4.1.0, Bandit 1.9.4, mypy 2.4.1.
JavaScript: c8 12.0.0, fast-check 4.11.0, TypeScript 5.9.3, @stryker-mutator/core 10.1.1 + mocha-runner, mocha 10.8.2, @jazzer.js/core 4.0.0.

Versions are pinned in `toolchains.json`; Python wheels are downloaded, hashed and installed with `--require-hashes`, npm packages are installed from the pinned manifest into the engine cache. Nothing is installed globally or into the project.

## Verified acceptance run (this machine, Windows x64, Node 26.13.1)

`tests/verify/acceptance.cjs`, results in `tests/verify/acceptance-results.json`:

| Fixture | Verdict | Findings | Seeded classes found | Mutation | Peak engine process | Integrity |
| --- | --- | --- | --- | --- | --- | --- |
| python-ledger | errors_found | 24 | 9 of 9 (off-by-one, empty input, float money, split-sum, transfer-sum, idempotency, round-trip, symbolic narrow branch, ReDoS) | score 50, 16 killed, 16 survived, 7 functions excluded by failing baseline | 169 MB | unchanged |
| js-payments | errors_found | 15 | 5 of 6 dynamic classes (ReDoS only as static risk: V8 did not show catastrophic timing) | score 0, 0 killed, 14 survived, 29 mutants excluded | 340 MB | unchanged |
| python-clean | no_errors_within_limits | 0 | no false positives | score 100, 18 killed | 82 MB | unchanged |
| python-hostile | errors_found | 2 | unbounded loop found statically; property and boundary stages timed out and were killed at the per-stage ceiling | skipped by budget | 4 MB sampled (launcher stub) | unchanged |
| python-network | errors_found | 5 | both HTTP and raw socket attempts raise `NetworkBlocked` inside the sandbox | not run to completion | 91 MB | unchanged |

`reproduce` was exercised on a symbolic counterexample and on a round-trip finding: the stored command re-executed and reproduced the condition.

## Memory ceiling

Defaults: 450 MB per instrumented process, 256 MB Node heap. Python and Node report their own RSS/peak through the guard, and the parent samples the child tree. Observed peaks above. The Electron host process itself is outside this ceiling.

## Known gaps in this build

- No Go, Rust, Java, C#, C/C++, PHP adapters: those languages are detected and reported as unverified, never as clean.
- JavaScript has no symbolic executor; ReDoS is detected statically and measured dynamically, but V8 did not confirm catastrophic timing on the fixture.
- Atheris is unavailable for CPython 3.15, so Python coverage-guided fuzzing is recorded as unavailable.
- Mutation testing is capped (40 mutants for cosmic-ray, all Stryker mutants but scoring only functions with passing baseline oracles), and functions whose generated oracles already fail are excluded from the score.
- The sandbox is language-level plus process-level: it does not block filesystem reads, does not enforce CPU/process-count limits, and native code can bypass the network policy.
- Python and JavaScript toolchains are downloaded into userData; nothing is bundled yet, and heavy SDK auto-download is not implemented.
- Acceptance ran in the source checkout, not in a packaged `app.asar` build.

## Language matrix

| Language | Static | Oracles | Coverage | Fuzzing | Symbolic | Mutation | Sanitizers | Concurrency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Python | full | full | branch | unavailable (Atheris has no CPython 3.15 wheel) | CrossHair+Z3 | cosmic-ray (sample) | runtime checks only | stress only |
| JavaScript/TypeScript | full | full | V8/c8 | Jazzer.js | unavailable | Stryker | managed runtime | static + stress |
| Go, Rust, Java, C#, C/C++, PHP | detection only | - | - | - | - | - | - | - |

The last row is a deliberate, recorded degradation: those adapters are not implemented in this build, and any report for them says so instead of claiming verification.

## Isolation and limits

- Everything runs in `userData/verify-runs/<runId>/project`; the original tree is hashed before and after the run and the report fails its integrity block if anything changed.
- Network is denied inside Python (`sitecustomize` socket policy) and Node (preload that blocks non-loopback connect/HTTP/DNS; loopback stays open for tool IPC).
- Memory: a Python watchdog (`sitecustomize`) and a Node preload abort a process at `maxMemoryMb` (default 450), the parent samples the direct child working set every 2 s and kills its tree on overflow. Python on POSIX also sets `RLIMIT_AS`.
- Time and output: per-stage wall clock and a 4 MB raw-log cap, process-tree kill on Windows (`taskkill /T /F`) and process-group kill elsewhere.
- These are language-level and process-level controls, not an OS sandbox. Filesystem reads inside the sandbox are not blocked, CPU/process-count limits are not enforced, and native code can bypass the network policy. The report states this level instead of calling the run secure.

## Packaging notes

- `electron/verify/**` is listed in `asarUnpack`; the worker and analyzer assets are resolved through `util.unpackedPath` so they run from `app.asar.unpacked`.
- The engine links its JS toolchain as `project/node_modules` (junction/symlink) inside the isolated copy so Stryker and its mocha runner resolve a compatible mocha.
- The Python and JavaScript toolchains are downloaded at first use into `%APPDATA%/.../verify-toolchains`. A packaged build must not rely on a system Python; bundling an interpreter under `resources/verify-runtime/python` is supported by `toolchain.findPython` but is not produced by this repository yet.
- Heavy SDKs (JDK, LLVM, Rust, Go) are probed only; automatic pinned download is not implemented.

## Tests

`tests/verify/fixtures/` contains seeded-bug projects and a clean project. `tests/verify/acceptance.cjs` runs the engine on them and checks each seeded bug against the method that must find it.
