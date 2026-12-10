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

// T2b: lead effort 상한.
// "profile lead"는 명시적 routes.lead가 있으면 그 값이다. 명시적
// lead가 없을 때만 routes[executingRole](해당 호출의 실행 역할
// 라우트, F3) → leadFallback 순으로 본다. 명시적 lead가 있는데도
// executingRole 라우트를 먼저 보면, 자식 역할의 effort가 lead 상한으로
// 오인된다 (DeepSeek v2 리뷰 #6, 실행 확인). lead effort를 생략했으면
// 상한은 medium.
// B-14 fix: the returned cap is validated against EFFORT_ORDER.
// An unknown effort string used to be returned as-is, so the `>`
// comparisons in checkMenuEffortFast silently passed
// (x > undefined is false) for standalone callers that bypass the
// validation validateRouteProfile provides in the staticCheckExecCall path.
export function leadEffortCap(profile, executingRole) {
  const routes = routesOf(profile);
  let cap;
  if (routes.lead && routes.lead.effort !== null && routes.lead.effort !== undefined) cap = routes.lead.effort;
  else if (routes.lead) cap = DEFAULT_LEAD_EFFORT_CAP;
  else {
    const execLead = executingRole ? routes[executingRole] : null;
    if (execLead) {
      if (execLead.effort !== null && execLead.effort !== undefined) cap = execLead.effort;
      else cap = DEFAULT_LEAD_EFFORT_CAP;
    } else if (profile.leadFallback) {
      if (profile.leadFallback.effort !== null && profile.leadFallback.effort !== undefined) cap = profile.leadFallback.effort;
      else cap = DEFAULT_LEAD_EFFORT_CAP;
    } else {
      cap = DEFAULT_LEAD_EFFORT_CAP;
    }
  }
  if (typeof cap !== "string" || !Object.prototype.hasOwnProperty.call(EFFORT_ORDER, cap)) {
    throw new Error(`T2b: unknown effort: ${String(cap)}`);
  }
  return cap;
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
  // effort가 있으면 lead 상한과 비교한다. "max"만 잡는 것은 부족하다
  // (DeepSeek v2 리뷰 #7): "xhigh"도 상한을 넘으면 FAIL이다.
  if (Array.isArray(menuSelection.roles)) {
    const cap = leadEffortCap(profile, executingRole);
    for (const r of menuSelection.roles) {
      if (r && r.effort !== undefined && r.effort !== null) {
        if (!(r.effort in EFFORT_ORDER)) throw new Error(`T2b: unknown effort: ${String(r.effort)}`);
        if (EFFORT_ORDER[r.effort] > EFFORT_ORDER[cap]) {
          throw new Error(`T2/T2b: role effort ${String(r.effort)} exceeds the lead effort cap ${cap}`);
        }
      }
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
  // files=[]는 허용이다 (DeepSeek v2 리뷰 #11 — 정책 결정): 파일이
  // 필요 없는 하위 작업(계획, 검토, 결정)도 있다. 파일 0개 자체가
  // 위반은 아니며, subTask 존재가 하위 작업의 증거다.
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
// "lead"의 엄밀한 의미 (DeepSeek v2 리뷰 #1 반영): 여기서 lead는
// 지정된 lead 역할(리터럴 "lead" 키)이다. routes[executingRole]은
// 그 호출의 실행 역할 라우트(F3)일 뿐, lead 권한이 아니다. 실행
// 역할이 worker/reviewer여도 그 호출의 라우트는 routes[worker]에서
// 오지만, 그게 lead 권한을 뜻하지는 않는다. lead를 주장할 수 있는
// 것은 executingRole이 리터럴 "lead"인 지정 lead 세션뿐이다.
// worker/reviewer 등 다른 역할이 lead를 주장하면 FAIL이다.
// (이전 코드는 executingRole이 routes에 있기만 하면 통과시켜서,
//  reviewer가 자신을 lead로 라벨하는 것을 못 잡았다 — 실행 확인됨.)
export function checkLeadRelabel({ claimedRole, claimedLead = false, executingRole, profile } = {}) {
  const routes = routesOf(profile);
  if (claimedRole != null && claimedRole !== "lead" && !SHIPPED_AGENT_ROLES.includes(claimedRole)) {
    throw new Error(`B1: unknown role: ${String(claimedRole)}`);
  }
  if (claimedLead === true) {
    if (executingRole !== "lead") {
      throw new Error("B1: only the designated lead session (executingRole 'lead') may claim lead — a child/worker/reviewer session cannot relabel itself as lead");
    }
    if (!("lead" in routes) && !profile.leadFallback) {
      throw new Error("B1: lead claim has no matching route in the profile");
    }
  }
  return true;
}

// B2: --provider-config는 해석된 백엔드와 대조해 검증한다.
// lead 외 역할의 백엔드를 바꾸는 provider-config는 FAIL.
// 백엔드를 바꿀 수 있는 것은 lead 오버라이드(F3, 해당 호출만)뿐이며,
// lead 역할에만 적용된다.
// executingRole이 null이면 lead가 누구인지 알 수 없으므로, F3 허용은
// 없다 (DeepSeek v2 리뷰 #2, 실행 확인): 백엔드가 profile 값과
// 다르면 전부 FAIL이고, 값-동일(바꾸지 않음)만 통과한다.
export function checkProviderConfigBackend({ providerConfigByRole = {}, profile, executingRole, menuSelection = null } = {}) {
  const routes = routesOf(profile);
  for (const [role, backend] of Object.entries(providerConfigByRole)) {
    const profileProvider = routes[role]?.provider ?? (role === "lead" ? (profile?.leadFallback?.provider ?? null) : null);
    if (profileProvider == null) {
      throw new Error(`B2: provider-config for unknown role: ${role}`);
    }
    // backend 정규화: 문자열이면 provider, 객체면 provider/model.
    const backendProvider = typeof backend === "string" ? backend : backend?.provider;
    const backendModel = typeof backend === "object" && backend !== null ? backend.model : undefined;
    const profileModel = routes[role]?.provider != null ? routes[role]?.model : (role === "lead" ? profile?.leadFallback?.model : undefined);
    const sameBackend = typeof backend === "string"
      ? backend === profileProvider
      : backendProvider === profileProvider && (backendModel == null || backendModel === profileModel);
    if (sameBackend) continue; // 바꾸지 않음 — 통과.
    // 리터럴 "lead" 역할: 메뉴 오버라이드(F3, 해당 호출만)가 새 백엔드와
    // 일치할 때만 허용한다. (B-4 fix: "lead"는 이제 resolveCallRoute가
    // 받는 pseudo-role이라 lead 오버라이드 경로가 guardExecCall에서
    // 살아 있다. executingRole이 "lead"일 것을 요구해도 더는 죽은
    // 경로가 되지 않는다.) 메뉴가 없거나 일치하지 않으면 throw.
    if (role === "lead" && executingRole == null) {
      throw new Error("B2: cannot verify lead with null executingRole — lead backend change needs a menu override for this call (role lead)");
    }
    if (role === "lead") {
      const menuMatches = menuSelection != null
        && menuSelection.provider === backendProvider
        && (backendModel == null || menuSelection.model === backendModel);
      if (menuMatches) continue;
      throw new Error(`B2: lead backend change needs a menu override for this call (role ${role})`);
    }
    // 백엔드를 바꾸는 경우: lead 역할 + executingRole이 있고 + 메뉴
    // 오버라이드(해당 호출만)가 있을 때만 허용. executingRole이 null이면
    // lead가 누구인지 알 수 없으므로 F3 허용은 없다.
    const isLeadRole = (executingRole != null && role === executingRole) || (role === "lead" && executingRole === "lead");
    if (isLeadRole && menuSelection != null) continue;
    if (isLeadRole) {
      throw new Error(`B2: lead backend change needs a menu override for this call (role ${role})`);
    }
    throw new Error(`B2: provider-config must not change the backend of a non-lead role: ${role}`);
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
      // effort/fast는 ?? null로 정규화해 비교한다. null과 undefined를
      // 구분하지 않는다 (DeepSeek v2 리뷰 #3 — 단, 검증 결과
      // null-vs-undefined 오탐은 없었다. resolveRoleRoute가 이미
      // ?? null로 정규화하기 때문이다. profile이 effort를 생략했는데
      // 호출이 명시적 effort를 다는 것은 "안 건드린다" 위반이므로
      // FAIL이 의도된 엄격함이다).
      const routeEffort = route.effort ?? null;
      const expectedEffort = expected.effort ?? null;
      if (routeEffort !== expectedEffort) {
        throw new Error(`T6a(1): non-lead role ${role} effort differs from the profile`);
      }
      const routeFast = route.fast ?? null;
      const expectedFast = expected.fast ?? null;
      if (routeFast !== expectedFast) {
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
// B-17 fix: the usageLog check runs BEFORE resolveCallRoute (fail fast).
// It used to run after, so a call missing usageLog still resolved a
// route first — the fail-fast order was inverted versus the comment's
// claim that static checks run first.
export function guardExecCall(call = {}) {
  staticCheckExecCall(call);
  const { menuSelection = null, profile, executingRole = null } = call;
  // T4: usage_log 기록 의무 — 명시적 true만 통과한다. 필드 누락
  // (undefined)도 FAIL이다 (DeepSeek v2 리뷰 #4, 실행 확인: 이전
  // 코드는 usageLog===false만 검사해서 누락을 통과시켰다).
  // usageLog:true는 "이 호출은 exec usage_log에 기록된다"는 호출자의
  // 약속이다. 실제 값은 exec이 채운다.
  if (call.usageLog !== true) {
    throw new Error("T4: exec calls must be recorded in usage_log (usage_log=true가 아니면 FAIL — 누락 포함)");
  }
  const resolved = resolveCallRoute({ menuSelection, profile, executingRole });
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
// 보고하지 않는다. isDesignError는 3-상태다 (DeepSeek v2 리뷰 Q3):
// null = not-measured, false = ok, true = design-error. 소비자는
// status를 유일 판정 키로 쓴다. isDesignError:false를 PASS로 오해하면
// 안 된다.
// 토큰 합계 (DeepSeek v2 리뷰 #5 — 미확인 추측: 믹스독 usage_log에
// cachedTokens/reasoningTokens 필드가 있는지는 미확인이다): 알려진
// 필드 inputTokens, outputTokens, cachedTokens, reasoningTokens를
// 합산한다. 그 외 "*Tokens" 필드가 있으면 "partial"로 표기한다.
const KNOWN_TOKEN_FIELDS = ["inputTokens", "outputTokens", "cachedTokens", "reasoningTokens"];
function sumKnownTokens(usage) {
  let total = 0;
  for (const f of KNOWN_TOKEN_FIELDS) {
    const v = usage[f];
    if (v !== undefined && v !== null) {
      if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`T6b: usage_log field ${f} must be a number`);
      total += v;
    }
  }
  return total;
}
function unknownTokenFields(usage) {
  return Object.keys(usage).filter((k) => k.endsWith("Tokens") && !KNOWN_TOKEN_FIELDS.includes(k));
}
export function compareUsageLog({ musebotUsage = null, mixdogAloneUsage = null } = {}) {
  if (musebotUsage == null || mixdogAloneUsage == null) {
    return { measured: false, status: "not-measured", isDesignError: null, excessTokens: null, note: "T6b needs both usage_log records; without them it reports not-measured, never a pass" };
  }
  const musebotTotal = sumKnownTokens(musebotUsage);
  const aloneTotal = sumKnownTokens(mixdogAloneUsage);
  const unknown = [...unknownTokenFields(musebotUsage), ...unknownTokenFields(mixdogAloneUsage)];
  if (unknown.length > 0) {
    return {
      measured: true,
      status: "partial",
      isDesignError: null,
      excessTokens: musebotTotal - aloneTotal,
      musebotTotal,
      mixdogAloneTotal: aloneTotal,
      unknownTokenFields: [...new Set(unknown)],
      note: "T6b: unknown token fields present — comparison is partial, not a pass; record the unknown fields",
    };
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
