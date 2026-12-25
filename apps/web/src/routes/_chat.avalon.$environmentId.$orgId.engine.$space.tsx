import { AvalonOrgId, type EnvironmentId } from "@t3tools/contracts";
import {
  createFileRoute,
  useLocation,
  useNavigate,
  useRouter,
  type HistoryState,
} from "@tanstack/react-router";

import { validateEngineSearch } from "../avalon/engine/engineSearch";
import type { EngineOpening } from "../avalon/engine/engineHost";
import { LiveEnginePage } from "../avalon/engine/LiveEnginePage";
import { useAvalonChatOpensIn } from "../avalon/useAvalonChatOpensIn";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/engine/$space")({
  validateSearch: validateEngineSearch,
  component: AvalonEngineRoute,
});

const NOTHING: ReadonlyArray<string> = [];

function AvalonEngineRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = AvalonOrgId.make(org);
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.avalonDialogPushed === true });
  const under = useLocation({ select: (location) => location.state.avalonEngineUnder ?? NOTHING });
  const asks = useLocation({ select: (location) => location.state.avalonEngineAsks ?? NOTHING });
  const change = useLocation({ select: (location) => location.state.avalonEngineChange ?? null });
  const mail = useLocation({ select: (location) => location.state.avalonEngineMail ?? null });
  const opensIn = useAvalonChatOpensIn({ environmentId, orgId });
  const keep = (
    next: Pick<HistoryState, "avalonEngineAsks" | "avalonEngineChange" | "avalonEngineMail">,
  ) =>
    void navigate({
      to: ".",
      search: (search) => search,
      replace: true,
      state: (state) => ({ ...state, ...next }),
    });
  const open = (next: string | null, how: EngineOpening = {}) => {
    // Closing a record this page opened is the browser's Back, so Back never reopens it.
    if (next === null && under.length > 0 && how.all !== true) return router.history.back();
    if (next === null && pushed) return router.history.go(-1 - under.length);
    const over = next === null || record === undefined ? undefined : how.over;
    void navigate({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
      search: {
        ...(screen === undefined ? {} : { screen }),
        ...(next === null ? {} : { record: next }),
      },
      // Another record from the list takes this one's place; one opened inside it goes on top.
      replace: next === null || (record !== undefined && over === undefined),
      state: (state) => ({
        ...state,
        avalonDialogPushed: next !== null && (record === undefined || pushed),
        avalonEngineUnder: over === undefined ? undefined : [...under, over],
      }),
    });
  };
  return (
    <LiveEnginePage
      key={`${environmentId}:${orgId}:${space}`}
      environmentId={environmentId}
      orgId={orgId}
      space={space}
      screen={screen}
      record={record ?? null}
      opensIn={opensIn}
      onTab={(tab) =>
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params: { environmentId, orgId, space: tab.space },
          search: tab.screen === undefined ? {} : { screen: tab.screen },
        })
      }
      asks={asks}
      onAsked={() => keep({ avalonEngineAsks: undefined })}
      mail={mail}
      onMailDone={() => keep({ avalonEngineMail: undefined })}
      onLive={(avalonEngineAsks, avalonEngineMail) =>
        keep({ avalonEngineAsks, avalonEngineMail, avalonEngineChange: undefined })
      }
      change={change}
      onChange={(open) => keep({ avalonEngineChange: open ? 0 : undefined })}
      under={under.at(-1)}
      onLeave={(gone) => {
        if (router.state.location.search.record === gone) open(null);
      }}
      onOpen={open}
    />
  );
}
