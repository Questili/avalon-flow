import type { AvalonEngineStarter } from "@t3tools/contracts/avalonEngineBuild";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../../components/ui/button";
import { AvalonLoadFailed } from "../../AvalonWorkParts";
import { SpaceSkeleton } from "../../space/SpaceSkeleton";
import { useNowMinuteMs } from "../../useAvalonClock";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../../useAvalonCompany";
import type { AvalonWorkTarget } from "../../useAvalonWork";
import { StillListRead, type EngineHost } from "../engineHost";
import { EnginePage, type EnginePageState } from "../EnginePage";
import { useAvalonEngineStarterPage } from "./avalonEngineBuildHooks";

/** How a ready-made Space looks in use, over an invented company. */
export function StarterPreview(props: {
  readonly target: AvalonWorkTarget;
  readonly starter: AvalonEngineStarter;
  readonly online: boolean;
}) {
  const { target, starter, online } = props;
  const gt = useGT();
  const [screen, setScreen] = useState<string | undefined>(undefined);
  const [record, setRecord] = useState<string | null>(null);

  const home = useAvalonEngineStarterPage(target, {
    space: starter.space,
    revision: starter.revision,
    screen,
  });
  const opened = useAvalonEngineStarterPage(target, {
    space: record === null ? null : starter.space,
    revision: starter.revision,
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

  if (home._tag !== "ready") return null;
  const { page } = home.value;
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
      {page.space.screens.length < 2 ? null : (
        <div className="flex flex-wrap gap-1">
          {page.space.screens.map((one) => (
            <Button
              key={one.id}
              size="xs"
              variant={one.id === page.screen.id ? "secondary" : "ghost"}
              aria-pressed={one.id === page.screen.id}
              onClick={() => {
                setScreen(one.id);
                setRecord(null);
              }}
            >
              {one.label}
            </Button>
          ))}
        </div>
      )}
      <div className="max-h-[46dvh] min-w-0 overflow-y-auto rounded-xl border border-border bg-background">
        <EnginePage
          state={{ _tag: "ready", page, readAt: null }}
          record={recordState}
          host={host}
          main={false}
        />
      </div>
    </div>
  );
}
