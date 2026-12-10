## Q1. single-writer lock (`<dataDir>/.musebot-write.lock`)

**(a)** Anchor real? The function `run_command` exists, but **no lock function exists anywhere in Rust** — the doc's `musebot_acquire_write_lock` is fictional.

**(b)** Minimal correct approach: new small module, e.g. `exec/lock.rs` (or `mixdog-store/src/musebot_lock.rs` — the latter is better since dataDir plumbing lives there). Use `std::fs::OpenOptions::new().create_new(true).write(true).open(path)`. `create_new` is atomic on POSIX → true single-writer fail-fast, no retry. On `AlreadyExists`, return a distinct exit code (or `Err`) *before* `validate_explicit_route` and *before* `run::run_exec`. Hold the `File` handle for the duration (drop closes; add `Drop` impl or RAII guard). Optionally write pid for diagnostics.

**(c)** Naive breakage: if lock is taken *inside* `run_exec`, a JS-runtime caller path or a second `run_command` re-entry can deadlock/reuse. If implemented with `open(..).create(true).truncate(true)` (non-`create_new`) it is not a lock at all — two writers both succeed. If placed after `validate_explicit_route`, invalid routes still contend. Also: without a `Drop`/RAII guard, panics leak the lock file.

---

## Q2. menu model override (F3)

**(a)** `opts.provider/model/effort` exist on `run_command` and are re-validated in `run_exec` (line 417). But **`RouteProfile` is not shown in the facts**, and **it is not stated that a "profile lead" reaches `run_exec`** — `run_exec` builds a local `Route { provider, model, effort, fast }`. So: the anchor (`opts.provider/model`) is real; "profile lead reaches run_exec" is **unverified, likely false**.

**(b)** Minimal: use `opts.provider/model/effort` already on `ExecOptions` — they are the override. No new Rust function needed. For "profile lead" logging: grep `RouteProfile` and `lead` in `mixdog-*` to confirm; if `RouteProfile` is parsed in `route.rs` (`validate_explicit_route` neighborhood), log there; do not add a function. Emit the override log right after the existing `validate_explicit_route` call in `run_exec`.

**(c)** Naive breakage: adding a new `resolve_call_route` Rust fn (the doc's name) duplicates `route::validate_explicit_route` and can diverge from JS `route-priority.js` semantics. Also re-validating a second time in a new fn can reject fast-mode routes.

---

## Q3. capability manifest emit

**(a)** No Rust manifest fn — real gap. JS `emitManifestSnapshot` exists in `core/capability-manifest.js`. Rust ↔ JS is only via `mixdog_app_server_daemon::js_runtime`.

**(b)** Two options; **JS-only via existing `js_runtime` is less risky**. Rationale: schema lives in JS; a Rust re-serializer must be kept byte-compatible with schemaVersion 1 forever and will drift. Call `js_runtime` at the 3 seams to invoke `emitManifestSnapshot` and pipe to stdout/JSON. Only add a Rust module if the seam fires *before* the JS runtime is booted — in which case a thin Rust module is justified, but then **it must be the single source and JS must consume it** (one owner). Do not duplicate.

**(c)** Naive breakage: a parallel Rust serializer drifts (field order, `boundary`, `roles`) → consumers see two schema shapes. If the Rust module is invoked when JS runtime is down, manifest is empty but "valid". Duplicating emit at seams without an idempotency guard double-emits on retry.

---

## Q4. where SQLite schema is created

**(a)** Fact 2: `mixdog-store/src/sqlite.rs` (6823 lines) has **ZERO `CREATE TABLE`** — so the doc's assumption ("add MuseBot tables to sqlite.rs") is wrong.

**(b)** Don't guess a filename. Find it:

```
grep -rn "CREATE TABLE" --include=*.rs --include=*.sql .
grep -rn "CREATE TABLE\|migrat" mixdog-store/src/
grep -rn "include_str!\|sqlx::migrate\|refinery\|rusqlite_migration" .
grep -rn "\.sql\"" mixdog-store/
```

Most likely locations: (i) a sibling file in `mixdog-store/src/` (e.g. `schema.rs`, `migrations/`), (ii) embedded `.sql` via `include_str!`, (iii) a migration crate. Confirm before editing. MuseBot DDL should go into that same mechanism, not `sqlite.rs`.

**(c)** Naive breakage: adding `CREATE TABLE` inline in `sqlite.rs` (as doc assumed) → tables never created at runtime because the real bootstrap path runs elsewhere; or duplicate/conflicting schema versions.

---

## Q5. desktop secret channel & settings

**(a)** Fact 3: `secret-requests.ts` has **only `createSecretRequests` with in-memory slots/bindings** — **no `registerSecretChannel`, no `secretFile.store`**. So doc's names are invented.

**(b)** Whether a persistent 0600 secret-store API exists in main: **unknown, must grep.** Suggested greps:

```
grep -rn "0600\|0o600\|chmod\|fs.writeFileSync" apps/desktop/src/main/
grep -rn "secret" apps/desktop/src/main/ | grep -i "store\|file\|disk"
grep -rn "createSecretRequests" apps/desktop/src/
```

If nothing exists, reuse `createSecretRequests`' slot API as the in-memory surface and add a thin 0600 file persistence in the same module — do not invent `registerSecretChannel`.

Settings panel (fact 4): `SettingsSection` is derived from `SETTINGS_ITEMS`; rendering is `CapabilitySettings → CategoryPanel` by category. So `MuseLoginPanel` must be **a `SETTINGS_ITEMS` entry with a category**, and `CategoryPanel` needs a case for it — the doc's "add `MuseLoginPanel` render case" alone is insufficient because there is no per-item render dispatch.

Sidebar (fact 5): no `openMuseBotView`, no inline agents JSX. MuseBot section must hook into `useSidebarAgents`/`useSidebarReferences` or `session-sidebar-render` helpers — a new render helper, not an inline insert.

**(c)** Naive breakage: adding `registerSecretChannel`/`secretFile.store` creates a parallel secret path that `createSecretRequests` bindings won't see → login token invisible to existing slots. Adding `MuseLoginPanel` to the switch without a `SETTINGS_ITEMS` entry → never renders. Inserting sidebar JSX → lost on next `useSidebarAgents` re-render.

---

## Patch-doc assumptions that are WRONG

- Q1: `musebot_acquire_write_lock` — **does not exist**.
- Q2: `resolve_call_route` (Rust) — **does not exist**; "profile lead reaches `run_exec`" — **unverified/likely false**.
- Q3: `guardExecCall` in Rust — **does not exist** (JS-only).
- Q4: MuseBot tables added to `sqlite.rs` — **wrong file; no CREATE TABLE there**.
- Q5: `registerSecretChannel`, `secretFile.store` — **do not exist**; `MuseLoginPanel` render case alone — **insufficient** (no per-item dispatch); `openMuseBotView` / inline sidebar JSX — **do not exist**.