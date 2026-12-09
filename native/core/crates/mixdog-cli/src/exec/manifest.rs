//! MuseBot capability manifest, exec-route seam (Q3, F2).
//!
//! The schema lives in JS (`core/capability-manifest.js`, schemaVersion 1):
//! this module is a mirror of that schema, not a second owner. The JS
//! `validateManifest` is the checker; this Rust builder produces exactly
//! the same nine fields, never omitting one, and never inventing a value
//! it does not know:
//!
//! * `providers` is `[]` here: the exec route knows the provider *name*
//!   but not its protocol/auth, and the JS rule is "never default them".
//!   The provider-auth seam (c) is the place that fills providers.
//! * `deviceId` comes from `~/.musebot/settings.json` (Fix D: created by
//!   the Muse login, reused forever). Absent -> the manifest is skipped,
//!   never emitted with an invented id.
//! * `roles`/`agents` are the shipped agent directory names read from
//!   `agents_dir` at emit time (a directory counts only if it holds an
//!   `agent.json`, the same rule as `profile::shipped_agents`).
//!
//! Emission is one `mixdog-manifest: <json>` line on stderr, once per
//! run, after route validation. Stdout stays the answer, nothing is
//! written to disk, no lock is taken (read-only snapshot, Fix C).
//! The Rust `JsRuntime` is only a program descriptor
//! (`js_runtime::resolve_current` returns `{program, package_root}`),
//! not a live JS engine, so Rust cannot call the JS
//! `emitManifestSnapshot` directly — hence this mirror, kept in sync
//! with the JS schema by the unit tests below.

use std::path::Path;
use std::time::SystemTime;
use std::time::UNIX_EPOCH;

use serde_json::Value;
use serde_json::json;

use super::ExecOptions;
use super::Route;

/// Why an exec-route manifest was not emitted.
#[derive(Debug)]
pub enum ManifestSkip {
    /// No Muse login on this device yet: no `deviceId` in
    /// `~/.musebot/settings.json`.
    NoDeviceId,
    /// Any other reason (message only, never a secret).
    Reason(String),
}

/// The MuseBot device id, read from `~/.musebot/settings.json` if it
/// exists. `HOME` on POSIX, `USERPROFILE` on Windows.
pub fn read_device_id() -> Option<String> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let path = Path::new(&home).join(".musebot").join("settings.json");
    let text = std::fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    match value.get("deviceId").and_then(Value::as_str) {
        Some(id) if !id.trim().is_empty() => Some(id.to_owned()),
        _ => None,
    }
}

/// The shipped agent names in `agents_dir` at this moment: a directory
/// counts only if it holds an `agent.json`. No count is assumed.
pub fn shipped_agent_names(agents_dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(agents_dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().join("agent.json").is_file())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    names.sort();
    names.dedup();
    names
}

/// The nine F2 fields, built purely (no I/O): the unit tests check this
/// shape against the JS schema.
pub fn build_exec_route_manifest(
    device_id: &str,
    route: &Route,
    agents: &[String],
    tool_mode: &str,
    provider_config_present: bool,
    emitted_at: &str,
) -> Result<Value, String> {
    if device_id.trim().is_empty() {
        return Err("deviceId is required".into());
    }
    // The effective route is what actually runs (post-override): it must
    // name a provider and a model, or the manifest would advertise a lie.
    if route.provider.trim().is_empty() || route.model.trim().is_empty() {
        return Err("effective route needs provider and model".into());
    }
    if !matches!(tool_mode, "full" | "readonly") {
        return Err(format!("toolMode must be \"full\" or \"readonly\", got: {tool_mode}"));
    }
    Ok(json!({
        "schemaVersion": 1,
        "emittedAt": emitted_at,
        "seam": "exec-route",
        "deviceId": device_id,
        "capabilities": [
            "model.io.custom-provider",
            "exec.routed-one-shot",
            "menu.display",
            "bot.create",
            "bot.list",
            "bot.status",
            "bot.stop",
            "child-session.start",
            "child-session.list",
            "child-session.retry-failed-only",
            "needs-you.list",
            "needs-you.decide",
            "schedule.create.time-based-only",
            "template.list",
            "memory.recall",
            "monitor.snapshot",
            "monitor.work-queue",
            "monitor.child-sessions",
            "monitor.ci",
            "monitor.schedules",
        ],
        "providers": [],
        "roles": agents,
        "boundary": {
            "toolMode": tool_mode,
            "providerConfigPresent": provider_config_present,
        },
        "agents": agents,
    }))
}

/// Civil-date conversion for `SystemTime` -> ISO 8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`).
fn iso_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rest = secs % 86_400;
    let (hour, minute, second) = (rest / 3_600, (rest % 3_600) / 60, rest % 60);
    // Howard Hinnant's civil-from-days algorithm.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// Build the exec-route manifest JSON for this run, or explain why it
/// is skipped. Called once, after route validation, in `run_exec`.
pub fn exec_route_manifest(opts: &ExecOptions, route: &Route, agents_dir: &Path) -> Result<String, ManifestSkip> {
    let Some(device_id) = read_device_id() else {
        return Err(ManifestSkip::NoDeviceId);
    };
    let agents = shipped_agent_names(agents_dir);
    let manifest = build_exec_route_manifest(
        &device_id,
        route,
        &agents,
        opts.tool_mode.as_str(),
        opts.provider_config.is_some(),
        &iso_now(),
    )
    .map_err(ManifestSkip::Reason)?;
    Ok(serde_json::to_string(&manifest).map_err(|error| ManifestSkip::Reason(error.to_string()))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn route() -> Route {
        Route { provider: "custom-x".into(), model: "m".into(), effort: None, fast: false }
    }

    #[test]
    fn the_manifest_has_all_nine_f2_fields() {
        let manifest = build_exec_route_manifest("device-1", &route(), &["advisor".into(), "musebot".into()], "full", true, "2026-12-10T00:00:00Z").unwrap();
        for field in ["schemaVersion", "emittedAt", "seam", "deviceId", "capabilities", "providers", "roles", "boundary", "agents"] {
            assert!(manifest.get(field).is_some(), "missing field {field}");
        }
        assert_eq!(manifest["schemaVersion"], 1);
        assert_eq!(manifest["seam"], "exec-route");
        assert_eq!(manifest["boundary"]["toolMode"], "full");
        assert!(manifest["boundary"]["providerConfigPresent"].as_bool().unwrap());
    }

    #[test]
    fn an_empty_device_id_is_refused_not_invented() {
        assert!(build_exec_route_manifest("", &route(), &[], "full", false, "2026-12-10T00:00:00Z").is_err());
    }

    #[test]
    fn an_unknown_tool_mode_is_refused() {
        assert!(build_exec_route_manifest("d", &route(), &[], "turbo", false, "2026-12-10T00:00:00Z").is_err());
    }
}
