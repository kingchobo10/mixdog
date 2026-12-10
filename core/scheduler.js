// Schedule / trigger — MuseBot v2.1.
//
// TIME-BASED ONLY. Condition-based triggers (CI failure, Slack issue,
// Linear blocked ticket) are DEFERRED in v2.1: createConditionTrigger()
// refuses, and the test suite marks S3 as DEFERRED, not passed.
//
// NO CATCH-UP: a schedule whose time passed while the PC was off is
// recorded as "missed" in the log and is NEVER run automatically after
// restart. The user re-runs it by hand if they still want it.

import { randomUUID } from "node:crypto";

export const DEFERRED_CONDITION_TRIGGERS = [
  "ci-failure",
  "slack-issue",
  "linear-blocked-ticket",
];

// Parse HH:MM to minutes since midnight. Rejects "99:99" / "25:00"
// (DeepSeek review #20, verified by execution).
export function parseHHMM(time) {
  if (typeof time !== "string" || !/^\d{2}:\d{2}$/.test(time)) {
    throw new Error("time must be HH:MM");
  }
  const h = Number(time.slice(0, 2));
  const m = Number(time.slice(3, 5));
  if (h > 23 || m > 59) {
    throw new Error(`time out of range: ${time}`);
  }
  return h * 60 + m;
}

export function createSchedule({ time, task, enabled = true }) {
  if (!time || !task) throw new Error("time and task are required");
  parseHHMM(time); // validates format AND range
  return {
    id: randomUUID(),
    time,
    task,
    enabled,
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    missedRuns: [],
  };
}

// Local YYYY-MM-DD for a Date/ISO value. B-11 fix: shouldRun used to
// default `today` to the UTC date (toISOString) while nowHHMM is local
// time, so near local midnight the date and the HH:MM could belong to
// different days and the once-per-minute dedup could misfire. Both the
// default `today` and the lastRunAt date are now taken in the SAME
// (runtime-local) basis. timeZone is an explicit override for tests:
// localDateString("2026-12-11T15:30:00.000Z", "Asia/Seoul") is
// "2026-12-12" (15:30Z is 00:30 KST the next day).
export function localDateString(date = new Date(), timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new Error(`localDateString needs a valid date (got: ${String(date)})`);
  if (timeZone) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type).value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Local HH:MM for a Date/ISO value (same basis rule as localDateString:
// lastRunAt is stored as an ISO UTC string, nowHHMM is local time, so
// the minute comparison must convert lastRunAt to local time too —
// slicing the UTC HH:MM out of the ISO string compares two different
// clocks near midnight).
export function localHHMM(date = new Date(), timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new Error(`localHHMM needs a valid date (got: ${String(date)})`);
  if (timeZone) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone, hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type).value;
    // Some runtimes report midnight as hour "24" under h24; normalise.
    const hour = get("hour") === "24" ? "00" : get("hour");
    return `${hour}:${get("minute")}`;
  }
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// A schedule runs at most once per minute (DeepSeek review #5, verified by
// execution): if lastRunAt is in the same YYYY-MM-DD + HH:MM minute, it
// is NOT due again, even if the scheduler polls twice in that minute.
// `today` is "YYYY-MM-DD" in local time (defaults to the current local
// date, same basis as nowHHMM — B-11 fix). lastRunAt is compared in
// local date AND local HH:MM, not by slicing the UTC fields out of its
// ISO string.
export function shouldRun(schedule, nowHHMM, today = localDateString(new Date())) {
  if (!schedule.enabled) return false;
  if (schedule.time !== nowHHMM) return false;
  if (schedule.lastRunAt
    && localDateString(schedule.lastRunAt) === today
    && localHHMM(schedule.lastRunAt) === nowHHMM) {
    return false;
  }
  return true;
}

export function markScheduleRan(schedule, atISO = new Date().toISOString()) {
  return { ...schedule, lastRunAt: atISO };
}

// Which enabled schedules are due at `now` (HH:MM, same-day check).
export function dueSchedules(schedules, nowHHMM, today) {
  return (schedules || []).filter((s) => shouldRun(s, nowHHMM, today));
}

// Missed-run detection: schedules whose time fell between lastCheck and
// now (PC was off / scheduler was down) are MISSED, not queued.
// Minute arithmetic with midnight wrap (DeepSeek review #4, verified by
// execution): if lastCheck is 23:00 and now is 01:00, a 00:30 schedule is
// missed — the old lexicographic HH:MM comparison lost it.
export function detectMissedRuns(schedules, lastCheckHHMM, nowHHMM) {
  const lastMin = parseHHMM(lastCheckHHMM);
  const nowMin = parseHHMM(nowHHMM);
  const wrapped = lastMin > nowMin;
  const missed = [];
  for (const s of schedules || []) {
    if (!s.enabled) continue;
    const t = parseHHMM(s.time);
    const inGap = wrapped
      ? (t > lastMin || t <= nowMin)
      : (t > lastMin && t <= nowMin);
    if (inGap) {
      missed.push({
        ...s,
        missedRuns: [
          ...(s.missedRuns || []),
          { scheduledTime: s.time, detectedAt: new Date().toISOString(), action: "missed — no catch-up" },
        ],
      });
    }
  }
  return missed;
}

// Condition-based triggers are deferred in v2.1. Refusing loudly is
// better than silently creating a trigger that can never fire.
export function createConditionTrigger({ condition, task } = {}) {
  throw new Error(
    `condition-based triggers are deferred in v2.1 (condition: ${condition ?? "?"}, task: ${task ?? "?"}). ` +
    `Deferred conditions: ${DEFERRED_CONDITION_TRIGGERS.join(", ")}.`
  );
}

export function deleteSchedule(schedules, id) {
  const next = (schedules || []).filter((s) => s.id !== id);
  if (next.length === (schedules || []).length) {
    throw new Error(`no such schedule: ${id}`);
  }
  return next;
}
