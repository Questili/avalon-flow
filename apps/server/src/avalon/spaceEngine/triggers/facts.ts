import { AvalonEngineTriggerWhen } from "@t3tools/contracts/avalonEngineTriggers";
import * as Schema from "effect/Schema";

const [Added, Given, Stage, Late, Figure] = AvalonEngineTriggerWhen.members;
const Names = Schema.Array(Schema.String);

/** What happened, in the trigger's own terms. Words are written later, for whoever reads them. */
export const Fact = Schema.Union([
  Schema.TaggedStruct("record", {
    recordId: Schema.String,
    when: Schema.Union([Added, Given, Stage, Late]),
    /** For a late record: the date it is late against, whom it waits on, and by which wait. */
    due: Schema.optional(Schema.String),
    holders: Schema.optional(Names),
    wait: Schema.optional(Schema.String),
    /** Whose change it was. Who did something isn't told of it. */
    by: Schema.optional(Schema.String),
    /** Whom it put in the field, and those among them who had it or added it before. */
    given: Schema.optional(Schema.Struct({ to: Names, back: Names })),
  }),
  Schema.TaggedStruct("figure", {
    ask: Schema.Struct({
      name: Schema.String,
      from: Schema.optionalKey(Schema.String),
      before: Schema.optionalKey(Schema.String),
      by: Schema.optionalKey(Schema.String),
    }),
    when: Figure,
    value: Schema.Finite,
    home: Schema.String,
  }),
]);
export type Fact = typeof Fact.Type;
export type RecordFact = Extract<Fact, { readonly _tag: "record" }>;

const Facts = Schema.fromJsonString(Schema.Array(Fact));
export const encodeFacts = Schema.encodeSync(Facts);
export const decodeFacts = Schema.decodeUnknownEffect(Facts);
