import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceGroups,
  kinSpaceSourceRows,
  type KinSpaceListBlock,
  type KinSpaceBlockSummary,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { KinWorkPrivateMark } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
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
  readonly stamp: string | undefined;
}

function usePages({ block, kit }: Props, list: List) {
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
          stamp: baseStamp,
        });
  const settled = current?.want === want;
  const loading =
    !settled && (page === null || (page.nextCursor !== null && page.pages < want.pages));
  const read = useEffectEvent(async (signal: AbortSignal) => {
    let held = page;
    const prefix = [...(held?.rows ?? [])];
    const seen = new Set(prefix.map((row) => row.key));
    let problem: string | null = null;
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
      const stamp = held?.stamp ?? baseStamp;
      if (
        (view.seq !== undefined && next.seq !== view.seq) ||
        (stamp !== undefined && next.stamp !== stamp) ||
        next.rows.some((row) => seen.has(row.key))
      ) {
        problem = kit.m(KIN_SPACE_COPY.loadFailed);
        break;
      }
      for (const row of next.rows) {
        prefix.push(row);
        seen.add(row.key);
      }
      held = {
        rows: prefix,
        pages: (held?.pages ?? 0) + 1,
        nextCursor: next.nextCursor,
        total: next.total,
        stamp: next.stamp,
      };
    }
    return { page: held, problem };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the requested prefix again when the host announces a new records sequence
  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    void read(controller.signal).then((result) => {
      if (result && !controller.signal.aborted) setAnswer({ seq: view.seq, want, ...result });
    });
    return () => controller.abort();
  }, [loading, want, view.seq]);

  return {
    page,
    context,
    loading,
    problem: settled ? current.problem : null,
    more: () => setWant({ pages: (page?.pages ?? 0) + 1 }),
  };
}

const counted = (heading: string, count: number | undefined) =>
  count === undefined ? heading : `${heading} (${count})`;

function Rows({ kit, block, list }: Props & { readonly list: List }) {
  const { page, context, loading, more, problem } = usePages({ kit, block }, list);
  const grows = useKinTextGrows();
  const summary = summaryOf(kit, block.id);
  const count = summary?.count ?? page?.total;
  const fields = new Map(list.fields.map((field) => [field.name, field]));
  const title = block.columns[0] ?? "title";
  const amount =
    block.total ??
    block.columns.slice(1).findLast((name) => {
      const kind = fields.get(name)?.kind;
      return kind === "money" || kind === "number";
    });
  const details = block.columns
    .slice(1)
    .filter((name) => name !== block.groupBy && name !== amount);
  const rows = page?.rows ?? [];
  const groups = kinSpaceGroups(block.source, list.fields, rows, block.groupBy, context);
  const totals = new Map(summary?.groups?.map((group) => [group.value, group]));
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
        : page?.nextCursor === null
          ? sumText(kit, block.total, visible)
          : null;
  const total = sum(summary, rows);
  const opens = block.opens;
  return (
    <ListSection title={counted(kinSpaceBlockTitle(block), count === 0 ? undefined : count)}>
      {total ? (
        <Text textRole="body" className="px-4 pt-3 font-t3-medium tabular-nums">
          {total}
        </Text>
      ) : null}
      {groups.map((group) => {
        if (!group.rows.length) return null;
        const whole = totals.get(group.value);
        const groupTotal = sum(whole, group.rows);
        return (
          <View key={group.value ?? ""}>
            {block.groupBy === undefined ? null : (
              <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-subtle px-4 py-2">
                <Text accessibilityRole="header" textRole="footnote" className="font-t3-medium">
                  {counted(
                    groupName(kit, fields.get(block.groupBy), group.value),
                    whole?.count ?? (page?.nextCursor === null ? group.rows.length : undefined),
                  )}
                </Text>
                {groupTotal ? (
                  <Text textRole="footnote" className="font-t3-medium tabular-nums">
                    {groupTotal}
                  </Text>
                ) : null}
              </View>
            )}
            {group.rows.map((row) => {
              const cell = (name: string) => kit.text(fields.get(name), row.values[name]);
              const name = cell(title) ?? row.key;
              const value = amount === undefined ? null : cell(amount);
              const line = details.map(cell).filter(Boolean).join(" · ");
              const content = (
                <View className="min-h-12 justify-center gap-1 border-b border-border-subtle px-4 py-3">
                  <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <View className="min-w-0 grow basis-36 flex-row items-center gap-2">
                      <Text
                        textRole="body"
                        className="min-w-0 shrink"
                        numberOfLines={kinLines(2, grows)}
                      >
                        {name}
                      </Text>
                      {row.sensitive ? <KinWorkPrivateMark label="" /> : null}
                    </View>
                    {value ? (
                      <Text textRole="body" className="font-t3-medium tabular-nums">
                        {value}
                      </Text>
                    ) : null}
                  </View>
                  {line ? (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {line}
                    </Text>
                  ) : null}
                </View>
              );
              return opens === undefined ? (
                <View key={row.key}>{content}</View>
              ) : (
                <Pressable
                  key={row.key}
                  accessibilityRole="button"
                  accessibilityLabel={[
                    name,
                    row.sensitive && kit.m(KIN_SPACE_COPY.privateMark),
                    value,
                    line,
                  ]
                    .filter(Boolean)
                    .join(". ")}
                  onPress={() => kit.open(opens, row.key)}
                  className="active:opacity-60"
                >
                  {content}
                </Pressable>
              );
            })}
          </View>
        );
      })}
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
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {kit.m(KIN_SPACE_COPY.nothing)}
        </Text>
      ) : null}
    </ListSection>
  );
}

export function KinSpaceRows({ kit, block }: Props) {
  const { view, target } = kit;
  const dealsOn = useKinSectionOn(target.environmentId, "deals");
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
  ]);
  return <Rows key={scope} kit={kit} block={block} list={list} />;
}
