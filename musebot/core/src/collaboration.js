import { randomUUID } from "node:crypto";

const ALLOWED_STATUSES = ["delegated", "running", "done", "failed"];

export function createDelegation({ fromBotId, toBotId, task, files } = {}) {
  if (!fromBotId || !toBotId || !task) {
    throw new Error("fromBotId, toBotId and task are required");
  }
  return {
    id: randomUUID(),
    fromBotId,
    toBotId,
    task,
    files: Array.isArray(files) ? files : [],
    status: "delegated",
    createdAt: new Date().toISOString(),
  };
}

export function combineReports(delegations) {
  if (!Array.isArray(delegations)) {
    throw new Error("delegations must be an array");
  }
  let done = 0;
  let failed = 0;
  const doneResults = [];
  for (const d of delegations) {
    if (!d) continue;
    if (d.status === "done") {
      done += 1;
      if (d.result != null) doneResults.push(String(d.result));
    } else if (d.status === "failed") {
      failed += 1;
    }
  }
  return {
    count: delegations.length,
    done,
    failed,
    summary: doneResults.join("; "),
  };
}

export function markDelegation(delegation, status) {
  if (!ALLOWED_STATUSES.includes(status)) {
    throw new Error(`unknown status: ${status}`);
  }
  if (!delegation || typeof delegation !== "object") {
    throw new Error("delegation must be an object");
  }
  return { ...delegation, status };
}
