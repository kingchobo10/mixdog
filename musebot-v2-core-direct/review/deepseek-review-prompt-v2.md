# DeepSeek 코드 리뷰 요청 — MuseBot v2.2 (추가 요구 반영 루프)

당신은 코드 리뷰어다. 추측하지 말고, 아래 코드를 읽고 실행 가능한 결함만 지적하라.
지적마다 번호, 심각도(치명/중요/경미), 근거(파일명+함수명+구체적 입력 예시), 수정안을 적어라.
실행으로 확인되지 않은 추측은 "미확인 추측"으로 표시하라.

## 배경 (설계 요약, 코드가 아니다)
- MuseBot은 믹스독 코어 위의 지시·편의성 계층이다. 실행은 믹스독 코어가 한다 (R-C1~R-C3).
  코어 로직 재구현 금지. 새 기능 기본값 ON (enabled:true).
- 토큰 절약 규칙 §6: T1 route-profile 필수, T2 메뉴는 lead만, T2b effort 순서
  low<medium<high<xhigh<max, 생략 시 상한 medium, fast는 profile 값만, T3 auto effort ON 유지,
  T4 exec 우회 금지·usage_log 기록, T5/T5b 자식은 하위 작업+필요 파일만,
  T6a 실행 전 정적 검사 4개, T6b 실행 후 usage_log 비교(초과 시 설계 오류, 데이터 없으면
  not-measured), T7 "63% 절약"은 "믹스독 공식 자기 측정, 독립 검증 안 됨"으로만 인용,
  B1 자식 lead 자칭 금지, B2 lead 외 백엔드 변경 금지.
- 플러그인 정정 (주인님, 2026-12-10): 플러그인 추가가 아니라, 믹스독에 원래
  플러그인 추가가 된다. 무결성을 해치지 말란 말이다. MuseBot이 믹스독 원래
  플러그인 추가 기능을 깨지 않게 해라. 플러그인 시스템을 새로 만드는 게 아니라,
  원래 있는 플러그인 추가가 그대로 동작하게 해라. MuseBot은 플러그인이 아니다.
  단, 플러그인 로더 실제 경로는 이 루프에서 확인되지 않았다 — 경로를 지어내지 말 것.
  플러그인 추가 동작 검증은 PC-ONLY 항목이다.
- 유일한 병합 지점은 exec 라우트 해석 시점이다. guardExecCall은 T6a 통과 후에만
  resolveCallRoute를 호출한다. resolveCallRoute는 menuSelection(provider/model만),
  profile, executingRole을 받는다. routes[executingRole]이 lead다.
- 가상실행 테스트 결과 (로컬 Node, 새로 쓴 코드만): PASS 71 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 78.
  새 테스트 TG1~TG9, PL1~PL4가 포함됐다.

