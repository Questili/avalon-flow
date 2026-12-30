import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createFileRoute,
  Navigate,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

import { useEngineChangeWaits } from "../avalon/engine/EngineChange";
import { LiveEngineDraft } from "../avalon/engine/LiveEngineDraft";
import { validateEngineSearch } from "../avalon/engine/engineSearch";
import { useAvalonChatOpensIn } from "../avalon/useAvalonChatOpensIn";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/engine/$space_/draft")({
  validateSearch: validateEngineSearch,
  component: AvalonEngineDraftRoute,
});

function AvalonEngineDraftRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = AvalonOrgId.make(org);
  const params = { environmentId, orgId, space };
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.avalonDialogPushed === true });
  const opensIn = useAvalonChatOpensIn({ environmentId, orgId });
  // A change to a live Space is read on the Space itself, among its own records.
  if (useEngineChangeWaits(params, space))
    return (
      <Navigate
        replace
        to="/avalon/$environmentId/$orgId/engine/$space"
        params={params}
        state={{ avalonEngineChange: 0 }}
      />
    );
  return (
    <LiveEngineDraft
      key={`${environmentId}:${orgId}:${space}`}
      environmentId={environmentId}
      orgId={orgId}
      draftId={space}
      screen={screen}
      record={record ?? null}
      main={opensIn === "main"}
      onLive={(avalonEngineAsks) =>
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params,
          replace: true,
          state: { avalonEngineAsks },
        })
      }
      onLeave={() =>
        void navigate({
          to: "/avalon/$environmentId/$orgId",
          params: { environmentId, orgId },
          replace: true,
        })
      }
      onOpen={(next) => {
        if (next === null && pushed) return router.history.back();
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space/draft",
          params,
          search: {
            ...(screen === undefined ? {} : { screen }),
            ...(next === null ? {} : { record: next }),
          },
          replace: next === null || record !== undefined,
          state: (state) => ({
            ...state,
            avalonDialogPushed: next !== null && (record === undefined || pushed),
          }),
        });
      }}
    />
  );
}
