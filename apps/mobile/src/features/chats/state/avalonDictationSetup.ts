import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { mobilePreferencesAtom } from "../../../state/preferences";
import {
  voiceGrantAtom,
  voiceRouteAtom,
  voiceSpeechStatusAtom,
} from "../../voice-input/voiceDestination";
import {
  localVoiceTranscriberAtom,
  voiceInputAvailableAtom,
} from "../../voice-input/VoiceInputProvider";
import { avalonDictationMissing } from "./avalonDictationMissing";

export const avalonDictationMissingAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  const destination = get(voiceGrantAtom)?.destination ?? null;
  const local = get(localVoiceTranscriberAtom);
  const status =
    destination?.kind === "environment"
      ? AsyncResult.getOrElse(get(voiceSpeechStatusAtom(destination.environmentId)), () => null)
      : null;
  return avalonDictationMissing({
    enabled: AsyncResult.isSuccess(preferences) && preferences.value.dictationEnabled !== false,
    ready: get(voiceInputAvailableAtom),
    destination: destination?.kind ?? null,
    phoneCan: local === "checking" ? null : local !== null,
    reachable: Boolean(get(voiceRouteAtom)?.transcriber),
    supported: status?.supported === true,
  });
}).pipe(Atom.withLabel("avalon:dictation-missing"));
