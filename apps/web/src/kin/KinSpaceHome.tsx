import { useAtomValue } from "@effect/atom-react";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_MONEY } from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_MONEY_HOME } from "@t3tools/client-runtime/kin/kinMoneyHome";
import {
  kinSpaceScreen,
  type KinSpaceOpen,
  type KinSpacePart,
} from "@t3tools/client-runtime/kin/kinSpace";
import { kinNothingShown, kinScopeNote } from "@t3tools/client-runtime/kin/kinViewerScope";
import type { KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import type { KinRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useRouter } from "@tanstack/react-router";
import { useRef } from "react";

import { Skeleton } from "../components/ui/skeleton";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { kinClient } from "./kinClient";
import {
  KinBankHeading,
  KinHeroFigure,
  KinMoneyGroup,
  KinMoneyRow,
  useKinMoneyFacts,
  type KinOpenMoneyPage,
} from "./KinMoneyHome";
import { useNowMinuteMs } from "./useKinClock";
import { useKinAskAgent, useKinRates } from "./useKinMoney";
import { openKinSettings } from "./kinSettingsAddress";
import { useKinViewerScope } from "./useKinOwnerLevel";
import { KinWorkNotice, KinWorkStaleLine } from "./KinWorkParts";
import type { KinWorkDirectory, KinWorkTarget } from "./useKinWork";

const OPENS =
  "outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

type Props = KinWorkTarget & {
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
  readonly onOpenList: (open: KinListOpen) => void;
  readonly onOpenKey: (key: KinRecordKey) => void;
  readonly onOpenPage: KinOpenMoneyPage;
  readonly scroll: {
    readonly remember: (top: number | null) => void;
    readonly take: () => number | null;
  };
};

/**
 * Money's home drawn from its stored space: the same parts as the hand-built home, placed and
 * named by the definition. Each block reads only what the host sent this viewer.
 */
export function KinSpaceHome(props: Props) {
  const live = useAtomValue(
    kinClient.spaceLive({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, space: "money" },
    }),
  );
  const now = new Date(useNowMinuteMs());
  const rates = useKinRates(props);
  const facts = useKinMoneyFacts(props, props.directory.names);
  const scope = useKinViewerScope(props.environmentId);
  const scroller = useRef<HTMLDivElement | null>(null);
  const view = Option.getOrNull(AsyncResult.value(live));
  if (view === null)
    return AsyncResult.isFailure(live) ? (
      <KinWorkNotice {...KIN_MONEY.onlyOwner} />
    ) : (
      <div
        role="status"
        aria-label={KIN_MONEY_HOME.loading}
        className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-6 lg:px-8"
      >
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
    );
  const screen = kinSpaceScreen(view, { now, facts, home: rates?.home ?? null });
  if (screen.state === "refused") return <KinWorkNotice {...KIN_MONEY.onlyOwner} />;
  const scopeNote = kinScopeNote("money", scope);
  const leaving = () => props.scroll.remember(scroller.current?.scrollTop ?? null);
  const open = (to: KinSpaceOpen) => {
    leaving();
    if ("key" in to) props.onOpenKey(to.key);
    else if ("list" in to) props.onOpenList(to.list);
    else if (to.page === "entries") props.onOpenPage("entries", to.figure);
    else props.onOpenPage(to.page);
  };
  const part = (one: KinSpacePart) => (
    <SpacePart key={one.id} target={props} part={one} onOpen={open} />
  );
  return (
    <div
      ref={(node) => {
        scroller.current = node;
        const top = node === null ? null : props.scroll.take();
        if (node !== null && top !== null) node.scrollTop = top;
      }}
      data-kin-money-home=""
      data-kin-space={`money@${view.definition.rev}`}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-6 lg:px-8">
        {props.stale ? (
          <KinWorkStaleLine
            environmentId={props.environmentId}
            readAt={screen.asOf === null ? null : Date.parse(screen.asOf)}
          />
        ) : null}
        {scopeNote === null ? null : <p className="text-sm text-muted-foreground">{scopeNote}</p>}
        <div className="@container">
          <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start @4xl:gap-10">
            <div className="flex min-w-0 flex-col gap-6 @4xl:flex-[3]">{screen.main.map(part)}</div>
            <div className="flex min-w-0 flex-col gap-6 @4xl:flex-[2]">{screen.side.map(part)}</div>
          </div>
        </div>
        {screen.empty ? (
          <KinWorkNotice {...(kinNothingShown("money", scope) ?? KIN_MONEY.none)} />
        ) : null}
      </div>
    </div>
  );
}

