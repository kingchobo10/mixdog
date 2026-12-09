// Schedule / trigger. The user sets these in the app. Muse does not
// set them on the user's behalf from here.

export function createSchedule({ time, condition = null, task }) {
  if (!time || !task) throw new Error("time and task are required");
  return { id: `schedule-${Date.now()}`, time, condition, task, enabled: true };
}

export function shouldRun(schedule, now) {
  if (!schedule.enabled) return false;
  // Time matching is intentionally simple: exact time string match.
  // A real scheduler replaces this with a proper cron check.
  return schedule.time === now;
}
