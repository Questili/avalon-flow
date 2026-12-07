import { loggedNote, loggedTouch, withTouches } from "./client-fixtures.ts";
import {
  fail,
  disabled,
  checkDisabled,
  clientRoute,
  fill,
  hold,
  ids,
  phoneClient,
  scene,
  tap,
} from "./shared.ts";

const lastContact = "Last contact";
const showLog = tap(lastContact);
const webOnly = { web: clientRoute };
const open = { web: clientRoute, phone: `${phoneClient} → Last contact` };
const log = (...states: string[]) => ids("web.client-last-contact", ...states);
const removeRefusal = "Only whoever logged it, the owner or a co-owner removes a contact.";
const note = fill("What happened", loggedNote);

export const empty = scene("contact-log-empty", {
  title: "Last contact with an empty log",
  covers: [
    ...log(
      "sheet-kin-client-page-lastcontact",
      "empty-props-touches-length-0",
      "role-props-canchange-2",
    ),
    "phone.client.touches-empty",
  ],
  open,
  setup: withTouches([]),
  steps: [showLog],
  settle: "Nothing logged yet. Log a call, meeting or email here, or tell an agent about it.",
});

export const one = scene("contact-log-one", {
  title: "One removable logged call",
  covers: [
    ...log("empty-props-touches-length-0.one", "role-props-canchange-touch-removable"),
    "phone.client.touches",
  ],
  open,
  setup: withTouches([loggedTouch()]),
  steps: [showLog],
  settle: loggedNote,
});

export const huge = scene("contact-log-huge", {
  title: "Last contact with 180 long entries",
  covers: log("empty-props-touches-length-0.huge"),
  open,
  setup: withTouches(Array.from({ length: 180 }, (_, index) => loggedTouch(index))),
  steps: [showLog],
  settle: loggedNote,
});

export const removeFailed = scene("contact-log-remove-refused", {
  title: "Removing a contact is refused",
  covers: log("banner-error"),
  open,
  setup: withTouches([loggedTouch()], fail("kin.work.removeTouch", "not_allowed", removeRefusal)),
  steps: [showLog, tap('css=button[aria-label^="Remove: Call"]')],
  settle: removeRefusal,
});

export const form = scene("contact-log-form", {
  title: "Log contact dialog opened from the client page",
  covers: log("role-props-canchange", "variant-adding", "dialog", "dialog-kin-clients-logcontact"),
  open: webOnly,
  steps: [tap("Log contact")],
  settle: "What happened",
});

export const pending = scene("contact-log-pending", {
  title: "Saving a contact with the dialog controls disabled",
  covers: log("pending-kin-clients-touchsave", "pending-kin-clients-touchsave-2"),
  open: webOnly,
  rules: [hold("kin.work.logTouch")],
  steps: [tap("Log contact"), note, tap("Log it"), checkDisabled("button:Cancel")],
  settle: [disabled("button:Log it")],
});
