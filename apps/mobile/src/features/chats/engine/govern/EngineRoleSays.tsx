import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import type { AvalonEngineRole, AvalonEngineRoleLine } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";

/** Kinds a role can say outright before the rest wait behind a tap. */
const SHOWN = 3;

/**
 * What a role gives, in the host's words, as rows of a card. One that reaches several Spaces names
 * them first, and says what it gives in each once asked, or at once when `whole`.
 */
export function EngineRoleSays(props: {
  readonly role: AvalonEngineRole;
  readonly whole?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const parts = props.role.in;
  const short = (lines: ReadonlyArray<AvalonEngineRoleLine>) =>
    lines.length <= SHOWN + 1 ? lines : lines.slice(0, SHOWN);
  const more = parts.some(
    ({ says }) =>
      short(says).length < says.length ||
      says.some((line) => line.hidden !== undefined || line.more !== undefined),
  );
  if (parts.length > 1 && props.whole !== true && !all)
    return (
      <>
        <ListRowLayout label={parts.map((part) => part.name).join(", ")} />
        <ListActionRow
          tone="accent"
          label={m(AVALON_ENGINE_MANAGE_COPY.whatTheySeeAndDo)}
          accessibilityLabel={gt`What ${{ role: props.role.name }} can see and do`}
          onPress={() => setAll(true)}
        />
      </>
    );
  return (
    <>
      {parts.map((part) => (
        <View key={part.space}>
          {parts.length === 1 || part.says[0]?.of === part.name ? null : (
            <Text textRole="footnote" className="px-4 pt-3 font-t3-medium text-foreground-muted">
              {part.name}
            </Text>
          )}
          {part.says.length === 0 ? (
            <ListRowLayout label={m(AVALON_ENGINE_MANAGE_COPY.thisOpensNothingYet)} />
          ) : null}
          {(all ? part.says : short(part.says)).map((line) => (
            <RoleLine key={line.of} line={line} all={all} />
          ))}
        </View>
      ))}
      {more ? (
        <ListActionRow
          tone="accent"
          label={all ? gt`Show less` : gt`Show everything`}
          accessibilityLabel={
            all
              ? gt`Show less about ${{ role: props.role.name }}`
              : gt`Show everything about ${{ role: props.role.name }}`
          }
          onPress={() => setAll(!all)}
        />
      ) : null}
    </>
  );
}

/** One role's lines on their own, for a role given together with another. */
export function EngineRoleLines(props: { readonly lines: ReadonlyArray<AvalonEngineRoleLine> }) {
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const { lines } = props;
  if (lines.length === 0)
    return <ListRowLayout label={m(AVALON_ENGINE_MANAGE_COPY.thisOpensNothingYet)} />;
  const shown = all || lines.length <= SHOWN + 1 ? lines : lines.slice(0, SHOWN);
  return (
    <>
      {shown.map((line) => (
        <RoleLine key={line.of} line={line} all={all} />
      ))}
      {shown.length === lines.length && !all ? null : (
        <ListActionRow
          tone="accent"
          label={all ? gt`Show less` : gt`Show everything`}
          onPress={() => setAll(!all)}
        />
      )}
    </>
  );
}

function RoleLine(props: { readonly line: AvalonEngineRoleLine; readonly all: boolean }) {
  const { line, all } = props;
  const gt = useGT();
  const m = useMessages();
  return (
    <ListRowLayout
      label={line.of}
      description={[
        gt`Sees: ${{ what: line.shows ?? line.sees }}`,
        ...(line.shows === undefined ? [] : [m(AVALON_ENGINE_MANAGE_COPY.whichOnes(line.sees))]),
        line.can === undefined
          ? m(AVALON_ENGINE_MANAGE_COPY.canOnlyLook)
          : gt`Can: ${{ what: line.can }}`,
        ...(line.hides === undefined ? [] : [m(AVALON_ENGINE_MANAGE_COPY.cantSee(line.hides))]),
        ...(all && line.hidden !== undefined ? [line.hidden.join(", ")] : []),
        ...(all ? (line.more ?? []) : []),
      ].join("\n")}
    />
  );
}
