import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { cutText } from "../text.ts";

export class ContextRegistryError extends Schema.TaggedError<ContextRegistryError>()(
  "ContextRegistryError",
  {
    reason: Schema.String,
    providerId: Schema.optional(Schema.String),
  },
) {}

export interface ContextEntry<Meta = unknown> {
  readonly text: string;
  /** Whether this entry counts against `maxStaticChars` ("static") or `maxDynamicChars` ("dynamic"). */
  readonly bucket: "static" | "dynamic";
  /** Optional caller-defined structured metadata (e.g. placement, delta section, fingerprint key). */
  readonly meta?: Meta | undefined;
}

export interface ContextProvider<Ctx = unknown, E = never, R = never, Meta = unknown> {
  readonly id: string;
  readonly priority: number;
  /** Explicit scopes required to admit this provider (pass `[]` for public providers). */
  readonly requiredScopes: ReadonlyArray<string>;
  /** When true, a failing `entries` aborts assembly instead of being isolated in `failedProviderIds`. */
  readonly required?: boolean | undefined;
  readonly entries?:
    | ((ctx: Ctx) => Effect.Effect<ReadonlyArray<ContextEntry<Meta>>, E, R>)
    | undefined;
}

export interface AssembleInput<Ctx> {
  readonly context: Ctx;
  readonly allowedScopes: ReadonlySet<string> | ReadonlyArray<string>;
  readonly maxStaticChars: number;
  readonly maxDynamicChars: number;
}

export interface AssembledEntry<Meta = unknown> {
  readonly providerId: string;
  readonly priority: number;
  readonly bucket: "static" | "dynamic";
  readonly text: string;
  readonly truncated: boolean;
  readonly meta?: Meta | undefined;
}

export interface AssembledContext<Meta = unknown> {
  readonly entries: ReadonlyArray<AssembledEntry<Meta>>;
  readonly admittedProviderIds: ReadonlyArray<string>;
  readonly omittedProviderIds: ReadonlyArray<string>;
  readonly failedProviderIds: ReadonlyArray<string>;
}

export interface ContextRegistryShape<Ctx = unknown, E = never, R = never, Meta = unknown> {
  readonly register: (
    provider: ContextProvider<Ctx, E, R, Meta>,
  ) => Effect.Effect<void, ContextRegistryError>;
  readonly assemble: (
    input: AssembleInput<Ctx>,
  ) => Effect.Effect<AssembledContext<Meta>, E | ContextRegistryError, R>;
}

const PROVIDER_ID_PATTERN = /^[a-z0-9_.-]+$/;

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const compareProviders = (
  a: { readonly priority: number; readonly id: string },
  b: { readonly priority: number; readonly id: string },
): number => (a.priority !== b.priority ? a.priority - b.priority : compareStrings(a.id, b.id));

const hasAllScopes = (
  requiredScopes: ReadonlyArray<string>,
  allowed: ReadonlySet<string>,
): boolean => {
  for (const scope of requiredScopes) {
    if (!allowed.has(scope)) return false;
  }
  return true;
};

interface EntryCandidate<Meta> {
  readonly providerId: string;
  readonly priority: number;
  readonly bucket: "static" | "dynamic";
  readonly text: string;
  readonly meta?: Meta | undefined;
}

const budgetEntries = <Meta>(
  candidates: ReadonlyArray<EntryCandidate<Meta>>,
  initialStaticRemaining: number,
  initialDynamicRemaining: number,
): ReadonlyArray<AssembledEntry<Meta>> => {
  if (candidates.length === 0) return [];

  const entries: Array<AssembledEntry<Meta>> = [];
  let remainingStatic = initialStaticRemaining;
  let remainingDynamic = initialDynamicRemaining;
  let staticExhausted = false;
  let dynamicExhausted = false;

  for (const candidate of candidates) {
    const isStatic = candidate.bucket === "static";
    if (isStatic ? staticExhausted : dynamicExhausted) continue;

    const remaining = isStatic ? remainingStatic : remainingDynamic;

    if (candidate.text.length <= remaining) {
      entries.push({
        providerId: candidate.providerId,
        priority: candidate.priority,
        bucket: candidate.bucket,
        text: candidate.text,
        truncated: false,
        ...(candidate.meta === undefined ? {} : { meta: candidate.meta }),
      });
      if (isStatic) remainingStatic -= candidate.text.length;
      else remainingDynamic -= candidate.text.length;
    } else {
      if (isStatic) staticExhausted = true;
      else dynamicExhausted = true;
      if (remaining > 0) {
        const clipped = cutText(candidate.text, remaining);
        if (clipped.length > 0) {
          entries.push({
            providerId: candidate.providerId,
            priority: candidate.priority,
            bucket: candidate.bucket,
            text: clipped,
            truncated: true,
            ...(candidate.meta === undefined ? {} : { meta: candidate.meta }),
          });
          if (isStatic) remainingStatic -= clipped.length;
          else remainingDynamic -= clipped.length;
        }
      }
    }
  }

  return entries;
};

