import { KinRecordKey, KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { validatedSearch } from "../kin/kinPlaces";
import { KinSpacePage } from "../kin/KinSpacePage";

const isKey = Schema.is(KinRecordKey);

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/space/$space")({
  // The open record rides in the address, so it can be linked to and Back closes it.
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly page?: string; readonly open?: KinRecordKey } =>
    validatedSearch(
      search,
      ["page", "open"],
      isKey(search.open) &&
        typeof search.page === "string" &&
        /^[a-z][a-z0-9-]{0,39}$/.test(search.page)
        ? { page: search.page, open: search.open }
        : {},
    ),
  component: KinSpaceRoute,
});

function KinSpaceRoute() {
  const { environmentId, orgId, space } = Route.useParams();
  const { page, open } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  const params = { environmentId, orgId };
  return (
    <KinSpacePage
      key={`${environmentId}:${orgId}:${space}`}
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
      space={space}
      openPage={page ?? null}
      openKey={open ?? null}
      onOpen={(to) => {
        // Closing a record this page opened is the browser's Back, so Back never reopens it.
        if (to === null && pushed) {
          router.history.back();
          return;
        }
        void navigate({
          to: "/kin/$environmentId/$orgId/space/$space",
          params: { ...params, space },
          search: to === null ? {} : { page: to.page, open: to.key },
          replace: to === null || open !== undefined,
          state: { kinDialogPushed: to !== null && (open === undefined || pushed) },
        });
      }}
    />
  );
}
