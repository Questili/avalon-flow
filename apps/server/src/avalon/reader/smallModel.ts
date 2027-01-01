import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { runningCompanyKey } from "../people/companyKey.ts";

export class SmallModelUnavailable extends Schema.TaggedError<SmallModelUnavailable>()(
  "SmallModelUnavailable",
  {
    generationDetail: Schema.optionalKey(Schema.String),
    /** There is no model to ask, so asking again soon won't help. */
    isMissing: Schema.optionalKey(Schema.Literal(true)),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

export class SmallModelUnparsable extends Schema.TaggedError<SmallModelUnparsable>()(
  "SmallModelUnparsable",
  {},
) {}

const smallModelPrompt = (instruction: string, label: string, json: string) =>
  `${instruction}\n\n${label} (JSON data):\n${json}`;

export type SmallModelAsk<S extends Schema.Decoder<unknown>> = {
  readonly instruction: string;
  readonly label: string;
  readonly data: Effect.Effect<string, Schema.SchemaError>;
  readonly schema: S;
  readonly directoryPrefix: string;
};

export const makeSmallModel = Effect.gen(function* () {
  const generation = yield* TextGeneration.TextGeneration;
  const fs = yield* FileSystem.FileSystem;
  const key = yield* runningCompanyKey;

  return Effect.fn("AvalonSmallModel.ask")(function* <S extends Schema.Decoder<unknown>, E>(
    input: SmallModelAsk<S> & { readonly modelSelection: Effect.Effect<ModelSelection, E> },
  ) {
    if (generation.generateStructuredText === undefined) return yield* new SmallModelUnavailable();
    const modelSelection = yield* input.modelSelection.pipe(
      Effect.mapError((cause) => new SmallModelUnavailable({ cause })),
    );
    const onPlan = Option.isNone(key)
      ? undefined
      : (yield* key.value.rule)(modelSelection.instanceId);
    if (onPlan !== undefined)
      return yield* new SmallModelUnavailable({ generationDetail: onPlan, isMissing: true });
    const cwd = yield* fs
      .makeTempDirectoryScoped({ prefix: input.directoryPrefix })
      .pipe(Effect.mapError((cause) => new SmallModelUnavailable({ cause })));
    const json = yield* input.data.pipe(
      Effect.mapError((cause) => new SmallModelUnavailable({ cause })),
    );
    return yield* generation
      .generateStructuredText({
        cwd,
        prompt: smallModelPrompt(input.instruction, input.label, json),
        outputSchema: input.schema,
        modelSelection,
      })
      .pipe(
        Effect.withTracerEnabled(false),
        Effect.mapError((error) =>
          Schema.isSchemaError(error.cause)
            ? new SmallModelUnparsable()
            : new SmallModelUnavailable({ generationDetail: error.detail }),
        ),
      );
  }, Effect.scoped);
});
