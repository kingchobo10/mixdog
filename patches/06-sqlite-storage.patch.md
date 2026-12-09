# 패치 06 — SQLite 저장소 (PostgreSQL+pgvector 전면 삭제)

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커를 대조해라. 실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성해라.
- 새 JS 코어 연결: `core/storage.js` —
  `MUSEBOT_SQLITE_DDL` / `musebotDbPath()` / `assertNoPostgres()` /
  `withMusebotWrite()` (JS 측 쓰기는 F1 락 경유 — DeepSeek 리뷰 #8).
- MuseBot 설정 파일(`~/.musebot/settings.json`, enabled + deviceId)은
  Mixdog 저장소가 아니므로 이 패치와 무관하다 — `core/musebot-settings.js`
  참조 (Fix A/D).

## 정정 (설계 루프 §1-4)

- v2 명세 §5의 "장기 기억 로컬 PostgreSQL + pgvector"는 **틀렸다. 전면 삭제.**
- 실제 저장소는 SQLite (`mixdog-store/src/sqlite.rs`), 데이터 디렉토리
  `MIXDOG_DATA_DIR || (MIXDOG_HOME || ~/.mixdog)/data` (기본값 `~/.mixdog/data`).
- `Migrate` CLI 명령은 SQLite 스키마 마이그레이션을 뜻한다.

## 06-1. MuseBot 테이블 추가 (신규 테이블만, 기존 테이블 변경 없음)

- 대상: `native/core/crates/mixdog-store/src/sqlite.rs` (앵커: SQLite 저장소)
  및 마이그레이션 지점 (`Migrate` 명령 경유)
- 변경 전(앵커 설명): MuseBot 상태 테이블이 없다.
- 변경 후: 아래 DDL을 마이그레이션으로 추가한다. 기존 테이블은 건드리지 않는다.

```sql
-- MuseBot v2.1 tables. New tables only; no existing Mixdog table is altered.
CREATE TABLE IF NOT EXISTS musebot_bots (
  id TEXT PRIMARY KEY,
  goal TEXT NOT NULL,
  template TEXT,
  status TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_activity_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_child_sessions (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES musebot_bots(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  pr_url TEXT,
  test_result TEXT
);
CREATE TABLE IF NOT EXISTS musebot_needs_you (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS musebot_schedules (
  id TEXT PRIMARY KEY,
  time TEXT NOT NULL,
  task TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  missed_runs TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS musebot_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

- DB 파일: Mixdog가 이미 쓰는 같은 SQLite DB (`<dataDir>/mixdog.sqlite`).
  별도 DB 파일을 만들지 않는다.

## 06-2. 기억 — memory/recall 도구 + Cycle 1 요약

- 대상: 변경 없음 (기존 도구·문서 경유). `docs/memory-cycles.md` Cycle 1
  (기본 10분 간격 요약+임베딩), Standing memory는 `memory` 도구로 직접 관리,
  `recall`로 검색.
- MuseBot 기억은 Bot별 분리·기본 비공개 (`core/storage.js` `memoryAddCall()` /
  `recallCall()` — `scope: "bot-private"`).
- 별도 벡터 저장소는 v2.1에 없다.

## 06-3. 공간 연동 — 화면만

- 공간은 화면만 표시한다. PC 엔진 연결 전에는 PC 작업이 큐에만 쌓인다
  (`core/storage.js` `createSpaceQueue()` / `enqueueSpaceWork()`).
  큐에 쌓인 작업이 스스로 실행되지 않는다.

## 검증

- 가상실행 ST1/P1/P2: DDL에 Postgres 없음, `assertNoPostgres`가
  postgres/pgvector 설정을 거부, 기억 호출이 bot-private, 공간 큐는 쌓이기만 한다.
- PC 설치 테스트: `Migrate` 실행 후 5개 테이블 생성 확인, 기존 테이블·데이터 무변경 확인.
