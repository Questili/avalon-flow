import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DEFAULT_SERVER_SETTINGS,
  AVALON_HOST_POLICY,
  managedCapabilityDenial,
  ManagedPolicyDocument,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import installedPolicy from "../../../../ops/avalon/host/policy.json" with { type: "json" };
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as HostPolicy from "./hostPolicy.ts";

const decodePolicy = Schema.decodeUnknownEffect(ManagedPolicyDocument);

const policyUnder = (enabled: boolean, document?: ManagedPolicyDocument) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-host-policy-" });
    const file = path.join(directory, "policy.json");
    if (document !== undefined) yield* fs.writeFileString(file, JSON.stringify(document));
    return yield* ManagedPolicy.ManagedPolicy.pipe(
      Effect.provide(
        ManagedPolicy.layer.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                AVALON_ENABLED: enabled,
                T3CODE_DEV_MANAGED_POLICY_PATH: file,
              }),
            ),
          ),
        ),
      ),
    );
  });

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("Avalon's managed policy", (it) => {
  it.effect(
    "locks persisted host features off and refuses to enable them with no policy file",
    () =>
      Effect.gen(function* () {
        const policy = yield* policyUnder(true);
        yield* Effect.gen(function* () {
          const config = yield* ServerConfig.ServerConfig;
          const fs = yield* FileSystem.FileSystem;
          const service = yield* ServerSettings.ServerSettingsService;
          const features = ["guestSharingEnabled", "workflowsEnabled"] as const;
          yield* fs.writeFileString(
            config.settingsPath,
            JSON.stringify(Object.fromEntries(features.map((feature) => [feature, true]))),
          );
          const settings = yield* service.getSettings;
          assert.isDefined(managedCapabilityDenial(service.managedPolicy, "linkedEnvironments"));
          assert.sameMembers([...(service.managedPolicy?.lockedSettings ?? [])], [...features]);
          for (const feature of features) {
            assert.isFalse(settings[feature]);
            const refused = yield* service.updateSettings({ [feature]: true }).pipe(Effect.flip);
            assert.equal(refused.operation, "write-managed-setting");
            assert.equal(refused.managedSetting, feature);
          }
        }).pipe(
          Effect.provide(
            ServerSettings.layer.pipe(
              Layer.provide(
                Layer.merge(
                  ServerSecretStore.layer,
                  Layer.succeed(ManagedPolicy.ManagedPolicy, policy),
                ),
              ),
              Layer.provide(SqlitePersistence.layerMemory),
              Layer.provideMerge(
                ServerConfig.layerTest(process.cwd(), { prefix: "avalon-host-settings-" }),
              ),
            ),
          ),
        );
        assert.equal(ManagedPolicy.deniedBy(policy, "telemetry"), "Avalon Flow");
        assert.deepEqual(policy.summary?.limits, AVALON_HOST_POLICY.limits);
        assert.equal(
          (yield* ManagedPolicy.loadedPolicy(policy))?.source,
          "Avalon Flow's built-in policy",
        );
      }),
  );

  it.effect(
    "loads the installed locks as the full host policy even without the built-in floor",
    () =>
      Effect.gen(function* () {
        const policy = yield* policyUnder(false, yield* decodePolicy(installedPolicy));
        assert.deepStrictEqual(policy.document, AVALON_HOST_POLICY);
        assert.isDefined(managedCapabilityDenial(policy.summary, "linkedEnvironments"));
      }),
  );

  it.effect("allows a policy file to add restrictions while preserving Avalon's restrictions", () =>
    Effect.gen(function* () {
      const policy = yield* policyUnder(true, {
        schemaVersion: 1,
        organization: "Tidewater Freight",
        settings: {
          linkedEnvironmentsEnabled: { value: true, locked: true },
          guestSharingEnabled: { value: true, locked: false },
          workflowsEnabled: { value: true, locked: true },
          defaultRuntimeMode: { value: "approval-required", locked: true },
        },
        limits: {
          linkedEnvironments: true,
          telemetry: true,
          updates: { mode: "auto", allowNightly: false },
          connect: false,
        },
      });
      assert.equal((yield* ManagedPolicy.loadedPolicy(policy))?.source, policy.path);
      assert.include(policy.settings.applyLocks(DEFAULT_SERVER_SETTINGS), {
        guestSharingEnabled: false,
        workflowsEnabled: false,
        defaultRuntimeMode: "approval-required",
      });
      assert.isDefined(managedCapabilityDenial(policy.summary, "linkedEnvironments"));
      assert.deepEqual(policy.summary?.limits, {
        ...AVALON_HOST_POLICY.limits,
        updates: { mode: "off", allowNightly: false },
        connect: false,
      });
    }),
  );

  it.effect("rejects invalid installed settings even when the floor would replace them", () =>
    Effect.gen(function* () {
      const failure = yield* policyUnder(true, {
        schemaVersion: 1,
        organization: "Example",
        settings: { linkedEnvironmentsEnabled: { value: "invalid", locked: true } },
      }).pipe(Effect.flip);
      assert.equal(failure._tag, "ManagedPolicyFileError");
    }),
  );

  it.effect("leaves a T3 host without Avalon unmanaged when the file is missing", () =>
    Effect.gen(function* () {
      assert.isUndefined((yield* policyUnder(false)).summary);
    }),
  );
});

const warningsUnder = (document: ManagedPolicyDocument | undefined) =>
  Effect.gen(function* () {
    const warnings: Array<unknown> = [];
    yield* HostPolicy.check().pipe(
      Effect.provide(
        Layer.merge(
          ManagedPolicy.layerTest(document),
          Logger.layer([Logger.make(({ message }) => warnings.push(message))], {
            mergeWithExisting: false,
          }),
        ),
      ),
    );
    return warnings.map(String);
  });

it.effect("warns about the missing policy file and identifies the built-in policy", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* warningsUnder(AVALON_HOST_POLICY), []);
    const warnings = yield* warningsUnder(undefined);
    assert.lengthOf(warnings, 1);
    assert.include(
      warnings[0],
      "Avalon is using its built-in host policy because /test/policy.json is missing. ops/avalon/host/setup.sh installs the host policy at /etc/t3code/policy.json.",
    );
  }),
);
