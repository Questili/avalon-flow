import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { validateEngineSearch } from "../kin/engine/engineSearch";
import type { EngineOpening } from "../kin/engine/engineHost";
import { LiveEnginePage } from "../kin/engine/LiveEnginePage";
import { useKinChatOpensIn } from "../kin/useKinChatOpensIn";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/engine/$space")({
  validateSearch: validateEngineSearch,
  component: KinEngineRoute,
});

const NOTHING: ReadonlyArray<string> = [];

function KinEngineRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = KinOrgId.make(org);
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  const under = useLocation({ select: (location) => location.state.kinEngineUnder ?? NOTHING });
  const asks = useLocation({ select: (location) => location.state.kinEngineAsks ?? NOTHING });
  const opensIn = useKinChatOpensIn({ environmentId, orgId });
  const open = (next: string | null, how: EngineOpening = {}) => {
    // Closing a record this page opened is the browser's Back, so Back never reopens it.
    if (next === null && under.length > 0 && how.all !== true) return router.history.back();
    if (next === null && pushed) return router.history.go(-1 - under.length);
    const over = next === null || record === undefined ? undefined : how.over;
    void navigate({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
      search: {
        ...(screen === undefined ? {} : { screen }),
        ...(next === null ? {} : { record: next }),
      },
      // Another record from the list takes this one's place; one opened inside it goes on top.
      replace: next === null || (record !== undefined && over === undefined),
      state: (state) => ({
        ...state,
        kinDialogPushed: next !== null && (record === undefined || pushed),
        kinEngineUnder: over === undefined ? undefined : [...under, over],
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
          to: "/kin/$environmentId/$orgId/engine/$space",
          params: { environmentId, orgId, space: tab.space },
          search: tab.screen === undefined ? {} : { screen: tab.screen },
        })
      }
      asks={asks}
      onAsked={() =>
        void navigate({
          to: ".",
          search: (search) => search,
          replace: true,
          state: (state) => ({ ...state, kinEngineAsks: undefined }),
        })
      }
      under={under.at(-1)}
      onLeave={(gone) => {
        if (router.state.location.search.record === gone) open(null);
      }}
      onOpen={open}
    />
  );
}
