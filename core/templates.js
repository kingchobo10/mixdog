// Templates (6) — MuseBot v2.1.
// Prompt / playbook level only. Each template carries its input, output
// and environment spec, so a template can be checked (T1–T6) before it runs.
// No bot collaboration template: bot-to-bot handoff is excluded in v2.1.

export const TEMPLATES = [
  {
    id: "software-factory",
    name: "Software Factory",
    does: "Find backlog items and make small PRs, one at a time.",
    input: "backlog source + item filter",
    output: "one small PR per item, with tests",
    environment: "repo checkout + CI",
  },
  {
    id: "android-engineer",
    name: "Android Engineer",
    does: "Take a Kotlin feature through tests to an internal test build.",
    input: "feature description + target module",
    output: "Kotlin implementation + tests + internal test build",
    environment: "Android SDK + Gradle",
  },
  {
    id: "chief-of-staff",
    name: "Chief of Staff",
    does: "Watch a channel, delegate work, track it to completion.",
    input: "channel + delegation rules",
    output: "delegated tasks + completion tracking",
    environment: "channel access (read-only watch)",
  },
  {
    id: "latency-optimizer",
    name: "Latency Optimizer",
    does: "Find the slowest endpoint/job/query, fix the worst one weekly, with before/after measurement in the PR.",
    input: "latency data source + weekly schedule",
    output: "PR fixing the single worst item, with before/after numbers",
    environment: "metrics access + repo checkout",
  },
  {
    id: "product-engineer",
    name: "Product Engineer",
    does: "Take a ticket through implementation, tests and PR review.",
    input: "ticket id + acceptance criteria",
    output: "implementation + tests + reviewed PR",
    environment: "repo checkout + CI",
  },
  {
    id: "qa-engineer",
    name: "QA Engineer",
    does: "Test each PR in a real browser and report video evidence with pass/fail.",
    input: "PR url + test scenarios",
    output: "pass/fail report + video evidence",
    environment: "real browser + PR preview deployment",
  },
];

export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}

// The template set is fixed at 6 (DeepSeek review #15): adding or removing
// a template must fail loudly, not pass silently.
export const TEMPLATE_COUNT = 6;

export function validateTemplateSet(templates) {
  const errors = [];
  if (!Array.isArray(templates)) return { valid: false, errors: ["templates must be an array"] };
  if (templates.length !== TEMPLATE_COUNT) {
    errors.push(`template count must be ${TEMPLATE_COUNT}, got ${templates.length}`);
  }
  const ids = new Set();
  for (const t of templates) {
    if (ids.has(t.id)) errors.push(`duplicate template id: ${t.id}`);
    ids.add(t.id);
    const spec = validateTemplateSpec(t);
    if (!spec.valid) errors.push(...spec.errors);
  }
  return { valid: errors.length === 0, errors };
}

export function listTemplates() {
  return TEMPLATES.map((t) => ({ id: t.id, name: t.name, does: t.does }));
}

// A template is usable only when input, output and environment are all
// specified (T1–T6 check this before any run).
export function validateTemplateSpec(template) {
  const errors = [];
  if (!template) return { valid: false, errors: ["template is required"] };
  for (const field of ["input", "output", "environment"]) {
    if (!template[field] || typeof template[field] !== "string") {
      errors.push(`template ${template.id}: missing ${field} spec`);
    }
  }
  return { valid: errors.length === 0, errors };
}
