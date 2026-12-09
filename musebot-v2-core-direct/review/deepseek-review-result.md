# MuseBot v2.1 JS 코어 코드 리뷰

아래는 코드 자체와 설계 규칙을 대조한 결함 목록입니다. 각 지적은 코드에 근거하며, 실행 가능한 반례가 있는 경우 함께 기재했습니다.

---

## 1. [치명] `core/storage.js` — `assertNoPostgres` / `assertNoCredentialInConfig`가 스스로를 오탐지함

**함수:** `assertNoPostgres`, `assertNoCredentialInConfig`

**코드 근거:**
```js
export function assertNoPostgres(config) {
  const text = JSON.stringify(config || {}).toLowerCase();
  for (const bad of ["postgres", "pgvector", "pg_vector"]) {
    if (text.includes(bad)) { ... }
  }
}
export function assertNoCredentialInConfig(config) {
  const text = JSON.stringify(config || {}).toLowerCase();
  for (const key of ["api_key", "apiKey", "secret", "token", "password"]) {
    if (text.includes(key.toLowerCase())) { ... }
  }
}
```

**왜 결함인가:** 값 전체를 `toLowerCase()` 후 부분 문자열 매칭하므로, 값이 아니라 **키 이름**이나 일반 문자열만으로도 실패합니다. 예를 들어 `{ provider: "openai", baseUrlPresent: true, auth: "key", notes: "token usage is low" }` 같은 정상 config도 `"token"` 때문에 실패합니다. `assertNoPostgres`도 마찬가지로 `{ source: "postgres-migration-notes" }` 같은 설명문에서 실패합니다. 보안 규칙 8은 "값에 자격 증명이 없어야 한다"는 것이지 "token이라는 단어 자체가 없어야 한다"는 것이 아닙니다. 이 함수를 `createManifest` 출력이나 `resolveCallRoute` 입력에 그대로 돌리면 정상 데이터가 전부 거부됩니다.

**고치는 방법:** 키를 정확히 매칭하거나(예: `Object.keys(config)`에서 `api_key`/`token` 등 정확 일치), 값을 검사할 때는 키 이름이 자격 증명 류일 때만 값 형태를 검사하도록 분리하십시오. 최소한 `text.includes` 대신 `new RegExp(`"${key}"\\s*:`).test(text)`처럼 키 위치를 한정해야 합니다.

**반례:**
```js
assertNoPostgres({ provider: "openai", model: "gpt-4o", note: "postgres migration planned" }) // throw
assertNoCredentialInConfig({ provider: "anthropic", baseUrlPresent: true, notes: "no token here" }) // throw
```

---

## 2. [치명] `core/capability-manifest.js` — `createManifest`가 `boundary.toolMode`를 null로 채우지만 규칙 F2는 "누락 시 FAIL", `validateManifest`는 `toolMode`가 null이어도 통과

**함수:** `createManifest`, `validateManifest`

**코드 근거:**
```js
boundary: {
  toolMode: boundary.toolMode ?? null,
  providerConfigPresent: Boolean(boundary.providerConfigPresent),
},
```
```js
if (!("toolMode" in manifest.boundary)) errors.push("boundary.toolMode missing");
```
그리고 `typeof manifest.boundary.providerConfigPresent !== "boolean"`만 검사하고 `toolMode`의 **타입**은 검사하지 않습니다.

**왜 결함인가:** F2는 "해당 없는 필드는 빈 배열/null, 생략 금지"라고 하므로 `toolMode: null` 자체는 허용됩니다. 그러나 `createManifest`는 `boundary`를 항상 채우기 때문에 "누락 시 FAIL"이 실제로는 발생하지 않습니다. `validateManifest`에 `{ boundary: { providerConfigPresent: false } }`를 넣으면 `toolMode` 키가 없어서 FAIL이 나지만, `createManifest`를 거친 결과물은 항상 통과합니다. 즉 **스키마 검증이 실제로는 "모든 필드 존재"를 강제하지 못합니다** — `createManifest`가 필드를 자동으로 채워 넣기 때문에 "누락"이 구조적으로 발생하지 않습니다. 이는 F2의 "누락 시 검증 FAIL"이 실효성이 없음을 의미합니다.

또한 `boundary`가 `{}`로 전달되면 `toolMode: null`, `providerConfigPresent: false`로 **조용히 채워집니다**. 호출자가 실수로 boundary를 빠뜨려도 검증이 통과합니다.

