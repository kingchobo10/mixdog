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

// A schedule runs at most once per minute (DeepSeek review #5, verified by
// execution): if lastRunAt is in the same YYYY-MM-DD + HH:MM minute, it
// is NOT due again, even if the scheduler polls twice in that minute.
// `today` is "YYYY-MM-DD" (defaults to the current UTC date).
export function shouldRun(schedule, nowHHMM, today = new Date().toISOString().slice(0, 10)) {
  if (!schedule.enabled) return false;
  if (schedule.time !== nowHHMM) return false;
  if (schedule.lastRunAt
    && schedule.lastRunAt.slice(0, 10) === today
    && schedule.lastRunAt.slice(11, 16) === nowHHMM) {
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
