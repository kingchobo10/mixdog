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

// 문자열 결합·공백 우회도 잡는 정규식 (DeepSeek v2 리뷰 #8).
// src.includes만으로는 "register" + "Plugin", `register${...}Plugin`,
// "register Plugin" 같은 우회를 못 잡는다. 이 정규식들은 그 구멍을
// 메운다. 완전한 AST 파싱은 이 모듈의 범위가 아니다 — 그 한계는
// 문서에 적는다. 이 파일 자체는 이 정규식 리터럴을 들고 있으므로
// 검사에서 제외한다 (목록을 들고 있는 것과 실제로 호출하는 것은
// 다르다 — DeepSeek v2 리뷰 Q2에서 "불가피하고 정당"으로 확인됨).
export const FORBIDDEN_PLUGIN_REGEXES = [
  /register\s*Plugin/,
  /load\s*Plugin/,
  /unload\s*Plugin/,
  /install\s*Plugin/,
  /register["']\s*\+\s*["']Plugin/,
  /load["']\s*\+\s*["']Plugin/,
  /register\$\{[^}]*\}Plugin/,
  /load\$\{[^}]*\}Plugin/,
];

// 검사 대상 core 파일 목록. 호출자가 일부만 넘기면 검사가 구멍이
// 난다 (DeepSeek v2 리뷰 #9). 그래서 이 함수는 전체 목록을 요구한다.
export const CORE_FILE_LIST = [
  "index.js",
  "muse-login.js",
  "capability-manifest.js",
  "remote-command.js",
  "orchestrator.js",
  "needs-you.js",
  "templates.js",
  "scheduler.js",
  "storage.js",
  "single-writer-lock.js",
  "route-priority.js",
  "musebot-settings.js",
  "token-guard.js",
  "plugin-preservation.js",
  "monitor.js",
  "status-vocabulary.js",
];

// 스테이징 core 소스 텍스트를 검사한다. 금지 패턴이 하나라도 있으면
// FAIL을 던진다. 검사 대상은 core/*.js 소스 전체다.
// 이 검사는 "MuseBot이 플러그인 시스템을 건드리지 않는다"는 것을
// 코드 형태로 증명하는 것이지, 플러그인 시스템 자체가 동작한다는
// 증명은 아니다. 후자는 PC-ONLY다.
// 한계 (솔직히): 정규식 검사는 AST 파싱이 아니라서, 간접 호출
// (예: 변수에 담은 함수 참조로 로더를 부르는 경우)은 못 잡는다.
// 그 한계 때문에 "검사 통과 = 플러그인 시스템 무결성 증명"이 아니라
// "스테이징 코드에 직접 개입 패턴이 없음"으로만 읽어야 한다.
// PLUGIN_SYSTEM_TOUCHED = false 상수 자체는 선언적 표시일 뿐
// 어떤 검사도 하지 않는다 — 값만 보고 "건드리지 않았다"고 판단하면
// 안 된다 (DeepSeek v2 리뷰 Q2).
export function assertPluginSystemUntouched(coreSources, { expectedFiles = CORE_FILE_LIST } = {}) {
  if (!coreSources || typeof coreSources !== "object") {
    throw new Error("PL: core sources are required for the plugin-preservation check");
  }
  const missing = expectedFiles.filter((f) => !(f in coreSources));
  if (missing.length > 0) {
    throw new Error(`PL: plugin-preservation check needs all core files, missing: ${missing.join(", ")}`);
  }
  const hits = [];
  for (const [file, src] of Object.entries(coreSources)) {
    // 이 파일 자체는 금지 패턴 목록을 들고 있으므로 검사에서 뺀다.
    // 목록을 들고 있는 것과 실제로 로더를 호출하는 것은 다르다.
    if (file === "plugin-preservation.js") continue;
    if (typeof src !== "string") continue;
    for (const pattern of FORBIDDEN_PLUGIN_PATTERNS) {
      if (src.includes(pattern)) {
        hits.push(`${file}: ${pattern}`);
      }
    }
    for (const re of FORBIDDEN_PLUGIN_REGEXES) {
      if (re.test(src)) {
        hits.push(`${file}: ${re}`);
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
// pluginId는 필수다 (DeepSeek v2 리뷰 Q4): 플러그인 추가 동작은
// 특정 플러그인 대상이므로, 대상 없는 기록은 무효다.
// checkedOnPc가 true이려면 패치 적용 전(before)과 후(after) 두
// 시점의 관찰이 모두 있어야 한다.
export function pluginAddVerificationRecord({ pluginId = null, checkedOnPc = false, observedBeforePatch = false, observedAfterPatch = false } = {}) {
  if (!pluginId || typeof pluginId !== "string" || pluginId.trim() === "") {
    throw new Error("PL: plugin add verification needs a pluginId (대상 없는 기록은 무효)");
  }
  return {
    kind: "plugin.add-verification",
    pluginId,
    checkedOnPc,
    observedBeforePatch,
    observedAfterPatch,
    status: checkedOnPc ? "checked-on-pc" : "pc-only-pending",
    note: checkedOnPc
      ? "plugin add/remove verified on the PC after patching"
      : "plugin loader/registry paths were not mapped in the v2.1 fork read; verify plugin add/remove on the PC after patching, do not report it as working before then",
  };
}

export function assertPluginAddNotClaimedBeforePc(record) {
  if (record == null || typeof record !== "object") {
    throw new Error("PL: plugin add verification record is required (레코드가 아예 없어도 통과하지 않는다)");
  }
  // 먼저 주 케이스: 확인 안 했는데 확인됐다고 주장하면 그 문구로 FAIL.
  if (record.checkedOnPc !== true && record.status === "checked-on-pc") {
    throw new Error("PL: plugin add must not be reported as verified before a PC check");
  }
  // status와 checkedOnPc는 양방향 일치해야 한다 (DeepSeek v2 리뷰 #10).
  const claimsChecked = record.status === "checked-on-pc";
  if (claimsChecked !== (record.checkedOnPc === true)) {
    throw new Error("PL: plugin add record status and checkedOnPc disagree");
  }
  if (claimsChecked) {
    if (record.observedBeforePatch !== true || record.observedAfterPatch !== true) {
      throw new Error("PL: a PC-checked plugin add record needs before-patch and after-patch observations");
    }
  }
  return true;
}
