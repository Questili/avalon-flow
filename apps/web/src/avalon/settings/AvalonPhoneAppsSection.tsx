import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AVALON_APP_COPY } from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { avalonClient } from "../avalonClient";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";

const COPY = AVALON_APP_COPY.phoneApps;

/**
 * Settings › Avalon's computer › Phone apps: the minimum, its links, and each phone seen in 30 days,
 * so the owner can tell whether raising the minimum would stop someone. Owners and co-owners.
 */
export function AvalonPhoneAppsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly now: number;
}) {
  const atom = avalonClient.appBuilds({ environmentId: props.environmentId, input: {} });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const builds = Option.getOrNull(AsyncResult.value(result));
  const when = avalonHostWhen(props.now);
  return (
    <div className="flex flex-col gap-2">
      <AvalonSettingsSection title={COPY.title}>
        {builds === null ? (
          AsyncResult.isFailure(result) ? (
            <AvalonSettingsLoadFailed onRetry={refresh}>{COPY.unreadable}</AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={2} />
          )
        ) : (
          <>
            <AvalonSettingsRow
              title={
                builds.minimumLevel === null ? COPY.anyVersion : COPY.minimum(builds.minimumLevel)
              }
              detail={
                [builds.links.ios && COPY.iosLink, builds.links.android && COPY.androidLink]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
              wrap
            />
            {builds.phones.length === 0 ? (
              <AvalonSettingsEmpty>{COPY.none}</AvalonSettingsEmpty>
            ) : (
              builds.phones.map((phone) => (
                <AvalonSettingsRow
                  // No session id leaves the host; one person's two phones differ in these.
                  key={`${phone.person ?? ""}:${phone.os ?? ""}:${phone.version}:${phone.lastSeenAt}`}
                  title={phone.person ?? COPY.unknownPerson}
                  detail={[
                    COPY.os(phone.os),
                    COPY.build(phone.version, phone.level),
                    when(phone.lastSeenAt),
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                  status={
                    phone.below ? (
                      <AvalonSettingsStatus tone="error">{COPY.below}</AvalonSettingsStatus>
                    ) : null
                  }
                />
              ))
            )}
          </>
        )}
      </AvalonSettingsSection>
    </div>
  );
}