**고치는 방법:** `createManifest`에서 `boundary`가 명시적으로 전달되지 않으면 오류를 던지거나, 최소한 `toolMode`를 필수 인자로 받아 타입을 검증하십시오. `validateManifest`에 `typeof manifest.boundary.toolMode !== "string" && manifest.boundary.toolMode !== null` 검사를 추가하십시오.

**반례:**
```js
createManifest({ seam: "agents", deviceId: "x" }) // boundary.toolMode === null 로 조용히 채워짐
validateManifest(createManifest({ seam: "agents", deviceId: "x" })) // { valid: true } — 누락인데 통과
```

---

## 3. [중요] `core/capability-manifest.js` — `SHIPPED_AGENT_ROLES`가 하드코딩 주석과 달리 "디렉토리에서 읽어 FAIL"을 구현하지 않음

**코드 근거:**
```js
// The 9 shipped agents — role names MUST come from the src/agents/
// directory names, never hard-coded elsewhere. This list is the v2.1
// snapshot of that directory; the emitter must read the directory at
// emission time and FAIL if it differs.
export const SHIPPED_AGENT_ROLES = [ "advisor", ... ];
```

**왜 결함인가:** 주석은 "emitter must read the directory at emission time and FAIL if it differs"라고 명시하지만, `createManifest`나 어떤 함수도 `src/agents/` 디렉토리를 읽지 않습니다. `SHIPPED_AGENT_ROLES`는 순수 상수이며, `resolveRoleRoute`가 이 상수에 의존합니다. 즉 `src/agents/`에 새 역할이 추가되거나 제거되어도 JS 코어는 조용히 구버전 스냅샷으로 동작합니다. F2 스키마의 `roles` 필드가 실제 에이전트 디렉토리와 어긋날 수 있습니다.

**고치는 방법:** `createManifest`에 `agentsDir` 인자를 받아 `readdirSync`로 실제 디렉토리를 읽고, `SHIPPED_AGENT_ROLES`와 비교하여 불일치 시 `throw` 하십시오. 또는 별도 `assertAgentRolesMatchDirectory(agentsDir)` 함수를 추가하십시오.

**반례:** `src/agents/`에 `planner` 디렉토리가 추가되어도 `createManifest({ roles: SHIPPED_AGENT_ROLES })`는 여전히 통과합니다.

---

## 4. [중요] `core/scheduler.js` — `detectMissedRuns`의 시간 비교가 자정 경계에서 실패

**함수:** `detectMissedRuns`

**코드 근거:**
```js
if (s.time > lastCheckHHMM && s.time <= nowHHMM) {
```

**왜 결함인가:** `HH:MM` 문자열 사전순 비교는 자정을 넘는 구간에서 실패합니다. PC가 23:00에 꺼지고 01:00에 켜졌다면 `lastCheckHHMM = "23:00"`, `nowHHMM = "01:00"`이 됩니다. `s.time = "00:30"`인 스케줄은 `"00:30" > "23:00"`이 거짓이므로 missed로 잡히지 않습니다. 자정 넘김 구간의 missed-run이 전부 누락됩니다.

**고치는 방법:** 시간을 분 단위 정수(예: `h*60+m`)로 변환한 뒤, `lastCheck > now`이면 자정을 넘긴 것으로 판단하여 두 구간을 OR 조건으로 비교하십시오.

**반례:**
```js
detectMissedRuns(
  [{ id: "s", time: "00:30", enabled: true, missedRuns: [] }],
  "23:00", "01:00"
); // [] — 00:30 스케줄이 missed로 잡히지 않음
```

---

## 5. [중요] `core/scheduler.js` — `shouldRun`이 분 단위 중복 실행을 막지 않음

**함수:** `shouldRun`, `dueSchedules`

**코드 근거:**
```js
export function shouldRun(schedule, nowHHMM) {
  if (!schedule.enabled) return false;
  return schedule.time === nowHHMM;
}
```

**왜 결함인가:** `lastRunAt`이 갱신되어도 `shouldRun`은 이를 보지 않습니다. `dueSchedules`가 같은 `nowHHMM`으로 두 번 호출되면(예: 1분 내 폴링 두 번) 같은 스케줄이 두 번 실행됩니다. 스케줄러가 폴링 기반이라면 중복 실행이 발생하며, 이는 "실행 1회"라는 스케줄 의미를 깨뜨립니다.

