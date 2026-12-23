import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { LiveEngineDraft } from "../kin/engine/LiveEngineDraft";
import { validateEngineSearch } from "../kin/engine/engineSearch";
import { useKinChatOpensIn } from "../kin/useKinChatOpensIn";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/engine/$space_/draft")({
  validateSearch: validateEngineSearch,
  component: KinEngineDraftRoute,
});

function KinEngineDraftRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = KinOrgId.make(org);
  const params = { environmentId, orgId, space };
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  const made = useLocation({ select: (location) => location.state.kinEngineDraftMade ?? null });
  const opensIn = useKinChatOpensIn({ environmentId, orgId });
  return (
    <LiveEngineDraft
      key={`${environmentId}:${orgId}:${space}`}
      environmentId={environmentId}
      orgId={orgId}
      draftId={space}
      screen={screen}
      record={record ?? null}
      main={opensIn === "main"}
      onLive={(kinEngineAsks) =>
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space",
          params,
          replace: true,
          state: { kinEngineAsks },
        })
      }
      onLeave={() =>
        void navigate({
          to: "/kin/$environmentId/$orgId",
          params: { environmentId, orgId },
          replace: true,
        })
      }
      made={made}
      onSettings={() =>
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space",
          params,
          replace: true,
          state: { kinEngineSettings: true },
        })
      }
      onOpen={(next) => {
        if (next === null && pushed) return router.history.back();
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space/draft",
          params,
          search: {
            ...(screen === undefined ? {} : { screen }),
            ...(next === null ? {} : { record: next }),
          },
          replace: next === null || record !== undefined,
          state: (state) => ({
            ...state,
            kinDialogPushed: next !== null && (record === undefined || pushed),
          }),
        });
      }}
    />
  );
}