## 검토 대상 1 — core/token-guard.js (전문)
```js
// Token-saving guard — MuseBot v2.2 (설계 루프 §6 구현).
//
// v2.1 설계에는 §6 규칙 T1~T7이 확정됐으나 스테이징 코드에는 구현이
// 없었다 (설계 파일 §6-4 솔직 고백). 이 모듈이 그 구현이다.
//
// 원칙 (주인님 지시): 뮤즈봇이 지시를 내려서 작업을 진행하더라도
// 믹스독의 토큰 아끼는 기술이 다 작용해야 한다. 토큰 절약이 깨지면
// 설계 오류로 잡는다. MuseBot은 지시·편의성 계층이지 코어 대체가
// 아니다 (R-C1~R-C3). 따라서 이 가드는 코어 라우팅을 다시 구현하지
// 않고, exec 병합 지점(resolveCallRoute) 실행 전에만 검증한다.
// 실제 토큰 절약(저렴한 모델이 검색·편집·리뷰, 강한 모델이 계획만,
// auto reasoning effort)은 믹스독 코어(RouteProfile, exec)가 한다.
// 이 모듈은 그 기술을 우회하는 MuseBot 호출을 실행 전에 막는다.
//
// 규칙:
//   T1  route-profile 없는 호출은 실행 전 FAIL.
//   T2  메뉴 선택은 lead만 이긴다. lead 외 역할은 절대 안 건드린다.
//       메뉴 선택은 profile lead effort보다 높게 올릴 수 없고,
//       모든 역할에 effort=max를 걸 수 없으며, lead 외 역할의 fast를
//       바꿀 수 없다.
//   T2b effort 순서 고정 low<medium<high<xhigh<max. profile lead가
//       effort를 생략했으면 상한은 medium. fast는 lead 포함 모든
//       역할에서 profile 값만 쓴다. 메뉴 선택은 fast를 바꿀 수 없다.
//   T3  auto reasoning effort는 기본 ON 유지. 끄거나 우회하는
//       플래그를 넘기지 않는다.
//   T4  exec를 우회하는 직접 모델 호출 금지. 모든 MuseBot 작업은 exec
//       병합 지점을 통해서만 하며, usage_log에 기록된다.
//   T5  자식 세션마다 전체 manifest·전체 맥락을 다시 보내지 않는다.
//   T5b "자식 세션이 부모 맥락을 공유한다"는 확인된 믹스독 사실이
//       아니다. 설계 요구사항: 자식은 하위 작업 + 필요한 파일만 받고,
//       전체 부모 맥락은 절대 받지 않는다. 맥락은 exec이 지원하는
//       곳에서는 세션 참조/id로 넘긴다. PC 설치 테스트에서 검증해야
//       한다. 검증 전까지 T5는 "자식마다 전체 맥락 재전송 금지"
//       (명령 형태에서 검사 가능)로만 강제한다.
//   T6a 실행 전 정적 검사 4개: (1) lead 외 역할 provider/model이
//       profile과 다르면 FAIL, (2) route-profile 없으면 FAIL,
//       (3) auto effort 끄거나 우회하면 FAIL,
//       (4) 자식마다 전체 manifest/맥락 재전송하면 FAIL.
//   T6b 실행 후 단언 (측정, 실행 전 게이트 아님): 호출마다
//       usage_log를 믹스독 단독으로 같은 작업(같은 route-profile,
//       MuseBot 없음)을 돌린 것과 비교한다. MuseBot 토큰이 믹스독
//       단독보다 많으면 설계 오류로 기록한다 (조용히 넘기지 않는다).
//   T7  "63% 적은 토큰"을 증명된 것으로 인용 금지. 인용할 때는
//       "믹스독 공식 자기 측정, 독립 검증 안 됨"으로만 쓴다.
//   B1  자식 세션은 자신을 lead로 바꿀 수 없다. 역할 라벨은
//       RouteProfile routes와 대조해 검증한다. lead가 아닌 지점을
//       lead로 표시하면 검증 FAIL.
//   B2  --provider-config는 해석된 백엔드와 대조해 검증한다. lead 외
//       역할의 백엔드를 바꾸는 provider-config는 검증 FAIL. 백엔드를
//       바꿀 수 있는 것은 lead 오버라이드(F3, 해당 호출만)뿐이며,
//       lead 역할에만 적용된다.
//
// "63% 절약" 주장 자체는 이 모듈이 증명하지 않는다. T6b 비교는 PC에서
// usage_log가 있을 때만 가능하다. 비교 데이터가 없으면 T6b는
// "not-measured"를 반환하고, 측정된 것처럼 보고하지 않는다.

import { resolveCallRoute, resolveRoleRoute } from "./route-priority.js";
import { SHIPPED_AGENT_ROLES } from "./capability-manifest.js";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const EFFORT_ORDER = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 };
// T2b: profile lead가 effort를 생략했으면 상한은 medium.
export const DEFAULT_LEAD_EFFORT_CAP = "medium";

export const TOKEN_SAVING_CLAIM = "믹스독 공식 자기 측정, 독립 검증 안 됨";
// T7: 이 문구로만 인용한다. "63% 절약 (증명됨)" 같은 인용은 금지.
export function citeTokenSavingClaim() {
  return TOKEN_SAVING_CLAIM;
}

function effortRank(effort) {
  if (effort === null || effort === undefined) return null;
  if (!(effort in EFFORT_ORDER)) throw new Error(`unknown effort: ${String(effort)}`);
  return EFFORT_ORDER[effort];
}

function routesOf(profile) {
  if (!profile || typeof profile !== "object") throw new Error("T1: route-profile is required (route-profile 없는 호출은 실행 전 FAIL)");
  const routes = profile.routes;
  if (!routes || typeof routes !== "object" || Object.keys(routes).length === 0) {
    throw new Error("T1: route-profile is required (routes가 비어 있음)");
  }
  return routes;
}

export function validateRouteProfile(profile) {
  const routes = routesOf(profile);
  for (const [role, route] of Object.entries(routes)) {
    if (!route || typeof route !== "object") throw new Error(`T1: profile route for ${role} must be an object`);
    if (!route.provider || !route.model) throw new Error(`T1: profile route for ${role} needs provider and model`);
    if (route.effort !== undefined && route.effort !== null && !(route.effort in EFFORT_ORDER)) {
      throw new Error(`T2b: unknown effort for ${role}: ${String(route.effort)}`);
    }
  }
  return true;
}

// T2b: lead effort 상한. profile lead effort가 있으면 그 값, 없으면 medium.
export function leadEffortCap(profile, executingRole) {
  const routes = routesOf(profile);
  const lead = (executingRole ? routes[executingRole] : null) ?? routes.lead ?? profile.leadFallback ?? null;
  if (!lead) return DEFAULT_LEAD_EFFORT_CAP;
  if (lead.effort === null || lead.effort === undefined) return DEFAULT_LEAD_EFFORT_CAP;
  return lead.effort;
}

// T2/T2b: 메뉴 선택이 effort/fast를 올리거나 바꾸는지 검사.
// menuSelection은 provider/model만 가져야 한다. effort/fast 필드가
// 있으면 FAIL — 메뉴는 effort/fast를 바꿀 수 없다.
export function checkMenuEffortFast(menuSelection, profile, executingRole) {
  if (menuSelection == null) return true;
  if (menuSelection.effort !== undefined && menuSelection.effort !== null) {
    throw new Error("T2/T2b: menu selection must not set effort (메뉴는 effort를 바꿀 수 없음)");
  }
  if (menuSelection.fast !== undefined && menuSelection.fast !== null) {
    throw new Error("T2b: menu selection must not set fast (fast는 profile 값만 쓴다)");
  }
  // effort=max를 모든 역할에 거는 호출 형태: menuSelection.roles에
  // effort=max가 있으면 FAIL.
  if (Array.isArray(menuSelection.roles)) {
    for (const r of menuSelection.roles) {
      if (r && r.effort === "max") throw new Error("T2: cannot set effort=max for all roles");
    }
  }
  // 메뉴 선택이 lead effort 상한을 넘는 effort를 요구하는 경우.
  // menuSelection에 effort가 없으면 이 검사는 통과한다 (상한은
  // profile lead effort 그대로 유지된다).
  return true;
}

// T3: auto reasoning effort는 기본 ON. 끄거나 우회하는 플래그 금지.
export function checkAutoEffort({ autoEffortEnabled = true, flags = [] } = {}) {
  if (autoEffortEnabled !== true) {
    throw new Error("T3: auto reasoning effort must stay ON (끄는 호출은 FAIL)");
  }
  const banned = ["--no-auto-effort", "--disable-auto-effort", "autoEffort=false", "auto_effort=false", "disableAutoEffort"];
  for (const f of flags || []) {
    if (banned.includes(String(f))) throw new Error(`T3: auto effort bypass flag forbidden: ${String(f)}`);
  }
  return true;
}

// T5/T5b: 자식 맥락 검사. 자식은 하위 작업 + 필요한 파일만 받는다.
// 전체 부모 맥락(fullParentContext)이나 전체 manifest 재전송
// (manifestResent)이 있으면 FAIL.
export function checkChildContext(childContext) {
  if (childContext == null) return true;
  if (childContext.fullParentContext === true) {
    throw new Error("T5/T5b: child must not receive the full parent context (전체 부모 맥락 재전송 금지)");
  }
  if (childContext.manifestResent === true) {
    throw new Error("T5: child must not receive a full manifest resend (자식마다 전체 manifest 재전송 금지)");
  }
  if (childContext.parentContext === true) {
    throw new Error("T5b: child must receive only its sub-task + needed files, not the parent context");
  }
  // 자식이 받는 것은 sub-task + 필요한 파일뿐이어야 한다.
  if (childContext.subTask == null && childContext.files == null) {
    throw new Error("T5b: child context must carry a sub-task + needed files");
  }
  return true;
}

// 자식용 맥락을 만드는 유일한 형태: 하위 작업 + 필요한 파일만.
// 전체 부모 맥락은 포함하지 않는다.
export function childContextFor(subTask) {
  if (!subTask || typeof subTask !== "object") throw new Error("T5b: sub-task is required for a child context");
  if (!subTask.id && !subTask.title) throw new Error("T5b: sub-task needs an id or title");
  return {
    subTask: { id: subTask.id ?? null, title: subTask.title ?? null },
    files: [...(subTask.files || [])],
    fullParentContext: false,
    manifestResent: false,
    sessionRef: subTask.sessionRef ?? null, // exec이 지원하면 세션 참조/id로만 넘긴다
  };
}

// B1: 자식 세션은 자신을 lead로 바꿀 수 없다. 역할 라벨은
// RouteProfile routes와 대조해 검증한다.
export function checkLeadRelabel({ claimedRole, claimedLead = false, executingRole, profile } = {}) {
  const routes = routesOf(profile);
  if (claimedRole != null && !SHIPPED_AGENT_ROLES.includes(claimedRole)) {
    throw new Error(`B1: unknown role: ${String(claimedRole)}`);
  }
  if (claimedLead === true) {
    // lead라고 주장하는 지점은 실행 에이전트 자신의 역할이어야 하고,
    // profile routes에 그 역할이 있어야 한다.
    if (executingRole == null) throw new Error("B1: lead claim needs an executing role");
    if (claimedRole !== executingRole) {
      throw new Error("B1: a child session cannot relabel itself as lead (lead가 아닌 지점을 lead로 표시하면 FAIL)");
    }
    if (!(executingRole in routes) && !("lead" in routes)) {
      throw new Error("B1: lead claim has no matching route in the profile");
    }
  }
  return true;
}

// B2: --provider-config는 해석된 백엔드와 대조해 검증한다.
// lead 외 역할의 백엔드를 바꾸는 provider-config는 FAIL.
// 백엔드를 바꿀 수 있는 것은 lead 오버라이드(F3, 해당 호출만)뿐.
export function checkProviderConfigBackend({ providerConfigByRole = {}, profile, executingRole, menuSelection = null } = {}) {
  const routes = routesOf(profile);
  const leadRole = executingRole ?? "lead";
  for (const [role, backend] of Object.entries(providerConfigByRole)) {
    if (role === leadRole || role === "lead") {
      // lead 백엔드 변경은 F3 메뉴 오버라이드(해당 호출만)로만 허용.
      // 메뉴 선택이 없으면 lead 백엔드도 profile 값과 달라지면 FAIL.
      const profileBackend = routes[role]?.provider ?? routes.lead?.provider ?? profile?.leadFallback?.provider ?? null;
      if (menuSelection == null && profileBackend != null && backend !== profileBackend) {
        throw new Error(`B2: lead backend change needs a menu override for this call (role ${role})`);
      }
      continue;
    }
    const profileBackend = routes[role]?.provider ?? null;
    if (profileBackend != null && backend !== profileBackend) {
      throw new Error(`B2: provider-config must not change the backend of a non-lead role: ${role}`);
    }
    if (profileBackend == null) {
      throw new Error(`B2: provider-config for unknown non-lead role: ${role}`);
    }
  }
  return true;
}

// T6a: 실행 전 정적 검사 4개 — 한 번에 전부 검사하고, 첫 위반에서 FAIL.
export function staticCheckExecCall(call = {}) {
  const {
    profile,
    menuSelection = null,
    executingRole = null,
    autoEffortEnabled = true,
    autoEffortFlags = [],
    childContext = null,
    providerConfigByRole = {},
    claimedRole = null,
    claimedLead = false,
  } = call;
  // (2) route-profile 없으면 FAIL — 가장 먼저.
  validateRouteProfile(profile);
  // (1) lead 외 역할 provider/model이 profile과 다르면 FAIL.
  // call.roleRoutes에 명시된 역할별 라우트가 profile과 다르면 FAIL.
  if (call.roleRoutes && typeof call.roleRoutes === "object") {
    for (const [role, route] of Object.entries(call.roleRoutes)) {
      if (role === executingRole || role === "lead") continue;
      const expected = resolveRoleRoute(role, profile);
      if (route.provider !== expected.provider || route.model !== expected.model) {
        throw new Error(`T6a(1): non-lead role ${role} provider/model differs from the profile`);
      }
      if (route.effort !== undefined && route.effort !== null && route.effort !== expected.effort) {
        throw new Error(`T6a(1): non-lead role ${role} effort differs from the profile`);
      }
      if (route.fast !== undefined && route.fast !== null && route.fast !== expected.fast) {
        throw new Error(`T6a(1): non-lead role ${role} fast differs from the profile`);
      }
    }
  }
  // (3) auto effort 끄거나 우회하면 FAIL.
  checkAutoEffort({ autoEffortEnabled, flags: autoEffortFlags });
  // (4) 자식마다 전체 manifest/맥락 재전송하면 FAIL.
  checkChildContext(childContext);
  // T2/T2b, B1, B2.
  checkMenuEffortFast(menuSelection, profile, executingRole);
  checkLeadRelabel({ claimedRole, claimedLead, executingRole, profile });
  checkProviderConfigBackend({ providerConfigByRole, profile, executingRole, menuSelection });
  return true;
}

// T4 + T6a를 거친 exec 호출: 정적 검사를 통과한 뒤에만
// resolveCallRoute(유일한 병합 지점)를 호출한다.
// 직접 모델 호출(우회)은 이 함수를 거치지 않으므로, 이 함수를 거치지
// 않은 호출은 T4 위반으로 취급한다 — 호출자는 반드시 이 함수를 쓴다.
export function guardExecCall(call = {}) {
  staticCheckExecCall(call);
  const { menuSelection = null, profile, executingRole = null } = call;
  const resolved = resolveCallRoute({ menuSelection, profile, executingRole });
  // T4: usage_log 기록 의무 — 호출 기록에 usage_log가 없으면 FAIL.
  // 실제 usage_log 값은 exec이 채운다. 여기서는 기록 형태만 강제한다:
  // call.usageLog가 명시적으로 false이면 FAIL.
  if (call.usageLog === false) {
    throw new Error("T4: exec calls must be recorded in usage_log (usage_log 기록 없는 호출은 FAIL)");
  }
  return {
    ...resolved,
    tokenGuard: "T6a-pass",
    leadEffortCap: leadEffortCap(profile, executingRole),
  };
}

// T6b: 실행 후 단언 (측정, 실행 전 게이트 아님).
// usage_log를 믹스독 단독으로 같은 작업(같은 route-profile, MuseBot
// 없음)을 돌린 것과 비교한다. MuseBot 토큰이 믹스독 단독보다 많으면
// 설계 오류로 기록한다 (조용히 넘기지 않는다).
// 비교 데이터가 없으면 "not-measured"를 반환하고, 측정된 것처럼
// 보고하지 않는다.
export function compareUsageLog({ musebotUsage = null, mixdogAloneUsage = null } = {}) {
  if (musebotUsage == null || mixdogAloneUsage == null) {
    return { measured: false, status: "not-measured", isDesignError: false, excessTokens: null, note: "T6b needs both usage_log records; without them it reports not-measured, never a pass" };
  }
  const musebotTotal = (musebotUsage.inputTokens ?? 0) + (musebotUsage.outputTokens ?? 0);
  const aloneTotal = (mixdogAloneUsage.inputTokens ?? 0) + (mixdogAloneUsage.outputTokens ?? 0);
  if (typeof musebotTotal !== "number" || typeof aloneTotal !== "number" || Number.isNaN(musebotTotal) || Number.isNaN(aloneTotal)) {
    throw new Error("T6b: usage_log totals must be numbers");
  }
  const excess = musebotTotal - aloneTotal;
  if (excess > 0) {
    return {
      measured: true,
      status: "design-error",
      isDesignError: true,
      excessTokens: excess,
      musebotTotal,
      mixdogAloneTotal: aloneTotal,
      note: "T6b: MuseBot tokens exceed Mixdog-alone tokens — record as a design error, do not pass silently",
    };
  }
  return {
    measured: true,
    status: "ok",
    isDesignError: false,
    excessTokens: excess,
    musebotTotal,
    mixdogAloneTotal: aloneTotal,
    note: "T6b: MuseBot tokens did not exceed Mixdog-alone tokens for this call",
  };
}

```

