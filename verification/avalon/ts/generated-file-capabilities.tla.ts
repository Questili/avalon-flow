// One visible, non-archived doc and a version in its readable history. Quote represents
// money kinds, notes ordinary text, playbook company instructions. See ownerDocs.ts and docs.ts.
type Role = "owner" | "co_owner" | "lead" | "member";
type DocKind = "notes" | "quote" | "playbook";
type Body = "markdown" | "file";
type Action = "restore" | "edit_section" | "export_md" | "text_diff" | "open_pdf_version";

let role: Role = "member";
let docKind: DocKind = "notes";
let bodyKind: Body = "markdown";
let inProject = false;
let isLatest = true;
let action: Action = "export_md";
let hasAttachment = false;

export function SelectDoc(kind: DocKind, body: Body) {
  docKind = kind;
  bodyKind = body;
  hasAttachment = body === "file";
  isLatest = true;
}

export function PublishNewVersion() {
  if (!isLatest) return;
  // The selected version becomes historical. Publishing must retain its attachment.
  isLatest = false;
}

export function ViewAs(viewer: Role, onProject: boolean) {
  role = viewer;
  inProject = onProject;
}

export function Inspect(button: Action) {
  action = button;
}

const offered = (button: Action): boolean => {
  if (bodyKind === "file") return button === "open_pdf_version" && hasAttachment;
  if (button === "export_md" || button === "text_diff") return true;
  if (role !== "owner" && role !== "co_owner" && (!inProject || docKind !== "notes")) return false;
  return isLatest ? button === "edit_section" : button === "restore";
};

const admitted = (button: Action): boolean => {
  if (button === "open_pdf_version") return hasAttachment;
  if (bodyKind !== "markdown") return false;
  if (button === "restore" || button === "edit_section") {
    if (button === "edit_section" && !isLatest) return false;
    if (role === "member" || role === "lead")
      return inProject && docKind !== "quote" && docKind !== "playbook";
  }
  return true;
};

export const UiActionsNeverUnconditionallyFail = () => !offered(action) || admitted(action);
export const AllFileVersionsOpenable = () =>
  bodyKind !== "file" || (offered("open_pdf_version") && admitted("open_pdf_version"));
