import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { validateEngineSearch } from "../kin/engine/engineSearch";
import { LiveEnginePage } from "../kin/engine/LiveEnginePage";
import { useKinChatOpensIn } from "../kin/useKinChatOpensIn";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/engine/$space")({
  validateSearch: validateEngineSearch,
  component: KinEngineRoute,
});

function KinEngineRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = KinOrgId.make(org);
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  const opensIn = useKinChatOpensIn({ environmentId, orgId });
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
      onOpen={(next) => {
        // Closing a record this page opened is the browser's Back, so Back never reopens it.
        if (next === null && pushed) {
          router.history.back();
          return;
        }
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space",
          params: { environmentId, orgId, space },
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