## 검토 대상 2 — core/plugin-preservation.js (전문)
```js
// Plugin preservation — MuseBot v2.2 (주인님 추가 요구 + 정정 2026-12-10).
//
// 추가 요구: "기본 기능인 플러그인 추가도 당연히 돼야 한다."
// 정정: 플러그인 추가가 아니라, 믹스독에 원래 플러그인 추가가 된다.
// 무결성을 해치지 말란 말이다. MuseBot이 믹스독 원래 플러그인 추가
// 기능을 깨지 않게 해라. 플러그인 시스템을 새로 만드는 게 아니라,
// 원래 있는 플러그인 추가가 그대로 동작하게 해라.
// 즉: (a) MuseBot은 플러그인이 아니다. 코어에 직접 붙는다 (v2.1).
// (b) 믹스독 원래 플러그인 추가 기능은 MuseBot 설치 전과 후가
// 똑같이 동작해야 한다. MuseBot은 그 기능의 로더·레지스트리·설정을
// 건드리지 않는다. (c) 플러그인 시스템을 새로 만들지 않는다.
//
// 솔직한 범위: v2.1 설계 루프 §1 포크 소스 매핑(A)에는 플러그인
// 로더/레지스트리 경로가 없었다. grep 결과, 스테이징·설계 파일에
// "plugin"이라는 영문 식별자 자체가 없었다. 즉 플러그인 시스템의
// 실제 경로(로더 파일, 레지스트리, 설정 키)는 이 루프에서 확인되지
// 않았다. 경로를 지어내지 않는다. 따라서 이 모듈은 다음 두 가지를
// 강제한다:
//   (1) MuseBot 코드는 플러그인 시스템을 건드리지 않는다 —
//       플러그인으로 등록하지 않고, 로더를 가로채지 않으며,
//       레지스트리를 읽거나 쓰지 않고, 플러그인 파일을 수정하지
//       않는다. 위반 패턴이 스테이징 코드에 있으면 FAIL.
//   (2) 플러그인 추가 동작 검증은 PC-ONLY 항목이다. PC에서 패치
//       적용 후, 기존 플러그인 1개를 추가·삭제해보고 동작이
//       설치 전과 같은지 확인해야 한다. 이 가상실행에서는
//       "PC에서 확인해야 한다"는 기록 형태만 검증한다.
// 패치 07은 플러그인 시스템을 건드리지 않는 것(do-not-touch)으로
// 명시한다. 실제 로더 경로는 PC 적용 시 확인해 패치 07에 적는다.

export const MUSEBOT_IS_PLUGIN = false;
// MuseBot은 플러그인이 아니다. 플러그인으로 등록하는 코드는 없다.
export const PLUGIN_SYSTEM_TOUCHED = false;

// MuseBot 코드에 있으면 안 되는 플러그인 시스템 개입 패턴.
// 단순히 "plugin"이라는 단어가 나오는 것은 위반이 아니다 —
// 플러그인 보존을 설명하는 주석/문서에는 그 단어가 나올 수밖에
// 없기 때문이다. 위반은 로더·레지스트리 개입 동작이다.
export const FORBIDDEN_PLUGIN_PATTERNS = [
  "registerPlugin",
  "loadPlugin",
  "unloadPlugin",
  "pluginRegistry",
  "pluginLoader",
  "installPlugin",
  "removePlugin",
  "interceptPlugin",
  "overridePlugin",
];

// 스테이징 core 소스 텍스트를 검사한다. 금지 패턴이 하나라도 있으면
// FAIL을 던진다. 검사 대상은 core/*.js 소스 전체다.
// 이 검사는 "MuseBot이 플러그인 시스템을 건드리지 않는다"는 것을
// 코드 형태로 증명하는 것이지, 플러그인 시스템 자체가 동작한다는
// 증명은 아니다. 후자는 PC-ONLY다.
export function assertPluginSystemUntouched(coreSources) {
  if (!coreSources || typeof coreSources !== "object") {
    throw new Error("PL: core sources are required for the plugin-preservation check");
  }
  const hits = [];
  for (const [file, src] of Object.entries(coreSources)) {
    // 이 파일 자체는 금지 패턴 목록을 들고 있으므로 검사에서 뺀다.
    // 목록을 들고 있는 것과 실제로 로더를 호출하는 것은 다르다.
    if (file === "plugin-preservation.js") continue;
    for (const pattern of FORBIDDEN_PLUGIN_PATTERNS) {
      if (typeof src === "string" && src.includes(pattern)) {
        hits.push(`${file}: ${pattern}`);
      }
    }
  }
  if (hits.length > 0) {
    throw new Error(`PL: MuseBot code touches the plugin system: ${hits.join("; ")}`);
  }
  return true;
}

// 플러그인 추가 동작 검증 기록 — PC-ONLY.
// 가상실행에서는 기록 형태만 검증한다. 실제 플러그인 추가·삭제는
// PC에서 패치 적용 후 확인해야 하며, 그 전까지 "동작한다"고
// 보고하지 않는다.
export function pluginAddVerificationRecord({ pluginId = null, checkedOnPc = false } = {}) {
  return {
    kind: "plugin.add-verification",
    pluginId,
    checkedOnPc,
    status: checkedOnPc ? "checked-on-pc" : "pc-only-pending",
    note: checkedOnPc
      ? "plugin add/remove verified on the PC after patching"
      : "plugin loader/registry paths were not mapped in the v2.1 fork read; verify plugin add/remove on the PC after patching, do not report it as working before then",
  };
}

export function assertPluginAddNotClaimedBeforePc(record) {
  if (record && record.checkedOnPc !== true && record.status === "checked-on-pc") {
    throw new Error("PL: plugin add must not be reported as verified before a PC check");
  }
  return true;
}

```

