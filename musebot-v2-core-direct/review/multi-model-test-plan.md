# 멀티 모델 테스트 계획 — Muse 계획·검토, DeepSeek 코딩, A6 Sol/Astra

## 역할 (주인님 지시)
- **Muse — 계획·검토:** 설계, 테스트 계획, DeepSeek 결과 검증(실행으로 확인),
  최종 판정. DeepSeek 말을 그대로 믿지 않는다.
- **DeepSeek — 코딩:** NanoGPT 경유 `pqhaz/DeepSeek-V4.1-Flash-1017-heretic`.
  코드 작성·수정안·검수. 키 값은 어떤 파일·보고서에도 적지 않는다.
- **A6 Sol — 서브 모델(워커 테스트):** 테스트 실행 워커. 실행 가능한 테스트
  스위트(`core/test/virtual-exec.mjs`, `core/test/freedom-probe.mjs`,
  `node --check`)를 돌리고 결과를 낸다.
- **A6 Astra — 서브 모델(리뷰어):** 엄격한 리뷰어. 테스트 결과·패치 문서·
  설계 일치를 사람처럼 엄격하게 측정한다. 주인님이 최종 판단한다.

## 실행 가능한 테스트 스위트 (지금 이 저장소에서 돌아감)
1. `node core/test/virtual-exec.mjs` — PASS 80 / FAIL 0 / DEFERRED 1 /
   VIRTUAL 6 / TOTAL 87, exit 0.
2. `node core/test/freedom-probe.mjs` — PASS 21 / FAIL 0 / TOTAL 21,
   설계 오류 0개.
3. `node --check` core/*.js + core/test/*.mjs 전수 통과.
4. GitHub Actions 워크플로우 `.github/workflows/musebot-v2-test.yml` —
   위 1~3을 액션에서 돌리는 것이 목표이나, **아직 푸시 불가**:
   GitHub App이 `.github/workflows/`에 403을 낸다 (workflows 권한 없음).
   웹 UI에서 직접 추가하거나 App에 workflows 권한을 줘야 한다.
   액션 미실행은 솔직히 미완료로 둔다.

## A6 Sol / Astra 상태 — 솔직히
- **이 VM에는 A6 연결이 없다.** custom-connectors에는 NanoGPT만 있고,
  A6 커넥터·크리덴셜이 없다. NanoGPT 모델 목록(297개)에도 Sol/Astra
  id가 없다.
- 그래서 **Sol/Astra 실행 결과는 이 보고서에 없다.** 지어내지 않는다.
- Sol/Astra가 하는 일은 위 스위트 그대로다. A6 연결이 되면 같은 명령을
  돌리면 된다. PC·A6 쪽에서 돌린 결과는 이 파일에 실측으로 추가한다.
- DeepSeek 실측(자유도 검수): 입력 1,128 / 출력 1,382 / 총 2,510토큰,
  비용 $0.

## 테스트-수정 루프 (오류 0개까지 멈추지 않음)
1. 테스트 실행 (로컬 / 액션 / Sol) → 실패 수집.
2. DeepSeek이 수정안 작성 → Muse가 실행·코드 대조로 검증.
3. 수정 적용 → 테스트 다시 실행 → PASS면 푸시, FAIL이면 1로.
4. 푸시 후 액션 결과 확인 → 실패면 1로.
5. 오류 0개가 될 때까지 반복. 단, 인정된 한계(플러그인 로더 경로 미확인,
   T6b 스키마 미확인, CI 기록 경로 미확인, 가드 강제 지점 PC 확인)는
   가짜로 닫지 않고 PC-ONLY 항목으로 남긴다.
