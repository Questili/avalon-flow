import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonActDoes, avalonActEnds } from "@t3tools/client-runtime/avalon/engine/act";
import type {
  AvalonListLook,
  AvalonRowLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonRowBeside } from "@t3tools/client-runtime/avalon/engine/picks";
import type { AvalonEngineCard, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import { useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import { engineRowMoves, engineWholeNumbers, type EngineMove } from "./enginePage";
import type { EngineAnswer } from "./useEngineActs";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/**
 * What the host said instead of saving: why not, with the records that would put it right, or the
 * one already here that it looks like. The person decides; nothing was saved.
 */
export function EngineAnswerBody(props: {
  readonly answer: EngineAnswer;
  readonly busy: boolean;
  /** The most records named, where there is little room. */
  readonly atMost?: number;
  readonly onClose: () => void;
  readonly onOpen: (row: AvalonEngineRow) => void;
  /** Set where a record is being chosen: the one already here is taken instead of opened. */
  readonly onChoose?: ((row: AvalonEngineRow) => void) | undefined;
  readonly onKeepBoth: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { answer, onChoose } = props;
  const refused = answer._tag === "refused";
  const rows = (refused ? answer.fix : answer.like).slice(0, props.atMost);
  const [only, another] = rows;
  const choosing = !refused && onChoose !== undefined;
  return (
    <View className="gap-4">
      <Notice
        icon="exclamationmark.triangle"
        message={refused ? answer.say : m(AVALON_ENGINE_PAGE_COPY.alikeNotSaved)}
      />
      {rows.length === 0 ? null : (
        <ListSection
          title={refused ? m(AVALON_ENGINE_PAGE_COPY.changeOneOfTheseFirst) : gt`Already here`}
        >
          {rows.map((row) =>
            // Opening one from here would throw away the form underneath.
            refused && onChoose !== undefined ? (
              <ListRowLayout key={row.id} label={row.title} description={avalonRowBeside(row)} />
            ) : (
              <ListRow
                key={row.id}
                label={row.title}
                description={avalonRowBeside(row)}
                onPress={() => (choosing ? onChoose(row) : props.onOpen(row))}
              />
            ),
          )}
        </ListSection>
      )}
      {refused ? null : (
        <View className="gap-3">
          {choosing && (only === undefined || another !== undefined) ? null : (
            <Button
              fullWidth
              tone="primary"
              label={gt`It's the same one`}
              disabled={props.busy}
              onPress={() => (choosing && only !== undefined ? onChoose(only) : props.onClose())}
            />
          )}
          <Button
            fullWidth
            tone="secondary"
            label={gt`Keep both`}
            loading={props.busy}
            onPress={props.onKeepBoth}
          />
        </View>
      )}
    </View>
  );
}

export function EngineAnswerSheet(props: ComponentProps<typeof EngineAnswerBody>) {
  return (
    <Sheet title={props.answer.title} onClose={props.onClose} dismissDisabled={props.busy}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <EngineAnswerBody {...props} />
      </SheetScrollView>
    </Sheet>
  );
}

/** Everything that can be done to one record, for a finger that held it. */
export function EngineMovesSheet(props: {
  readonly list: AvalonListLook;
  readonly row: AvalonRowLook;
  /** The steps its kind has. */
  readonly stages: AvalonEngineCard["kinds"][number]["stages"];
  readonly onClose: () => void;
  readonly onPick: (move: EngineMove) => void;
}) {
  const gt = useGT();
  const moves = engineRowMoves(props.list, props.row, (lane) => gt`Move to ${{ lane }}`);
  const ends = ({ doable }: EngineMove) =>
    doable !== null && avalonActEnds(doable, props.stages.at(-1)?.id);
  const { stage } = props.row.row.cells;
  const at = typeof stage === "string" ? stage : props.row.row.stage;
  const section = (some: ReadonlyArray<EngineMove>, tone: "default" | "danger") =>
    some.length === 0 ? null : (
      <ListSection>
        {some.map((move) => (
          <ListActionRow
            key={move.id}
            tone={tone}
            label={move.label}
            icon={
              AVALON_ACTION_ICONS[
                move.doable === null ? "on" : avalonActDoes(move.doable, props.stages, at)
              ]
            }
            onPress={() => {
              props.onClose();
              props.onPick(move);
            }}
          />
        ))}
      </ListSection>
    );
  return (
    <Sheet title={props.row.title || props.row.row.title} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {props.row.number === null ? null : (
          <Text accessibilityLabel={props.row.number} className="px-4 text-foreground-muted">
            {engineWholeNumbers(props.row.number)}
          </Text>
        )}
        {section(
          moves.filter((move) => !ends(move)),
          "default",
        )}
        {section(moves.filter(ends), "danger")}
      </SheetScrollView>
    </Sheet>
  );
}