## 질문
1. token-guard.js에 실행으로 확인 가능한 실제 버그가 있는가? (예: leadEffortCap이
   routes.lead 리터럴과 executingRole을 잘못 섞는 경우, checkProviderConfigBackend의
   lead 판정이 executingRole이 null일 때 틀리는 경우, staticCheckExecCall이
   roleRoutes의 effort/fast를 resolveRoleRoute와 비교할 때 null 처리로 오탐/미탐하는
   경우, guardExecCall이 usageLog===false만 검사해서 usageLog 누락을 놓치는 경우,
   compareUsageLog의 토큰 합계가 input+output만으로 충분한지)
2. plugin-preservation.js의 자기 제외(file === "plugin-preservation.js")가 검사를
   무력화하는가? 금지 패턴 검사가 실제 개입을 놓치는 구멍이 있는가?
   (예: 동적 문자열로 패턴을 우회하는 경우, 이 모듈 외의 파일이 플러그인 시스템을
   건드리는 것을 이 검사가 잡지 못하는 경우)
3. T6b가 "측정, 실행 전 게이트 아님"이라는 설계와 compareUsageLog의 반환 형태가
   모순되지 않는가? not-measured를 PASS처럼 오해할 여지가 있는가?
4. 플러그인 경로 미확인 상태에서 "원래 플러그인 추가가 동작한다"고 보고하지 않는
   가드(assertPluginAddNotClaimedBeforePc)가 충분한가? 부족하면 무엇이 더 필요한가?
5. 그 외 치명/중요 결함을 전부 적어라. 각 지적에 수정안을 붙여라.

출력 형식: 먼저 "지적 N개" 목록, 그 다음 각 지적 상세. 추측은 "미확인 추측"으로 표시.
답은 8000토큰 안에 끝내라. 요약표가 잘리면 안 되니, 지적 목록을 먼저 쓰고 상세를 간결하게 써라.
