import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import type { kinSpacePageControls } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinSpaceRowOpen } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import type { KinWorkAction } from "@t3tools/client-runtime/kin/kinWorkChanges";
import type { SpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { KinRecordKey, KinSpaceListBlock } from "@t3tools/contracts";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { KinAvatar } from "./components/KinAvatar";
import { KIN_TICK_COLUMN } from "./components/KinTick";
import { KinTaskRowBody, KinWorkPrivateMark } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { KIN_SPACE_ONLY_MINE, kinSpaceFilterLabel } from "./kinSpacePageMenu";
import { kinSpaceFilterChoices, kinSpaceSameWhere, type KinSpaceRowLook } from "./kinSpaceRowLook";
import { useKinIsOwnerLevel, useKinOpensClients, useKinPlaceReach } from "./state/kinChatOnly";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinWorkLink } from "./state/kinWorkLink";
import { useKinSectionOn } from "./state/useKinShell";

/**
 * What a Space list draws around its data: each record's row. The page's bar holds the tools that
 * narrow it, and a line above the lists says what narrows them now.
 */

/**
 * The way into a Space list's row (`kinSpaceRowOpen`): the block's record page, or the record's own
 * screen pushed over the Space so Back returns to it. None leaves the row inert.
 */
export function useKinSpaceRowOpener(
  kit: Pick<KinSpaceKit, "target" | "open">,
  block: Pick<KinSpaceListBlock, "opens" | "source">,
) {
  const opener = useKinSpaceOpener(kit.target);
  return (key: KinRecordKey) => opener(kit.open, block, key);
}

export function useKinSpaceOpener(target: KinSpaceKit["target"]) {
  const { environmentId, orgId } = target;
  const openRecord = useKinWorkLink();
  const ownerLevel = useKinIsOwnerLevel(environmentId);
  const places = useKinPlaceReach(environmentId);
  const reach = {
    clients: useKinOpensClients(environmentId),
    money: ownerLevel || places?.money === true,
    deals: useKinSectionOn(environmentId, "deals"),
  };
  return (
    open: KinSpaceKit["open"],
    block: Pick<KinSpaceListBlock, "opens" | "source">,
    key: KinRecordKey,
  ): (() => void) | undefined => {
    const to = kinSpaceRowOpen(block, key, reach);
    if (to === null) return undefined;
    if (to._tag === "page") return () => open(to.page, to.key);
    const at = { environmentId, orgId };
    switch (to.kind) {
      case "client":
        return () => openRecord("KinClient", { ...at, party: to.key });
      case "project":
        return () => openRecord("KinProject", { ...at, project: to.key });
      case "deal":
        return () => openRecord("KinDeal", { ...at, deal: to.key });
      case "task":
      case "entry":
        return () => openRecord("KinWorkItem", { ...at, task: to.key });
    }
  };
}

/** The Space's own values and the amount, right of the title. */
function Aside(props: { readonly look: KinSpaceRowLook; readonly sensitive: boolean }) {
  const { look } = props;
  if (!props.sensitive && look.aside.length === 0 && look.amount === null) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1.5 pt-0.5">
      {props.sensitive ? <KinWorkPrivateMark label="" /> : null}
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
export function KinSpaceRowItem(props: {
  readonly look: KinSpaceRowLook;
  readonly sensitive: boolean;
  readonly privateLabel: string;
  readonly saving: boolean;
  readonly first: boolean;
  readonly onPress: (() => void) | undefined;
  readonly onAct: ((action: KinWorkAction) => void) | null;
}) {
  const { look } = props;
  const grows = useKinTextGrows();
  const aside = <Aside look={look} sensitive={props.sensitive} />;
  if (look.stated)
    return (
      <>
        {props.first ? null : (
          <View className="h-px bg-border-subtle" style={{ marginLeft: KIN_TICK_COLUMN }} />
        )}
        <KinTaskRowBody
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
        <Text textRole="body" numberOfLines={kinLines(2, grows)} className="text-foreground">
          {look.row.title}
        </Text>
        {look.line.holder === null && look.line.rest === "" ? null : (
          <View className={cn("min-w-0 flex-row items-center gap-1.5", grows && "flex-wrap")}>
            {look.line.holder === null ? null : (
              <>
                {look.avatar === null ? null : <KinAvatar avatar={look.avatar} size="mini" />}
                <Text
                  textRole="footnote"
                  numberOfLines={kinLines(1, grows)}
                  className={cn("text-foreground", !grows && "max-w-[50%] shrink-0")}
                >
                  {look.line.holder}
                </Text>
              </>
            )}
            {look.line.rest === "" ? null : (
              <Text
                textRole="footnote"
                numberOfLines={kinLines(1, grows)}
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

type PageControls = ReturnType<typeof kinSpacePageControls>;

/** What narrows the page now, in one quiet line with the way back. Typed text shows in its field. */
export function KinSpaceNarrowed({
  kit,
  plan,
  focus,
}: {
  readonly kit: Pick<KinSpaceKit, "m" | "view">;
  readonly plan: PageControls;
  readonly focus: SpaceFocus | null;
}) {
  const held = focus?.focus;
  if (focus === null || held === undefined || (!held.mine && !held.where?.length)) return null;
  const list = kit.view.lists.find((one) => one.list === held.list);
  const block = plan.lists.find((one) => one.source.list === held.list);
  const choices = list && kinSpaceFilterChoices(list.fields, block?.source.where);
  const named = new Map<string, string>();
  for (const menu of choices?.menus ?? [])
    for (const item of menu.items) named.set(item.id, `${menu.title}: ${item.title}`);
  for (const one of choices?.dates ?? []) named.set(one.id, one.title);
  const where = held.where ?? [];
  const known = where.flatMap((one) => {
    const id = [...(choices?.byId ?? [])].find(([, value]) => kinSpaceSameWhere(value, one))?.[0];
    const name = id === undefined ? undefined : named.get(id);
    return name === undefined ? [] : [name];
  });
  const figure = plan.figures.find((one) => focus.active(one.source));
  const labels = [
    ...(!plan.single && block ? [kinSpaceBlockTitle(block)] : []),
    ...(held.mine ? [KIN_SPACE_ONLY_MINE] : []),
    ...(figure
      ? [kinSpaceBlockTitle(figure)]
      : [
          ...known,
          ...(known.length < where.length
            ? [kinSpaceFilterLabel(where.length - known.length)]
            : []),
        ]),
  ].join(" · ");
  const clear = kit.m(KIN_SPACE_COPY.clear);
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
