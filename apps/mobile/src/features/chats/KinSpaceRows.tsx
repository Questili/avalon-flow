import { KIN_RETRY, kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceCalendarField,
  kinSpaceDrawnLayout,
  kinSpaceFocusPending,
  kinSpacePickedViewValid,
  kinSpaceReaderViews,
  kinSpaceSavedLayoutKey,
  kinSpaceShownLayout,
  kinSpaceSummaryMatchesPage,
  type KinSpacePickedView,
} from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { KIN_WORK_COPY, type KinWorkAction } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { useSpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import {
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceBlockSummary,
  type KinSpaceLayout,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import {
  KinSpaceFocusBar,
  KinSpaceListTrailing,
  KinSpaceRowItem,
  type Narrowing,
} from "./KinSpaceListParts";
import {
  KIN_SPACE_MOVE_TITLE,
  kinSpaceMoveGroups,
  kinSpaceRowLook,
  type KinSpaceRowLook,
} from "./kinSpaceRowLook";
import {
  groupName,
  summaryOf,
  summarySumText,
  sumText,
  type KinSpaceKit,
} from "./state/kinSpaceKit";
import { useKinSectionOn } from "./state/useKinShell";

interface Props {
  readonly block: KinSpaceListBlock;
  readonly kit: KinSpaceKit;
}

type List = KinSpaceView["lists"][number];

interface Page {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly total: number;
  readonly nextCursor: string | null;
  readonly pages: number;
  readonly seq: number | undefined;
  readonly stamp: string | undefined;
}

function usePages({ block, kit }: Props, list: List, pending: boolean) {
  const { view, param } = kit;
  const context = { me: view.me, now: kit.now, zone: view.zone, param };
  const [want, setWant] = useState({ pages: 1 });
  const [answer, setAnswer] = useState<{
    readonly want: typeof want;
    readonly seq: number | undefined;
    readonly page: Page | null;
    readonly problem: string | null;
  } | null>(null);
  const current = list.more > 0 && answer?.seq === view.seq ? answer : null;
  // Older hosts omit the owner from a clients-only page stamp; compare those pages to each other.
  const baseStamp = list.list === "clients" && kit.owner !== null ? undefined : view.stamp;
  // A sorted or filtered prefix of the list isn't the first page of the block.
  const local = list.more === 0;
  const first = local
    ? kinSpaceSourceRows(block.source, list.fields, list.rows, context)
    : block.source.sort === undefined && !block.source.where?.length && list.nextCursor != null
      ? list.rows
      : null;
  const page =
    current?.page ??
    (first === null
      ? null
      : {
          rows: first,
          total: local ? first.length : (list.total ?? first.length + list.more),
          nextCursor: local ? null : (list.nextCursor ?? null),
          pages: 1,
          seq: view.seq,
          stamp: baseStamp,
        });
  const settled = current?.want === want;
  const needsFetch =
    !pending &&
    !settled &&
    (page === null || (page.nextCursor !== null && page.pages < want.pages));
  const loading = pending || needsFetch;
  const read = useEffectEvent(async (signal: AbortSignal) => {
    let held = page;
    const prefix = [...(held?.rows ?? [])];
    const seen = new Set(prefix.map((row) => row.key));
    let problem: string | null = null;
    let restarted = false;
    while (held === null || (held.nextCursor !== null && held.pages < want.pages)) {
      const out = await kit.send.rows({
        part: block.id,
        ...(param === undefined ? {} : { param }),
        ...(held?.nextCursor == null ? {} : { cursor: held.nextCursor }),
      });
      if (signal.aborted) return;
      if (!out.ok) {
        problem = out.problem;
        break;
      }
      const next = out.value;
      if (held !== null) {
        const mismatch =
          (held.seq !== undefined && next.seq !== held.seq) ||
          (held.stamp !== undefined && next.stamp !== held.stamp);
        if (mismatch) {
          if (!restarted) {
            // Focus or snapshot moved ahead of the held prefix: restart cleanly from page 1.
            restarted = true;
            held = null;
            prefix.length = 0;
            seen.clear();
            continue;
          }
          problem = kit.m(KIN_SPACE_COPY.loadFailed);
          break;
        }
        if (next.rows.some((row) => seen.has(row.key))) {
          problem = kit.m(KIN_SPACE_COPY.loadFailed);
          break;
        }
      }
      for (const row of next.rows) {
        prefix.push(row);
        seen.add(row.key);
      }
      held = {
        rows: [...prefix],
        pages: (held?.pages ?? 0) + 1,
        nextCursor: next.nextCursor,
        total: next.total,
        seq: next.seq,
        stamp: next.stamp,
      };
    }
    return { page: held, problem };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the requested prefix again when the host announces a new records sequence
  useEffect(() => {
    if (!needsFetch) return;
    const controller = new AbortController();
    void read(controller.signal).then((result) => {
      if (result && !controller.signal.aborted) setAnswer({ seq: view.seq, want, ...result });
    });
    return () => controller.abort();
  }, [needsFetch, want, view.seq]);

  return {
    page,
    baseStamp,
    context,
    loading,
    problem: pending ? null : settled ? current.problem : null,
    more: () => setWant({ pages: (page?.pages ?? 0) + 1 }),
  };
}

const counted = (heading: string, count: number | undefined) =>
  count === undefined ? heading : `${heading} (${count})`;

/** The field a phone layout groups by: the block's own for its layout, else the first that fits. */
function groupFor(
  block: KinSpaceListBlock,
  layout: KinSpaceLayout,
  fields: List["fields"],
): string | undefined {
  if (layout === "calendar") return kinSpaceCalendarField(block, fields)?.name;
  if (layout === kinSpaceDrawnLayout(block) || layout === block.layout) return block.groupBy;
  if (layout === "board") return block.groupBy ?? fields.find(kinSpaceFits.group)?.name;
  return undefined;
}

interface Group {
  readonly key: string;
  readonly title: string | null;
  readonly count: number | undefined;
  readonly total: string | null;
  readonly rows: ReadonlyArray<KinSpaceRow>;
}

function Rows({
  kit,
  block,
  list,
  focus,
  held,
  layout,
  onLayout,
}: Props &
  Narrowing & {
    readonly list: List;
    readonly layout: KinSpaceLayout;
    readonly onLayout: (layout: KinSpaceLayout) => void;
  }) {
  const pending = kinSpaceFocusPending(focus);
  const { page, baseStamp, context, loading, more, problem } = usePages(
    { kit, block },
    list,
    pending,
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [undo, setUndo] = useState<{
    readonly key: KinSpaceRow["key"];
    readonly rev: number;
    readonly title: string;
  } | null>(null);
  const rawSummary = summaryOf(kit, block.id);
  const summary =
    page === null ||
    kinSpaceSummaryMatchesPage({
      summaryCount: rawSummary?.count,
      viewSeq: kit.view.seq,
      viewStamp: baseStamp,
      pageTotal: page.total,
      pageSeq: page.seq,
      pageStamp: page.stamp,
    })
      ? rawSummary
      : undefined;
  const count = summary?.count ?? page?.total;
  const name = block.source.list;
  const fields = new Map(list.fields.map((field) => [field.name, field]));
  const groupBy = groupFor(block, layout, list.fields);
  const byMove = groupBy === undefined && name === "work" && fields.get("state")?.kind === "choice";
  const rows = page?.rows ?? [];
  const complete = page?.nextCursor === null;
  const looks = new Map<string, KinSpaceRowLook>(
    rows.map((row) => [
      row.key,
      kinSpaceRowLook(row, {
        list: name,
        block,
        fields,
        text: kit.text,
        me: kit.view.me,
        now: kit.now,
        zone: kit.view.zone,
        groupedBy: groupBy,
      }),
    ]),
  );
  const look = (row: KinSpaceRow) => looks.get(row.key)!;
  const totals = new Map(
    groupBy === block.groupBy ? summary?.groups?.map((group) => [group.value, group]) : [],
  );
  const sum = (
    whole: Pick<KinSpaceBlockSummary, "count" | "sums" | "unseen"> | undefined,
    visible: ReadonlyArray<KinSpaceRow>,
  ) =>
    block.total === undefined
      ? null
      : whole !== undefined
        ? summarySumText(kit, whole.sums, {
            count: whole.count,
            ...(whole.unseen ? { unseen: true } : {}),
            zeroIn: summary?.currency ?? null,
          })
        : complete
          ? sumText(kit, block.total, visible)
          : null;
  const groups: ReadonlyArray<Group> = byMove
    ? kinSpaceMoveGroups(rows, look, block.source.sort !== undefined).map(({ move, rows }) => ({
        key: move,
        title: KIN_SPACE_MOVE_TITLE[move],
        count: complete ? rows.length : undefined,
        total: sum(undefined, rows),
        rows,
      }))
    : kinSpaceGroups(block.source, list.fields, rows, groupBy, context).map((group) => {
        const whole = totals.get(group.value);
        return {
          key: group.value ?? "",
          title: groupBy === undefined ? null : groupName(kit, fields.get(groupBy), group.value),
          count: whole?.count ?? (complete ? group.rows.length : undefined),
          total: sum(whole, group.rows),
          rows: group.rows,
        };
      });
  const shown = groups.filter((group) => group.rows.length > 0);
  // One group says nothing its title doesn't: no band, and the count stays on the title.
  const banded = shown.length > 1 || layout === "calendar";
  const total = sum(summary, rows);
  const opens = block.opens;
  const ticks = kit.mayChange !== false;
  const setState = (key: KinSpaceRow["key"], rev: number, state: "done" | "open") =>
    kit.send
      .change({ _tag: "edit", list: name, key, rev, values: { state } })
      .catch((error: unknown) => ({
        ok: false as const,
        problem: kinFailureText(error, kit.m(msg("The request failed.")), {}, kit.m),
      }));
  const act = async (row: KinSpaceRow, action: KinWorkAction) => {
    if (action.type !== "state" || saving !== null) return;
    if (action.state !== "done" && action.state !== "open") return;
    setSaving(row.key);
    setFailed(null);
    setUndo(null);
    const out = await setState(row.key, row.rev, action.state);
    setSaving(null);
    if (!out.ok) return setFailed(out.problem);
    // A list of open work drops what was just finished: the way back stays under it.
    if (action.state === "done")
      setUndo({ key: row.key, rev: out.value.rev, title: look(row).row.title });
  };
  const reopen = async (done: NonNullable<typeof undo>) => {
    setUndo(null);
    const out = await setState(done.key, done.rev, "open");
    if (!out.ok) setFailed(out.problem);
  };
  const doneName =
    fields.get("state")?.options?.find((one) => one.id === "done")?.name ?? KIN_WORK_COPY.done;
  return (
    <ListSection
      title={counted(kinSpaceBlockTitle(block), banded || count === 0 ? undefined : count)}
      trailing={
        <KinSpaceListTrailing
          kit={kit}
          block={block}
          list={list}
          focus={focus}
          held={held}
          layout={layout}
          onLayout={onLayout}
        />
      }
    >
      {total ? (
        <Text textRole="body" className="px-4 pt-3 font-t3-medium tabular-nums">
          {total}
        </Text>
      ) : null}
      {shown.map((group) => (
        <View key={group.key}>
          {!banded || group.title === null ? null : (
            <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-subtle px-4 py-2">
              <Text accessibilityRole="header" textRole="footnote" className="font-t3-medium">
                {counted(group.title, group.count)}
              </Text>
              {group.total ? (
                <Text textRole="footnote" className="font-t3-medium tabular-nums">
                  {group.total}
                </Text>
              ) : null}
            </View>
          )}
          {group.rows.map((row, index) => {
            const shape = look(row);
            return (
              <KinSpaceRowItem
                key={row.key}
                look={shape}
                sensitive={row.sensitive === true}
                privateLabel={kit.m(KIN_SPACE_COPY.privateMark)}
                saving={saving === row.key}
                first={index === 0}
                onPress={opens === undefined ? undefined : () => kit.open(opens, row.key)}
                onAct={
                  ticks && shape.row.tick !== null
                    ? (action: KinWorkAction) => void act(row, action)
                    : null
                }
              />
            );
          })}
        </View>
      ))}
      {undo === null ? null : (
        <View className="flex-row items-center justify-between gap-3 px-4 py-2">
          <Text
            textRole="footnote"
            numberOfLines={1}
            className="min-w-0 shrink text-foreground-muted"
          >
            {`${undo.title}: ${doneName}`}
          </Text>
          <Button
            tone="text"
            size="compact"
            label={KIN_WORK_COPY.undo}
            accessibilityLabel={`${KIN_WORK_COPY.undo}: ${undo.title}`}
            onPress={() => void reopen(undo)}
          />
        </View>
      )}
      {failed === null ? null : (
        <Text
          accessibilityRole="alert"
          textRole="footnote"
          className="px-4 py-3 text-danger-foreground"
        >
          {failed}
        </Text>
      )}
      {loading ? (
        <AppActivityIndicator className="py-4" />
      ) : problem !== null ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-danger-foreground">
            {problem}
          </Text>
          <Button tone="text" fullWidth label={kit.m(KIN_RETRY)} onPress={more} />
        </View>
      ) : page?.nextCursor != null ? (
        <Button tone="text" fullWidth label={kit.m(KIN_SPACE_COPY.showMore)} onPress={more} />
      ) : rows.length === 0 ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {kit.m(KIN_SPACE_COPY.nothing)}
          </Text>
          {held === undefined || focus === null ? null : (
            <Button
              tone="text"
              fullWidth
              label={kit.m(KIN_SPACE_COPY.clear)}
              onPress={focus.clear}
            />
          )}
        </View>
      ) : null}
    </ListSection>
  );
}

export function KinSpaceRows({ kit, block }: Props) {
  const { view, target } = kit;
  const dealsOn = useKinSectionOn(target.environmentId, "deals");
  const focus = useSpaceFocus();
  const [picked, setPicked] = useState<KinSpacePickedView | null>(null);
  const list = view.lists.find((one) => one.list === block.source.list);
  if (list === undefined) {
    return (
      <ListSection title={kinSpaceBlockTitle(block)}>
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {kit.m(
            block.source.list === "deals" && !dealsOn
              ? KIN_SPACE_COPY.dealsOff
              : KIN_SPACE_COPY.notYours,
          )}
        </Text>
      </ListSection>
    );
  }
  const views = kinSpaceReaderViews(block, list.fields);
  if (picked !== null && !kinSpacePickedViewValid(picked, block, views)) setPicked(null);
  const layout = kinSpaceShownLayout(picked, block, views);
  const held = focus?.focus?.list === block.source.list ? focus.focus : undefined;
  // A new focus is a new list on the host: its pages start again from the first.
  const scope = JSON.stringify([
    target.environmentId,
    target.orgId,
    view.me,
    view.space,
    view.rev,
    view.stamp,
    block.id,
    block.source,
    kit.param,
    kit.owner,
    held ?? null,
  ]);
  return (
    <View className="gap-3">
      <KinSpaceFocusBar kit={kit} list={list} focus={focus} held={held} />
      <Rows
        key={scope}
        kit={kit}
        block={block}
        list={list}
        focus={focus}
        held={held}
        layout={layout}
        onLayout={(next) =>
          setPicked({ blockId: block.id, view: next, over: kinSpaceSavedLayoutKey(block) })
        }
      />
    </View>
  );
}
