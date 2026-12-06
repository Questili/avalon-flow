import { fixture, phoneWork } from "../read-states.ts";

export default fixture({
  id: "work.list-entry-sheet.quote",
  title: "A quote opens as an entry sheet on its list",
  covers: [
    "web.task-record-sheet.variant-state-tag-ready-state-item-list-undefined-entryview-",
    "web.task-record-sheet.sheet",
    "web.list-entry-sheet.role-canchange",
    "web.list-entry-sheet.role-canchange-entry-closed",
    "web.list-entry-sheet.role-view-privacy-private-ownerlevel-view-shared",
    "phone.task.kind-quote",
  ],
  as: "owner",
  open: { web: "list/quotes?task=QT-2", phone: `${phoneWork}/QT-2` },
  marker: { text: "Orbit Dental recall dashboard", inDialog: true },
});
