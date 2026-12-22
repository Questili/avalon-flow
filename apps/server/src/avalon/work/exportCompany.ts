import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { profiles } from "../lead/AvalonLeadProvision.ts";
import { agentCharacterFor } from "../lead/agentPage.ts";
import { companyProfile } from "./ownerMoney.ts";

export const companyFor = Effect.fn("AvalonExport.company")(function* (
  viewer: PersonIdentity,
  name: string,
) {
  const profile = yield* companyProfile([viewer], { orgId: viewer.orgId });
  const {
    legalName,
    tradeName,
    address,
    country,
    placeOfSupply,
    gstin,
    pan,
    sac,
    lutNumber,
    lutDate,
    homeCurrency,
    financialYearStartMonth,
    tax,
    taxRegistered,
    brand,
    rates,
    autoRates,
  } = profile;
  const row = {
    name,
    legalName,
    tradeName,
    address,
    country,
    placeOfSupply,
    gstin,
    pan,
    sac,
    lutNumber,
    lutDate,
    homeCurrency,
    financialYearStartMonth,
    tax,
    taxRegistered,
    brand,
    rates,
    autoRates,
  };
  const text = [
    name,
    legalName !== name && legalName,
    tradeName !== name && tradeName,
    address,
    country,
    `Home currency: ${homeCurrency}`,
    financialYearStartMonth && `Financial year starts in month ${financialYearStartMonth}`,
    placeOfSupply && `Place of supply: ${placeOfSupply}`,
    gstin && `GSTIN: ${gstin}`,
    pan && `PAN: ${pan}`,
    sac && `SAC: ${sac}`,
    lutNumber && `LUT: ${lutNumber} ${lutDate ?? ""}`,
    tax && `${tax.name}: ${tax.rate === null ? "not set" : tax.rate + "%"}`,
    taxRegistered === false && "Not registered for tax",
    ...rates.map((rate) => `1 ${rate.currency} = ${rate.rate} ${homeCurrency}`),
  ]
    .filter(Boolean)
    .join("\n");
  return { row, text, logo: profile.logo };
});

export const agentsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const visible = yield* profiles(viewer, { includeRetired: true });
      return Stream.fromIterable(visible).pipe(
        Stream.mapEffect((agent) =>
          Effect.gen(function* () {
            const { agentId, name, domain, charter, intro, roleTags, paused, retired } = agent;
            const { character, avalonCharacter, ownCharacter } = yield* agentCharacterFor({
              by: viewer,
              orgId: viewer.orgId,
              agentId,
            });
            const status = retired ? "Retired" : paused ? "Paused" : "Active";
            return {
              row: {
                agentId,
                name,
                domain,
                charter,
                intro,
                roleTags,
                status,
                character,
                avalonCharacter,
                ownCharacter,
              },
              text: [
                `# ${name} · ${domain} (${status})`,
                intro,
                charter,
                character?.body ?? avalonCharacter,
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }),
        ),
      );
    }),
  );

const decodeNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

/** Who leads each project and who is on it, by name; the projects are in the records file. */
export const projectMembersFor = (orgId: AvalonOrgId) =>
  Stream.paginate("", (after: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{
        recordId: string;
        key: string;
        name: string;
        state: string;
        lead: string | null;
        members: string;
      }>`SELECT r.record_id AS "recordId", r.key, r.title AS name, r.state,
          COALESCE(lp.display_name, la.display_name) AS lead,
          (SELECT json_group_array(COALESCE(p.display_name, a.display_name))
            FROM json_each(r.fields_json, '$.members') m
            LEFT JOIN avalon_people p ON p.org_id = r.org_id AND m.value = 'person:' || p.person_id
            LEFT JOIN avalon_agents a ON a.org_id = r.org_id AND m.value = 'agent:' || a.agent_id
            WHERE COALESCE(p.display_name, a.display_name) IS NOT NULL) AS members
        FROM avalon_records r
        LEFT JOIN avalon_people lp ON r.owner_kind = 'person' AND lp.org_id = r.org_id
          AND lp.person_id = r.owner_id
        LEFT JOIN avalon_agents la ON r.owner_kind = 'agent' AND la.org_id = r.org_id
          AND la.agent_id = r.owner_id
        WHERE r.org_id = ${orgId} AND r.register_id = 'projects' AND r.record_id > ${after}
        ORDER BY r.record_id LIMIT 200`;
      const out = rows.map(({ key, name, state, lead, members }) => {
        const names = Option.getOrElse(decodeNames(members), () => []);
        return {
          row: { project: key, name, state, lead, members: names },
          text: [
            `# ${key} ${name} (${state})`,
            `Lead: ${lead ?? "none"}`,
            `On it: ${names.join(", ") || "no one else"}`,
          ].join("\n"),
        };
      });
      return [out, rows.length < 200 ? Option.none() : Option.some(rows.at(-1)!.recordId)] as const;
    }),
  );
