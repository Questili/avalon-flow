import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { KinOrgId } from "@t3tools/contracts";

import { agentProfile, homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore } from "../types.ts";

/** Where every company's Space records live on this host. */
export class SpaceRecords extends Context.Service<SpaceRecords, SpaceStore>()(
  "t3/kin/spaceEngine/service/SpaceRecords",
) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moment = Effect.fn("SpaceRecords.moment")(
    function* (org: string) {
      const zone = yield* ownerZone(KinOrgId.make(org));
      return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const home = (org: string) =>
    homeCurrency(KinOrgId.make(org)).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const company = Effect.fn("SpaceRecords.companyDetails")(
    function* (org: string): Effect.fn.Return<CompanyDetails, never, SqlClient.SqlClient> {
      const { profile } = yield* agentProfile(KinOrgId.make(org), false).pipe(
        Effect.orElseSucceed(() => ({ profile: undefined })),
      );
      if (!profile) return {};
      const parsedRate = profile.tax?.rate != null ? Number(profile.tax.rate) : null;
      return {
        country: profile.country ?? null,
        state: profile.placeOfSupply,
        tax_registered: profile.taxRegistered === false ? "no" : "yes",
        tax_rate: parsedRate !== null && Number.isFinite(parsedRate) ? parsedRate : null,
        year_start_month: profile.financialYearStartMonth,
        home_currency: profile.homeCurrency,
        name: profile.tradeName ?? profile.legalName,
      };
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const store = yield* makeSqlSpaceStore({ moment, home, company });
  return SpaceRecords.of({
    ...store,
    // Read before anything else, so a page never claims to have seen more than it has.
    company: Effect.fn("SpaceRecords.company")(function* (org) {
      const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
        FROM kin_engine_changes WHERE org_id = ${org}`;
      return { ...(yield* store.company(org)), seq: last?.seq ?? 0 };
    }),
  });
});

/** The one place the host chooses its store. */
export const layer = Layer.effect(SpaceRecords, make);
