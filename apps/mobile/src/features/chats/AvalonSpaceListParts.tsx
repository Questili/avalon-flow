import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import type { avalonSpacePageControls } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { avalonSpaceRowOpen } from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import type { AvalonWorkAction } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { SpaceFocus } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import type { AvalonRecordKey, AvalonSpaceListBlock } from "@t3tools/contracts";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AVALON_TICK_COLUMN } from "./components/AvalonTick";
import { AvalonTaskRowBody, AvalonWorkPrivateMark } from "./components/AvalonWorkPieces";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { AVALON_SPACE_ONLY_MINE, avalonSpaceFilterLabel } from "./avalonSpacePageMenu";
import {
  avalonSpaceFilterChoices,
  avalonSpaceSameWhere,
  type AvalonSpaceRowLook,
} from "./avalonSpaceRowLook";
import {
  useAvalonIsOwnerLevel,
  useAvalonOpensClients,
  useAvalonPlaceReach,
} from "./state/avalonChatOnly";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonSectionOn } from "./state/useAvalonShell";

/**
 * What a Space list draws around its data: each record's row. The page's bar holds the tools that
 * narrow it, and a line above the lists says what narrows them now.
 */

/**
 * The way into a Space list's row (`avalonSpaceRowOpen`): the block's record page, or the record's own
 * screen pushed over the Space so Back returns to it. None leaves the row inert.
 */
export function useAvalonSpaceRowOpener(
  kit: Pick<AvalonSpaceKit, "target" | "open">,
  block: Pick<AvalonSpaceListBlock, "opens" | "source">,
) {
  const opener = useAvalonSpaceOpener(kit.target);
  return (key: AvalonRecordKey) => opener(kit.open, block, key);
}

export function useAvalonSpaceOpener(target: AvalonSpaceKit["target"]) {
  const { environmentId, orgId } = target;
  const openRecord = useAvalonWorkLink();
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const places = useAvalonPlaceReach(environmentId);
  const reach = {
    clients: useAvalonOpensClients(environmentId),
    money: ownerLevel || places?.money === true,
    deals: useAvalonSectionOn(environmentId, "deals"),
  };
  return (
    open: AvalonSpaceKit["open"],
    block: Pick<AvalonSpaceListBlock, "opens" | "source">,
    key: AvalonRecordKey,
  ): (() => void) | undefined => {
    const to = avalonSpaceRowOpen(block, key, reach);
    if (to === null) return undefined;
    if (to._tag === "page") return () => open(to.page, to.key);
    const at = { environmentId, orgId };
    switch (to.kind) {
      case "client":
        return () => openRecord("AvalonClient", { ...at, party: to.key });
      case "project":
        return () => openRecord("AvalonProject", { ...at, project: to.key });
      case "deal":
        return () => openRecord("AvalonDeal", { ...at, deal: to.key });
      case "task":
      case "entry":
        return () => openRecord("AvalonWorkItem", { ...at, task: to.key });
    }
  };
}

/** The Space's own values and the amount, right of the title. */
function Aside(props: { readonly look: AvalonSpaceRowLook; readonly sensitive: boolean }) {
  const { look } = props;
  if (!props.sensitive && look.aside.length === 0 && look.amount === null) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1.5 pt-0.5">
      {props.sensitive ? <AvalonWorkPrivateMark label="" /> : null}
      {look.aside.map((one) => (
        <View key={one} className="rounded-full border border-border-subtle px-2 py-0.5">
          <Text textRole="caption" numberOfLines={1} className="font-t3-medium text-foreground">
            {one}
          </Text>
        </View>
      ))}
      {look.amount === null ? null : (
        <Text textRole="body" className="font-t3-medium tabular-nums">
          {look.amount}
        </Text>
      )}
    </View>
  );
}

/**
 * One record in a Space list. Anything with a status is Tasks' own row, its circle ticking or
 * reopening it where the reader may; the rest keep that row's shape without the circle.
 */
