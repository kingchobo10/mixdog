// Templates (6). Prompt / playbook templates, not copies of Devin templates.

export const TEMPLATES = [
  { id: "software-factory", name: "Software Factory", does: "Find backlog items and make small PRs, one at a time." },
  { id: "android-engineer", name: "Android Engineer", does: "Take a Kotlin feature through tests to an internal test build." },
  { id: "chief-of-staff", name: "Chief of Staff", does: "Watch a channel, delegate work, track it to completion." },
  { id: "latency-optimizer", name: "Latency Optimizer", does: "Find the slowest endpoint/job/query, fix the worst one weekly, with before/after measurement in the PR." },
  { id: "product-engineer", name: "Product Engineer", does: "Take a ticket through implementation, tests and PR review." },
  { id: "qa-engineer", name: "QA Engineer", does: "Test each PR in a real browser and report video evidence with pass/fail." },
];

export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}
