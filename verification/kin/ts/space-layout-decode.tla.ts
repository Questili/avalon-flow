// A stored body can become unreadable across versions. Reads may display a
// starter, but only explicit recovery may supersede an undecodable revision.
type Body = "absent" | "valid" | "undecodable";
let body: Body = "absent";
let revision = 0;
let seen = -1;
let fallback = false;
let lostRevision = false;

export function load() {
  seen = revision;
  fallback = body !== "valid";
}

export function upgrade(decodes: boolean) {
  if (body === "absent") return;
  body = decodes ? "valid" : "undecodable";
}

export function save(kind: "edit" | "restore" | "reset", restoreDecodes: boolean) {
  if (seen !== revision || revision >= 3) return;
  if (kind === "restore" && !restoreDecodes) return;
  if (kind === "edit" && (body === "undecodable" || (fallback && revision > 0))) return;
  if (kind === "edit" && (body === "undecodable" || (fallback && body !== "absent")))
    lostRevision = true;
  body = "valid";
  revision += 1;
}

export const NoSilentStarterOverwrite = () => !lostRevision;
