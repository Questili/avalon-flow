import { avalonFileTilePath } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  avalonRecordFileLook,
  type AvalonRecordFileLook,
} from "@t3tools/client-runtime/avalon/engine/files";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { useMessages } from "gt-react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { AVALON_FILE_LOOK } from "../components/AvalonFileMark";
import {
  AvalonFilePicture,
  AvalonFilePictureFailed,
  useAvalonFilePicture,
} from "../components/AvalonFilePicture";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

export const engineFileIcon = (look: Pick<AvalonRecordFileLook, "icon">): AppSymbolName =>
  AVALON_FILE_LOOK[look.icon].icon;

/** One file on a record; a tap opens it where Files would. */
export function EngineFileRow(props: {
  readonly target: AvalonWorkTarget | null;
  readonly part: AvalonCellPart;
  /** The field it is in. */
  readonly label: string;
  readonly onOpen: (id: string, name: string) => void;
}) {
  const { part, target } = props;
  const m = useMessages();
  const look = avalonRecordFileLook(part, m);
  const { id } = part;
  const words = { label: part.text, description: `${props.label} · ${look.line}` };
  const icon = engineFileIcon(look);
  if (!look.opens || id === null) return <ListRowLayout {...words} icon={icon} />;
  const onPress = () => props.onOpen(id, part.text);
  return target !== null &&
    avalonFileTilePath(target.orgId, {
      id,
      name: part.text,
      ...(part.file?.mimeType === undefined ? {} : { mimeType: part.file.mimeType }),
      ...(part.file?.bytes === undefined ? {} : { bytes: part.file.bytes }),
    }) !== null ? (
    <EnginePictureRow {...words} icon={icon} target={target} id={id} onPress={onPress} />
  ) : (
    <ListRow {...words} icon={icon} onPress={onPress} />
  );
}

/** A picture's row: the picture in place of its icon, or its icon until there is one to show. */
function EnginePictureRow(props: {
  readonly target: AvalonWorkTarget;
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
}) {
  const { target, id, icon, ...row } = props;
  const picture = useAvalonFilePicture(target, id);
  return (
    <>
      <ListRow
        {...row}
        {...(picture._tag === "loading" || picture._tag === "ready"
          ? { meta: <AvalonFilePicture picture={picture} /> }
          : { icon })}
      />
      {picture._tag === "failed" ? (
        <AvalonFilePictureFailed name={props.label} onRetry={picture.retry} />
      ) : null}
    </>
  );
}
