import {
  AVALON_CHAT_AGREEMENT as COPY,
  makeAvalonChatAgreements,
  type AvalonChatAgreementProps,
} from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { avalonHookApp } from "./avalonHookApp";

const useAvalonChatAgreements = makeAvalonChatAgreements(avalonHookApp);

export function AvalonChatPromises(props: AvalonChatAgreementProps) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const navigate = useNavigate();
  const page = useAvalonChatAgreements(props);
  if (!page.rows.length && !page.problem && !page.latest) return null;
  return (
    <div className="flex flex-col gap-1 py-1 text-sm" role="status">
      {page.rows.map(({ key, item, actions, editing }) => (
        <div key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {props.messageId ? (
            <span className="text-xs text-muted-foreground">{m(COPY.recorded)}</span>
          ) : (
            <Button
              size="sm"
              variant="link"
              onClick={() =>
                void navigate({
                  to: "/avalon/$environmentId/$orgId/$chatId",
                  params: { environmentId, orgId, chatId: item.chatId },
                  search: { message: item.messageId },
                })
              }
            >
              {m(COPY.source)}
            </Button>
          )}
          {item.state !== "open" ? (
            <span className="text-muted-foreground">{m(COPY[item.state])}</span>
          ) : null}
          {editing ? (
            <>
              <Input
                maxLength={280}
                value={editing.text}
                aria-label={m(COPY.title)}
                disabled={page.busy}
                onChange={(event) => editing.type(event.target.value)}
              />
              <Button size="sm" disabled={page.busy || !editing.text.trim()} onClick={editing.save}>
                {m(COPY.save)}
              </Button>
              <Button size="sm" variant="ghost" disabled={page.busy} onClick={editing.cancel}>
                {m(COPY.cancel)}
              </Button>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1 basis-36 wrap-anywhere">{item.title}</span>
              {actions.map((action) => (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={page.busy}
                  key={m(action.label)}
                  onClick={action.run}
                >
                  {m(action.label)}
                </Button>
              ))}
            </>
          )}
        </div>
      ))}
      {page.problem ? (
        <p role="alert" className="text-destructive">
          {page.problem}
        </p>
      ) : null}
      {page.older ? (
        <Button variant="ghost" size="sm" onClick={page.older}>
          {m(COPY.older)}
        </Button>
      ) : null}
      {page.latest ? (
        <Button variant="ghost" size="sm" onClick={page.latest}>
          {m(COPY.latest)}
        </Button>
      ) : null}
    </div>
  );
}
