import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AvalonBillsPage } from "../avalon/AvalonBills";
import {
  AVALON_BILLS_PATH,
  AVALON_RECORD_PATH,
  validatedSearch,
} from "../avalon/avalonPlaceSearch";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/bills")({
  // The batch being checked; without one, every batch.
  validateSearch: (raw: Record<string, unknown>): { readonly batch?: string } =>
    validatedSearch(
      raw,
      ["batch"],
      typeof raw.batch === "string" && raw.batch !== "" ? { batch: raw.batch } : {},
    ),
  component: AvalonBillsRoute,
});

function AvalonBillsRoute() {
  const { environmentId: environment, orgId: org } = Route.useParams();
  const { batch } = Route.useSearch();
  const navigate = useNavigate();
  const params = { environmentId: environment as EnvironmentId, orgId: AvalonOrgId.make(org) };
  return (
    <AvalonBillsPage
      key={`${environment}:${org}`}
      {...params}
      batchId={batch ?? null}
      onOpenRecord={(record) =>
        void navigate({ to: AVALON_RECORD_PATH, params: { ...params, record } })
      }
      onOpenBatch={(next) =>
        void navigate({
          to: AVALON_BILLS_PATH,
          params,
          search: next === null ? {} : { batch: next },
        })
      }
    />
  );
}
