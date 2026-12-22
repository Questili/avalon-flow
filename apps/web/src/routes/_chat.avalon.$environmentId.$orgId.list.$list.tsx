import { AvalonListId, AvalonOrgId, AvalonRecordKey, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { openAvalonDoc } from "../avalon/AvalonFilePreview";
import { AvalonListSectionPage } from "../avalon/AvalonListSection";
import { AVALON_PLACE_PATH, validatedSearch } from "../avalon/avalonPlaceSearch";
import { AvalonWorkNotice } from "../avalon/AvalonWorkParts";

const isKey = Schema.is(AvalonRecordKey);
const isList = Schema.is(AvalonListId);

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/list/$list")({
  // The open entry rides in the address, so it can be linked to and Back closes it.
  validateSearch: (search: Record<string, unknown>): { readonly task?: AvalonRecordKey } =>
    validatedSearch(search, ["task"], isKey(search.task) ? { task: search.task } : {}),
  component: AvalonListSectionRoute,
});

function AvalonListSectionRoute() {
  const { environmentId, orgId, list } = Route.useParams();
  const { task } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.avalonDialogPushed === true });
  const params = { environmentId, orgId };
  if (!isList(list))
    return (
      <AvalonWorkNotice
        title="This link doesn't open a list"
        detail="Open Lists to see them all."
      />
    );
  const place = (to: keyof typeof AVALON_PLACE_PATH, search: Record<string, string>) =>
    void navigate({ to: AVALON_PLACE_PATH[to], params, search });
  return (
    <AvalonListSectionPage
      key={`${environmentId}:${orgId}:${list}`}
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
      list={list}
      openKey={task ?? null}
      onOpenKey={(key) => {
        // Closing an entry this page opened is the browser's Back, so Back never reopens it.
        if (key === null && pushed) {
          router.history.back();
          return;
        }
        void navigate({
          to: "/avalon/$environmentId/$orgId/list/$list",
          params: { ...params, list },
          search: key === null ? {} : { task: key },
          replace: key === null || task !== undefined,
          state: { avalonDialogPushed: key !== null && (task === undefined || pushed) },
        });
      }}
      onOpenClient={(key) => place("clients", { client: key })}
      onOpenProject={(key) => place("clients", { project: key })}
      onOpenDoc={(key) =>
        void openAvalonDoc({ environmentId: environmentId as EnvironmentId, orgId }, key, () =>
          place("files", { doc: key }),
        )
      }
      onGone={() => void navigate({ to: "/avalon/$environmentId/$orgId/lists", params })}
    />
  );
}