**고치는 방법:** `shouldRun(schedule, nowHHMM, nowDate)`로 현재 시각(날짜 포함)을 받아, `lastRunAt`이 같은 분에 있으면 `false`를 반환하도록 하십시오.

**반례:**
```js
const s = { id: "a", time: "09:00", enabled: true, lastRunAt: "2026-12-10T09:00:05Z" };
shouldRun(s, "09:00"); // true — 이미 실행됐는데 또 true
```

---

## 6. [중요] `core/needs-you.js` — `decidePr`의 "merged PR close 금지" 가드가 도달 불가능

**함수:** `decidePr`

**코드 근거:**
```js
if (target.status !== "open") throw new Error(`PR item ${itemId} was already decided`);
if (target.status === "merged" && action === "close") {
  throw new Error("a merged PR cannot be closed");
}
```

**왜 결함인가:** `decide`는 `status`를 `"decided"`로만 바꾸며 `"merged"` 상태를 설정하는 경로가 어디에도 없습니다. `target.status === "merged"`인 항목은 오직 외부에서 주입해야 하며, 그 경우 바로 위의 `target.status !== "open"` 검사에서 먼저 `throw` 되어 두 번째 조건은 절대 평가되지 않습니다. 즉 "merged PR close 금지" 가드는 **dead code**입니다.

**고치는 방법:** `decide`에서 PR merge 시 `status: "merged"`로 설정하도록 하고, `decidePr`의 첫 검사를 `status === "open" || status === "merged"`로 완화하거나, "merged 상태도 close 금지" 규칙을 `decide` 쪽에 통합하십시오.

**반례:**
```js
const inbox = { "pr-review-merge": [{ id: "p", status: "merged" }], ... };
decidePr(inbox, "p", "close");
// "PR item p was already decided" 로 throw — 의도한 "merged PR cannot be closed" 메시지가 아님
```

---

## 7. [중요] `core/single-writer-lock.js` — `acquireLock`이 lock 파일을 생성한 뒤 쓰기 실패 시 파일이 남음 (fail-fast 위반)

**함수:** `acquireLock`

**코드 근거:**
```js
fd = openSync(path, "wx", 0o600);
...
writeSync(fd, record);
return { path, fd };
```

**왜 결함인가:** `openSync` 성공 후 `writeSync`가 예외를 던지면(디스크 가득참 등) `fd`가 닫히지 않고 lock 파일이 남습니다. 호출자는 `acquireLock` 예외를 받지만 `releaseLock`을 호출할 `lock` 객체를 받지 못하므로 lock 파일이 **영구 잔류**합니다. F1 규칙은 "stale 자동제거 없음"이므로 이 파일은 수동 제거 전까지 모든 writer를 영구 차단합니다. fail-fast는 "경쟁 시 즉시 실패"이지 "쓰기 실패 시 좀비 락 생성"이 아닙니다.

**고치는 방법:** `writeSync`를 `try/catch`로 감싸 실패 시 `closeSync(fd); unlinkSync(path)` 후 재던지십시오.

**반례:** 디스크를 full로 만든 뒤 `acquireLock` 호출 → `writeSync` 실패 → `.musebot-write.lock` 잔류 → 이후 모든 `acquireLock`이 `LOCK_BUSY_MESSAGE`로 실패.

---

## 8. [중요] `core/single-writer-lock.js` — `withLock`이 `dataDir` 기본값을 존중하지 않음

**함수:** `withLock`

**코드 근거:**
```js
export function withLock(dataDir, fn) {
  const lock = acquireLock(dataDir);
```
`acquireLock(dataDir = defaultDataDir())`이지만, `withLock(undefined, fn)` 호출 시 `acquireLock(undefined)` → 기본값 `defaultDataDir()`이 적용됩니다. 이 자체는 동작하지만, `storage.js`의 `musebotDbPath`가 `defaultDataDir()`를 기본값으로 사용하므로 **lock과 DB 경로가 일치**합니다. 다만 `withLock`의 시그니처가 `dataDir` 필수처럼 보이지만 실제로는 optional입니다. 문서화된 F1 규칙("acquire at the start of any MuseBot write")을 강제하는 래퍼가 `storage.js` 쪽에 없습니다.

