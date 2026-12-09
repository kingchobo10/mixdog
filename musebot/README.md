# MuseBot (GitHub v1)

MuseBot은 믹스독 안에서 Devin Bot 같은 상주 봇을 만드는, 새로 쓴 코어 모듈이다.
믹스독 원본 코드를 복사하지 않았다. 이 폴더의 코드는 명세에서 새로 썼다.

## 핵심 요구 (무결성 검사 후)

1. 믹스독에 뮤즈 로그인창을 넣는다. 직접 로그인, Tailscale 없음.
2. 뮤즈랑 통신하면서 데빈봇보다 더한 뮤즈봇을 만든다.
3. 뮤즈봇은 믹스독 기능을 전부 제어한다. 주인님 명령대로 기능을 자유롭게 자동 조합한다.
4. 메뉴 7개: 뮤즈봇, Needs You 인박스, 템플릿, 스케줄·트리거, 작업 큐·로그, 모델 선택, API 입력 칸. 단, API 입력칸은 새로 만들지 않고 믹스독 기존 외부호환키 설정을 쓴다.
5. 화면은 사용자 편의성 친화성 기반이다.
6. 코어에 직접 넣는다. 플러그인 말고. 원본은 최대한 보존하고, 수정 지점은 로그인·메뉴 7개·기능 목록 보내기 3개만 최소로 한다. 새 기능은 기본값 OFF.
7. 주식 섞지 않는다. GPT 웹 자동화 만들지 않는다.
8. 모델 역할 표는 명세에서 뺐다. 역할은 작업할 때 그때그때 정한다.
9. 클라우드 기능은 따로 만들지 않는다. 믹스독 기본 저장(로컬 PostgreSQL + pgvector)과 같다. Cognition 클라우드, SOC2, 내부 파이프라인은 만들 수 없다.
10. PC가 꺼지면 멈춘다. 24시간 상주는 아니다.

## 파일

- `core/src/muse-login.js` — 직접 로그인 세션, 기기 식별
- `core/src/capability-manifest.js` — 제어 가능한 기능 목록을 Muse에게 보낸다
- `core/src/remote-command.js` — 폰 → Muse → PC 명령 전달, 중복 실행 방지
- `core/src/orchestrator.js` — 상주 봇, 자식 세션 병렬/순차, 실패만 재시도
- `core/src/needs-you.js` — Needs You 4종
- `core/src/templates.js` — 템플릿 6종
- `core/src/scheduler.js` — 스케줄·트리거
- `core/src/storage.js` — 로컬 PC 저장 기본, 외부 연결 자리만
- `core/src/collaboration.js` — 봇끼리 협업 (DeepSeek이 새로 씀, Muse가 리뷰함)
- `core/test/smoke.mjs` — 우리 코어만 테스트. 믹스독 원본 미사용.
- `config/musebot-config.template.yaml` — 값 전부 빈칸. API 키 없음.
- `desktop-ui/musebot-menus.md` — 메뉴 7개, 통합 지점 3개
- `docs/` — 폰→PC 흐름, PC에서만 할 패치·빌드 절차

## 테스트

```
node core/test/smoke.mjs
```

PASS, exit 0이 될 때까지 반복한다. 오류가 1개라도 있으면 PASS가 아니다.

## 아직 안 된 것 — 솔직히

- 패치된 믹스독 바이너리는 없다.
- 믹스독 데스크톱/Rust 코어와의 실제 연결은 코드로 증명되지 않았다. 이 폴더 코어는 독립 모듈이다.
- `npm test`, `npm run gate:local` 등 원본 테스트는 하지 않았다. PC에서 주인님이 직접 한다.
- 뮤즈 로그인 실동작, 외부 서비스 실연결은 미측정이다.
- GitHub Actions 빌드는 트리거하지 않았다.
