import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_ENGINE_CHANGE_COPY,
  avalonWentBackSays,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonGoingBackSays,
  avalonVersionsLikeLive,
} from "@t3tools/client-runtime/avalon/engine/governClient";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { AvalonConfirm } from "../AvalonConfirm";
import { toastAvalonUndo } from "../avalonUndoToast";
import { cn } from "../../lib/utils";
import type { EngineManagePartProps } from "./engineHost";
import { EngineNewerReady } from "./EngineNewerReady";
import { EngineManageLooks } from "./EngineManageLooks";
import { intoView, ManageGap, ManageNotice } from "./engineManageParts";
import {
  useAvalonEngineNewer,
  useAvalonEngineRestore,
  useAvalonEngineVersions,
} from "./avalonEngineGovernHooks";

/** Every version of a Space, newest first, who put each live and when, and the way back to one. */
export function EngineManageVersions(
  props: EngineManagePartProps & { readonly pageSpace: string },
) {
  const { target, space, online } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { versions, refresh, may, busy, problem, clear, goBack } = useAvalonEngineVersions(
    target,
    space.space,
  );
  const restore = useAvalonEngineRestore(target);
  const { waits } = useAvalonEngineNewer(target, space.space);
  const [asked, setAsked] = useState<number | null>(null);
  /** As it was when they were asked: one that went live since is refused, never undone unseen. */
  const [asking, setAsking] = useState<
    | (ReturnType<typeof avalonGoingBackSays> & {
        readonly version: number;
        readonly over: number;
        readonly waits: boolean;
      })
    | null
  >(null);
  if (versions._tag !== "ready")
    return <ManageGap target={target} state={versions} online={online} onRetry={refresh} />;
  const { versions: all } = versions.value;
  const live = all.find((one) => one.live);
  const like = avalonVersionsLikeLive(all);
  const going = busy ? asked : (versions.value.going ?? null);
  const blocked = going !== null || !online || !may;
  // An owner who left, or another one, finds out here why the last try changed nothing.
  const refused =
    problem !== null && asked !== null
      ? { version: asked, say: problem }
      : busy
        ? undefined
        : versions.value.refused;
  const back = async (version: number, over: number) => {
    clear();
    setAsked(version);
    const done = await goBack(version, over);
    refresh();
    if (done?._tag !== "live") return;
    toastAvalonUndo({
      space: props.pageSpace,
      title: m(AVALON_ENGINE_CHANGE_COPY.wentBack(version)),
      detail: avalonWentBackSays(m, done.says),
      timeout: AVALON_UNDO_MS,
      undone: m(AVALON_ENGINE_CHANGE_COPY.asItWas(space.name)),
      undo: async () => {
        const again = await restore(space.space, done.was, done.version);
        if (!again.ok) return again.problem;
        return again.value._tag === "live"
          ? { detail: avalonWentBackSays(m, again.value.says) }
          : undefined;
      },
    });
  };
  return (
    <>
      <ManageNotice online={online} may={may} problem={null} />
      <EngineNewerReady {...props} />
      <EngineManageLooks {...props} />
      <ol className="flex flex-col">
        {all.map((one, at) => {
          const when = formatAvalonWhen(one.at, "dateTimeYear", { locale });
          return (
            <li key={one.version} className="flex gap-3" data-engine-version={one.version}>
              <span aria-hidden className="flex w-3 shrink-0 flex-col items-center">
                <span className={cn("h-1 w-0.5", at > 0 && "bg-border")} />
                <span
                  className={cn(
                    "size-3 shrink-0 rounded-full border-2",
                    one.live ? "border-success bg-success" : "border-border bg-background",
                  )}
                />
                <span className={cn("w-0.5 flex-1", at < all.length - 1 && "bg-border")} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 pb-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm leading-5 font-semibold text-foreground">
                    {gt`Version ${{ version: one.version }}`}
                  </h3>
                  {one.live ? (
                    <Badge variant="success">
                      {gt({ context: "badge, the version people use now" })`Live`}
                    </Badge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    <bdi>{one.by.name}</bdi> · {when}
                  </span>
                </div>
                {one.backTo === undefined ? null : (
                  <p className="text-sm text-foreground">
                    {m(AVALON_ENGINE_CHANGE_COPY.wentBack(one.backTo))}
                  </p>
                )}
                {one.why === undefined ? null : (
                  <p className="text-sm text-foreground wrap-anywhere">{one.why}</p>
                )}
                <VersionSays says={one.says} />
                {one.live || live === undefined ? null : like.has(one.version) ? (
                  <p className="text-xs text-muted-foreground">
                    {m(AVALON_ENGINE_CHANGE_COPY.sameAsLive)}
                  </p>
                ) : going === one.version ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                  >
                    <Spinner className="size-3.5" />
                    {m(AVALON_ENGINE_CHANGE_COPY.goingBack(one.version))}
                  </p>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    className="self-start"
                    disabled={blocked}
                    onClick={() =>
                      setAsking({
                        ...avalonGoingBackSays(all, one.version),
                        version: one.version,
                        over: live.version,
                        waits,
                      })
                    }
                  >
                    {m(AVALON_ENGINE_CHANGE_COPY.goBack(one.version))}
                  </Button>
                )}
                {refused?.version !== one.version ? null : (
                  <Alert
                    key={refused.say}
                    ref={problem === null ? undefined : intoView}
                    variant="warning"
                    role="alert"
                  >
                    <AlertDescription>{refused.say}</AlertDescription>
                  </Alert>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <AvalonConfirm
        ask={
          asking === null
            ? null
            : {
                title: m(AVALON_ENGINE_PAGE_COPY.goBackToOf(asking.version, space.name)),
                detail: m(AVALON_ENGINE_CHANGE_COPY.goBackForAll(space.name)),
                action: m(AVALON_ENGINE_CHANGE_COPY.goBack(asking.version)),
              }
        }
        onConfirm={() => {
          if (asking !== null) void back(asking.version, asking.over);
        }}
        onClose={() => setAsking(null)}
      >
        {asking === null ? null : (
          <div className="flex flex-col gap-3 text-start">
            <GoingBackSays title={m(AVALON_ENGINE_CHANGE_COPY.goBackUndoes)} says={asking.undone} />
            <GoingBackSays title={m(AVALON_ENGINE_CHANGE_COPY.goBackRedoes)} says={asking.redone} />
            {asking.waits ? (
              <Alert variant="info">
                <AlertDescription>{m(AVALON_ENGINE_CHANGE_COPY.goBackWaits)}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        )}
      </AvalonConfirm>
    </>
  );
}

function GoingBackSays(props: { readonly title: string; readonly says: ReadonlyArray<string> }) {
  if (props.says.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium text-foreground">{props.title}</h3>
      <ul className="flex list-disc flex-col gap-1 ps-4 text-sm text-muted-foreground">
        {props.says.map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}

const SAYS_SHOWN = 2;
/** What a version changed: the first few lines, and the rest when asked. */
function VersionSays(props: { readonly says: ReadonlyArray<string> }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { says } = props;
  if (says.length === 0) return null;
  const rest = says.length - SAYS_SHOWN;
  return (
    <div className="flex flex-col items-start gap-1">
      <ul className="flex list-disc flex-col gap-1 ps-4 text-sm text-muted-foreground">
        {(all ? says : says.slice(0, SAYS_SHOWN)).map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
      {rest <= 0 ? null : (
        <Button size="xs" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? gt`Show less` : gt`Show ${{ count: rest }} more`}
        </Button>
      )}
    </div>
  );
}
