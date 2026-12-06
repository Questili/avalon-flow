import { KinConnectionId, KinConnectionsView, KinPeopleListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { answer, settings } from "./fixtures.ts";

const listWire = Schema.toCodecJson(KinConnectionsView);
const peopleWire = Schema.toCodecJson(KinPeopleListResult);
const mailboxId = Schema.decodeSync(KinConnectionId);
const decodeConnections = Schema.decodeUnknownSync(listWire);
const decodePeople = Schema.decodeUnknownSync(peopleWire);
const encodeConnections = Schema.encodeSync(listWire);
const account = "zoya@paper.example";

export default settings({
  name: "connection-teammate-mail-lapsed",
  title: "Connections: a teammate needs to sign their own mailbox in again",
  page: "connections",
  covers: ["web.your-own-mailbox.variant-mailbox-state-needs-sign-in"],
  setup: async (sim) => {
    const list = decodeConnections(await sim.rpc("owner", "kin.connections.list"));
    const people = decodePeople(await sim.rpc("owner", "kin.people.list"));
    const teammate = people.people.find(({ displayName }) => displayName === "Zoya Sheikh");
    if (teammate === undefined) throw new Error("Expected the lifecycle teammate");
    const payload = encodeConnections({
      ...list,
      mailboxes: [
        {
          personId: teammate.personId,
          connectionId: mailboxId("conn_settings_zoya_paper"),
          account,
          state: "needs_sign_in",
        },
      ],
    });
    await sim.setRules([answer("kin.connections.list", payload)]);
  },
  text: "Needs signing in again",
});