export const makeContextRegistry = Effect.fn("ContextRegistry.make")(function* <
  Ctx = unknown,
  E = never,
  R = never,
  Meta = unknown,
>(initialProviders: ReadonlyArray<ContextProvider<Ctx, E, R, Meta>> = []) {
  const providersRef = yield* Ref.make<ReadonlyMap<string, ContextProvider<Ctx, E, R, Meta>>>(
    new Map(),
  );

  const register = Effect.fn("ContextRegistry.register")(function* (
    provider: ContextProvider<Ctx, E, R, Meta>,
  ) {
    if (!PROVIDER_ID_PATTERN.test(provider.id)) {
      return yield* new ContextRegistryError({
        reason: `Provider id "${provider.id}" must match /^[a-z0-9_.-]+$/`,
        providerId: provider.id,
      });
    }
    if (!Number.isFinite(provider.priority)) {
      return yield* new ContextRegistryError({
        reason: `Provider "${provider.id}" priority must be a finite number`,
        providerId: provider.id,
      });
    }

    const duplicate = yield* Ref.modify(providersRef, (current) => {
      if (current.has(provider.id)) {
        return [true, current] as const;
      }
      const next = new Map(current);
      next.set(provider.id, provider);
      return [false, next] as const;
    });
    if (duplicate) {
      return yield* new ContextRegistryError({
        reason: `Provider "${provider.id}" is already registered`,
        providerId: provider.id,
      });
    }
  });

  for (const provider of initialProviders) {
    yield* register(provider);
  }

  const assemble = Effect.fn("ContextRegistry.assemble")(function* (input: AssembleInput<Ctx>) {
    if (
      !Number.isInteger(input.maxStaticChars) ||
      input.maxStaticChars < 0 ||
      !Number.isInteger(input.maxDynamicChars) ||
      input.maxDynamicChars < 0
    ) {
      return yield* new ContextRegistryError({
        reason: "Character budgets must be non-negative integers",
      });
    }

    const allowed =
      input.allowedScopes instanceof Set ? input.allowedScopes : new Set(input.allowedScopes);

    const ordered = [...(yield* Ref.get(providersRef)).values()].toSorted(compareProviders);

    const admitted: Array<ContextProvider<Ctx, E, R, Meta>> = [];
    const omittedProviderIds: Array<string> = [];

    for (const provider of ordered) {
      if (hasAllScopes(provider.requiredScopes, allowed)) {
        admitted.push(provider);
      } else {
        omittedProviderIds.push(provider.id);
      }
    }

    const entryCandidates: Array<EntryCandidate<Meta>> = [];
    const failedProviderIds: Array<string> = [];

    for (const provider of admitted) {
      if (provider.entries !== undefined) {
        const exit = yield* Effect.exit(provider.entries(input.context));
        if (Exit.isFailure(exit)) {
          if (Cause.hasInterruptsOnly(exit.cause) || provider.required === true) {
            return yield* Effect.failCause(exit.cause);
          }
          failedProviderIds.push(provider.id);
        } else {
          for (const entry of exit.value) {
            entryCandidates.push({
              providerId: provider.id,
              priority: provider.priority,
              bucket: entry.bucket,
              text: entry.text,
              ...(entry.meta === undefined ? {} : { meta: entry.meta }),
            });
          }
        }
      }
    }

    return {
      entries: budgetEntries(entryCandidates, input.maxStaticChars, input.maxDynamicChars),
      admittedProviderIds: admitted.map((provider) => provider.id),
      omittedProviderIds,
      failedProviderIds,
    } satisfies AssembledContext<Meta>;
  });

  return {
    register,
    assemble,
  } satisfies ContextRegistryShape<Ctx, E, R, Meta>;
});
