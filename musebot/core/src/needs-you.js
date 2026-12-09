// Needs You inbox: the only things that come back to the user.
// Four kinds, one click each. Empty means empty; do not hide it.

export const NEEDS_YOU_KINDS = [
  "decisions",
  "pr-review-merge",
  "permission-requests",
  "reports-fyis",
];

export function createInbox() {
  return { decisions: [], "pr-review-merge": [], "permission-requests": [], "reports-fyis": [] };
}

export function addItem(inbox, kind, item) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  return { ...inbox, [kind]: [...inbox[kind], { ...item, status: "open" }] };
}

export function decide(inbox, kind, itemId, choice) {
  if (!NEEDS_YOU_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  return {
    ...inbox,
    [kind]: inbox[kind].map((i) =>
      i.id === itemId ? { ...i, status: "decided", choice } : i
    ),
  };
}

export function isEmpty(inbox) {
  return NEEDS_YOU_KINDS.every((k) => inbox[k].length === 0);
}
