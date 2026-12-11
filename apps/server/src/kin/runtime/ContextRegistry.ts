import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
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

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly category?: string | undefined;
  readonly alwaysLoaded?: boolean | undefined;
}

export interface ContextProvider<Ctx = unknown, E = never, R = never> {
  readonly id: string;
  readonly priority: number;
  /** Explicit scopes required to admit this provider (pass `[]` for public providers). */
  readonly requiredScopes: ReadonlyArray<string>;
  /** When true, a failing `dynamicSlice` aborts assembly instead of being isolated in `failedProviderIds`. */
  readonly required?: boolean | undefined;
  readonly staticPrefix?: ((ctx: Ctx) => Effect.Effect<string | undefined, E, R>) | undefined;
  readonly dynamicSlice?: ((ctx: Ctx) => Effect.Effect<string | undefined, E, R>) | undefined;
  readonly tools?: ((ctx: Ctx) => ReadonlyArray<ToolSpec>) | undefined;
}

export interface AssembleInput<Ctx> {
  readonly context: Ctx;
  readonly allowedScopes: ReadonlySet<string> | ReadonlyArray<string>;
  readonly maxStaticChars: number;
  readonly maxDynamicChars: number;
}

export interface AssembledSection {
  readonly providerId: string;
  readonly priority: number;
  readonly chars: number;
  readonly truncated: boolean;
}

export interface AssembledContext {
  readonly staticPrefix: string;
  readonly dynamicSlice: string;
  readonly tools: ReadonlyArray<ToolSpec>;
  readonly admittedProviderIds: ReadonlyArray<string>;
  readonly omittedProviderIds: ReadonlyArray<string>;
  readonly failedProviderIds: ReadonlyArray<string>;
  readonly staticSections: ReadonlyArray<AssembledSection>;
  readonly dynamicSections: ReadonlyArray<AssembledSection>;
  readonly staticTruncated: boolean;
  readonly dynamicTruncated: boolean;
}

export interface ContextRegistryShape<Ctx = unknown, E = never, R = never> {
  readonly register: (
    provider: ContextProvider<Ctx, E, R>,
  ) => Effect.Effect<void, ContextRegistryError>;
  readonly list: () => Effect.Effect<ReadonlyArray<string>>;
  readonly assemble: (
    input: AssembleInput<Ctx>,
  ) => Effect.Effect<AssembledContext, E | ContextRegistryError, R>;
}

export class ContextRegistry extends Context.Service<
  ContextRegistry,
  ContextRegistryShape<unknown, never, never>
>()("t3/kin/runtime/ContextRegistry") {}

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

const toolSpecsEqual = (a: ToolSpec, b: ToolSpec): boolean =>
  a.name === b.name &&
  a.description === b.description &&
  a.category === b.category &&
  a.alwaysLoaded === b.alwaysLoaded;

const sanitizeSectionContent = (text: string): string =>
  text.replaceAll("<!--", "<!\\--").replaceAll("-->", "--\\>");

const SECTION_SEPARATOR = "\n\n";

interface SectionCandidate {
  readonly providerId: string;
  readonly priority: number;
  readonly text: string;
}

const renderSections = (
  candidates: ReadonlyArray<SectionCandidate>,
  maxChars: number,
): {
  readonly text: string;
  readonly sections: ReadonlyArray<AssembledSection>;
  readonly truncated: boolean;
} => {
  if (candidates.length === 0) {
    return { text: "", sections: [], truncated: false };
  }
  if (maxChars <= 0) {
    return { text: "", sections: [], truncated: true };
  }

  const parts: Array<string> = [];
  const sections: Array<AssembledSection> = [];
  let used = 0;
  let truncated = false;

  for (const candidate of candidates) {
    const body = sanitizeSectionContent(candidate.text);
    const block = `<!-- section:${candidate.providerId} -->\n${body}\n<!-- /section:${candidate.providerId} -->`;
    const sepLen = parts.length === 0 ? 0 : SECTION_SEPARATOR.length;
    const remaining = maxChars - used - sepLen;

    if (remaining <= 0) {
      truncated = true;
      break;
    }

    if (block.length <= remaining) {
      parts.push(block);
      used += sepLen + block.length;
      sections.push({
        providerId: candidate.providerId,
        priority: candidate.priority,
        chars: block.length,
        truncated: false,
      });
    } else {
      const clipped = cutText(block, remaining);
      if (clipped.length > 0) {
        parts.push(clipped);
        used += sepLen + clipped.length;
        sections.push({
          providerId: candidate.providerId,
          priority: candidate.priority,
          chars: clipped.length,
          truncated: true,
        });
      }
      truncated = true;
      break;
    }
  }

  return {
    text: parts.join(SECTION_SEPARATOR),
    sections,
    truncated,
  };
};

