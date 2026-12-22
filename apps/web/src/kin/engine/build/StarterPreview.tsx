import type { KinEngineStarter } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../../components/ui/alert";
import { KinLoadFailed, KinWorkNotice } from "../../KinWorkParts";
import { SpaceSkeleton } from "../../space/SpaceSkeleton";
import { useNowMinuteMs } from "../../useKinClock";
import { useKinHomeCurrency } from "../../useKinMoney";
import type { KinWorkTarget } from "../../useKinWork";
import { StillListRead, type EngineHost } from "../engineHost";
import { EnginePage } from "../EnginePage";
import { DraftRoleBar, OWNER_DRAFT_ROLE } from "./DraftRoleBar";
import { useKinEngineStarterPage } from "./kinEngineBuildHooks";

/** Real rendered preview of a ready-made Space over its own worked examples. */
export function StarterPreview(props: {
  readonly target: KinWorkTarget;
  readonly starter: KinEngineStarter;
  readonly online: boolean;
}) {
  const { target, starter, online } = props;
  const gt = useGT();
  const [role, setRole] = useState(OWNER_DRAFT_ROLE);
  const [screen, setScreen] = useState<string | undefined>(undefined);
  const [record, setRecord] = useState<string | null>(null);

  const read = useKinEngineStarterPage(target, {
    space: starter.space,
    role,
    screen,
    record: record ?? undefined,
  });
  const now = useNowMinuteMs();
  const currency = useKinHomeCurrency(target);

  const host: EngineHost = {
    target,
    me: "",
    people: [],
    zone: undefined,
    now,
    currency,
    online,
    may: false,
    made: true,
    ListRead: StillListRead,
    saves: 0,
    act: async () => ({ _tag: "unsent", say: "", retry: false }),
    open: (row) => setRecord(row?.id ?? null),
  };

  if (read._tag === "loading") {
    return (
      <div className="flex flex-col gap-3">
        <SpaceSkeleton />
      </div>
    );
  }

  if (read._tag === "failed") {
    return (
      <KinLoadFailed
        what={gt`Couldn't load the preview`}
        cause={read.cause}
        onRetry={read.refresh}
        className="w-full"
      />
    );
  }

  const ready = read._tag === "ready" ? read.value : null;

  return (
    <div className="flex flex-col gap-3" data-engine-starter-preview={starter.space}>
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
        <KinWorkNotice
          title={gt`This role can't open this screen`}
          detail={gt`Switch back to Owner or another role above to see what this Space includes.`}
        />
      ) : (
        <div className="max-h-[46dvh] overflow-y-auto rounded-xl border border-border bg-background">
          <EnginePage
            state={{ _tag: "ready", page: ready.page, readAt: null }}
            record={null}
            host={host}
            main={false}
          />
        </div>
      )}
    </div>
  );
}
