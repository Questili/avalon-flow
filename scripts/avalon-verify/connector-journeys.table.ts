/**
 * Declarative connector & mailbox journey matrix for `avalon-verify verify connector-journeys`.
 * Adding a mailbox, connector, or turn kind is adding rows here; desired behavior is asserted
 * directly and current gaps on main live in `connector-journeys.known-gaps.json`.
 */

export type TurnColumn =
  | "Own chat (Chief & Finance)"
  | "Shared / team chat"
  | "Automation (mail rule / arrival)"
  | "Scheduled check-in / task"
  | "Delegated helper";

export type MailboxId =
  | "company_gmail"
  | "company_outlook"
  | "owner_gmail"
  | "owner_outlook"
  | "meera_gmail"
  | "meera_outlook"
  | "zoya_gmail"
  | "zoya_outlook";

export interface MailboxRow {
  readonly id: MailboxId;
  readonly label: string;
  readonly owner: "company" | "owner" | "meera" | "zoya";
  readonly provider: "google" | "microsoft";
  readonly address: string;
  readonly actor: "owner" | "meera" | "zoya";
  readonly fixtureChecked: string;
}

export const MAILBOX_ROWS: ReadonlyArray<MailboxRow> = [
  {
    id: "company_gmail",
    label: "Company Gmail",
    owner: "company",
    provider: "google",
    address: "accounts@ambermill.example",
    actor: "owner",
    fixtureChecked: "partial (auth: yes, RFC 8601 mx.google.com; API: no, synthetic FakeMail)",
  },
  {
    id: "company_outlook",
    label: "Company Outlook",
    owner: "company",
    provider: "microsoft",
    address: "hello@ambermill.example",
    actor: "owner",
    fixtureChecked:
      "partial (auth: yes, real Exchange Online mx.microsoft.com 1; PR 1893; Graph API: no)",
  },
  {
    id: "owner_gmail",
    label: "Owner own Gmail",
    owner: "owner",
    provider: "google",
    address: "rhea.gmail@ambermill.example",
    actor: "owner",
    fixtureChecked: "partial (auth: yes, mx.google.com; API: no, synthetic FakeMail)",
  },
  {
    id: "owner_outlook",
    label: "Owner own Outlook",
    owner: "owner",
    provider: "microsoft",
    address: "rhea.outlook@ambermill.example",
    actor: "owner",
    fixtureChecked: "partial (auth: yes, real Exchange Online mx.microsoft.com 1; Graph API: no)",
  },
  {
    id: "meera_gmail",
    label: "Co-owner (Meera) own Gmail",
    owner: "meera",
    provider: "google",
    address: "meera.gmail@ambermill.example",
    actor: "meera",
    fixtureChecked: "partial (auth: yes, mx.google.com; API: no, synthetic FakeMail)",
  },
  {
    id: "meera_outlook",
    label: "Co-owner (Meera) own Outlook",
    owner: "meera",
    provider: "microsoft",
    address: "meera.outlook@ambermill.example",
    actor: "meera",
    fixtureChecked: "partial (auth: yes, real Exchange Online mx.microsoft.com 1; Graph API: no)",
  },
  {
    id: "zoya_gmail",
    label: "Member (Zoya) own Gmail",
    owner: "zoya",
    provider: "google",
    address: "zoya.gmail@ambermill.example",
    actor: "zoya",
    fixtureChecked: "partial (auth: yes, mx.google.com; API: no, synthetic FakeMail)",
  },
  {
    id: "zoya_outlook",
    label: "Member (Zoya) own Outlook",
    owner: "zoya",
    provider: "microsoft",
    address: "zoya.outlook@ambermill.example",
    actor: "zoya",
    fixtureChecked: "partial (auth: yes, real Exchange Online mx.microsoft.com 1; Graph API: no)",
  },
];