/**
 * The bank figure before any figure is read: its two ways onward, each only opening a place (the
 * bank-alert settings, or the agent's chat with a draft the person still sends), as before.
 */
function BankNotRead(props: KinWorkTarget & { readonly label: string }) {
  const router = useRouter();
  const agent = useKinAskAgent(props, "money");
  const canAlerts = useAtomValue(kinClient.bankSendersAdd.permissionAtom(props.environmentId));
  const alerts = canAlerts
    ? () => openKinSettings(router.history, "connections", undefined, "kin-bank-senders")
    : null;
  const statement = agent === null ? null : () => agent.ask(KIN_BANK.uploadMessage);
  return (
    <section aria-label={props.label} className="flex flex-col items-start gap-3">
      <span className="flex flex-col gap-0.5">
        <span className="text-sm text-muted-foreground">{props.label}</span>
        <span className="text-2xl font-semibold tracking-tight text-muted-foreground">
          {KIN_MONEY_HOME.notRead}
        </span>
        <span className="text-sm text-pretty text-muted-foreground">
          {KIN_MONEY_HOME.notReadDetail}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {alerts === null ? null : <Button onClick={alerts}>{KIN_MONEY_HOME.turnOnAlerts}</Button>}
        {statement === null ? null : (
          <Button variant={alerts === null ? "default" : "ghost"} onClick={statement}>
            {alerts === null ? KIN_BANK.upload : KIN_MONEY_HOME.sendStatement}
          </Button>
        )}
      </span>
    </section>
  );
}

function SpacePart(props: {
  readonly target: KinWorkTarget;
  readonly part: KinSpacePart;
  readonly onOpen: (to: KinSpaceOpen) => void;
}) {
  const { part, onOpen } = props;
  switch (part.kind) {
    case "unknown":
      return <p className="px-1 text-sm text-muted-foreground">{part.text}</p>;
    case "hero": {
      const { hero } = part;
      if (hero.state === "notRead") return <BankNotRead {...props.target} label={part.label} />;
      const estimate = hero.figures.some((one) => one.basis === "estimate");
      return (
        <section aria-label={part.label}>
          <button
            type="button"
            aria-label={[
              part.label,
              estimate ? KIN_MONEY_HOME.estimate : null,
              ...hero.figures.flatMap((one) => [one.amount, one.source, one.since]),
            ]
              .filter((text) => text !== null)
              .join(". ")}
            onClick={() => onOpen(part.open)}
            className={cn(
              "-mx-2 flex w-[calc(100%+1rem)] flex-col gap-2 rounded-lg p-2 text-start",
              OPENS,
            )}
          >
            {part.label === KIN_MONEY_HOME.bank ? (
              <KinBankHeading estimate={estimate} />
            ) : (
              <span className="text-sm text-muted-foreground">{part.label}</span>
            )}
            {hero.figures.map((figure, index) => (
              <KinHeroFigure key={figure.id} figure={figure} first={index === 0} />
            ))}
          </button>
        </section>
      );
    }
    case "rows": {
      const { all } = part;
      return (
        <KinMoneyGroup
          {...(part.title === null ? {} : { title: part.title })}
          {...(all === null
            ? {}
            : {
                action: (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`${KIN_MONEY_HOME.all}: ${part.title ?? ""}`}
                    onClick={() => onOpen({ list: all })}
                  >
                    {KIN_MONEY_HOME.all}
                  </Button>
                ),
              })}
        >
          {part.rows.length === 0 && part.nothing !== null ? (
            <li className="px-3 py-3 text-sm text-muted-foreground">{part.nothing}</li>
          ) : (
            part.rows.map((row) => {
              const to = row.open;
              return (
                <KinMoneyRow
                  key={row.id}
                  label={row.label}
                  line={row.line}
                  late={row.late}
                  look={row.look}
                  amounts={row.amounts}
                  about={row.about}
                  onOpen={to === null ? null : () => onOpen(to)}
                />
              );
            })
          )}
        </KinMoneyGroup>
      );
    }
  }
}
