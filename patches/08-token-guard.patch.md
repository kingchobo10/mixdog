# 패치 08 — 토큰 절약 가드 (§6 구현)

- 기준 커밋: `4f516f0e` (v1.5.4).
- 목적: 설계 루프 §6 규칙 T1~T7, T6a/T6b, B1/B2를 스테이징 코드에
  구현한다. v2.1에서는 설계에만 확정됐고 코드에는 없었다 (§6-4).
- 새 JS 코어: `core/token-guard.js` (새 파일, 원본 파일 수정 없음).
  이 패치 문서는 가드를 exec 병합 지점에 붙이는 방법을 적는다.

## 붙는 지점 — 유일한 병합 지점

- 병합 지점은 exec 라우트 해석 시점이다
  (`native/core/crates/mixdog-cli/src/exec/run.rs` /
  `exec/route.rs` `validate_explicit_route()`).
- PC 적용 시, 해당 지점에서 `resolveCallRoute()`를 호출하기 전에
  `guardExecCall()`을 먼저 호출한다. `guardExecCall()`은 T6a 정적
  검사를 통과한 뒤에만 `resolveCallRoute()`를 호출한다.
- `guardExecCall()`을 거치지 않은 직접 모델 호출은 T4 위반이다.
  우회 경로는 없다 — 모든 MuseBot 작업은 exec 병합 지점을 통해서만
  하며, `usage_log`에 기록된다.

## 구현된 규칙

- T1 route-profile 없는 호출은 실행 전 FAIL.
- T2 메뉴 선택은 lead만 이긴다. lead 외 역할은 절대 안 건드린다.
- T2b effort 순서 고정 low<medium<high<xhigh<max. profile lead가
  effort를 생략했으면 상한은 medium. fast는 profile 값만 쓴다.
  메뉴 선택은 effort/fast를 바꿀 수 없다.
- T3 auto reasoning effort 기본 ON 유지. 끄거나 우회하는 플래그 금지.
- T4 exec 우회 직접 모델 호출 금지. `usage_log` 기록 의무.
- T5/T5b 자식은 하위 작업 + 필요한 파일만 받는다. 전체 부모 맥락·
  전체 manifest 재전송 금지. 맥락은 exec이 지원하는 곳에서는 세션
  참조/id로만 넘긴다. PC 설치 테스트에서 검증해야 한다.
- T6a 실행 전 정적 검사 4개: (1) lead 외 역할 변경 FAIL,
  (2) route-profile 없음 FAIL, (3) auto effort 끄거나 우회 FAIL,
  (4) 자식마다 전체 manifest/맥락 재전송 FAIL.
- T6b 실행 후 단언 (측정, 실행 전 게이트 아님): 호출마다
  `usage_log`를 믹스독 단독으로 같은 작업(같은 route-profile,
  MuseBot 없음)을 돌린 것과 비교한다. MuseBot 토큰이 믹스독 단독보다
  많으면 설계 오류로 기록한다. 비교 데이터가 없으면
  "not-measured"를 반환하고, 측정된 것처럼 보고하지 않는다.
- T7 "63% 적은 토큰"은 "믹스독 공식 자기 측정, 독립 검증 안 됨"으로만
  인용한다. 증명된 것으로 인용 금지.
- B1 자식 세션은 자신을 lead로 바꿀 수 없다. 역할 라벨은
  RouteProfile routes와 대조해 검증한다.
- B2 `--provider-config`는 해석된 백엔드와 대조해 검증한다. lead 외
  역할의 백엔드를 바꾸는 provider-config는 FAIL. 백엔드를 바꿀 수
  있는 것은 lead 오버라이드(F3, 해당 호출만)뿐이다.

## 변경 이유

- 주인님 추가 요구 (2026-12-10): "뮤즈봇이 지시를 내려서 작업을
  진행하더라도 믹스독의 토큰 아끼는 기술이나 그런 거 다 작용돼야
  한다. 토큰 절약이 깨지면 설계 오류로 잡아라."
- v2.1 설계 파일 §6-4의 미완료 항목을 해소한다. 단, T6b 비교 자체는
  PC에서 usage_log가 있을 때만 가능하다. 가상실행에서는 비교 로직
  (초과 시 설계 오류, 데이터 없으면 not-measured)만 검증한다.