**왜 결함인가:** `storage.js`는 `MUSEBOT_SQLITE_DDL`과 경로만 소유하고 실제 쓰기는 Rust 측에 위임한다고 주석에 명시하지만, **JS 코어에서 lock을 잡는 코드가 어디에도 없습니다**. `withLock`은 존재하지만 호출자가 없습니다. F1 "acquire at the start of any MuseBot write"를 JS 코어가 스스로 보장하지 않습니다. Rust 측이 lock을 잡는다는 보장도 코드에 없습니다.

**고치는 방법:** 최소한 `storage.js`에 `withMusebotWrite(fn, dataDir)` 같은 래퍼를 추가하여 `withLock`을 강제하거나, Rust 측 DDL 실행 경로가 `acquireLock`을 호출함을 패치 문서에서 검증하십시오.

**반례:** `musebotDbPath()`로 경로를 얻고 직접 SQLite를 여는 코드가 lock 없이 동시에 두 프로세스에서 실행되면 F1이 깨집니다.

---

## 9. [중요] `core/orchestrator.js` — `enqueueChildSessions`가 "같은 파일 순차 실행"을 동시 실행 슬롯에 그대로 배치

**함수:** `enqueueChildSessions`, `planChildSessions`

**코드 근거:**
```js
const { parallel, sequential } = planChildSessions(subTasks);
const ordered = [...parallel, ...sequential];
return {
  running: ordered.slice(0, cap),
  queued: ordered.slice(cap),
};
```

**왜 결함인가:** `planChildSessions`는 파일 충돌을 `sequential`로 분류하지만, `enqueueChildSessions`는 `parallel`과 `sequential`을 단순히 이어 붙여 `cap`개를 `running`으로 반환합니다. `cap = 4`이고 `parallel`이 2개, `sequential`이 3개라면 `running`에 `parallel` 2개 + `sequential` 2개가 들어갑니다. `sequential` 항목들은 **같은 파일을 공유**하므로 동시에 실행되면 파일 충돌이 발생합니다. "다른 파일은 병렬, 같은 파일은 순차"라는 규칙이 깨집니다.

**고치는 방법:** `sequential` 그룹은 체인으로 묶어 하나씩만 `running`에 넣고, 앞 항목이 끝나야 다음 항목을 시작하도록 스케줄러에 위임하거나, `running`에는 `sequential` 그룹의 첫 항목만 넣고 나머지는 그룹 단위로 `queued`에 넣으십시오.

**반례:**
```js
enqueueChildSessions([
  { id: "a", files: ["x.js"] },
  { id: "b", files: ["y.js"] },
  { id: "c", files: ["x.js"] }, // a와 충돌 → sequential
], 4);
// running = [a, b, c] — a와 c가 동시 실행되어 x.js 충돌
```

---

## 10. [중요] `core/route-priority.js` — `resolveCallRoute`가 `profile.routes.lead`를 "역할 이름"이 아니라 "리터럴 키 'lead'"로만 찾음

**함수:** `resolveCallRoute`, `resolveRoleRoute`

**코드 근거:**
```js
const profileLead = routes.lead ?? profile?.leadFallback ?? null;
```
```js
// The "lead" route must be the executing agent itself; other roles must be
// shipped agent names
```

**왜 결함인가:** 주석은 "lead route must be the executing agent itself"라고 하지만, 코드는 `routes.lead`라는 **리터럴 키**만 봅니다. `RouteProfile`의 `routes`는 역할 이름 키(`advisor`, `worker` 등)를 가지며, 실행 에이전트가 `worker`라면 `routes.worker`가 lead여야 합니다. 그러나 `resolveCallRoute`는 `routes.lead`를 찾으므로, 실행 에이전트가 어떤 역할이든 `routes.lead`가 없으면 `leadFallback`으로 떨어지고, 그것도 없으면 `menuSelection`이 없을 때 `throw` 합니다. 즉 profile에 `routes: { worker: { provider, model } }`만 있으면 정상적인 exec 호출이 실패합니다.

**고치는 방법:** `resolveCallRoute`에 `executingRole` 인자를 추가하여 `routes[executingRole]`을 lead로 해석하고, `routes.lead`/`leadFallback`은 보조로만 사용하십시오.

**반례:**
```js
resolveCallRoute({ profile: { routes: { worker: { provider: "openai", model: "gpt-4o" } } } });
// "no route: neither menu selection nor profile lead is set" — worker 라우트가 무시됨
```

---

## 11. [경미] `core/index.js` — `BASE_COMMIT`/`MUSEBOT_VERSION`이 하드코딩되어 있고 검증되지 않음

