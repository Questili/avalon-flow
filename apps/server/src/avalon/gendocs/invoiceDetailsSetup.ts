import { STORED_ID } from "@t3tools/contracts";
import type { AvalonCompanyProfile } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnChat } from "../lead/Audience.ts";
import {
  attachChangeCard,
  changeLines,
  proposeChange,
  readProfile,
} from "../work/companyProfile.ts";
import { askOwner } from "../work/leadMoney.ts";
import type { Lead } from "../work/leadWork.ts";
import { readDetails } from "./invoiceDetails.ts";

const noBank = (profile: AvalonCompanyProfile) =>
  Object.values(profile.bank).every((value) => value === null);

export const prepareInvoiceDetails = Effect.fn("AvalonInvoiceDetails.prepare")(function* (
  lead: Lead,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const profile = yield* readProfile(lead.orgId);
      const addressMissing = profile.address === null;
      const bankMissing = noBank(profile);
      const footerMissing = profile.brand.footer === null;
      if (!addressMissing && !bankMissing && !footerMissing) return;

      const [last] = yield* sql<{ details: string; number: string }>`SELECT
      json_extract(j.outcome_json, '$.companyDetails') AS details, j.number AS number
      FROM avalon_doc_jobs j
      JOIN avalon_records r ON r.org_id = j.org_id AND r.record_id = j.entry_record_id
      JOIN avalon_issued_numbers n ON n.org_id = r.org_id AND n.record_id = r.record_id AND n.number = j.number
      WHERE j.org_id = ${lead.orgId} AND r.register_id = 'invoices' AND r.confirmed = 1
        AND r.state <> 'dropped' AND json_type(j.outcome_json, '$.companyDetails') = 'object'
      ORDER BY n.issued_at DESC, j.created_at DESC, j.worker_id DESC LIMIT 1`;
      const decoded = last === undefined ? undefined : readDetails(last.details);
      const details = decoded?._tag === "Some" ? decoded.value : undefined;
      const patch = {
        ...(addressMissing && details?.address != null ? { address: details.address } : {}),
        ...(bankMissing && details?.bank != null ? { bank: details.bank } : {}),
        ...(footerMissing && details?.footer != null ? { brand: { footer: details.footer } } : {}),
      };
      const lines = changeLines(profile, patch);
      const recovering = last !== undefined && lines.length > 0;
      if (!recovering && !(addressMissing && bankMissing && footerMissing)) return;

      const chat = yield* turnChat(lead);
      const next = recovering
        ? "No draft yet. The company details from the earlier invoice are waiting for the owner's Confirm."
        : "No draft yet. The owner can add the company address, payment details and footer in Settings, Company details, on their computer, or choose to draft without them.";
      if (chat === undefined) return next;
      const prefix = `${STORED_ID.invoiceDetails}${profile.rev}`;
      const clientMessageId = `${prefix}:${chat.chatId}:${lead.wakeupId}`;
      const cards = sql`FROM avalon_messages m
        JOIN avalon_widgets w ON w.org_id = m.org_id AND w.message_id = m.message_id
        WHERE m.org_id = ${lead.orgId} AND m.chat_id = ${chat.chatId} AND m.status = 'posted'
          AND (m.client_message_id = ${`send:${prefix}`} OR m.client_message_id GLOB ${`send:${prefix}:*`})`;
      const [open] = yield* sql`SELECT 1 ${cards} AND w.closed_at IS NULL LIMIT 1`;
      if (open !== undefined) return next;

      // A retry or the turn woken by “Draft without them” can proceed. An unrelated turn asks anew.
      const [closed] = yield* sql<{ answer: string | null }>`SELECT
        json_extract(w.state_json, '$.answer.optionId') AS answer ${cards}
        AND (m.client_message_id = ${`send:${clientMessageId}`} OR EXISTS (
          SELECT 1 FROM avalon_events e JOIN avalon_messages tap ON tap.org_id = e.org_id
            AND tap.message_id = json_extract(e.json, '$.messageId')
          WHERE e.org_id = m.org_id AND e.agent_id = ${lead.agentId} AND e.wakeup_id = ${lead.wakeupId}
            AND e.tag = 'widget.action' AND tap.chat_id = m.chat_id AND tap.widget_id = w.widget_id))
        ORDER BY m.seq DESC LIMIT 1`;
      if (closed !== undefined) return closed.answer === "option-1" ? next : undefined;

      const changeId = `pc_invoice_details_${profile.rev}:${chat.chatId}:${lead.wakeupId}`;
      if (recovering) {
        yield* proposeChange({
          orgId: lead.orgId,
          changeId,
          patch,
          baseRev: profile.rev,
          agentId: lead.agentId,
          wakeupId: lead.wakeupId,
          now: yield* Clock.currentTimeMillis,
        });
      }
      yield* askOwner(
        lead,
        {
          chatId: chat.chatId,
          clientMessageId,
          question: recovering
            ? "Use the details from your last invoice?"
            : "Add details for your invoices?",
          detail: recovering
            ? [`From ${last.number}:`, ...lines].join("\n")
            : "Add the company address, payment details and footer on your computer, in Settings → Company details, or draft this invoice without them.",
          yes: recovering ? "Confirm" : "I’ll add them",
          no: "Draft without them",
        },
        (widgetId) => (recovering ? attachChangeCard(lead.orgId, changeId, widgetId) : Effect.void),
      );
      return next;
    }),
  );
});
