# 패치 05 — 호출당 모델 선택 우선순위 F3

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커를 대조해라. 실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성해라.
- 새 JS 코어 연결: `core/route-priority.js` —
  `resolveCallRoute()` / `resolveRoleRoute()`.

## 규칙

- **병합의 유일한 지점은 exec 라우트 해석 시점이다 (Fix B).**
  `exec/run.rs` / `exec/route.rs` `validate_explicit_route()`에서만 메뉴 선택과
  profile이 합쳐진다. 데스크톱은 병합하지 않는다 — 메뉴 선택은 IPC를 통해
  명시적 `--provider`/`--model` 오버라이드 인자로 exec 호출에 전달된다
  (`core/route-priority.js` `buildDesktopOverride()`). CLI 경로는
  `--provider`/`--model`을 직접 주므로 같은 병합 지점을 쓰며, 데스크톱과
  CLI가 갈라지지 않는다. 메뉴 선택이 없는 호출은 profile 그대로 동작한다.
- 메뉴의 호출당 provider/model 선택이 해당 호출의 profile lead를 이긴다.
- profile에 lead가 없으면 메뉴 선택이 lead가 된다.
- lead 충돌 시 메뉴 선택이 이기고, profile lead는 덮어쓰지 않고 로그에
  `"overridden"`으로 남긴다.
- lead 외 역할은 항상 profile에서 가져온다.
- **profile 파일은 메뉴가 절대 수정하지 않는다.** 이 모듈은 파싱된 profile
  객체를 받아 새 route를 반환할 뿐, 파일에 다시 쓰지 않는다.
- profile lead는 실행 에이전트 자신의 역할 라우트다
  (`routes[executingRole]`). `routes.lead` / `leadFallback`은 보조 폴백이다
  (DeepSeek 리뷰 #10).

## 05-1. ExecOptions 해석 지점

- 대상: `native/core/crates/mixdog-cli/src/exec/mod.rs`
  (앵커: `ExecOptions`, `run_command()`) 및
  `native/core/crates/mixdog-cli/src/exec/profile.rs`
  (앵커: `RouteProfile`, `parse()`)
- 변경 전(앵커 설명): `lead` 라우트는 profile에서만 오고, 메뉴의 호출당 선택이
  개입할 자리가 없다.
- 변경 후(추가할 코드 — route 해석 지점, Rust 의사코드):

```rust
// exec/mod.rs — run_command() 안, RouteProfile 해석 직후.
// menu_selection: 데스크톱 "이번 작업 모델 선택" 메뉴에서 온 명시적
// --provider/--model 오버라이드 인자 (IPC 경유), 또는 CLI 직접 플래그.
// 없으면 None. profile 파일은 이 지점에서 절대 쓰지 않는다.
// 여기가 유일한 병합 지점이다 (Fix B).
let resolved = resolve_call_route(menu_selection, &route_profile, executing_role);
// resolved.route = 이번 호출의 lead { provider, model }.
// resolved.overridden_lead = Some(profile lead)면 로그에 남긴다:
//   "profile lead <provider>/<model> overridden by menu selection for this call only"
// lead 외 역할은 resolve_role_route(role, &route_profile)로 profile에서만 가져온다.
// 메뉴 선택이 없으면 profile 그대로 동작한다.
```

- JS 측 동일 로직이 `core/route-priority.js`에 있으며, 가상실행 F3a–F3d가
  검증한다: 메뉴 승리 + profile 객체 불변, lead 없음 → 메뉴가 lead,
  역할은 profile에서만, 선택도 lead도 없으면 거부(조용한 폴백 없음).

## 검증

- 가상실행 F3a–F3d. PC 설치 테스트: 메뉴에서 모델을 고른 호출 1회와
  profile lead가 다를 때, 호출은 메뉴 모델로 나가고 profile 파일의
  mtime·내용이 그대로인지 확인한다.
