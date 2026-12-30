import { createAvalonOutboxRetry } from "@t3tools/client-runtime/avalon/avalonOutboxRetry";
import { AvalonChatId, AvalonWidgetsActInput } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { avalonActionDelivery } from "./avalonPushPayload";

const AvalonAnswer = Schema.Struct({
  environmentId: EnvironmentId,
  chatId: Schema.NullOr(AvalonChatId),
  input: AvalonWidgetsActInput,
});
export type AvalonAnswer = typeof AvalonAnswer.Type;

const decodeAnswer = Schema.decodeUnknownOption(AvalonAnswer);
const decodeFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ version: Schema.Literal(1), answers: Schema.Array(Schema.Unknown) }),
  ),
);

export type AvalonAnswerOutcome =
  | { readonly _tag: "posted" }
  /** No answer from the host: it waits and goes again under the same id. */
  | { readonly _tag: "offline" }
  | { readonly _tag: "refused"; readonly failure: { readonly message: string } };

/** An act with no reply by then waits for the next try; the host's dedupe makes that safe. */
const ACT_TIMEOUT_MS = 30_000;
const OFFLINE: AvalonAnswerOutcome = { _tag: "offline" };

const answerInTime = (act: Promise<AvalonAnswerOutcome>): Promise<AvalonAnswerOutcome> => {
  const late = Promise.withResolvers<AvalonAnswerOutcome>();
  const cancel = scheduleAvalonBounded({ delayMs: ACT_TIMEOUT_MS, maxRuns: 1 }, () =>
    late.resolve(OFFLINE),
  );
  return Promise.race([act.catch(() => OFFLINE), late.promise]).finally(cancel);
};

const EMPTY: ReadonlyArray<AvalonAnswer> = [];

/**
 * Answers tapped on a notification, kept in this phone's files until the host has them. The host
 * dedupes on `clientActionId`, so one resent after a lost reply or a restart acts once.
 */
export function createAvalonAnswerDelivery(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: {
    readonly load: () => Promise<string | null>;
    readonly save: (payload: string) => Promise<void>;
  };
  /** The Avalon host as this phone knows it now; null until it does. */
  readonly host: () => EnvironmentId | null;
  /** That host is connected and has said who this session is. */
  readonly ready: (environmentId: EnvironmentId) => boolean;
  readonly act: (answer: AvalonAnswer) => Promise<AvalonAnswerOutcome>;
  /** It won't be sent: `failure` is the host's refusal, null when it was for another host. */
  readonly tell: (answer: AvalonAnswer, failure: { readonly message: string } | null) => void;
  readonly isForeground: () => boolean;
}) {
  const waitingAtom = Atom.make<ReadonlyArray<AvalonAnswer>>(EMPTY).pipe(
    Atom.keepAlive,
    Atom.withLabel("avalon:answers:waiting"),
  );
  const answers = new Map<string, AvalonAnswer>();
  const inFlight = new Set<string>();
  const forgotten = new Set<EnvironmentId>();
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();

  const publish = () =>
    options.registry.set(waitingAtom, answers.size === 0 ? EMPTY : [...answers.values()]);

  const persist = (): Promise<void> => {
    const write = () =>
      options.storage.save(JSON.stringify({ version: 1, answers: [...answers.values()] }));
    const next = writes.then(write, write);
    writes = next.catch(() => undefined);
    return next;
  };
  const persistOrWarn = () =>
    persist().catch((cause: unknown) => console.warn("Saving an Avalon answer failed", cause));

  const load = (): Promise<void> =>
    (loaded ??= options.storage
      .load()
      .then((payload) => {
        const file = payload === null ? null : decodeFile(payload);
        if (file === null || file._tag === "None") return;
        for (const raw of file.value.answers) {
          const answer = decodeAnswer(raw);
          if (answer._tag === "None" || forgotten.has(answer.value.environmentId)) continue;
          const id = answer.value.input.clientActionId;
          if (!answers.has(id)) answers.set(id, answer.value);
        }
        publish();
      })
      .catch((cause: unknown) => console.warn("Reading Avalon answers failed", cause)));

  const settle = async (id: string) => {
    answers.delete(id);
    publish();
    await persistOrWarn();
  };

  const deliverOne = async (id: string, answer: AvalonAnswer) => {
    const step = avalonActionDelivery({
      hostEnvironmentId: options.host(),
      targetEnvironmentId: answer.environmentId,
      connected: options.ready(answer.environmentId),
      inFlight: inFlight.has(id),
    });
    if (step === "wait") return;
    if (step === "drop") {
      options.tell(answer, null);
      return settle(id);
    }
    inFlight.add(id);
    const outcome = await answerInTime(options.act(answer)).finally(() => inFlight.delete(id));
    // Its session ended meanwhile: whoever is here now didn't answer it.
    if (answers.get(id) !== answer || outcome._tag === "offline") return;
    if (outcome._tag === "refused") options.tell(answer, outcome.failure);
    return settle(id);
  };

  const retry = createAvalonOutboxRetry({
    isForeground: options.isForeground,
    deliver: async () => {
      await load();
      await Promise.all([...answers].map(([id, answer]) => deliverOne(id, answer)));
      return [...answers.values()].some((answer) => options.ready(answer.environmentId));
    },
  });

  return {
    waitingAtom,
    post: async (answer: AvalonAnswer): Promise<void> => {
      forgotten.delete(answer.environmentId);
      answers.set(answer.input.clientActionId, answer);
      publish();
      await load();
      await persistOrWarn();
      await retry.run();
    },
    /** The host, or whether it is ready, changed. */
    hostChanged: (): Promise<void> => {
      const host = options.host();
      return retry.sessionsChanged(
        new Set(host === null ? [] : [`${host}\u0000${options.ready(host)}`]),
      );
    },
    resume: retry.resume,
    pause: retry.pause,
    /** The session ended or another person joined: nothing they answered goes out. */
    clearEnvironment: async (environmentId: EnvironmentId): Promise<void> => {
      forgotten.add(environmentId);
      for (const [id, answer] of answers) {
        if (answer.environmentId === environmentId) answers.delete(id);
      }
      publish();
      await load();
      await persist();
    },
  };
}
