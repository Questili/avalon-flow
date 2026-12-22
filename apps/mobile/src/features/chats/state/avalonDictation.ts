import { avalonComposerDraftGoesWith } from "@t3tools/client-runtime/avalon/avalonDraft";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";

import { appAtomRegistry } from "../../../state/atom-registry";
import { voiceInputAtom } from "../../voice-input/VoiceInputProvider";

// A recording a chat keeps goes with that chat's drafts: the next person never hears or sends it.
avalonSessionEnds.register({
  name: "dictation",
  evict: ({ orgId, reason }) => {
    if (reason === "session_lapsed") return;
    const { session } = appAtomRegistry.get(voiceInputAtom);
    const { ownerKey } = session;
    if (ownerKey !== null && avalonComposerDraftGoesWith(ownerKey, orgId)) session.cancel(ownerKey);
  },
});
