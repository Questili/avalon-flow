import { AvalonOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { validateEngineSearch } from "../avalon/engine/engineSearch";
import { LiveEnginePage } from "../avalon/engine/LiveEnginePage";
import { useAvalonChatOpensIn } from "../avalon/useAvalonChatOpensIn";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/engine/$space")({
  validateSearch: validateEngineSearch,
  component: AvalonEngineRoute,
});

function AvalonEngineRoute() {
  const { environmentId: environment, orgId: org, space } = Route.useParams();
  const { screen, record } = Route.useSearch();
  const environmentId = environment as EnvironmentId;
  const orgId = AvalonOrgId.make(org);
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.avalonDialogPushed === true });
  const opensIn = useAvalonChatOpensIn({ environmentId, orgId });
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
      onOpen={(next) => {
        // Closing a record this page opened is the browser's Back, so Back never reopens it.
        if (next === null && pushed) {
          router.history.back();
          return;
        }
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params: { environmentId, orgId, space },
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
