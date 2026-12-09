# 지적 11개

| # | 심각도 | 파일:함수 | 한줄 요약 |
|---|---|---|---|
| 1 | 치명 | token-guard.js:`checkLeadRelabel` | `routes[executingRole]` 존재 여부로 판정 안 함 — 리터럴 `"lead"`가 있으면 어떤 role이든 통과 |
| 2 | 치명 | token-guard.js:`checkProviderConfigBackend` | `executingRole`이 null일 때 `leadRole="lead"`로 폴백 → 자식 세션이 lead 백엔드를 바꿀 수 있음 |
| 3 | 중요 | token-guard.js:`staticCheckExecCall` T6a(1) | `roleRoutes` effort/fast 비교에서 `expected.effort`가 undefined인데 route.effort가 non-null이면 오탐; 반대로 null-vs-undefined 미구분 |
| 4 | 중요 | token-guard.js:`guardExecCall` | T4 usage_log 기록 강제가 `call.usageLog === false`만 검사 → 필드 누락(undefined)은 통과 |
| 5 | 중요 | token-guard.js:`compareUsageLog` | input+output만 합산, cachedTokens·reasoningTokens 누락 시 T6b 비교 왜곡 (미확인 추측: 믹스독 usage_log 필드명) |
| 6 | 중요 | token-guard.js:`leadEffortCap` | `routes[executingRole]`가 있으면 `routes.lead`보다 우선 → executingRole=child인 호출에서 child의 effort를 lead 상한으로 오인 |
| 7 | 경미 | token-guard.js:`checkMenuEffortFast` | `menuSelection.roles[].effort==="max"`만 잡고 `"xhigh"` 등 상한 초과는 통과; 함수 이름과 달리 effort 상한 비교 없음 |
| 8 | 중요 | plugin-preservation.js:파일 전체 | `FORBIDDEN_PLUGIN_PATTERNS`가 core/plugin-preservation.js 자신을 제외 → 다른 core 파일이 문자열 결합/템플릿으로 우회 시 미탐 (미확인 추측 아님, `src.includes`의 구조적 한계) |
| 9 | 중요 | plugin-preservation.js:`assertPluginSystemUntouched` | core/*.js 전체를 인자로 받는다고 주석에 쓰지만 실제로는 호출자가 준 객체만 검사 — 호출자가 core 전체를 안 넘기면 구멍 |
| 10 | 경미 | plugin-preservation.js:`assertPluginAddNotClaimedBeforePc` | `status==="checked-on-pc"`만 검사; `checkedOnPc:true, status:"pc-only-pending"` 같은 불일치 통과 |
| 11 | 경미 | token-guard.js:`checkChildContext` | `files`가 빈 배열(`[]`)이면 `==null`이 아니므로 통과; 자식이 파일 0개 + subTask만 있는 케이스가 실제로 하위작업인지 검증 불가 (설계상 허용이면 문서화 필요) |

---

## 상세

### #1 [치명] `checkLeadRelabel` — 리터럴 `"lead"`만 있으면 어떤 role이든 lead 주장 통과
근거: `core/token-guard.js` `checkLeadRelabel`. 마지막 조건:
```js
if (!(executingRole in routes) && !("lead" in routes)) throw ...
```
`routes = { lead: {...}, reviewer: {...} }`, `executingRole = "reviewer"`, `claimedRole = "reviewer"`, `claimedLead = true` → `"reviewer" in routes` true → **통과**. B1 위반(자식이 자기 자신을 lead로 라벨)을 못 잡는다. `executingRole`이 routes에 없고 리터럴 `"lead"`만 있으면 어떤 claimed role도 통과.
수정안: `if (!(executingRole in routes) && executingRole !== "lead") throw ...` — executingRole 자체가 라우트에 있어야 하고, `claimedLead`는 `executingRole === routes의 lead 키`(즉 `"lead"`)일 때만 참이어야 한다.

### #2 [치명] `checkProviderConfigBackend` — executingRole null 폴백
근거: `leadRole = executingRole ?? "lead"`. 자식 호출(`executingRole=null`)에 `providerConfigByRole = { reviewer: "claude" }` (profile routes.reviewer.provider="openai") → `role==="reviewer"`, `role!==leadRole` → 정상 FAIL. **하지만** `providerConfigByRole = { lead: "claude" }`에 `menuSelection=null`이면, `executingRole=null`이라 `leadRole="lead"` → `role==="lead"` → `profileBackend = routes["lead"]?.provider ?? ...` → profile과 다르면 FAIL이 맞다. 그런데 **`providerConfigByRole = { reviewer: "openai" }`처럼 profile 값과 같으면** executingRole=null인 자식이 백엔드를 "동일 값으로 고정" 통과. B2의 원문은 "lead 외 역할의 백엔드를 **바꾸는** provider-config는 FAIL"이므로 값-동일은 통과가 맞지만, 문제는 `leadRole` 판정이 **executingRole이 null일 때 자식을 lead로 취급**해 `{ lead: "claude" }` + `menuSelection != null`이면 lead 백엔드 변경을 F3로 오인 허용. 자식이 메뉴를 넘기면 F3 우회로 lead 백엔드를 바꿀 수 있다.
수정안: 자식(executingRole=null)에는 menuSelection 기반 F3 허용을 배제; `leadRole`을 `executingRole ?? "lead"` 대신 명시적 `executingRole === "lead"`로 판정하고, 그 외는 모두 non-lead 분기.

### #3 [중요] `staticCheckExecCall` T6a(1) effort/fast 오탐/미탐
근거: 
```js
const expected = resolveRoleRoute(role, profile);
if (route.effort !== undefined && route.effort !== null && route.effort !== expected.effort) throw
```
`expected.effort`가 `undefined`(profile에 effort 미기재)이고 `route.effort = "medium"`이면 **오탐 FAIL**. 반대로 `route.effort = null`(명시적 null) vs `expected.effort = undefined`는 `route.effort !== undefined && ... !== expected.effort`에서 null !== undefined → **오탐**. `fast`도 동일.
수정안: 양쪽을 `?? null`로 정규화 후 비교하거나, "profile에 명시된 필드만 비교"하도록 조건을 `expected.effort !== undefined && route.effort !== expected.effort`로 뒤집기.

### #4 [중요] `guardExecCall` T4 — usage_log 필드 누락 통과
근거: `if (call.usageLog === false) throw`. `call.usageLog`가 `undefined`(호출자가 아예 안 넘김)면 통과 → T4 "모든 MuseBot 작업은 usage_log에 기록" 위반을 놓친다.
수정안: `if (call.usageLog !== true) throw`로 강제하거나, 기본값을 `false`로 두고 명시적 `true`만 통과.

### #5 [중요] `compareUsageLog` — 토큰 합계 누락 필드
근거: `inputTokens + outputTokens`만 합산. 믹스독 usage_log가 `cachedInputTokens`, `reasoningTokens`를 별도로 기록한다면 비교 왜곡 → design-error 오탐 또는 미탐. **미확인 추측**: usage_log 실제 스키마는 이 코드에 없음.
수정안: 알려진 필드(`inputTokens, outputTokens, cachedInputTokens, reasoningTokens`)를 옵션으로 받아 합산; 미지정 필드가 있으면 `not-measured` 대신 `partial`로 표기.

### #6 [중요] `leadEffortCap` — `routes[executingRole]` 우선으로 lead 상한 오판
근거: 
```js
const lead = (executingRole ? routes[executingRole] : null) ?? routes.lead ?? ...
```
`executingRole = "child"`이고 `routes.child.effort = "max"`, `routes.lead.effort = "medium"` → 반환 "max". T2b의 "profile **lead** effort 상한"과 다른 값. 자식이 상한을 넘겨도 통과.
수정안: lead 상한은 항상 `routes.lead ?? profile.leadFallback`에서만 읽고, executingRole은 fallback 판정에만 사용.

### #7 [경미] `checkMenuEffortFast` — effort 상한 비교 부재
근거: `r.effort === "max"`만 잡음. `"xhigh"`도 상한 초과일 수 있는데 통과. 함수 이름·주석이 "lead effort 상한을 넘는 effort"라고 약속하지만 실제 비교는 없음.
수정안: `EFFORT_ORDER[r.effort] > EFFORT_ORDER[leadEffortCap(profile, executingRole)]`로 통일 비교.

### #8 [중요] `assertPluginSystemUntouched` — 문자열 결합 우회
근거: `src.includes(pattern)` — `"register" + "Plugin"`, `"register" + P`(변수), 템플릿 `` `register${"Plugin"}` `` 등은 잡지 못함. 또한 이 검사는 **core/*.js만** 대상으로 주석에 쓰였지만 호출자가 core 밖(예: plugins 디렉터리)을 넘기면 무관. **미확인 추측**: 실제 위반이 스테이징에 존재하는지 여부는 이 코드로 판정 불가.
수정안: AST 파싱(간단히 `\bregister\s*Plugin\b` 정규식이라도) 또는 `Function.prototype.toString` 기반; 최소한 `register\s*Plugin`, `load\s*Plugin` 등 정규식으로 공백 우회 차단. 그리고 검사 대상 파일 목록을 함수가 스스로 `core/*.js` glob으로 열거하도록 하거나, 호출 계약에 "core 전체 소스" 명시 + assert로 강제.

### #9 [중요] `assertPluginSystemUntouched` — 검사 범위를 호출자에 위임
근거: `coreSources` 객체를 호출자가 채운다. 주석은 "검사 대상은 core/*.js 소스 전체"라고 하지만 코드는 강제하지 않음. 호출자가 `{ "token-guard.js": src }`만 넘겨도 통과.
수정안: 함수가 `core/*.js`를 직접 열거(또는 경로 목록 인자 필수화 + assert로 `Object.keys(coreSources).length >= N` 확인)하거나, 파일명 화이트리스트를 강제.

### #10 [경미] `assertPluginAddNotClaimedBeforePc` — 필드 불일치
근거: `record.checkedOnPc !== true && record.status === "checked-on-pc"`만 검사. `checkedOnPc:true, status:"pc-only-pending"` 또는 `checkedOnPc:false, status:"checked-on-pc"`의 반대 조합은 통과. 또한 `record`가 null/undefined면 통과.
수정안: `status`가 `checkedOnPc`와 **양방향 일치**하도록 검사: `(status === "checked-on-pc") === (checkedOnPc === true)`.

### #11 [경미] `checkChildContext` — `files=[]` 통과
근거: `childContext.subTask == null && childContext.files == null` → `files=[]`는 non-null → 통과. 하위 작업만 있고 파일이 0개인 케이스가 실제 "필요 파일만" 조건을 만족하는지 설계 문서에 명시 필요.
수정안: `files`가 배열이고 길이 0일 때 허용할지 정책 결정 후 주석에 명시; 허용이면 현재 코드가 맞고 문서화만, 불허면 `files.length === 0`도 FAIL.

---

## 질문별 직접 답

**Q1 (token-guard 실제 버그)** — 있음. #1, #2, #3, #4, #5, #6. 실행으로 재현 가능한 것은 #1, #3, #4(정적 판정), #6. #2는 menuSelection 조합에 의존.

**Q2 (plugin 자기 제외/구멍)** — 자기 제외(`file === "plugin-preservation.js"`)는 이 파일이 `FORBIDDEN_PLUGIN_PATTERNS` 배열과 함수 본문에 `registerPlugin` 등을 담고 있으므로 **불가피**하고 정당. 그러나 #8의 문자열 결합 우회, #9의 호출자 위임이 실구멍. `PLUGIN_SYSTEM_TOUCHED = false` 상수는 **선언적 표시일 뿐** 어떤 검사도 하지 않음 — 값만 보고 "건드리지 않았다"고 판단하면 안 됨(문서에 명시 권장).

**Q3 (T6b 반환형 vs "게이트 아님")** — 모순은 없음. `measured:false, status:"not-measured", isDesignError:false`는 "PASS"와 구별되지만 **`isDesignError:false`가 PASS로 오해될 여지**가 있음(둘 다 false). 수정안: `isDesignError`를 `null`(not-measured) / `false`(ok) / `true`(error) 3-상태로, 또는 `status`를 유일 판정 키로 쓰도록 문서·소비자 강제.

**Q4 (PC-ONLY 가드 충분성)** — 부족. #10의 필드 불일치, 그리고 **레코드가 아예 없을 때** 통과. 추가로 (a) `pluginId` 필수화(플러그인 추가 동작은 특정 플러그인 대상이므로 null 금지), (b) `beforePatch`/`afterPatch` 두 시점의 관찰을 요구, (c) `assertPluginAddNotClaimedBeforePc`가 **record 부재**도 검사하도록.

**Q5 (그 외)** — #7, #8, #9, #10, #11.

---

## 미확인 추측 (명시)
- #5: 믹스독 usage_log 필드 스키마(cachedInputTokens 등 존재 여부).
- #8: 실제 스테이징에 우회 개입이 존재하는지 여부.
- #9: 호출자가 core 전체를 넘기는지 여부(호출부 미검토).
- 플러그인 로더/레지스트리 실제 경로 — 배경대로 미확인, 코드도 지어내지 않음(양호).