# Risk register — residuals (2026-12-14)

- Base: `e205c37` (0.14.1 + W8c); branch `fix/residuals-2026-12-14`.
- Decision owner: root (per `needs_decision` from fix-runner); owner may revisit.

## Accepted

- **Pending `fs.realpath` after timeout (M15).** The guard's 250ms bound denies fail-closed and never allows the write; the underlying `fs.realpath` request may remain pending on a dead filesystem. A worker/terminate rewrite cannot reliably cancel unterminated OS/thread-pool FS calls and adds hot-path/runtime risk; not implemented. Documented in `README.md`/`README.ru.md` and `docs/{en,ru}/reference.md`. Accepted; revisit if the host exposes cancellation.

## Fixed

- **Hardlink root artifact:** existing regular target with `nlink > 1` in artifact/root-artifact writes → deny; new files/dirs/`nlink=1` unchanged; Windows NTFS test + skip probe.
- **RU/EN process-ready divergence:** RU/EN semantics synchronized (convergence escalation, point 4 `not_consolidated`); prompt caps/sum 6670; translation test; locale-check 17/17.
- **Temperature/seed eval contract:** `--temperature`/`--seed` → sandbox `agents.<role>.request.body` overlay + provenance/options; live eval `csv-split-line`/empiric + `--temperature 0 --seed 42` valid, recall 1, cost $0.0164, provenance 0/42. Provider-side effect is best-effort/not independently measured (not_verified).
- **npm README:** patch release 0.14.2 carries the D1/W9b README into the tarball.

## Deferred

- **Real-world PR benchmark** (10–20 real fix-commits with test-oracle): owner requested later.
- Provider-side temperature/seed effect measurement; live A/B; external `.d.ts` consumers.

## Evidence

- `bun test ./test/` → 1026 tests / 33 files, 1024 pass, 2 skip, 0 fail.
- `bun tools/kit-verify.ts` → 6/6; `locale-check` → 17/17.
- Live eval: `eval/results/20261214-175220-residual-temp-live/run.json`.
