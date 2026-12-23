import { AVALON_DRAFT_OWNER } from "@t3tools/client-runtime/avalon/engine/drafts";
import type { AvalonEngineStarter } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../../components/ui/alert";
import { AvalonLoadFailed, AvalonWorkNotice } from "../../AvalonWorkParts";
import { SpaceSkeleton } from "../../space/SpaceSkeleton";
import { useNowMinuteMs } from "../../useAvalonClock";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../../useAvalonCompany";
import type { AvalonWorkTarget } from "../../useAvalonWork";
import { StillListRead, type EngineHost } from "../engineHost";
import { EnginePage, type EnginePageState } from "../EnginePage";
import { DraftRoleBar } from "./DraftRoleBar";
import { useAvalonEngineStarterPage } from "./avalonEngineBuildHooks";

/** Real rendered preview of a ready-made Space over its own worked examples. */
export function StarterPreview(props: {
  readonly target: AvalonWorkTarget;
  readonly starter: AvalonEngineStarter;
  readonly online: boolean;
}) {
  const { target, starter, online } = props;
  const gt = useGT();
  const [role, setRole] = useState(AVALON_DRAFT_OWNER);
  const [screen, setScreen] = useState<string | undefined>(undefined);
  const [record, setRecord] = useState<string | null>(null);

  const home = useAvalonEngineStarterPage(target, {
    space: starter.space,
    role,
    screen,
  });
  const opened = useAvalonEngineStarterPage(target, {
    space: record === null ? null : starter.space,
    role,
    record: record ?? undefined,
  });
  const now = useNowMinuteMs();
  const currency = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);

  const host: EngineHost = {
    target,
    me: "",
    people: [],
    zone: undefined,
    now,
    currency,
    country,
    online,
    may: false,
    made: true,
    ListRead: StillListRead,
    saves: 0,
    act: async () => ({ _tag: "unsent", say: "", retry: false }),
    open: (row) => setRecord(row?.id ?? null),
  };

  if (home._tag === "loading") {
    return (
      <div className="flex flex-col gap-3">
        <SpaceSkeleton />
      </div>
    );
  }

  if (home._tag === "failed") {
    return (
      <AvalonLoadFailed
        what={gt`Couldn't load the preview`}
        cause={home.cause}
        onRetry={home.refresh}
        className="w-full"
      />
    );
  }

  const ready = home._tag === "ready" ? home.value : null;
  const recordState: EnginePageState | null =
    record === null
      ? null
      : opened._tag === "ready"
        ? { _tag: "ready", page: opened.value.page, readAt: null }
        : opened._tag === "failed"
          ? { _tag: "failed", cause: opened.cause, retry: opened.refresh }
          : opened._tag === "loading"
            ? { _tag: "loading" }
            : { _tag: "gone" };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-engine-starter-preview={starter.space}>
      {starter.needs.length > 0 ? (
        <Alert variant="info">
          <AlertDescription>
            {gt`This Space also uses ${{ names: starter.needs.map((one) => one.name).join(", ") }}, which will be added as a draft alongside it.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {ready !== null && ready.roles.length > 0 ? (
        <DraftRoleBar
          roles={ready.roles}
          role={role}
          onRole={(next) => {
            setRole(next);
            setRecord(null);
          }}
          screens={ready.page.space.screens}
          screen={screen ?? ready.page.screen.id}
          onScreen={(next) => {
            setScreen(next);
            setRecord(null);
          }}
        />
      ) : null}

      {ready === null ? (
        <AvalonWorkNotice
          title={gt`This role can't open this screen`}
          detail={gt`Switch back to Owner or another role above to see what this Space includes.`}
        />
      ) : (
        <div className="max-h-[46dvh] min-w-0 overflow-y-auto rounded-xl border border-border bg-background">
          <EnginePage
            state={{ _tag: "ready", page: ready.page, readAt: null }}
            record={recordState}
            host={host}
            main={false}
          />
        </div>
      )}
    </div>
  );
}
