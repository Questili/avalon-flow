import {
  type AvalonOrgId,
  AvalonMessageId,
  type ModelSelection,
  ProviderInstanceId,
  type ServerSettingsPatch,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as Chat from "../chat/AvalonChatServiceKey.ts";
import { holdIfQuiet } from "../triggers/quietHold.ts";
import { findProviderModel, hasFinalModelList } from "./leadModels.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";

const refusedModelNotice = (provider: string, model: string) =>
  `${provider} on this server doesn't offer ${model}, so Avalon Flow stopped offering it. If that changes, turn it back on in Settings › Providers.`;
const offeredAgainNotice = (provider: string, model: string) =>
  `${provider} offers ${model} again, so it's back on.`;

/**
 * A model this server's provider refused: hidden in the owner's model list with when and why, so
 * every picker, the helper rule and `orchestrator_capabilities` leave it out, and the owner told
 * once. One its full model list lacked comes back, told once, when that list offers it again.
 */
export class AvalonRefusedModels extends Context.Service<
  AvalonRefusedModels,
  {
    /** False when the model was already hidden (by the owner or an earlier refusal). */
    readonly refused: (input: {
      readonly orgId: AvalonOrgId;
      readonly selection: ModelSelection;
      readonly kind: ModelRefusalKind;
    }) => Effect.Effect<boolean>;
    /** Brings back every model its provider's full list refused and now offers; true if any. */
    readonly relisted: (input: { readonly orgId: AvalonOrgId }) => Effect.Effect<boolean>;
  }
>()("t3/avalon/lead/refusedModels/AvalonRefusedModels") {}

type ModelRefusalKind = NonNullable<
  NonNullable<ServerSettingsPatch["setModelsHidden"]>[number]["refusalKind"]
>;
type Preferences = {
  readonly refusedAt?: Readonly<Record<string, number>>;
  readonly refusedKind?: Readonly<Record<string, ModelRefusalKind>>;
};
/** The models the full list refused on one provider instance, with when. */
const listRefusals = (preferences: Preferences | undefined) =>
  Object.entries(preferences?.refusedKind ?? {}).flatMap(([slug, kind]) => {
    const at = preferences?.refusedAt?.[slug];
    return kind === "list" && at !== undefined ? [{ slug, at }] : [];
  });

// Settings and providers are read where it runs: Avalon's services are built before the server's.
const make = Effect.gen(function* () {
  const chat = yield* Chat.AvalonChatService;
  const sql = yield* SqlClient.SqlClient;
  // One read-then-write at a time, so failures at once record and tell once, and so does a return.
  const lock = yield* Semaphore.make(1);

  const tell = Effect.fn("AvalonRefusedModels.tell")(function* (
    orgId: AvalonOrgId,
    messageId: string,
    body: string,
  ) {
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead === undefined) return;
    const held = yield* holdIfQuiet({
      orgId,
      chatId: lead.ownerChatId,
      personId: lead.ownerPersonId,
      kind: "refused_model",
      body,
      audience: "owner",
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    if (held) return;
    yield* chat.notice({
      orgId,
      chatId: lead.ownerChatId,
      messageId: AvalonMessageId.make(messageId),
      audience: "owner",
      body,
    });
  });

  const refused = Effect.fn("AvalonRefusedModels.refused")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly selection: ModelSelection;
      readonly kind: ModelRefusalKind;
    }) {
      const { instanceId, model: asked } = input.selection;
      const host = yield* Effect.serviceOption(ServerSettingsService);
      if (Option.isNone(host)) return false;
      const settings = host.value;
      const registry = yield* Effect.serviceOption(ProviderRegistry);
      const providers = Option.isSome(registry) ? yield* registry.value.getProviders : [];
      const provider = providers.find((entry) => entry.instanceId === instanceId);
      const listed = findProviderModel(provider?.models ?? [], asked);
      // A model the owner added by hand stays theirs to remove.
      if (listed?.isCustom === true) return false;
      const model = { slug: listed?.slug ?? asked, name: listed?.name ?? asked };
      const at = yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* settings.getSettings;
          if (current.providerModelPreferences?.[instanceId]?.hiddenModels.includes(model.slug))
            return undefined;
          const now = yield* Clock.currentTimeMillis;
          yield* settings.updateSettings({
            setModelsHidden: [
              {
                provider: instanceId,
                model: model.slug,
                hidden: true,
                refusedAt: now,
                refusalKind: input.kind,
              },
            ],
          });
          return now;
        }),
      );
      if (at === undefined) return false;
      yield* tell(
        input.orgId,
        `${STORED_ID.refusedModel}${instanceId}:${model.slug}:${at}`,
        refusedModelNotice(provider?.displayName ?? instanceId, model.name),
      );
      return true;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon could not record a model the provider refused", { cause }).pipe(
        Effect.as(false),
      ),
    ),
  );

  const relisted = Effect.fn("AvalonRefusedModels.relisted")(
    function* (input: { readonly orgId: AvalonOrgId }) {
      const host = yield* Effect.serviceOption(ServerSettingsService);
      const registry = yield* Effect.serviceOption(ProviderRegistry);
      if (Option.isNone(host) || Option.isNone(registry)) return false;
      const settings = host.value;
      const refusedOn = (preferences: Readonly<Record<string, Preferences>> | null | undefined) =>
        Object.entries(preferences ?? {}).filter(([, one]) => listRefusals(one).length > 0);
      if (refusedOn((yield* settings.getSettings).providerModelPreferences).length === 0)
        return false;
      const providers = yield* registry.value.getProviders;
      const back = yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const found = refusedOn((yield* settings.getSettings).providerModelPreferences).flatMap(
            ([instanceId, preferences]) => {
              const provider = providers.find((entry) => entry.instanceId === instanceId);
              if (provider === undefined || !hasFinalModelList(provider)) return [];
              return listRefusals(preferences).flatMap(({ slug, at }) => {
                // The refusal keeps the slug that was asked; the list may know it by an alias.
                const listed = findProviderModel(provider.models, slug);
                return listed === undefined || listed.isCustom === true
                  ? []
                  : [
                      {
                        instanceId,
                        slug,
                        at,
                        provider: provider.displayName ?? instanceId,
                        listed,
                      },
                    ];
              });
            },
          );
          if (found.length === 0) return found;
          // `ifRefusedBy` leaves anything but a list refusal hidden, the owner's own hide included.
          yield* settings.updateSettings({
            setModelsHidden: found.map(({ instanceId, slug }) => ({
              provider: ProviderInstanceId.make(instanceId),
              model: slug,
              hidden: false,
              ifRefusedBy: "list" as const,
            })),
          });
          return found;
        }),
      );
      for (const one of back) {
        yield* Effect.logInfo("Avalon brought back a model its provider's list offers again", {
          instanceId: one.instanceId,
          model: one.slug,
        });
        yield* tell(
          input.orgId,
          `${STORED_ID.relistedModel}${one.instanceId}:${one.slug}:${one.at}`,
          offeredAgainNotice(one.provider, one.listed.name),
        );
      }
      return back.length > 0;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon could not check model refusals against their providers", {
        cause,
      }).pipe(Effect.as(false)),
    ),
  );

  return AvalonRefusedModels.of({ refused, relisted });
});

export const layer = Layer.effect(AvalonRefusedModels, make);
