// Space layout team/personal effective layering (`current`) and decode-failure recovery (`shape`):
// only a pure `restore` may supersede an unreadable stored or effective body; piggybacked
// archive/editor/register is refused, while `editor: { grant: false }` stays allowed without body mutation.
// Source: apps/server/src/avalon/spaces/AvalonSpaces.ts (L373-400, L1514-1523).

type Body = "absent" | "valid" | "undecodable";
type Scope = "team" | "personal";
type WriteKind =
  | "edit"
  | "restore"
  | "restore_with_extras"
  | "archive"
  | "register"
  | "editor_grant"
  | "editor_revoke";

let teamBody: Body = "absent";
let teamRev = 0;
let personalBody: Body = "absent";
let personalRev = 0;
let editorGranted = true;

// Client-observed snapshot from last read (`current`).
let seenScope: Scope = "team";
let seenRev = -1;

// Outcome witness flags evaluated from actual state transitions (never short-circuited by the guard).
let lastWriteScope: Scope | "none" = "none";
let lastWriteKind: WriteKind | "none" = "none";
let lastWriteStoredWasUnreadable = false;
let lastWriteEffectiveWasUnreadable = false;
let lastWriteMutatedBody = false;
let lastEditorRevokeRefused = false;

const storedOf = (scope: Scope): Body => (scope === "team" ? teamBody : personalBody);
const revOf = (scope: Scope): number => (scope === "team" ? teamRev : personalRev);

/** Exact `AvalonSpaces.current` effective layering (AvalonSpaces.ts:384): personal valid overrides team. */
const effectiveOf = (scope: Scope): Body =>
  scope === "team" ? teamBody : personalBody === "valid" ? personalBody : teamBody;

const isUnreadable = (b: Body): boolean => b === "undecodable";

/** Viewer loads a scope's layout and records its revision. */
export function load(scope: Scope) {
  seenScope = scope;
  seenRev = revOf(scope);
}

/** Schema upgrade can make an existing stored team or personal layout undecodable (or decodable again). */
export function upgrade(scope: Scope, decodes: boolean) {
  if (scope === "team") {
    if (teamBody === "absent") return;
    teamBody = decodes ? "valid" : "undecodable";
  } else {
    if (personalBody === "absent") return;
    personalBody = decodes ? "valid" : "undecodable";
  }
}

/**
 * Exact `AvalonSpaces.shape` guard (AvalonSpaces.ts:1514-1523):
 *   input.editor?.grant !== false &&
 *   (unreadable(now.stored) || ("effective" in now && unreadable(now.effective))) &&
 *   (input.restore === undefined || input.create || input.archive !== undefined || input.editor || input.register)
 */
const shapeBlockedByDecodeGuard = (scope: Scope, kind: WriteKind): boolean => {
  const storedBad = isUnreadable(storedOf(scope));
  const effectiveBad = isUnreadable(effectiveOf(scope));
  const revokingEditor = kind === "editor_revoke";
  const pureRestore = kind === "restore";
  return !revokingEditor && (storedBad || effectiveBad) && !pureRestore;
};

/** Viewer submits a `shape` write on the loaded scope. */
export function save(kind: WriteKind, restoreDecodes: boolean) {
  const scope = seenScope;
  const rev = revOf(scope);
  if (seenRev !== rev || rev >= 2) return;
  if (kind === "editor_grant" && editorGranted) return;
  if (kind === "editor_revoke" && !editorGranted) return;
  if ((kind === "restore" || kind === "restore_with_extras") && !restoreDecodes) return;

  const storedBefore = storedOf(scope);
  const effectiveBefore = effectiveOf(scope);

  if (shapeBlockedByDecodeGuard(scope, kind)) {
    if (kind === "editor_revoke") lastEditorRevokeRefused = true;
    return;
  }

  lastWriteScope = scope;
  lastWriteKind = kind;
  lastWriteStoredWasUnreadable = isUnreadable(storedBefore);
  lastWriteEffectiveWasUnreadable = isUnreadable(effectiveBefore);
  lastEditorRevokeRefused = false;

  if (kind === "editor_revoke") {
    // Revoking an editor updates ACL state without overwriting the layout body.
    editorGranted = false;
    lastWriteMutatedBody = false;
    return;
  }
  if (kind === "editor_grant") {
    editorGranted = true;
    lastWriteMutatedBody = false;
    return;
  }

  lastWriteMutatedBody = true;
  if (scope === "team") {
    teamBody = "valid";
    teamRev += 1;
  } else {
    personalBody = "valid";
    personalRev += 1;
  }
}

/**
 * No non-restore write ever mutates a layout body when either the stored layer OR the effective
 * team-layered body was undecodable (prevents silent starter overwrite on personal or team scope).
 */
export const NoSilentStarterOverwrite = () =>
  !lastWriteMutatedBody ||
  !(lastWriteStoredWasUnreadable || lastWriteEffectiveWasUnreadable) ||
  lastWriteKind === "restore";

/**
 * Piggybacked restore (restore + archive/editor/register) never supersedes an undecodable layout.
 */
export const OnlyPureRestoreSupersedesUndecodable = () =>
  lastWriteKind !== "restore_with_extras" ||
  !(lastWriteStoredWasUnreadable || lastWriteEffectiveWasUnreadable);

/**
 * Revoking an editor is never blocked by an undecodable layout and never mutates the layout body.
 */
export const EditorRevokeAlwaysAllowedWhenUnreadable = () =>
  !lastEditorRevokeRefused && (lastWriteKind !== "editor_revoke" || !lastWriteMutatedBody);

/**
 * Scope metadata stays consistent after any write.
 */
export const WriteWitnessConsistent = () => lastWriteScope === "none" || lastWriteKind !== "none";
