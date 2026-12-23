import { avalonSpaceParentField } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_RETRY, avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
  avalonSpaceEmptyLine,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceCalendarField,
  avalonSpaceDrawnLayout,
  avalonSpaceFocusFor,
  avalonSpaceSummaryMatchesPage,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  AVALON_SPACE_MOVE_TITLE,
  avalonSpaceMoveGroups,
  avalonSpaceSummaryLeads,
} from "@t3tools/client-runtime/avalon/avalonSpaceTaskMove";
import {
  AVALON_WORK_COPY,
  type AvalonWorkAction,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  useSpaceFocus,
  type SpaceFocus,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import {
  avalonSpaceFits,
  avalonSpaceGroups,
  avalonSpaceSourceRows,
  type AvalonSpaceBlockSummary,
  type AvalonSpaceLayout,
  type AvalonSpaceListBlock,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonSpaceRowItem, useAvalonSpaceRowOpener } from "./AvalonSpaceListParts";
import { avalonSpaceRowLook, type AvalonSpaceRowLook } from "./avalonSpaceRowLook";
import {
  groupName,
  summaryOf,
  summarySumText,
  sumText,
  type AvalonSpaceKit,
} from "./state/avalonSpaceKit";
import { useAvalonSectionOn } from "./state/useAvalonShell";

interface Props {
  readonly block: AvalonSpaceListBlock;
  readonly kit: AvalonSpaceKit;
}

type List = AvalonSpaceView["lists"][number];

interface Page {
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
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
    ? avalonSpaceSourceRows(block.source, list.fields, list.rows, context)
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
          problem = kit.m(AVALON_SPACE_COPY.loadFailed);
          break;
        }
        if (next.rows.some((row) => seen.has(row.key))) {
          problem = kit.m(AVALON_SPACE_COPY.loadFailed);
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
  block: AvalonSpaceListBlock,
  layout: AvalonSpaceLayout,
  fields: List["fields"],
): string | undefined {
  if (layout === "calendar") return avalonSpaceCalendarField(block, fields)?.name;
  if (layout === avalonSpaceDrawnLayout(block) || layout === block.layout) return block.groupBy;
  if (layout === "board") return block.groupBy ?? fields.find(avalonSpaceFits.group)?.name;
  return undefined;
}

interface Group {
  readonly key: string;
  readonly title: string | null;
  readonly count: number | undefined;
  readonly total: string | null;
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
}

function Rows({
  kit,
  block,
  list,
  focus,
  layout,
}: Props & {
  readonly list: List;
  readonly focus: SpaceFocus | null;
  readonly layout: AvalonSpaceLayout;
}) {
  const pending = focus?.pending === true;
  const { page, baseStamp, context, loading, more, problem } = usePages(
    { kit, block },
    list,
    pending,
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [undo, setUndo] = useState<{
    readonly key: AvalonSpaceRow["key"];
    readonly rev: number;
    readonly title: string;
  } | null>(null);
  const rawSummary = summaryOf(kit, block.id);
  const summary =
    page === null ||
    avalonSpaceSummaryMatchesPage({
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
  const parentField = avalonSpaceParentField(kit, block, list.fields);
  const looks = new Map<string, AvalonSpaceRowLook>(
    rows.map((row) => [
      row.key,
      avalonSpaceRowLook(row, {
        list: name,
        block,
        fields,
        text: kit.text,
        me: kit.view.me,
        now: kit.now,
        zone: kit.view.zone,
        groupedBy: groupBy,
        parentField,
        governed:
          kit.view.opened?.some((one) => one.list === name && (one.actions?.length ?? 0) > 0) ===
          true,
      }),
    ]),
  );
  const look = (row: AvalonSpaceRow) => looks.get(row.key)!;
  const totals = new Map(
    groupBy === block.groupBy ? summary?.groups?.map((group) => [group.value, group]) : [],
  );
  const sum = (
    whole: Pick<AvalonSpaceBlockSummary, "count" | "sums" | "unseen"> | undefined,
    visible: ReadonlyArray<AvalonSpaceRow>,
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
    ? avalonSpaceMoveGroups(rows, look, block.source.sort !== undefined).map(({ move, rows }) => ({
        key: move,
        title: AVALON_SPACE_MOVE_TITLE[move],
        count: complete ? rows.length : undefined,
        total: sum(undefined, rows),
        rows,
      }))
    : avalonSpaceGroups(block.source, list.fields, rows, groupBy, context).map((group) => {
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
  // A figure uses its author's conditions. Don't repeat it with a different inferred task count.
  const summaryLeads = avalonSpaceSummaryLeads({
    byMove,
    list: name,
    figures: kit.pageControls?.figures,
  });
  const banded = (!summaryLeads && shown.length > 1) || layout === "calendar";
  const total = sum(summary, rows);
  const opener = useAvalonSpaceRowOpener(kit, block);
  const ticks = kit.mayChange !== false;
  const setState = (key: AvalonSpaceRow["key"], rev: number, state: "done" | "open") =>
    kit.send
      .change({ _tag: "edit", list: name, key, rev, values: { state } })
      .catch((error: unknown) => ({
        ok: false as const,
        problem: avalonFailureText(error, kit.m(msg("The request failed.")), {}, kit.m),
      }));
  const act = async (row: AvalonSpaceRow, action: AvalonWorkAction) => {
    if (!ticks || !row.can.edit || action.type !== "state" || saving !== null) return;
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
    fields.get("state")?.options?.find((one) => one.id === "done")?.name ?? AVALON_WORK_COPY.done;
  return (
    <ListSection
      {...(kit.pageControls?.single?.id === block.id
        ? {}
        : {
            title: counted(avalonSpaceBlockTitle(block), banded || count === 0 ? undefined : count),
          })}
    >
      {total ? (
        <Text textRole="body" className="px-4 pt-3 font-t3-medium tabular-nums">
          {total}
        </Text>
      ) : null}
      {shown.map((group, groupIndex) => (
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
              <AvalonSpaceRowItem
                key={row.key}
                look={shape}
                sensitive={row.sensitive === true}
                privateLabel={kit.m(AVALON_SPACE_COPY.privateMark)}
                saving={saving === row.key}
                first={index === 0 && (groupIndex === 0 || banded)}
                onPress={opener(row.key)}
                onAct={
                  ticks && shape.row.tick !== null
                    ? (action: AvalonWorkAction) => void act(row, action)
                    : null
                }
              />
            );
          })}
        </View>
      ))}
      {!ticks || undo === null ? null : (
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
            label={AVALON_WORK_COPY.undo}
            accessibilityLabel={`${AVALON_WORK_COPY.undo}: ${undo.title}`}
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
          <Button tone="text" fullWidth label={kit.m(AVALON_RETRY)} onPress={more} />
        </View>
      ) : page?.nextCursor != null ? (
        <Button tone="text" fullWidth label={kit.m(AVALON_SPACE_COPY.showMore)} onPress={more} />
      ) : rows.length === 0 ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {kit.m(
              avalonSpaceEmptyLine(
                kit.view.space,
                block.id,
                kit.owner !== null ||
                  avalonSpaceFocusFor(focus?.focus, block.source.list) !== undefined,
              ),
            )}
          </Text>
        </View>
      ) : null}
    </ListSection>
  );
}

export function AvalonSpaceRows({ kit, block }: Props) {
  const { view, target } = kit;
  const dealsOn = useAvalonSectionOn(target.environmentId, "deals");
  const focus = useSpaceFocus();
  const list = view.lists.find((one) => one.list === block.source.list);
  if (list === undefined) {
    return (
      <ListSection title={avalonSpaceBlockTitle(block)}>
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {kit.m(
            block.source.list === "deals" && !dealsOn
              ? AVALON_SPACE_COPY.dealsOff
              : AVALON_SPACE_COPY.notYours,
          )}
        </Text>
      </ListSection>
    );
  }
  const layout = kit.views?.shown(block, list.fields) ?? avalonSpaceDrawnLayout(block);
  const held = avalonSpaceFocusFor(focus?.focus, block.source.list);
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
  return <Rows key={scope} kit={kit} block={block} list={list} focus={focus} layout={layout} />;
}
