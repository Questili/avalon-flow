import type { KinListLook, KinRowLook } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineRow } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { engineRowMoves, type EngineMove } from "./enginePage";
import type { EngineAnswer } from "./useEngineActs";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** The records an answer names, each opening its own page. */
export function EngineNamedRows(props: {
  readonly title: string;
  readonly rows: ReadonlyArray<KinEngineRow>;
  readonly onOpen: (row: KinEngineRow) => void;
}) {
  if (props.rows.length === 0) return null;
  return (
    <ListSection title={props.title}>
      {props.rows.map((row) => (
        <ListRow key={row.id} label={row.title} onPress={() => props.onOpen(row)} />
      ))}
    </ListSection>
  );
}

/**
 * What the host said instead of saving: why not, with the records that would put it right, or the
 * one already here that it looks like. The person decides; nothing was saved.
 */
export function EngineAnswerSheet(props: {
  readonly answer: EngineAnswer;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onOpen: (row: KinEngineRow) => void;
  readonly onKeepBoth: () => void;
}) {
  const gt = useGT();
  const { answer } = props;
  const rows = answer._tag === "refused" ? answer.fix : answer.like;
  return (
    <Sheet title={answer.title} onClose={props.onClose} dismissDisabled={props.busy}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <Notice
          icon="exclamationmark.triangle"
          message={
            answer._tag === "refused"
              ? answer.say
              : gt`This looks like one that's already here. Nothing has been saved yet.`
          }
        />
        <EngineNamedRows
          title={
            answer._tag === "refused" ? gt`Change one of these first` : gt`Already here`
          }
          rows={rows}
          onOpen={props.onOpen}
        />
        {answer._tag === "same" ? (
          <View className="gap-3">
            <Button
              fullWidth
              tone="primary"
              label={gt`It's the same one`}
              disabled={props.busy}
              onPress={props.onClose}
            />
            <Button
              fullWidth
              tone="secondary"
              label={gt`Keep both`}
              loading={props.busy}
              onPress={props.onKeepBoth}
            />
          </View>
        ) : null}
      </SheetScrollView>
    </Sheet>
  );
}

/** Everything that can be done to one record, for a finger that held it. */
export function EngineMovesSheet(props: {
  readonly list: KinListLook;
  readonly row: KinRowLook;
  readonly onClose: () => void;
  readonly onPick: (move: EngineMove) => void;
}) {
  const gt = useGT();
  const moves = engineRowMoves(props.list, props.row, (lane) => gt`Move to ${{ lane }}`);
  return (
    <Sheet title={props.row.title} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        <ListSection>
          {moves.map((move) => (
            <ListActionRow
              key={move.id}
              label={move.label}
              onPress={() => {
                props.onClose();
                props.onPick(move);
              }}
            />
          ))}
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}
