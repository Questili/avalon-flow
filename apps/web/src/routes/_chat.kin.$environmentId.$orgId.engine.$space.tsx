import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { LiveEnginePage } from "../kin/engine/LiveEnginePage";
import { validatedSearch } from "../kin/kinPlaceSearch";
import { useKinChatOpensIn } from "../kin/useKinChatOpensIn";

const isScreen = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(value);
const isRecord = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 120;

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/engine/$space")({
  // The screen and the open record ride in the address, so either can be linked to.
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly screen?: string; readonly record?: string } =>
    validatedSearch(search, ["screen", "record"], {
      ...(isScreen(search.screen) ? { screen: search.screen } : {}),
      ...(isRecord(search.record) ? { record: search.record } : {}),
    }),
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
