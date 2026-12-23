import type { AvalonPromiseView } from "@t3tools/client-runtime/avalon/avalonPromises";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { Button } from "../components/ui/button";

/**
 * Where a promise was made, under its row: the chat message opens where the reader may read it;
 * a meeting, a mail or typed words read as words.
 */
export function AvalonPromiseFrom(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly promise: AvalonPromiseView | null;
}) {
  const navigate = useNavigate();
  const { promise } = props;
  if (promise === null || promise.from === null) return null;
  const { open } = promise;
  return (
    <p className="ps-10 pb-1 text-xs text-muted-foreground">
      {open === null ? (
        promise.from
      ) : (
        <Button
          size="xs"
          variant="link"
          onClick={() =>
            void navigate({
              to: "/avalon/$environmentId/$orgId/$chatId",
              params: {
                environmentId: props.environmentId,
                orgId: props.orgId,
                chatId: open.chatId,
              },
              search: { message: open.messageId },
            })
          }
        >
          {promise.from}
        </Button>
      )}
    </p>
  );
}
