import type { CatalogueEntry } from "../../types.ts";
import { A, O, screen } from "./states.ts";

/** Branches drawn only against an older host: a call it lacks, or a field it doesn't send. */
export default function (out: CatalogueEntry[]) {
  const t = screen(
    out,
    "tasks.older-host",
    "Tasks on an older server",
    "Home → dock → Tasks",
    A,
    "features/chats/KinTasksList.tsx",
  );
  t(
    "no-filters",
    "refused:older-server",
    146,
    "kin.work.subscribe summary without clients (older host): no narrowing choices, tasks only",
  );
  const mr = screen(
    out,
    "mail-rules.older-host",
    "Mail rules on an older server",
    "Connection",
    O,
    "features/chats/connections/KinMailRules.tsx",
  );
  mr("absent", "refused:older-server", 142, "host lacks kin.mailRules.*: section absent");
  const dv = screen(
    out,
    "developer.older-host",
    "Developer feed on an older server",
    "Settings → Developer",
    O,
    "features/chats/components/KinDeveloperRows.tsx",
  );
  dv(
    "lacks-call",
    "refused:older-server",
    62,
    "a kin.why.* call unknown to the host (kinHostLacksCall): older-server line instead of rows",
  );
  const wf = screen(
    out,
    "work-form.older-host",
    "Record forms on an older server",
    "Client / project forms",
    O,
    "features/chats/KinWorkFormScreens.tsx",
  );
  wf(
    "no-may-change",
    "refused:older-server",
    277,
    "older host sends no per-field change rights: every field editable as before",
  );
  const mk = screen(
    out,
    "marketing.older-host",
    "Came-from fields on an older server",
    "Client form",
    A,
    "features/chats/KinMarketing.tsx",
  );
  mk("none", "refused:older-server", 42, "older host: no tags or places offered");
}
