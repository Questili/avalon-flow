import { KinOrgId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { KinBillsPage } from "../kin/KinBills";
import { KIN_BILLS_PATH, KIN_RECORD_PATH, validatedSearch } from "../kin/kinPlaceSearch";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/bills")({
  // The batch being checked; without one, every batch.
  validateSearch: (raw: Record<string, unknown>): { readonly batch?: string } =>
    validatedSearch(
      raw,
      ["batch"],
      typeof raw.batch === "string" && raw.batch !== "" ? { batch: raw.batch } : {},
    ),
  component: KinBillsRoute,
});

function KinBillsRoute() {
  const { environmentId: environment, orgId: org } = Route.useParams();
  const { batch } = Route.useSearch();
  const navigate = useNavigate();
  const params = { environmentId: environment as EnvironmentId, orgId: KinOrgId.make(org) };
  return (
    <KinBillsPage
      key={`${environment}:${org}`}
      {...params}
      batchId={batch ?? null}
      onOpenRecord={(record) =>
        void navigate({ to: KIN_RECORD_PATH, params: { ...params, record } })
      }
      onOpenBatch={(next) =>
        void navigate({
          to: KIN_BILLS_PATH,
          params,
          search: next === null ? {} : { batch: next },
        })
      }
    />
  );
}
