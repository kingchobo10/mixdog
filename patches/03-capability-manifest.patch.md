# 패치 03 — 기능 목록 보내기 3개 (수정 지점 (c), R2/F2)

- 기준 커밋: `4f516f0e` (v1.5.4)
- 적용 시점: PC에서 주인님이 직접 적용·빌드. 적용 전 원본 파일과 이 문서의
  앵커(함수·심볼명)를 대조해라. 아래 "변경 전"은 원본 코드의 verbatim 복사가
  아니라 앵커 설명이다. 실제 unified diff는 적용 시점에 `4f516f0e` 기준으로 생성해라.
- 원칙: 같은 스키마(F2)로, 해석 시점(post-normalize)에 1회씩 보낸다. 새 IPC 없음.
- **Manifest emit은 읽기 전용 스냅샷이다 (Fix C).** emit은 `~/.mixdog/data`에
  쓰지 않으며, 단일 작성자 락(F1)을 잡지 않는다. 인메모리로 기존 IPC/세션
  채널을 통해 Muse에게 전달되는 읽기 전용 스냅샷이다 (`core/capability-manifest.js`
  `emitManifestSnapshot()` — frozen 복사본, fs import 없음). 락을 잡은 작성자와의
  경합은 없다 — emit은 쓰지 않으므로 torn view가 아니라 해석 시점의 스냅샷이다.
- `boundary.toolMode`는 `exec/mod.rs`의 `ExecOptions.tool_mode`에서 가져온다
  (`full`|`readonly`, null은 해당 없음) (Fix D).
- `deviceId`는 MuseBot 측 정의다: 첫 실행 시 생성한 UUID를 MuseBot 설정 파일
  (`~/.musebot/settings.json`)에 저장해 계속 재사용한다 (Mixdog 저장소가 아니다)
  (Fix D, `core/musebot-settings.js` `getOrCreateDeviceId()`).
- 새 JS 코어 연결: `core/capability-manifest.js` —
  `createManifest()` / `validateManifest()` / `MUSEBOT_CAPABILITIES` /
  `emitManifestSnapshot()` / `manifestFromEffectiveRoute()` /
  `agentsSnapshotFromRegistry()` / `agentsFromDirectoryListing()`.

## 고정 스키마 (F2) — 필드 생략 금지

```js
{
  schemaVersion: 1,
  emittedAt: "<ISO 8601>",
  seam: "agents" | "exec-route" | "provider-auth",
  deviceId: "<string>",
  capabilities: ["<string>", "..."],
  providers: [{ id, protocol: "openai-chat"|"openai-responses"|"anthropic",
                 auth: "key"|"none"|"env", baseUrlPresent: true|false }],
  roles: ["<string>", "..."],
  boundary: { toolMode: "<string>" | null, providerConfigPresent: true|false },
  agents: ["<string>", "..."]
}
```

해당 없는 필드는 빈 배열(`[]`) 또는 `null`로 채운다. 생략하면 검증 FAIL.
`validateManifest()`가 누락·오류를 FAIL로 판정한다.

## 03-1. Seam (a) — 세션/에이전트 광고 지점

- 대상: `apps/desktop/src/renderer/session-sidebar-agents.ts`
  (앵커: `useSidebarAgents()`, `agents` 참조)
- 변경 전(앵커 설명): `agents` 참조는 코어 상태 스냅샷만 전달하고, MuseBot
  capability를 광고하지 않는다.
- 변경 후(추가할 코드 — agents 참조 해석 직후 1회):

```ts
// session-sidebar-agents.ts — agents 참조를 받은 직후, 해석 시점에 1회.
// agents/roles는 src/agents/ 디렉토리명을 readdir으로 읽은 값이다.
// 개수 9개로 가정하지 않는다 (Fix D) — 디렉토리 추가/삭제 시 내용만 바뀌고
// schemaVersion은 그대로다. emit은 읽기 전용 스냅샷이다 (Fix C): 이 지점은
// ~/.mixdog/data에 쓰지 않고 락도 잡지 않는다.
import { agentsSnapshotFromRegistry, emitManifestSnapshot } from "../../../../core/capability-manifest.js";

const manifest = agentsSnapshotFromRegistry({
  deviceId, // MuseBot 설정 파일에서 재사용하는 UUID (Fix D)
  registryAgents: agentDirectoryNames, // readdir(src/agents/) 결과
  providers: customProviders.map((p) => ({
    id: p.id, protocol: p.protocol, auth: p.auth, baseUrlPresent: Boolean(p.baseURL),
  })),
  capabilities: MUSEBOT_CAPABILITIES,
});
const snapshot = emitManifestSnapshot(manifest); // 검증 FAIL 시 throw, 보내지 않음
sendManifestToMuse(snapshot); // 기존 경로 경유. 새 IPC 없음.
```