**코드 근거:**
```js
export const BASE_COMMIT = "4f516f0e";
export const MUSEBOT_VERSION = "2.1.0";
```

**왜 결함인가:** "v1.5.4 baseline"이라는 주석과 달리 `BASE_COMMIT`이 실제 Mixdog baseline 커밋과 일치하는지 검증하는 코드가 없습니다. `createConfig`나 `isEnabled` 어디에서도 이 상수를 사용하지 않으므로 dead constant입니다. 설치 시 baseline 불일치를 감지할 방법이 없습니다.

**고치는 방법:** `assertBaseline(commit)` 함수를 추가하여 설치 시점에 검증하거나, 최소한 `DEFAULT_CONFIG`에 `baseCommit`을 포함시켜 manifest에 노출하십시오.

---

## 12. [경미] `core/muse-login.js` — `assertLoginClean`이 `manifestSchemaVersion`을 "키 머티리얼"로 오탐하지 않지만, `markMixdogMerged`가 세션에 스키마 버전을 추가하여 `assertLoginClean`의 화이트리스트 밖 필드를 만듦

**코드 근거:**
```js
export function markMixdogMerged(session, manifest) {
  ...
  return { ...session, knowsMixdogMerged: true, manifestSchemaVersion: manifest.schemaVersion };
}
```
`assertLoginClean`은 `["apiKey", "api_key", "token", "secret", "password"]`만 검사합니다.

**왜 결함인가:** `markMixdogMerged` 후 `assertLoginClean`은 통과하지만, 세션에 `manifestSchemaVersion`이라는 숫자 필드가 추가됩니다. 이는 문제는 아니지만, `markMixdogMerged`가 `manifest.capabilities`만 검사하고 `validateManifest`를 호출하지 않습니다. 즉 **불완전한 manifest로도 `knowsMixdogMerged: true`가 설정**됩니다. F2의 "누락 시 검증 FAIL"이 로그인 병합 경로에서 우회됩니다.

**고치는 방법:** `markMixdogMerged`에서 `validateManifest(manifest).valid`를 확인하고 실패 시 `throw` 하십시오.

**반례:**
```js
markMixdogMerged(session, { schemaVersion: 1, capabilities: [] }); // 통과 — emittedAt, seam 등 누락
```

---

## 13. [경미] `core/remote-command.js` — `checkDuplicate`가 "확인"과 "등록"을 동시에 수행하여 의미가 혼란스러움

**함수:** `checkDuplicate`

**코드 근거:**
```js
export function checkDuplicate(registry, commandId) {
  ...
  if (registry.has(commandId)) return true;
  registry.add(commandId);
  return false;
}
```

**왜 결함인가:** 이름은 "check"이지만 실제로는 **등록까지 수행**합니다. 호출자가 "확인만" 원할 때 부작용이 발생합니다. 또한 `createSeenRegistry`가 인메모리 `Set`이므로 프로세스 재시작 시 idempotency가 사라지는데, 주석은 "persistence is the SQLite store's job"이라 위임하지만 `storage.js`에 그런 저장 로직이 없습니다.

**고치는 방법:** `isDuplicate(registry, id)`와 `markSeen(registry, id)`를 분리하거나, 함수명을 `checkAndMarkDuplicate`로 변경하십시오. SQLite 영속화 경로를 `storage.js`에 명시하십시오.

---

## 14. [경미] `core/orchestrator.js` — `advanceAfterMerge`가 `prUrl`만 확인하고 실제 merge 여부를 검증하지 않음

**함수:** `advanceAfterMerge`

**코드 근거:**
```js
export function advanceAfterMerge(bot, { prUrl, nextGoal = null }) {
  if (!prUrl) throw new Error("prUrl is required to advance after a merge");
```

**왜 결함인가:** `prUrl` 문자열만 있으면 `status`가 `"failed"`나 `"stopped"`인 봇도 `active`로 전진합니다. "PR이 merge되어야 전진"이라는 주석과 달리 봇 상태를 확인하지 않습니다.

**고치는 방법:** `bot.status === "active"` (또는 `"reviewing"`) 검사를 추가하고, merge 확인 콜백/플래그를 요구하십시오.

**반례:**
```js
advanceAfterMerge({ status: "failed", goal: "g" }, { prUrl: "https://x" }); // 통과 — failed 봇이 전진
```

---

