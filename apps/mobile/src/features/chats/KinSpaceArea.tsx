import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_MONEY } from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_MONEY_HOME } from "@t3tools/client-runtime/kin/kinMoneyHome";
import {
  kinSpaceScreen,
  type KinSpaceOpen,
  type KinSpacePart,
} from "@t3tools/client-runtime/kin/kinSpace";
import { kinNothingShown, kinScopeNote } from "@t3tools/client-runtime/kin/kinViewerScope";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { Fragment, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { KinStatusChip } from "./components/KinStatusChip";
import { useKinMoneyFacts } from "./KinAttention";
import { KinHeroFigure, KinMoneyOpenRow, KinMoneyRow, useKinOpenMoneyPage } from "./KinMoneyHome";
import { AreaFrame, useKinOpenList } from "./KinWorkMoney";
import { useKinViewerScope } from "./state/kinChatOnly";
import { kinClient } from "./state/kinClient";
import { useKinAskAgent, useKinRates } from "./state/useKinMoney";
import type { KinWorkDirectory, KinWorkTarget } from "./state/useKinWork";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";

type Shared = KinWorkTarget & {
  readonly live: KinWorkLive;
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
};

/**
 * Money's home drawn from its stored space: the same parts as the hand-built home, in the
 * definition's order and words. Each block reads only what the host sent this viewer.
 */
export function KinSpaceArea(props: Shared) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const navigation = useNavigation();
  const live = useAtomValue(
    kinClient.spaceLive({
      environmentId: props.environmentId,
      input: { ...target, space: "money" },
    }),
  );
  const now = new Date(useNowMinuteMs());
  const rates = useKinRates(target);
  const facts = useKinMoneyFacts(target, props.directory.names);
  const scope = useKinViewerScope(props.environmentId);
  const openList = useKinOpenList(target);
  const openPage = useKinOpenMoneyPage(target);
  const view = Option.getOrNull(AsyncResult.value(live));
  const frame = { target, stale: props.stale, onRefresh: () => undefined };
  if (view === null)
    return (
      <AreaFrame {...frame}>
        {AsyncResult.isFailure(live) ? (
          <EmptyState variant="plain" {...KIN_MONEY.onlyOwner} />
        ) : (
          <Text textRole="body" className="px-2 text-foreground-muted">
            {KIN_MONEY_HOME.loading}
          </Text>
        )}
      </AreaFrame>
    );
  const screen = kinSpaceScreen(view, { now, facts, home: rates?.home ?? null });
  if (screen.state === "refused")
    return (
      <AreaFrame {...frame}>
        <EmptyState variant="plain" {...KIN_MONEY.onlyOwner} />
      </AreaFrame>
    );
  const scopeNote = kinScopeNote("money", scope);
  const open = (to: KinSpaceOpen) => {
    if ("key" in to) navigation.navigate("KinWorkItem", { ...target, task: to.key });
    else if ("list" in to) openList(to.list);
    else if (to.page === "entries") openPage("entries", to.label);
    else openPage(to.page === "more" ? "setup" : to.page);
  };
  return (
    <AreaFrame {...frame} readAt={screen.asOf === null ? null : Date.parse(screen.asOf)}>
      {scopeNote === null ? null : (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {scopeNote}
        </Text>
      )}
      {[...screen.main, ...screen.side].map((part) => (
        <Fragment key={part.id}>
          <SpacePart target={target} part={part} onOpen={open} />
        </Fragment>
      ))}
      {screen.empty ? (
        <EmptyState variant="plain" {...(kinNothingShown("money", scope) ?? KIN_MONEY.none)} />
      ) : null}
    </AreaFrame>
  );
}

/**
 * The bank figure before any figure is read: its two ways onward, each only opening a place (the
 * bank-alert settings, or the agent's chat with a draft the person still sends), as before.
 */
function BankNotRead(props: KinWorkTarget & { readonly heading: ReactNode }) {
  const navigation = useNavigation();
  const agent = useKinAskAgent(props, "money");
  const canAlerts = useAtomValue(kinClient.bankSendersAdd.permissionAtom(props.environmentId));
  const alerts = canAlerts
    ? () =>
        navigation.navigate("KinBankSenderAdd", {
          environmentId: String(props.environmentId),
          orgId: String(props.orgId),
        })
    : null;
  const statement = agent === null ? null : () => agent.ask(KIN_BANK.uploadMessage);
  return (
    <View className="gap-3 px-2">
      <View className="gap-0.5">
        {props.heading}
        <Text textRole="title" className="font-t3-bold text-foreground-muted">
          {KIN_MONEY_HOME.notRead}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {KIN_MONEY_HOME.notReadDetail}
        </Text>
      </View>
      {alerts === null ? null : (
        <Button tone="primary" fullWidth label={KIN_MONEY_HOME.turnOnAlerts} onPress={alerts} />
      )}
      {statement === null ? null : (
        <Button
          tone={alerts === null ? "primary" : "text"}
          fullWidth
          label={alerts === null ? KIN_BANK.upload : KIN_MONEY_HOME.sendStatement}
          onPress={statement}
        />
      )}
    </View>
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
      return (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {part.text}
        </Text>
      );
    case "hero": {
      const { hero } = part;
      const heading = (estimate: boolean) => (
        <View className="flex-row items-center gap-2">
          <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
            {part.label}
          </Text>
          {estimate ? <KinStatusChip tone="warning" label={KIN_MONEY_HOME.estimate} /> : null}
        </View>
      );
      if (hero.state === "notRead")
        return <BankNotRead {...props.target} heading={heading(false)} />;
      const estimate = hero.figures.some((one) => one.basis === "estimate");
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            part.label,
            estimate ? KIN_MONEY_HOME.estimate : null,
            ...hero.figures.flatMap((one) => [one.amount, one.source, one.since]),
          ]
            .filter((text) => text !== null)
            .join(". ")}
          accessibilityHint="Shows where the figure comes from"
          onPress={() => onOpen(part.open)}
          className="gap-2 px-2 active:opacity-60"
        >
          {heading(estimate)}
          {hero.figures.map((figure, index) => (
            <KinHeroFigure key={figure.id} figure={figure} first={index === 0} />
          ))}
        </Pressable>
      );
    }
    case "rows": {
      const { all } = part;
      return (
        <ListSection
          {...(part.title === null ? {} : { title: part.title })}
          {...(all === null
            ? {}
            : {
                trailing: (
                  <Button
                    tone="text"
                    size="compact"
                    label={KIN_MONEY_HOME.all}
                    accessibilityLabel={`${KIN_MONEY_HOME.all}: ${part.title ?? ""}`}
                    onPress={() => onOpen({ list: all })}
                  />
                ),
              })}
        >
          {part.rows.length === 0 && part.nothing !== null ? (
            <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
              {part.nothing}
            </Text>
          ) : (
            part.rows.map((row) => {
              const to = row.open;
              // A row that only opens a page reads as a fold, as the hand-built home draws it.
              if (to !== null && "page" in to && row.amounts.length === 0)
                return (
                  <KinMoneyOpenRow
                    key={row.id}
                    title={row.label}
                    line={row.line}
                    onPress={() => onOpen(to)}
                  />
                );
              return (
                <KinMoneyRow
                  key={row.id}
                  label={row.label}
                  line={row.line}
                  late={row.late}
                  look={row.look}
                  amounts={row.amounts}
                  about={row.about}
                  onPress={to === null ? null : () => onOpen(to)}
                />
              );
            })
          )}
        </ListSection>
      );
    }
  }
}