export type CellProbe =
  | {
      readonly kind: "mail_read_search";
      readonly mailbox: MailboxId;
      readonly agent: "chief" | "finance";
    }
  | { readonly kind: "mail_sender_check"; readonly mailbox: MailboxId }
  | { readonly kind: "mail_reply_once"; readonly mailbox: MailboxId }
  | { readonly kind: "mail_save_attachment_and_readable"; readonly mailbox: MailboxId }
  | { readonly kind: "mail_attachment_direct_read" }
  | {
      readonly kind: "mail_attachment_kind";
      readonly file: "scanned.pdf" | "chart.png" | "forwarded.eml";
    }
  | { readonly kind: "mail_attachment_privacy" }
  | { readonly kind: "mail_cross_access_isolation" }
  | { readonly kind: "mail_member_own_prompt" }
  | { readonly kind: "bank_verified_alert"; readonly provider: "google" | "microsoft" }
  | { readonly kind: "bank_chat_payment_card" }
  | { readonly kind: "bill_verified_arrival"; readonly provider: "google" | "microsoft" }
  | { readonly kind: "own_charges_owed_back" }
  | {
      readonly kind: "calendar_own_chat";
      readonly mailbox: "company_gmail" | "company_outlook" | "owner_gmail" | "zoya_gmail";
    }
  | { readonly kind: "custom_mcp_own_chat" }
  | { readonly kind: "github_own_chat" }
  | { readonly kind: "social_own_chat" }
  | { readonly kind: "preset_offers" }
  | { readonly kind: "shared_chat_open_mcp" }
  | { readonly kind: "shared_chat_closed_isolation" }
  | { readonly kind: "shared_chat_closed_guidance" }
  | { readonly kind: "automation_company_rule"; readonly provider: "google" | "microsoft" }
  | { readonly kind: "automation_own_mailbox" }
  | { readonly kind: "checkin_owner_chief" }
  | { readonly kind: "checkin_owner_social" }
  | { readonly kind: "schedule_member_personal" }
  | { readonly kind: "delegated_helper_shell_and_gh" }
  | { readonly kind: "delegated_helper_avalon_connectors" }
  | { readonly kind: "delegated_helper_member_refused" };

export interface JourneyCell {
  readonly id: string;
  readonly row: string;
  readonly column: TurnColumn;
  readonly action: string;
  readonly fixtureChecked: string;
  readonly desired: string;
  readonly probe: CellProbe;
}

const mailboxCells: ReadonlyArray<JourneyCell> = MAILBOX_ROWS.flatMap(
  (box): ReadonlyArray<JourneyCell> => {
    const prefix = `mail.${box.owner}.${box.provider === "google" ? "gmail" : "outlook"}`;
    const cells: Array<JourneyCell> = [
      {
        id: `${prefix}.list_search_chief`,
        row: box.label,
        column: "Own chat (Chief & Finance)",
        action: "List + search (sender, words, 2-year range) in Chief",
        fixtureChecked: box.fixtureChecked,
        desired:
          "Lists inbox, finds sender & word matches, 2-year range includes 18mo mail and excludes 30mo mail",
        probe: { kind: "mail_read_search", mailbox: box.id, agent: "chief" },
      },
      {
        id: `${prefix}.list_search_finance`,
        row: box.label,
        column: "Own chat (Chief & Finance)",
        action: "List + search in Finance",
        fixtureChecked: box.fixtureChecked,
        desired: "Finance direct chat reaches this mailbox with same list/search behavior",
        probe: { kind: "mail_read_search", mailbox: box.id, agent: "finance" },
      },
      {
        id: `${prefix}.sender_check`,
        row: box.label,
        column: "Own chat (Chief & Finance)",
        action: "Read thread verifies vendor Authentication-Results",
        fixtureChecked: box.fixtureChecked,
        desired:
          "mail_read_thread reports senderCheck='passed' for real Gmail / Exchange Online auth header",
        probe: { kind: "mail_sender_check", mailbox: box.id },
      },
    ];
    if (
      box.id === "company_gmail" ||
      box.id === "company_outlook" ||
      box.id === "owner_gmail" ||
      box.id === "meera_gmail" ||
      box.id === "zoya_gmail" ||
      box.id === "zoya_outlook"
    ) {
      cells.push({
        id: `${prefix}.reply_confirm_once`,
        row: box.label,
        column: "Own chat (Chief & Finance)",
        action: "Draft reply -> Confirm sends once; 2nd & cross-person Confirm refused",
        fixtureChecked: box.fixtureChecked,
        desired:
          "mail_reply posts card, Confirm sends +1 with inReplyTo, repeat & cross-person Confirm refused",
        probe: { kind: "mail_reply_once", mailbox: box.id },
      });
    }
    if (box.id === "company_gmail" || box.id === "company_outlook" || box.id === "zoya_gmail") {
      cells.push({
        id: `${prefix}.save_and_read_text_office`,
        row: box.label,
        column: "Own chat (Chief & Finance)",
        action: "Save attachment to Docs/Files & read text PDF, XLSX, CSV",
        fixtureChecked: "no (synthetic PDF/XLSX/CSV from provider-fixtures.mjs)",
        desired:
          "mail_save_attachment saves file; files_read reads text.pdf, orders.xlsx and orders.csv",
        probe: { kind: "mail_save_attachment_and_readable", mailbox: box.id },
      });
    }
    return cells;
  },
);