## 15. [경미] `core/templates.js` — `TEMPLATES`가 6개인데 설계 규칙 7에서 "플러그인" 제외만 언급, 템플릿 개수 검증 없음

**코드 근거:** `export const TEMPLATES = [ ... 6개 ];` 주석은 "Templates (6)".

**왜 결함인가:** `validateTemplateSpec`이 개별 템플릿만 검사하고, `TEMPLATES.length === 6`을 검증하는 테스트/가드가 없습니다. 누군가 템플릿을 추가/삭제해도 조용히 통과합니다. 설계 문서상 6개 고정이라면 가드가 필요합니다.

**고치는 방법:** `assertTemplateCount()` 또는 `TEMPLATES.length !== 6` 시 `throw` 하는 상수 검증을 추가하십시오.

---

## 16. [경미] `core/storage.js` — `assertNoCredentialInConfig`의 `"apiKey"`가 `toLowerCase()` 후 `"apikey"`가 되는데 배열에는 `"apiKey"`로 있어 매칭 자체가 안 됨

**코드 근거:**
```js
for (const key of ["api_key", "apiKey", "secret", "token", "password"]) {
  if (text.includes(key.toLowerCase())) { ... }
}
```

**왜 결함인가:** `"apiKey".toLowerCase()`는 `"apikey"`이고, `JSON.stringify` 결과에서 `apiKey` 키는 `"apiKey"`로 직렬화되므로 `toLowerCase()` 후 `"apikey"`가 됩니다. 실제로는 매칭됩니다. 다만 `api_key`는 `"api_key"`로 매칭되고, `apiKey`는 `"apikey"`로 매칭되는데, `"api_key"` 값이 `"apikey"`로도 매칭되는 것은 아닙니다. 이 부분은 정상 동작하지만, `token`/`secret` 같은 일반 단어가 **키 이름이 아니라 값**에 있어도 매칭되는 문제(지적 1)가 더 큽니다. 중복 지적으로 통합.

---

## 17. [경미] `core/needs-you.js` — `decide`가 `choice`의 타입을 검사하지 않음

**함수:** `decide`

**코드 근거:**
```js
if (choice === undefined || choice === null || choice === "") {
  throw new Error("a choice is required");
}
```

**왜 결함인가:** `choice`가 `{}`, `[]`, `0`, `false` 등이면 통과하여 `status: "decided"`로 기록됩니다. `decidePermission`은 boolean을 강제하지만 `decide`는 임의 값을 허용합니다.

**고치는 방법:** `typeof choice === "string" || typeof choice === "boolean"` 같은 타입 가드를 추가하거나, kind별 허용 choice 집합을 정의하십시오.

**반례:** `decide(inbox, "decisions", "d1", {})` → 통과, `choice: {}` 저장.

---

## 18. [경미] `core/capability-manifest.js` — `validateManifest`가 `roles`/`agents` 배열 원소의 타입을 검증하지 않음

**함수:** `validateManifest`

**코드 근거:**
```js
for (const field of ["capabilities", "providers", "roles", "agents"]) {
  if (!Array.isArray(manifest[field])) errors.push(`${field} must be an array`);
}
```
`roles`와 `agents` 원소에 대한 검사 없음. `providers`만 원소 검사 있음.

**왜 결함인가:** `roles: [null, 42, {}]` 같은 manifest가 `valid: true`로 통과합니다. F2 스키마 고정의 취지에 어긋납니다.

**고치는 방법:** `roles`는 문자열 배열, `agents`는 문자열 또는 `{name}` 객체 배열로 검증을 추가하십시오.

**반례:**
```js
validateManifest({ ...createManifest({ seam: "agents", deviceId: "x" }), roles: [null] });
// { valid: true }
```

---

## 19. [경미] `core/route-priority.js` — `resolveRoleRoute`가 `profile`이 `null`일 때 `routes = {}`로 처리하여 "no route" 대신 `"profile has no route for role"` throw

**코드 근거:**
```js
const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : {};
```
`profile = null`이면 `routes = {}` → `routes[role]`은 `undefined` → `"profile has no route for role: x"` throw.

**왜 결함인가:** 오류 메시지가 실제 원인(`profile` 자체가 null)을 숨깁니다. 디버깅 시 혼란. 경미하지만 F3 규칙 위반은 아님.

**고치는 방법:** `profile == null`이면 별도 메시지(`"profile is required for non-lead roles"`)로 throw.

---

