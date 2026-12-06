const itemCounts = {
  empty: 0,
  one: 1,
  typical: 3,
  many: 50,
  huge: 2_000,
  "long-text": 3,
  rtl: 3,
  emoji: 3,
  "all-optional-present": 3,
  boundaries: 3,
  "each-error": 0,
} as const;

export type Profile = keyof typeof itemCounts;
export const profiles: ReadonlyArray<string> = Object.keys(itemCounts);

export function getProfile(profile: string): Profile {
  if (!Object.hasOwn(itemCounts, profile))
    throw new RangeError(`Unknown synth profile: ${profile}`);
  return profile as Profile;
}

export function count(profile: Profile): number {
  return itemCounts[profile];
}

export interface Field {
  readonly method: string;
  readonly fanout: number;
  readonly name: string;
  readonly index: number;
  readonly depth: number;
  readonly profile: Profile;
  readonly seed: string;
  readonly ids: Readonly<Record<string, string>>;
}

const people = ["Lina Alder", "Samir Vale", "Mira Fen", "Ilan Birch", "Nora Reed"];
const clients = ["Blue Lantern Studio", "Juniper Workshop", "Northstar Press", "Paper Kite Labs"];
const tasks = [
  "Send the onboarding checklist",
  "Review the launch brief",
  "Confirm the delivery date",
  "Reconcile the April invoices",
  "Schedule the handover",
];
const amounts = [125_000, 480_000, 92_500, 765_000, 1_249_900];
const prose = [
  "The revised brief is ready for the team to review.",
  "The client confirmed the delivery window on Tuesday.",
  "Please share the updated checklist with the project team.",
];

export function hash(text: string): number {
  let value = 2_166_136_261;
  for (const char of text) value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 16_777_619);
  return value >>> 0;
}

function pick<T>(values: readonly T[], field: Field): T {
  return values[(field.index + (field.seed ? hash(field.seed) : 0)) % values.length]!;
}

export function date(field: Field, dayOnly: boolean): string {
  const day = String(6 + (field.index % 14)).padStart(2, "0");
  const base = `2026-12-${day}T09:30:00.000Z`;
  const early = /^(since|from|created|start|earliest|first)/i.test(field.name);
  const edge = early ? "0000-01-01T00:00:00.000Z" : "9999-12-31T23:59:59.999Z";
  return (field.profile === "boundaries" ? edge : base).slice(0, dayOnly ? 10 : undefined);
}

const nameField = /(?:name|label)$/i;
const textField = /(?:text|message|body|description|notes?|summary|detail|reason|content)$/i;
const titleField = /(?:title|subject|headline)$/i;
const dateField =
  /(?:At|Timestamp|Until|Since)$|^(?:at|since|date|asOf|lastSeen|started|ended|created|updated)$/;
const dayField = /(?:Day|Date|On)$/;
const urlField = /(?:url|uri|href|origin|endpoint)$/i;

export function stringCandidates(field: Field): ReadonlyArray<string> {
  const { name, index, profile, ids } = field;
  if ((field.depth === 0 || name === "orgId") && Object.hasOwn(ids, name)) {
    return [ids[name]!, `sim-${index + 1}`];
  }
  if (name === "joined") return [`sim-person-${index + 1}`];
  if (name === "handle" || name.endsWith("Login")) {
    const handle = pick(people, field).toLowerCase().replaceAll(" ", "-");
    return [`${handle}-${index + 1}`];
  }
  if (name === "key") return [`TASK-${index + 1}`, `field-${index + 1}`];
  if (name === "id" || name.endsWith("Id")) {
    const entity = name === "id" ? "item" : name.slice(0, -2).toLowerCase();
    return [`sim-${entity}-${index + 1}`];
  }
  if (name === "relativeUrl") {
    return ["/api/assets/sim-assets/launch-brief.md", "/api/attachments/upload/sim-upload"];
  }
  if (name === "deepLink") return ["/kin/work"];
  if (name === "timeOfDay") return ["09:30"];
  if (name === "provider") return ["sim-provider"];
  if (name === "list") return ["work"];
  if (/digest$|^sha256$|^idempotencyKey$/i.test(name)) return ["0".repeat(64)];
  if (/^(?:headSha|sha|commitSha)$/.test(name)) return ["0".repeat(40)];
  if (/thumbprint$|^kid$|^[xy]$/i.test(name)) return ["A".repeat(43)];
  if (/currency/i.test(name)) return ["INR"];
  if (/email/i.test(name)) return [`lina.alder.${index + 1}@example.test`];
  if (urlField.test(name)) return [`https://example.test/briefs/${index + 1}`];
  if (dateField.test(name)) return [date(field, false)];
  if (name === "month") return [date(field, true).slice(0, 7)];
  if (dayField.test(name)) return [date(field, true)];
  if (/fileName$/i.test(name)) return [`launch-brief-${index + 1}.md`];
  if (/(?:path|directory|cwd)$/i.test(name))
    return ["/sim/blue-lantern/launch-brief.md", "docs/launch-brief.md"];
  if (/timeZone$/i.test(name)) return ["Asia/Kolkata"];
  if (/color|colour/i.test(name)) return ["#375a7f"];
  if (/^(?:repo|repository)$/.test(name)) return ["blue-lantern/workshop"];
  if (/^(?:branch|ref|base|head)$/.test(name)) return ["main"];

  const title = titleField.test(name);
  const readable = title || nameField.test(name) || textField.test(name);
  const ordinary = title
    ? pick(tasks, field)
    : nameField.test(name)
      ? pick(/client|company/i.test(name) ? clients : people, field)
      : pick(prose, field);
  if (profile === "long-text" && readable) {
    const segment = textField.test(name)
      ? `${ordinary} https://example.test/briefs/${"longunbrokenword".repeat(12)} `
      : `${ordinary} `;
    const length = textField.test(name) ? 4_000 : 80;
    const extended = segment.repeat(Math.ceil(length / segment.length)).slice(0, length);
    return [extended.trimEnd().padEnd(length, "x"), ordinary];
  }
  if (profile === "rtl" && readable) {
    return [pick(["مراجعة موجز الإطلاق", "בדיקת מסמך ההשקה"], field), ordinary];
  }
  if (profile === "emoji" && readable) return [`${ordinary} 👩🏽‍💻 🧪 👨‍👩‍👧‍👦 🚀`, ordinary];
  return [ordinary, `sample-${index + 1}`, date(field, false)];
}

export function numberCandidates(field: Field, integer: boolean): ReadonlyArray<number> {
  const { profile, name, index } = field;
  if (profile === "boundaries") {
    const unit = integer ? 1 : 0.01;
    const values = [0, -unit, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER];
    const start = (hash(name) + index) % values.length;
    return [...values.slice(start), ...values.slice(0, start)];
  }
  if (/^(?:minor|amountMinor|totalMinor|balanceMinor)$/.test(name)) return [pick(amounts, field)];
  if (/^(?:seq|sequence|rev|version)$/.test(name)) return [index + 1];
  if (/^(?:total|count)$/.test(name)) return [count(profile)];
  return [profile === "empty" ? 0 : index + 1, 0, 1];
}
