import * as AWS from "@alchemy.run/aws";
import * as NodeURL from "node:url";
import { adopt } from "alchemy/AdoptPolicy";
import * as Alchemy from "alchemy";
import * as Axiom from "@alchemy.run/axiom";
import * as Layer from "effect/Layer";
import { Observability } from "./src/observability.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import * as Secrets from "alchemy/Secrets";
import * as Worker from "./src/worker.ts";
import { cacheDeployment } from "./src/cacheDeployment.ts";
import { isAvalonCheckout } from "./src/remoteCache.ts";

const deployment = cacheDeployment(
  isAvalonCheckout(NodeURL.fileURLToPath(new URL("../..", import.meta.url))),
);

export default Alchemy.Stack(
  deployment.stack,
  {
    providers: deployment.tracing
      ? Axiom.providers().pipe(Layer.provideMerge(Cloudflare.providers()))
      : Cloudflare.providers(),
    // Secrets are sealed client-side under infra/state-key's KMS key before they reach the store.
    state: deployment.stateStore
      ? Cloudflare.state({ workerName: deployment.stateStore })
      : Cloudflare.state().pipe(
          Layer.provide(AWS.stateEncryption({ kmsKeyId: "alias/t3code-alchemy-state" })),
        ),
    secrets: [Secrets.DotEnv(), Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const worker = yield* Worker.Worker;
    const observability = deployment.tracing ? yield* Observability : undefined;
    return {
      url: worker.url,
      workerName: worker.workerName,
      ...(observability ? { dashboard: observability.dashboard.uid } : {}),
    };
  }).pipe(Effect.provide(Worker.layer), adopt(deployment.adopt)),
);
