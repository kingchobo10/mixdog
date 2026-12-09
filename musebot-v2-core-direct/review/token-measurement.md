# 토큰 실측 — MuseBot v2.1 제작

## DeepSeek 리뷰 1회 (NanoGPT 경유)

- 모델: `pqhaz/DeepSeek-V4.1-Flash-1017-heretic`
- 호출: `python3 ~/workspace/custom-connectors/custom.nano-gpt/bin/nano_gpt.py chat
  --prompt-file review/deepseek-review-prompt.md --model pqhaz/DeepSeek-V4.1-Flash-1017-heretic
  --max-tokens 8000 --timeout 300 --output review/deepseek-review-result.md`
- 실측 (API 반환 usage 그대로):
  - 입력(prompt) 토큰: **10,724**
  - 출력(completion) 토큰: **8,000** (max_tokens 한도 도달)
  - 총 토큰: **18,724**
  - 비용: **$0** (API 반환 cost: 0, currency USD)
  - finish_reason: **length** — 출력이 8,000토큰 한도에 걸려 잘렸다.
    요약표가 #7에서 끊겼으나 지적 본문 1~23번은 전부 수신됐다.
    잘린 부분은 요약표 꼬리뿐이며, 지적 본문 누락은 없다.
- 키 값은 어떤 파일·보고서에도 적지 않았다.

## DeepSeek 리뷰 v2 (NanoGPT 경유, 추가 요구 반영 루프)

- 모델: `pqhaz/DeepSeek-V4.1-Flash-1017-heretic`
- 호출: `python3 ~/workspace/custom-connectors/custom.nano-gpt/bin/nano_gpt.py chat
  --prompt-file review/deepseek-review-prompt-v2.md --model pqhaz/DeepSeek-V4.1-Flash-1017-heretic
  --max-tokens 8000 --timeout 300 --output review/deepseek-review-result-v2.md`
- 실측 (API 반환 usage 그대로):
  - 입력(prompt) 토큰: **7,438**
  - 출력(completion) 토큰: **3,534**
  - 총 토큰: **10,972**
  - 비용: **$0** (API 반환 cost: 0, currency USD)
  - finish_reason: **stop** — 잘림 없음.
- 결과: 지적 11개. 실행 확인된 실제 버그 9개 전부 수정, #3 반박+개선, #11 정책 문서화.
  처리 기록: `review/deepseek-review-processing-v2.md`.
- 키 값은 어떤 파일·보고서에도 적지 않았다.

## DeepSeek 리뷰 모니터 (NanoGPT 경유, 내부 진행사항 감시)

- 모델: `pqhaz/DeepSeek-V4.1-Flash-1017-heretic`
- 호출: `python3 ~/workspace/custom-connectors/custom.nano-gpt/bin/nano_gpt.py chat
  --prompt-file review/deepseek-review-prompt-monitor.md --model pqhaz/DeepSeek-V4.1-Flash-1017-heretic
  --max-tokens 8000 --timeout 300 --output review/deepseek-review-result-monitor.md`
- 실측 (API 반환 usage 그대로):
  - 입력(prompt) 토큰: **3,903**
  - 출력(completion) 토큰: **3,506**
  - 총 토큰: **7,409**
  - 비용: **$0** (API 반환 cost: 0, currency USD)
  - finish_reason: **stop** — 잘림 없음.
- 결과: 지적 8개 전부 수정. 처리 기록: `review/deepseek-review-processing-monitor.md`.
- 키 값은 어떤 파일·보고서에도 적지 않았다.

## 가상실행 테스트 (로컬 Node, v2.2 + 모니터)

- `node core/test/virtual-exec.mjs`: 로컬 실행, 토큰 0개, 비용 $0.
- 결과: PASS 80 / FAIL 0 / DEFERRED 1 / VIRTUAL 6 / TOTAL 87.
  (모니터 MO1~MO7 7개 추가. v2.2 본편 PASS 73 / TOTAL 80 → 모니터 포함 PASS 80 / TOTAL 87.)

## 참고 — 설계 루프 DeepSeek 1~5차 총계 (설계 파일 기록)

- 입력 3,191 / 출력 2,820 / 총 6,011토큰, 비용 $0.
- 본 제작 단계 리뷰 1회(18,724토큰)는 위 총계와 별도다.

## 자유도 검수 DeepSeek 1회 (2026-12-10, NanoGPT 경유)

- 모델: `pqhaz/DeepSeek-V4.1-Flash-1017-heretic`
- 실측 (API 반환 usage 그대로):
  - 입력(prompt) 토큰: **1,128**
  - 출력(completion) 토큰: **1,382**
  - 총 토큰: **2,510**
  - 비용: **$0** (API 반환 cost: 0, currency USD)
  - finish_reason: **stop** — 잘림 없음.
- 결과: 새 구멍 0개. F9(정규식 한계)는 이미 인정된 한계로, AST 보완은 구현하지 않음.
  처리 기록: `review/freedom-probe.md`.
- 키 값은 어떤 파일·보고서에도 적지 않았다.

## 자유도 프로브 (로컬 Node)

- `node core/test/freedom-probe.mjs`: 로컬 실행, 토큰 0개, 비용 $0.
- 결과: PASS 21 / FAIL 0 / TOTAL 21, 설계 오류 0개.
  (1차 실행 PASS 17 / FAIL 4는 프로브 버그 4개였고, 소스 대조 후 프로브만 고쳐 재실행했다.)
