import type { AvalonAsksGetResult } from "@t3tools/client-runtime/avalon/avalonAskRead";
import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { ExpandedImageDialogHost } from "../components/chat/ExpandedImageDialog";
import { AvalonCard } from "./AvalonCards";
import { AvalonMessageAttachments } from "./AvalonMessageAttachments";

/** An ask read by its id, away from its message: that message's files, then the card that asks. */
export function AvalonAskedCard(props: {
  readonly ask: AvalonAsksGetResult;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly direct: boolean | undefined;
  readonly onTapped: () => void | Promise<void>;
}) {
  const { ask } = props;
  const files = ask.files ?? [];
  const previewKey = `avalon-ask:${ask.askId}`;
  return (
    <div className="flex flex-col gap-3">
      {files.length === 0 ? null : (
        <>
          <AvalonMessageAttachments
            environmentId={props.environmentId}
            orgId={props.orgId}
            attachments={files}
            previewKey={previewKey}
          />
          <ExpandedImageDialogHost threadKey={previewKey} />
        </>
      )}
      <AvalonCard
        widget={ask.widget}
        environmentId={props.environmentId}
        orgId={props.orgId}
        viewerPersonId={props.viewerPersonId}
        heldFor={null}
        direct={props.direct}
        onTapped={props.onTapped}
      />
    </div>
  );
}
