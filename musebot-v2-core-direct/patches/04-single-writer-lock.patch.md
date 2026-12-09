# 패치 04 — 단일 작성자 가드 F1 (자문 잠금, fail-fast)

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커를 대조해라. 실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성해라.
- 새 JS 코어 연결: `core/single-writer-lock.js` —
  `acquireLock()` / `releaseLock()` / `withLock()` / `isLocked()`.

## 규칙

- 잠금 파일: `<dataDir>/.musebot-write.lock` (기본 dataDir `~/.mixdog/data`).
- MuseBot 쓰기 시작 시 획득, 종료 시 해제. 데스크톱·CLI 공통.
- 이미 잠겨 있으면 **fail-fast 중단**: 로그 `"another Mixdog writer is running"`,
  재시도 없음, 조용한 덮어쓰기 없음, stale-lock 자동 제거 없음.
  사람이 직접 확인 후 손으로 제거한다.
- SQLite 동시 쓰기는 v2 범위 밖이다. 이 가드가 그 전제다.

## 04-1. CLI 진입점

- 대상: `native/core/crates/mixdog-cli/src/exec/mod.rs`
  (앵커: `run_command() -> i32`, `ExecOptions`)
- 변경 전(앵커 설명): `run_command()`는 MuseBot 쓰기 잠금을 확인하지 않는다.
- 변경 후(추가할 코드 — `run_command()` 시작 부분, Rust 의사코드):

```rust
// exec/mod.rs — run_command() 시작 부분.
// MuseBot 쓰기가 포함된 호출만 잠금을 건다. 순수 읽기/기존 exec 동작은
// 잠금과 무관하게 그대로 동작한다.
let _musebot_lock = if opts.musebot_write {
    match musebot_acquire_write_lock(&host_data_dir) {
        Ok(guard) => Some(guard),
        Err(MusebotLockError::Busy) => {
            eprintln!("another Mixdog writer is running");
            return 1; // fail-fast. 재시도 없음.
        }
        Err(e) => { eprintln!("musebot lock error: {e}"); return 1; }
    }
} else { None };
// _musebot_lock은 run_command() 종료 시 drop되며 잠금을 해제한다.
```

## 04-2. 데스크톱 IPC 진입점

- 대상: `apps/desktop/src/main/ipc-musebot.ts` (신규, 패치 02-4 참조)
- 변경 후: MuseBot 쓰기 핸들(`musebot:bot-create`, `musebot:needs-you-decide`,
  `musebot:schedule-create` 등)은 핸들 시작 시 같은 잠금 파일을 획득하고,
  이미 잠겨 있으면 `"another Mixdog writer is running"`으로 즉시 실패한다.
  핸들 종료 시 해제한다. CLI와 같은 파일·같은 메시지를 쓴다.

## 검증

- 가상실행 `core/test/virtual-exec.mjs` F1a/F1b: 획득·해제·재획득,
  예외 시에도 해제, 두 번째 획득은 `LOCK_BUSY_MESSAGE`로 실패.
  PC 설치 테스트: 데스크톱과 CLI에서 동시에 MuseBot 쓰기를 시도하면
  한쪽이 즉시 실패 로그와 함께 중단되는지 확인한다.
