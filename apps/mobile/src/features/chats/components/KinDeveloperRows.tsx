import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  KIN_DEVELOPER_ROW_CAP,
  kinBlockRowView,
  kinDeveloperFeedView,
  kinWhyHealthRowView,
  kinWhyRowView,
  type KinDeveloperFact,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import { kinHostLacksCall } from "@t3tools/client-runtime/kin/kinHost";
import type {
  EnvironmentId,
  KinBlock,
  KinChatId,
  KinOrgId,
  KinWhyEntry,
  KinWhyHealthEntry,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { cn } from "../../../lib/cn";
import { kinClient } from "../state/kinClient";
import { useKinOpenChat } from "../state/useKinOpenChat";
import { KinLoadFailed } from "./KinLoadFailed";
import { KinWorkLoading } from "./KinWorkPieces";

export interface KinDeveloperPage<Row, Cursor> {
  readonly rows: ReadonlyArray<Row>;
  readonly next: Cursor | null;
}

/**
 * A feed's first page from its query atom, then Show more through its read command, up to
 * `KIN_DEVELOPER_ROW_CAP` drawn rows, with the same honest lines as the web panel.
 */
export function KinDeveloperFeed<Row, Cursor>(props: {
  readonly result: AsyncResult.AsyncResult<KinDeveloperPage<Row, Cursor>, unknown>;
  readonly onRetry: () => void;
  readonly readMore: (
    before: Cursor,
  ) => Promise<AsyncResult.AsyncResult<KinDeveloperPage<Row, Cursor>, unknown>>;
  readonly select?: (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>;
  readonly rowKey: (row: Row) => string;
  readonly renderRow: (row: Row) => ReactNode;
  readonly empty: string;
}) {
  const [more, setMore] = useState<{
    readonly rows: ReadonlyArray<Row>;
    readonly next: Cursor | null;
    readonly failed: boolean;
    readonly busy: boolean;
  } | null>(null);
  const { result } = props;
  if (!AsyncResult.isSuccess(result))
    return AsyncResult.isFailure(result) ? (
      kinHostLacksCall(result.cause) ? (
        <KinDeveloperQuiet>{PANEL.unsupported}</KinDeveloperQuiet>
      ) : (
        <KinLoadFailed variant="card" title={PANEL.failed} cause={result} onRetry={props.onRetry} />
      )
    ) : (
      <KinWorkLoading label={PANEL.loading} />
    );
  const all = [...result.value.rows, ...(more?.rows ?? [])];
  const next = more === null ? result.value.next : more.next;
  const view = kinDeveloperFeedView({
    read: all,
    hasNext: next !== null,
    ...(props.select === undefined ? {} : { select: props.select }),
    empty: props.empty,
  });
  const showMore = async () => {
    if (next === null || more?.busy === true) return;
    const kept = more?.rows ?? [];
    setMore({ rows: kept, next, failed: false, busy: true });
    const page = await props.readMore(next);
    setMore(
      AsyncResult.isSuccess(page)
        ? { rows: [...kept, ...page.value.rows], next: page.value.next, failed: false, busy: false }
        : { rows: kept, next, failed: true, busy: false },
    );
  };
  return (
    <View className="gap-2">
      {view.quiet !== null ? (
        <KinDeveloperQuiet>{view.quiet}</KinDeveloperQuiet>
      ) : (
        <ListSection>
          {view.rows.map((row, index) => (
            <View
              key={props.rowKey(row)}
              className={cn("px-4 py-3", index > 0 && "border-t border-border-subtle")}
            >
              {props.renderRow(row)}
            </View>
          ))}
        </ListSection>
      )}
      {more?.failed === true ? (
        <Text accessibilityRole="alert" textRole="footnote" className="px-2 text-danger-foreground">
          {PANEL.failed}
        </Text>
      ) : null}
      {view.capped ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {PANEL.capped(KIN_DEVELOPER_ROW_CAP)}
        </Text>
      ) : view.showMore ? (
        <View className="flex-row">
          <Button
            tone="outline"
            size="compact"
            label={PANEL.more}
            loading={more?.busy === true}
            onPress={() => void showMore()}
          />
        </View>
      ) : null}
    </View>
  );
}

export function KinDeveloperQuiet(props: { readonly children: string }) {
  return (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {props.children}
    </Text>
  );
}

/** The chat a row affected: opens when the viewer can open it, plain words when not. */
function KinDeveloperChat(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
}) {
  const openChat = useKinOpenChat();
  const inbox = useAtomValue(kinClient.inbox({ environmentId: props.environmentId, input: {} }));
  const chat = AsyncResult.isSuccess(inbox)
    ? inbox.value.value.chats.find((one) => one.chatId === props.chatId)
    : undefined;
  if (chat === undefined)
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {PANEL.chatYouCantOpen}
      </Text>
    );
  return (
    <Text
      textRole="footnote"
      accessibilityRole="link"
      className="text-primary-text"
      onPress={() => openChat(props.environmentId, props.orgId, chat.chatId)}
    >
      {chat.title ?? PANEL.directChat}
    </Text>
  );
}