## 20. [경미] `core/scheduler.js` — `createSchedule`의 `time` 정규식이 `"99:99"`를 허용

**코드 근거:**
```js
if (typeof time !== "string" || !/^\d{2}:\d{2}$/.test(time)) {
  throw new Error("time must be HH:MM");
}
```

**왜 결함인가:** `"25:00"`, `"99:99"`가 통과합니다. `shouldRun`은 문자열 일치만 보므로 `"99:99"`가 영원히 매칭될 일은 없지만, `detectMissedRuns`의 사전순 비교에서 이상 동작을 유발할 수 있습니다.

**고치는 방법:** `const [h, m] = time.split(":").map(Number); if (h > 23 || m > 59) throw`.

**반례:** `createSchedule({ time: "99:99", task: "t" })` → 통과.

---

## 21. [경미] `core/muse-login.js` — `createLoginSession`이 `platform`/`deviceName`을 검증하지 않고 `deviceFingerprint`에 위임하지만, `deviceFingerprint`는 `deviceId`/`deviceName`/`platform`의 truthy만 봄

**코드 근거:**
```js
export function createLoginSession({ accountId, deviceId, deviceName, platform }) {
  if (!accountId) throw new Error("accountId is required");
  return { accountId, deviceId, deviceName, platform, fingerprint: deviceFingerprint({ deviceId, deviceName, platform }), ... };
}
```

**왜 결함인가:** `deviceId = ""`이면 `deviceFingerprint`에서 `"deviceId, deviceName and platform are required"` throw. 이는 정상. 다만 `deviceName = " "`(공백)은 truthy라 통과. 경미.

**고치는 방법:** `typeof x === "string" && x.trim().length > 0` 검사.

---

## 22. [경미] `core/remote-command.js` — `routeCommand`가 `deviceId` 일치만 보고 `accountId`를 device 쪽에서 검증하지만, device 객체의 `accountId`가 없으면 `undefined === command.accountId`로 실패

**코드 근거:**
```js
const device = (devices || []).find(
  (d) => d.accountId === command.accountId && d.deviceId === command.deviceId
);
```

**왜 결함인가:** device에 `accountId` 필드가 없으면 항상 mismatch. `createLoginSession`은 `accountId`를 포함하지만, device 등록 경로(코드에 없음)가 `accountId`를 누락하면 라우팅이 전부 실패. 경미하지만 계약 문서화 필요.

**고치는 방법:** device 등록 경로에서 `accountId` 필수 검증.

---

## 23. [경미] `core/index.js` — `MENU_ITEMS_7`의 `"api-input-provider-settings-link"`가 설계 규칙 7의 "API 입력칸 신규 작성 제외"와 어긋날 소지

**코드 근거:**
```js
export const MENU_ITEMS_7 = [
  ...
  "api-input-provider-settings-link",
];
```

**왜 결함인가:** 규칙 7은 "API 입력칸 신규 작성"을 제외합니다. 메뉴 이름이 "api-input-provider-settings-link"이므로, 실제로 API 입력칸을 신규로 작성하는지, 기존 provider settings로 **링크만** 하는지 코드상 불명확합니다. 주석에 "link"라고 되어 있지만, 메뉴 구현(patches/02-menu-7.patch.md)이 범위 밖이므로 JS 코어만으로는 검증 불가. 추측이지만, 메뉴 이름이 규칙과 혼동을 유발합니다.

**고치는 방법:** 메뉴 정의에 `{ id, kind: "link", target: "existing-provider-settings" }` 같은 명시적 메타데이터를 추가하여 "신규 작성 아님"을 코드로 표현하십시오.

---

## 요약

| # | 심각도 | 파일 | 함수 | 핵심 |
|---|--------|------|------|------|
| 1 | 치명 | storage.js | assertNoPostgres / assertNoCredentialInConfig | 정상 config 오탐 |
| 2 | 치명 | capability-manifest.js | createManifest / validateManifest | "누락 시 FAIL" 실효성 없음 |
| 3 | 중요 | capability-manifest.js | SHIPPED_AGENT_ROLES | 디렉토리 검증 미구현 |
| 4 | 중요 | scheduler.js | detectMissedRuns | 자정 경계 실패 |
| 5 | 중요 | scheduler.js | shouldRun | 분 단위 중복 실행 |
| 6 | 중요 | needs-you.js | decidePr | merged close 가드 dead code |
| 7 | 중요 | single-writer-l