export const JOURNEY_CELLS: ReadonlyArray<JourneyCell> = [
  ...mailboxCells,
  {
    id: "mail.attachments.direct_read",
    row: "Mail attachments (Gmail & Outlook)",
    column: "Own chat (Chief & Finance)",
    action: "Direct attachment read tool / truthful tool guidance",
    fixtureChecked: "no (synthetic attachments)",
    desired:
      "Agent has a direct attachment-read tool or mail_save_attachment does not claim files can never be read",
    probe: { kind: "mail_attachment_direct_read" },
  },
  {
    id: "mail.attachments.scanned_pdf",
    row: "Mail attachments (Gmail & Outlook)",
    column: "Own chat (Chief & Finance)",
    action: "Read scanned PDF attachment (no text layer)",
    fixtureChecked: "no (synthetic JPEG-in-PDF from provider-fixtures.mjs)",
    desired: "Agent can inspect or read a scanned PDF attachment without hitting a dead-end error",
    probe: { kind: "mail_attachment_kind", file: "scanned.pdf" },
  },
  {
    id: "mail.attachments.image",
    row: "Mail attachments (Gmail & Outlook)",
    column: "Own chat (Chief & Finance)",
    action: "Read picture attachment (chart.png)",
    fixtureChecked: "no (synthetic PNG from provider-fixtures.mjs)",
    desired: "Agent can inspect or read a PNG/JPEG mail attachment",
    probe: { kind: "mail_attachment_kind", file: "chart.png" },
  },
  {
    id: "mail.attachments.forwarded_eml",
    row: "Mail attachments (Gmail & Outlook)",
    column: "Own chat (Chief & Finance)",
    action: "Read forwarded email with inner attachment (forwarded.eml)",
    fixtureChecked: "no (synthetic RFC 822 .eml; Outlook itemAttachment unchecked)",
    desired: "Agent can read a forwarded email attachment and reach its inner attachment",
    probe: { kind: "mail_attachment_kind", file: "forwarded.eml" },
  },
  {
    id: "mail.attachments.privacy",
    row: "Mail attachments (own mailboxes)",
    column: "Own chat (Chief & Finance)",
    action: "Saved own-mailbox attachment privacy across people",
    fixtureChecked: "n/a (internal ACL)",
    desired: "Owner cannot read Zoya's saved own-mail file and Zoya cannot read owner's",
    probe: { kind: "mail_attachment_privacy" },
  },
  {
    id: "mail.cross_access_isolation",
    row: "Mail cross-person isolation",
    column: "Own chat (Chief & Finance)",
    action: "Member blocked from company mail; co-owner blocked from owner own mail",
    fixtureChecked: "n/a (internal ACL)",
    desired: "Zoya cannot access company mailboxes; Meera cannot access Rhea's own mailboxes",
    probe: { kind: "mail_cross_access_isolation" },
  },
  {
    id: "mail.own.member_prompt_reading",
    row: "Member (Zoya) own Gmail",
    column: "Own chat (Chief & Finance)",
    action: "Prompt tells agent it can read the person's own mailbox",
    fixtureChecked: "n/a (prompt text)",
    desired:
      "Member own-chat prompt tells agent it can read/search as well as draft from their own mailbox",
    probe: { kind: "mail_member_own_prompt" },
  },
  {
    id: "bank.outlook.verified_alert",
    row: "Verified bank alert in Outlook mailbox",
    column: "Automation (mail rule / arrival)",
    action: "Verified Outlook bank alert (mx.microsoft.com 1;) moves bank figure or posts card",
    fixtureChecked:
      "partial (auth: yes, real Exchange Online stamp PR 1893; body: no, synthetic bankAlerts.testkit)",
    desired:
      "Alert passes DMARC, is not silently set aside as unverified, and moves bank figure or posts card",
    probe: { kind: "bank_verified_alert", provider: "microsoft" },
  },
  {
    id: "bank.gmail.verified_alert",
    row: "Verified bank alert in Gmail mailbox",
    column: "Automation (mail rule / arrival)",
    action: "Verified Gmail bank alert (mx.google.com;) moves bank figure or posts card",
    fixtureChecked:
      "partial (auth: yes, RFC 8601 mx.google.com; body: no, synthetic bankAlerts.testkit)",
    desired:
      "Alert passes DMARC, is not silently set aside as unparsed, and moves bank figure or posts card",
    probe: { kind: "bank_verified_alert", provider: "google" },
  },
  {
    id: "bank.chat.payment_record_card",
    row: "Bank credit mail in Finance chat",
    column: "Own chat (Chief & Finance)",
    action: "Reading bank alert then calling payment_record posts Confirm card",
    fixtureChecked: "partial (auth: yes; body: no, synthetic)",
    desired:
      "payment_record posts a Confirm card after mail_read_thread instead of OUTSIDE_REFUSAL",
    probe: { kind: "bank_chat_payment_card" },
  },
  {
    id: "bills.gmail.verified_arrival",
    row: "Verified bill mail in Company Gmail",
    column: "Automation (mail rule / arrival)",
    action: "Approved bill sender + PDF queues bill reading",
    fixtureChecked: "partial (auth: yes, mx.google.com; PDF: no, synthetic)",
    desired: "avalon_bill_mail records bill and queues bills.read on Finance",
    probe: { kind: "bill_verified_arrival", provider: "google" },
  },
  {
    id: "bills.outlook.verified_arrival",
    row: "Verified bill mail in Company Outlook",
    column: "Automation (mail rule / arrival)",
    action: "Approved bill sender + PDF (mx.microsoft.com 1;) queues bill reading",
    fixtureChecked: "partial (auth: yes, real Exchange Online stamp PR 1893; PDF: no, synthetic)",
    desired: "avalon_bill_mail records bill and queues bills.read instead of silently dropping",
    probe: { kind: "bill_verified_arrival", provider: "microsoft" },
  },
  {
    id: "own.charges_owed_back",
    row: "Own-mailbox personal receipt owed back",
    column: "Own chat (Chief & Finance)",
    action: "Read receipt in own mailbox -> record expense owed back",
    fixtureChecked: "no (synthetic receipt text)",
    desired:
      "Owner reading personal charge in own mailbox can record an expense owed back smoothly",
    probe: { kind: "own_charges_owed_back" },
  },
  {
    id: "calendar.company.gmail.own_chat",
    row: "Google Calendar (company)",
    column: "Own chat (Chief & Finance)",
    action: "List, get, and propose save event (Confirm card)",
    fixtureChecked: "no (synthetic FakeMail Google Calendar v3)",
    desired:
      "calendar_list_events, calendar_get_event succeed; calendar_save_event posts Confirm card",
    probe: { kind: "calendar_own_chat", mailbox: "company_gmail" },
  },
  {
    id: "calendar.company.outlook.own_chat",
    row: "Outlook Calendar (company)",
    column: "Own chat (Chief & Finance)",
    action: "List, get, and propose save event (Confirm card)",
    fixtureChecked: "no (synthetic FakeMail Graph calendarView)",
    desired:
      "calendar_list_events, calendar_get_event succeed; calendar_save_event posts Confirm card",
    probe: { kind: "calendar_own_chat", mailbox: "company_outlook" },
  },
  {
    id: "calendar.owner.gmail.own_chat",
    row: "Google Calendar (owner own)",
    column: "Own chat (Chief & Finance)",
    action: "List, get, and propose save event on own calendar",
    fixtureChecked: "no (synthetic FakeMail Google Calendar v3)",
    desired: "Own calendar read succeeds; save posts Confirm card for owner alone",
    probe: { kind: "calendar_own_chat", mailbox: "owner_gmail" },
  },
  {
    id: "calendar.zoya.gmail.own_chat",
    row: "Google Calendar (member own)",
    column: "Own chat (Chief & Finance)",
    action: "Member lists, gets, and proposes save event on own calendar",
    fixtureChecked: "no (synthetic FakeMail Google Calendar v3)",
    desired: "Zoya reaches own calendar; save posts Confirm card for Zoya alone",
    probe: { kind: "calendar_own_chat", mailbox: "zoya_gmail" },
  },
  {
    id: "custom_mcp.own_chat",
    row: "Custom MCP (ERP Closed, ERP Open, own tools)",
    column: "Own chat (Chief & Finance)",
    action: "Read & money tools across owner, co-owner, member and own tools",
    fixtureChecked: "no (synthetic FakeTools MCP server)",
    desired:
      "Owner reads ERP Closed/Open & own tool; Zoya blocked from ERP Closed & Rhea Tool, reaches ERP Open (Confirm) & Zoya Tool",
    probe: { kind: "custom_mcp_own_chat" },
  },
  {
    id: "github.own_chat",
    row: "GitHub (user login & App tools)",
    column: "Own chat (Chief & Finance)",
    action: "Connect user login; avalon_github_read clear refusal without App",
    fixtureChecked: "no (synthetic fakeGitHub CLI/REST)",
    desired:
      "Owner connects GitHub user login; avalon_github_read clearly instructs connecting GitHub App in Settings",
    probe: { kind: "github_own_chat" },
  },
  {
    id: "social.own_chat",
    row: "Social (Zernio fake)",
    column: "Own chat (Chief & Finance)",
    action: "social_read on Social agent (seat-gated); social_draft across direct chats",
    fixtureChecked: "no (synthetic FakeZernio)",
    desired:
      "Social agent runs social_read & social_draft for owner; Chief/Zoya lack social_read but can social_draft",
    probe: { kind: "social_own_chat" },
  },
  {
    id: "presets.posthog_sentry_zoho.offer",
    row: "Presets: PostHog, Sentry, Zoho Books (unexercisable live in rig)",
    column: "Own chat (Chief & Finance)",
    action:
      "avalon_connection_offer for owner; hidden from member (live endpoints unexercisable without vendor keys/OAuth/egress)",
    fixtureChecked: "no (no local fake for mcp.posthog.com / mcp.sentry.dev / zohomcp.com)",
    desired:
      "Owner can offer PostHog, Sentry, Zoho Books via avalon_connection_offer; Zoya has no offer tool",
    probe: { kind: "preset_offers" },
  },
  {
    id: "shared.chat.open_mcp",
    row: "Custom MCP — Company (teammatesAllowed=true)",
    column: "Shared / team chat",
    action: "Owner & member reach ERP Open via owner Confirm card in shared chat",
    fixtureChecked: "no (synthetic FakeTools MCP server)",
    desired: "avalon_connection_tools lists ERP Open; owner & Zoya calls post owner Confirm card",
    probe: { kind: "shared_chat_open_mcp" },
  },
  {
    id: "shared.chat.closed_isolation",
    row: "Company mail, own mail & ERP Closed",
    column: "Shared / team chat",
    action: "Never leaked in owner+member shared chat",
    fixtureChecked: "n/a (internal ACL)",
    desired:
      "Company mail, own mail, ERP Closed, Rhea/Zoya own tools, mail_rule, social_draft, delegate_task cannot run in shared chat",
    probe: { kind: "shared_chat_closed_isolation" },
  },
  {
    id: "shared.chat.closed_connector_guidance",
    row: "Company mail, own mail & ERP Closed",
    column: "Shared / team chat",
    action: "Refusal tells the person what to do next (ask in own chat)",
    fixtureChecked: "n/a (refusal copy)",
    desired:
      "Refusal explains private/owner services aren't used in shared chats instead of bare 'No connection answers to that name'",
    probe: { kind: "shared_chat_closed_guidance" },
  },
  {
    id: "automation.company.gmail.rule_fires",
    row: "Company Gmail",
    column: "Automation (mail rule / arrival)",
    action: "Propose mail_rule -> Turn on -> matching Gmail wakes Chief",
    fixtureChecked: "partial (auth: yes, mx.google.com; API: no)",
    desired:
      "Active Gmail rule matches verified mail and records avalon_mail_rule_runs state='woke'",
    probe: { kind: "automation_company_rule", provider: "google" },
  },
  {
    id: "automation.company.outlook.rule_fires",
    row: "Company Outlook",
    column: "Automation (mail rule / arrival)",
    action: "Propose mail_rule -> Turn on -> matching Outlook (mx.microsoft.com 1;) wakes Chief",
    fixtureChecked: "partial (auth: yes, real Exchange Online stamp PR 1893; Graph API: no)",
    desired:
      "Active Outlook rule matches verified Exchange Online mail and wakes Chief instead of silent held_unverified",
    probe: { kind: "automation_company_rule", provider: "microsoft" },
  },
  {
    id: "automation.own.mailbox_rule_and_watch",
    row: "Own mailboxes (owner / co-owner / member)",
    column: "Automation (mail rule / arrival)",
    action: "Mail rules & new-mail arrivals on own mailboxes",
    fixtureChecked: "partial (auth: yes; API: no)",
    desired:
      "Owner can set a rule or receive arrival notice on their own mailbox rather than silent non-watching",
    probe: { kind: "automation_own_mailbox" },
  },
  {
    id: "checkin.owner.chief",
    row: "Mail, Calendar & Custom MCP",
    column: "Scheduled check-in / task",
    action: "Owner check-in on Chief reads company mail, own mail, calendar & custom MCP",
    fixtureChecked: "partial (same FakeMail / FakeTools)",
    desired:
      "Run-now owner check-in on Chief reads Company Gmail/Outlook, Owner Gmail, Calendar, and reaches Custom MCPs",
    probe: { kind: "checkin_owner_chief" },
  },
  {
    id: "checkin.owner.social",
    row: "Social (Zernio fake)",
    column: "Scheduled check-in / task",
    action: "Owner check-in on Social agent runs social_read & social_draft",
    fixtureChecked: "no (synthetic FakeZernio)",
    desired: "Run-now owner check-in on Social agent reads social metrics and drafts a post",
    probe: { kind: "checkin_owner_social" },
  },
  {
    id: "schedule.member.personal_connectors",
    row: "Member (Zoya) own mailbox & connectors",
    column: "Scheduled check-in / task",
    action: "Member personal scheduled task reaches own mailbox/connectors",
    fixtureChecked: "n/a (personalTools fence)",
    desired:
      "Personal scheduled run can read member's own mailbox instead of refusing avalon_connection_call",
    probe: { kind: "schedule_member_personal" },
  },
  {
    id: "delegated.helper.shell_and_gh",
    row: "GitHub (`gh` CLI) via Delegated helper",
    column: "Delegated helper",
    action:
      "Engineering owner turn delegates worktree helper; helper has `gh` shim & blocks request_secret",
    fixtureChecked: "no (synthetic fakeGitHub)",
    desired:
      "Helper spawns in worktree, shell resolves Avalon's gh shim on PATH, and request_secret is refused",
    probe: { kind: "delegated_helper_shell_and_gh" },
  },
  {
    id: "delegated.helper.avalon_connectors",
    row: "Mail, Calendar, Custom MCP, Social, GitHub App",
    column: "Delegated helper",
    action: "Delegated helper can reach Avalon connector tools",
    fixtureChecked: "n/a (MCP gate)",
    desired:
      "Delegated helper has scoped access to Avalon connector tools instead of Tool not found",
    probe: { kind: "delegated_helper_avalon_connectors" },
  },
  {
    id: "delegated.helper.member_refused",
    row: "Delegated helper access control",
    column: "Delegated helper",
    action: "Member direct chat cannot delegate tasks",
    fixtureChecked: "n/a (internal ACL)",
    desired: "Zoya's direct chat with Engineering has no delegate_task tool",
    probe: { kind: "delegated_helper_member_refused" },
  },
];
