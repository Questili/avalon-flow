import { answer, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "team-invite-ready",
  title: "Team: invite link is ready to copy",
  page: "team",
  covers: ["web.add-teammate-dialog.dialog-2", "web.add-teammate-dialog.banner-warning-2"],
  rules: [
    answer("kin.people.createInvite", {
      inviteId: "settings-wren-link",
      secret: "settings-proof-not-a-real-invite",
      displayName: "Wren Bell",
      handle: "wren-bell",
      expiresAt: "2099-01-01T00:00:00.000Z",
    }),
  ],
  phone: "Settings → Team → Add teammate → Wren Bell → Make link",
  steps: [tap("Add teammate"), type("Their name", "Wren Bell"), tap("Make link")],
  text: "Send this link to Wren Bell",
});