function Facts(props: { readonly facts: ReadonlyArray<KinDeveloperFact> }) {
  if (props.facts.length === 0) return null;
  return (
    <Text textRole="footnote" className="text-foreground-muted">
      {props.facts.map((fact) => fact.text).join(" · ")}
    </Text>
  );
}

function Title(props: { readonly title: string; readonly badge: string | null }) {
  return (
    <View className="flex-row items-start gap-2">
      <Text textRole="body" className="min-w-0 flex-1 font-t3-medium text-foreground">
        {props.title}
      </Text>
      {props.badge === null ? null : (
        <Text
          textRole="caption"
          className="rounded-full bg-subtle-strong px-2 py-0.5 text-foreground"
        >
          {props.badge}
        </Text>
      )}
    </View>
  );
}

function Line(props: { readonly text: string; readonly muted?: boolean }) {
  return (
    <Text
      textRole="footnote"
      className={props.muted === true ? "text-foreground-muted" : "text-foreground"}
    >
      {props.text}
    </Text>
  );
}

export function KinWhyRow(props: {
  readonly entry: KinWhyEntry;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly showKind: boolean;
}) {
  const view = kinWhyRowView(props.entry, props.showKind);
  return (
    <View className="gap-0.5">
      <Title title={view.title} badge={view.badge} />
      {view.explanation === null ? null : <Line text={view.explanation} />}
      {view.push === null ? null : <Line text={view.push} />}
      {view.until === null ? null : <Line text={view.until.text} muted={view.until.muted} />}
      <Facts facts={view.facts} />
      {view.chatId === null ? null : (
        <KinDeveloperChat
          environmentId={props.environmentId}
          orgId={props.orgId}
          chatId={view.chatId}
        />
      )}
    </View>
  );
}

export function KinWhyHealthRow(props: { readonly entry: KinWhyHealthEntry }) {
  const view = kinWhyHealthRowView(props.entry);
  return (
    <View className="gap-0.5">
      <View className="flex-row items-start gap-2">
        <Text textRole="body" className="min-w-0 flex-1 font-t3-medium text-foreground">
          {view.label}
        </Text>
        {view.figure === null ? null : (
          <Text
            textRole="footnote"
            className={cn(
              "font-t3-medium",
              view.full ? "text-danger-foreground" : "text-foreground-muted",
            )}
          >
            {view.figure}
          </Text>
        )}
      </View>
      {view.said === null ? null : <Line text={view.said} />}
      <Facts facts={view.facts} />
    </View>
  );
}

export function KinBlockRow(props: {
  readonly block: KinBlock;
  readonly showRule: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const view = kinBlockRowView(props.block);
  return (
    <View className="gap-0.5">
      {props.showRule ? <Title title={view.name} badge={view.note ? PANEL.note : null} /> : null}
      <Line text={view.line} />
      {props.showRule ? <Line text={view.shown} muted /> : null}
      {view.release === null ? null : <Line text={view.release.text} muted={view.release.muted} />}
      <Facts facts={view.facts} />
      {view.chatId === null ? null : (
        <KinDeveloperChat
          environmentId={props.environmentId}
          orgId={props.orgId}
          chatId={view.chatId}
        />
      )}
      {view.turn === null ? null : <Line text={view.turn} muted />}
    </View>
  );
}
