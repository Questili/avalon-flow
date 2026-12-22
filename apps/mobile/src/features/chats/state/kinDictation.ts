import { kinComposerDraftGoesWith } from "@t3tools/client-runtime/kin/kinDraft";
import { kinSessionEnds } from "@t3tools/client-runtime/kin/kinSessionEnd";

import { appAtomRegistry } from "../../../state/atom-registry";
import { voiceInputAtom } from "../../voice-input/VoiceInputProvider";

// A recording a chat keeps goes with that chat's drafts: the next person never hears or sends it.
kinSessionEnds.register({
  name: "dictation",
  evict: ({ orgId, reason }) => {
    if (reason === "session_lapsed") return;
    const { session } = appAtomRegistry.get(voiceInputAtom);
    const { ownerKey } = session;
    if (ownerKey !== null && kinComposerDraftGoesWith(ownerKey, orgId)) session.cancel(ownerKey);
  },
});