export const makeContextRegistry = Effect.fn("ContextRegistry.make")(function* <
  Ctx = unknown,
  E = never,
  R = never,
>(initialProviders: ReadonlyArray<ContextProvider<Ctx, E, R>> = []) {
  const providersRef = yield* Ref.make<ReadonlyMap<string, ContextProvider<Ctx, E, R>>>(new Map());

  const register = Effect.fn("ContextRegistry.register")(function* (
    provider: ContextProvider<Ctx, E, R>,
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

  const list = Effect.fn("ContextRegistry.list")(function* () {
    const map = yield* Ref.get(providersRef);
    return [...map.values()].toSorted(compareProviders).map((provider) => provider.id);
  });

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

    const admitted: Array<ContextProvider<Ctx, E, R>> = [];
    const omittedProviderIds: Array<string> = [];

    for (const provider of ordered) {
      if (hasAllScopes(provider.requiredScopes, allowed)) {
        admitted.push(provider);
      } else {
        omittedProviderIds.push(provider.id);
      }
    }

    const staticCandidates: Array<SectionCandidate> = [];
    const dynamicCandidates: Array<SectionCandidate> = [];
    const failedProviderIds: Array<string> = [];
    const toolMap = new Map<string, ToolSpec>();

    for (const provider of admitted) {
      if (provider.staticPrefix !== undefined) {
        const raw = yield* provider.staticPrefix(input.context);
        const trimmed = raw?.trim();
        if (trimmed !== undefined && trimmed.length > 0) {
          staticCandidates.push({
            providerId: provider.id,
            priority: provider.priority,
            text: trimmed,
          });
        }
      }

      if (provider.dynamicSlice !== undefined) {
        const exit = yield* Effect.exit(provider.dynamicSlice(input.context));
        if (Exit.isFailure(exit)) {
          if (Cause.hasInterruptsOnly(exit.cause) || provider.required === true) {
            return yield* Effect.failCause(exit.cause);
          }
          failedProviderIds.push(provider.id);
        } else {
          const trimmed = exit.value?.trim();
          if (trimmed !== undefined && trimmed.length > 0) {
            dynamicCandidates.push({
              providerId: provider.id,
              priority: provider.priority,
              text: trimmed,
            });
          }
        }
      }

      if (provider.tools !== undefined) {
        for (const tool of provider.tools(input.context)) {
          const existing = toolMap.get(tool.name);
          if (existing !== undefined) {
            if (!toolSpecsEqual(existing, tool)) {
              return yield* new ContextRegistryError({
                reason: `Conflicting tool spec for "${tool.name}"`,
                providerId: provider.id,
              });
            }
          } else {
            toolMap.set(tool.name, tool);
          }
        }
      }
    }

    const renderedStatic = renderSections(staticCandidates, input.maxStaticChars);
    const renderedDynamic = renderSections(dynamicCandidates, input.maxDynamicChars);
    const tools = [...toolMap.values()].toSorted((a, b) => compareStrings(a.name, b.name));

    return {
      staticPrefix: renderedStatic.text,
      dynamicSlice: renderedDynamic.text,
      tools,
      admittedProviderIds: admitted.map((provider) => provider.id),
      omittedProviderIds,
      failedProviderIds,
      staticSections: renderedStatic.sections,
      dynamicSections: renderedDynamic.sections,
      staticTruncated: renderedStatic.truncated,
      dynamicTruncated: renderedDynamic.truncated,
    } satisfies AssembledContext;
  });

  return {
    register,
    list,
    assemble,
  } satisfies ContextRegistryShape<Ctx, E, R>;
});