- 광고 내용: 에이전트 9개(디렉토리명), 도구(`memory`/`recall`, Cycle 1 요약),
  제공자 id(`CUSTOM_KEY_IDS`).

## 03-2. Seam (b) — 실행/라우팅 광고 지점

- 대상: `native/core/crates/mixdog-cli/src/exec/run.rs`
  (앵커: `run_exec()`, 417행) 및 `native/core/crates/mixdog-cli/src/exec/profile.rs`
  (앵커: `RouteProfile`, `parse()`)
- 변경 전(앵커 설명): `run_exec`는 호출에 적용되는 provider-config /
  route-profile / boundary 제약을 해석하지만, 그 결과를 외부에 광고하지 않는다.
- 변경 후(추가할 코드 — `RouteProfile` 해석 직후 1회, Rust 의사코드):

```rust
// exec/run.rs — run_exec() 안, RouteProfile 해석 직후.
// manifest는 JS 코어(core/capability-manifest.js)와 같은 스키마의 JSON이다.
// 값은 메뉴 오버라이드를 적용한 후(POST-override)의 effective route 값이다
// (Fix C): 실제로 실행된 provider/model을 광고하지, profile에 적힌 값을
// 광고하지 않는다. emit은 읽기 전용 스냅샷이다 — ~/.mixdog/data에 쓰지
// 않고 락도 잡지 않는다.
let manifest = musebot_manifest_from_effective_route(
    "exec-route",
    &device_id,
    &effective_route, // POST-override effective { provider, model, protocol, auth }
    /* roles */ &applied_route_roles,
    /* boundary */ BoundarySummary {
        tool_mode: opts.tool_mode, // ExecOptions.tool_mode: full | readonly (Fix D)
        provider_config_present: opts.provider_config.is_some(),
    },
);
emit_manifest_snapshot_once(manifest); // 해석 시점 1회. 새 IPC 없음.
```

- 광고 내용: 해당 호출에 실제로 적용되는 provider-config, route-profile 역할,
  boundary 제약.
- 주의: `preset.rs`는 건드리지 않는다 (ACP 프리셋 변경 제외).

## 03-3. Seam (c) — 제공자/인증 광고 지점

- 대상: `native/core/crates/mixdog-ai/src/providers/custom/config.rs`
  (앵커: `normalizeCustomProviderConfig()`, 스키마 v2) 및
  `native/core/crates/mixdog-ai/src/registry/keys.rs`
  (앵커: `ApiKeyStore`, `AGENT_PROVIDER_ENV` 7개)
- 변경 전(앵커 설명): `normalizeCustomProviderConfig()`는 커스텀 제공자 설정을
  정규화하지만, 설정된 제공자 목록을 외부에 광고하지 않는다.
- 변경 후(추가할 코드 — 정규화 직후 1회, Rust 의사코드):

```rust
// providers/custom/config.rs — normalizeCustomProviderConfig() 반환 직후.
let manifest = musebot_manifest(
    "provider-auth",
    &device_id,
    /* capabilities */ &[],
    /* providers */ &configured_custom_providers, // id, protocol, auth, baseUrlPresent
    /* roles */ &[],
    /* boundary */ BoundarySummary {
        tool_mode: None,
        provider_config_present: true,
    },
    /* agents */ &[],
);
emit_manifest_once(manifest);
```

- 광고 내용: 설정된 `custom-*` 제공자, 프로토콜, 인증 모드(`key`/`none`/`env`),
  환경변수 7개(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`,
  `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `OPENROUTER_API_KEY`, `STEPFUN_API_KEY`).
- 주의: `apiKey` 값 자체는 manifest에 절대 포함하지 않는다.
  `baseUrlPresent`는 boolean만 보낸다. 키는 `ApiKeyStore` 경유로만 다루고,
  exec 경계에서 환경으로 흘리지 않는다.

## 검증 (PC 설치 테스트)

- F0 스키마 고정(누락 시 FAIL), F1 seam (a), F2 seam (b)(c).
  가상실행에서는 `core/test/virtual-exec.mjs` F0–F2가 같은 스키마·검증을 돌린다.
  틀린 목록은 FAIL로 기록하고 보내지 않는다.
