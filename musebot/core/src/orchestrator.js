// Resident bot + child-session orchestration.
// A bot owns a goal, not a single task. It keeps going until the PR is
// merged, or until the user tells it to stop. If the PC is off, it stops.

import { randomUUID } from "node:crypto";

export function createBot({ goal, template = null }) {
  if (!goal) throw new Error("goal is required");
  return {
    id: randomUUID(),
    goal,
    template,
    status: "active",
    isPrivateByDefault: true,
    createdAt: new Date().toISOString(),
    lastActivityAt: null,
    childSessions: [],
  };
}

export function splitGoal(goal) {
  // The split itself is done by the orchestrator model in the real system.
  // Here we only enforce the shape: a goal becomes a list of sub-tasks.
  if (!goal) throw new Error("goal is required");
  return [{ id: randomUUID(), title: goal, files: [], status: "planned" }];
}

export function planChildSessions(subTasks) {
  // Rule from the spec: different files run in parallel, the same file
  // runs in sequence. This function only groups; it does not run anything.
  const parallel = [];
  const sequential = [];
  const seenFiles = new Set();
  for (const task of subTasks) {
    const files = task.files || [];
    const clash = files.some((f) => seenFiles.has(f));
    if (clash) sequential.push(task);
    else parallel.push(task);
    files.forEach((f) => seenFiles.add(f));
  }
  return { parallel, sequential };
}

export function retryFailedOnly(sessions) {
  return (sessions || []).filter((s) => s.status === "failed");
}

export function stopBot(bot) {
  return { ...bot, status: "stopped", lastActivityAt: new Date().toISOString() };
}