export function AvalonSpaceRowItem(props: {
  readonly look: AvalonSpaceRowLook;
  readonly sensitive: boolean;
  readonly privateLabel: string;
  readonly saving: boolean;
  readonly first: boolean;
  readonly onPress: (() => void) | undefined;
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
}) {
  const { look } = props;
  const grows = useAvalonTextGrows();
  const aside = <Aside look={look} sensitive={props.sensitive} />;
  if (look.stated)
    return (
      <>
        {props.first ? null : (
          <View className="h-px bg-border-subtle" style={{ marginLeft: AVALON_TICK_COLUMN }} />
        )}
        <AvalonTaskRowBody
          row={look.row}
          line={look.line}
          avatar={look.avatar ?? look.row.ownerAvatar}
          step={null}
          status={null}
          saving={props.saving}
          {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
          aside={aside}
          onAct={props.onAct}
          onChoose={null}
          onOpenCard={() => undefined}
          onNudge={() => undefined}
          onGive={() => undefined}
        />
      </>
    );
  const label = [look.row.accessibilityLabel, props.sensitive ? props.privateLabel : null]
    .filter(Boolean)
    .join(". ");
  const body = (
    <View className="min-h-12 flex-row items-start gap-3 px-4 py-3">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" numberOfLines={avalonLines(2, grows)} className="text-foreground">
          {look.row.title}
        </Text>
        {look.line.holder === null && look.line.rest === "" ? null : (
          <View className={cn("min-w-0 flex-row items-center gap-1.5", grows && "flex-wrap")}>
            {look.line.holder === null ? null : (
              <>
                {look.avatar === null ? null : <AvalonAvatar avatar={look.avatar} size="mini" />}
                <Text
                  textRole="footnote"
                  numberOfLines={avalonLines(1, grows)}
                  className={cn("text-foreground", !grows && "max-w-[50%] shrink-0")}
                >
                  {look.line.holder}
                </Text>
              </>
            )}
            {look.line.rest === "" ? null : (
              <Text
                textRole="footnote"
                numberOfLines={avalonLines(1, grows)}
                className="min-w-0 shrink text-foreground-muted"
              >
                {look.line.holder === null ? look.line.rest : `· ${look.line.rest}`}
              </Text>
            )}
          </View>
        )}
      </View>
      {aside}
    </View>
  );
  return (
    <>
      {props.first ? null : <View className="ml-4 h-px bg-border-subtle" />}
      {props.onPress === undefined ? (
        <View accessible accessibilityLabel={label}>
          {body}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={props.onPress}
          className="active:opacity-60"
        >
          {body}
        </Pressable>
      )}
    </>
  );
}

type PageControls = ReturnType<typeof avalonSpacePageControls>;

/** What narrows the page now, in one quiet line with the way back. Typed text shows in its field. */
export function AvalonSpaceNarrowed({
  kit,
  plan,
  focus,
}: {
  readonly kit: Pick<AvalonSpaceKit, "m" | "view">;
  readonly plan: PageControls;
  readonly focus: SpaceFocus | null;
}) {
  const held = focus?.focus;
  if (focus === null || held === undefined || (!held.mine && !held.where?.length)) return null;
  const list = kit.view.lists.find((one) => one.list === held.list);
  const block = plan.lists.find((one) => one.source.list === held.list);
  const choices = list && avalonSpaceFilterChoices(list.fields, block?.source.where);
  const named = new Map<string, string>();
  for (const menu of choices?.menus ?? [])
    for (const item of menu.items) named.set(item.id, `${menu.title}: ${item.title}`);
  for (const one of choices?.dates ?? []) named.set(one.id, one.title);
  const where = held.where ?? [];
  const known = where.flatMap((one) => {
    const id = [...(choices?.byId ?? [])].find(([, value]) =>
      avalonSpaceSameWhere(value, one),
    )?.[0];
    const name = id === undefined ? undefined : named.get(id);
    return name === undefined ? [] : [name];
  });
  const figure = plan.figures.find((one) => focus.active(one.source));
  const labels = [
    ...(!plan.single && block ? [avalonSpaceBlockTitle(block)] : []),
    ...(held.mine ? [AVALON_SPACE_ONLY_MINE] : []),
    ...(figure
      ? [avalonSpaceBlockTitle(figure)]
      : [
          ...known,
          ...(known.length < where.length
            ? [avalonSpaceFilterLabel(where.length - known.length)]
            : []),
        ]),
  ].join(" · ");
  const clear = kit.m(AVALON_SPACE_COPY.clear);
  return (
    <View className="flex-row items-center gap-2">
      <Text
        textRole="footnote"
        numberOfLines={1}
        accessibilityLiveRegion="polite"
        className="min-w-0 flex-1 text-foreground-muted"
      >
        {labels}
      </Text>
      <Button
        tone="text"
        size="compact"
        label={clear}
        accessibilityLabel={`${clear}: ${labels}`}
        onPress={focus.clear}
      />
    </View>
  );
}
