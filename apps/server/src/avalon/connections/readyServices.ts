import {
  AvalonReadyServiceId,
  type AvalonConnectionPreset,
  type AvalonConnectionReach,
  type AvalonConnectionService,
} from "@t3tools/contracts/avalonConnections";

/**
 * One service with an official hosted MCP server. What its tools may do is never written here:
 * each tool is judged when listed (`marking.ts`), and one nobody could judge waits for a tap.
 */
type ReadyService = {
  readonly service: string;
  readonly label: string;
  readonly purpose: string;
  readonly url: string;
  /** What the person does there first; `{return}` is the address its sign-in comes back to. */
  readonly setup?: string;
  /** Takes a pasted key as a bearer token instead of a sign-in. */
  readonly key?: true;
  /** `open` when it can reach past its own vendor. */
  readonly reach?: AvalonConnectionReach;
};

/**
 * Checked on 24 Dec 2026 against each vendor's own page (`docs/avalon/connections.md`) and its live
 * sign-in metadata. A vendor that signs in only apps it has approved doesn't belong here.
 */
const READY: ReadonlyArray<ReadyService> = [
  {
    service: "airtable",
    label: "Airtable",
    purpose: "Tables and records your team keeps",
    url: "https://mcp.airtable.com/mcp",
  },
  {
    service: "atlassian",
    label: "Atlassian",
    purpose: "Jira work and Confluence pages",
    url: "https://mcp.atlassian.com/v2/mcp",
    setup:
      "An Atlassian admin allows Avalon Flow first: Atlassian Administration → Connectors → Atlassian MCP server → Add domain, {return}. Then sign in.",
  },
  {
    service: "basecamp",
    label: "Basecamp",
    purpose: "Projects, to-dos and messages",
    url: "https://mcp.basecamp.com/mcp",
  },
  {
    service: "calendly",
    label: "Calendly",
    purpose: "Bookings and free times",
    url: "https://mcp.calendly.com",
  },
  {
    service: "clickup",
    label: "ClickUp",
    purpose: "Tasks, docs and time",
    url: "https://mcp.clickup.com/mcp",
  },
  {
    service: "gocardless",
    label: "GoCardless",
    purpose: "Bank debits, payouts and failed payments",
    url: "https://mcp.gocardless.com",
    setup: "At sign-in, choose Live or Sandbox, and how much agents may do.",
  },
  {
    service: "klaviyo",
    label: "Klaviyo",
    purpose: "Email and SMS marketing for shops",
    url: "https://mcp.klaviyo.com/mcp",
  },
  {
    service: "linear",
    label: "Linear",
    purpose: "Issues and product work",
    url: "https://mcp.linear.app/mcp",
  },
  {
    service: "mailchimp",
    label: "Mailchimp",
    purpose: "Email newsletters, audiences and results",
    url: "https://mcp.mailchimp.com/mcp",
    setup: "At sign-in, reading is on. Turn on writing or sending only if agents should do it.",
  },
  {
    service: "monday",
    label: "monday.com",
    purpose: "Boards, items and updates",
    url: "https://mcp.monday.com/mcp",
    setup:
      "A monday.com admin approves Avalon Flow at the first sign-in. If yours asks for approval, sign in again once they have.",
  },
  {
    service: "notion",
    label: "Notion",
    purpose: "Pages, notes and databases",
    url: "https://mcp.notion.com/mcp",
  },
  {
    service: "paypal",
    label: "PayPal",
    purpose: "Payments, invoices and disputes",
    url: "https://mcp.paypal.com/mcp",
  },
  {
    service: "razorpay",
    label: "Razorpay",
    purpose: "Payments, settlements and payment links in India",
    url: "https://mcp.razorpay.com/mcp",
    setup:
      "Sign in with your Razorpay Dashboard account. It works on live payments, not test mode.",
  },
  {
    service: "stripe",
    label: "Stripe",
    purpose: "Payments, customers and subscriptions",
    url: "https://mcp.stripe.com",
  },
  {
    service: "webflow",
    label: "Webflow",
    purpose: "Website pages and content",
    url: "https://mcp.webflow.com/mcp",
  },
  {
    service: "wix",
    label: "Wix",
    purpose: "Website, bookings and online shop",
    url: "https://mcp.wix.com/mcp",
  },
  {
    service: "wordpress",
    label: "WordPress.com",
    purpose: "Posts, pages and site numbers",
    url: "https://public-api.wordpress.com/wpcom/v2/mcp/v1",
    setup: "For sites on WordPress.com, and your own WordPress sites connected through Jetpack.",
  },
  {
    service: "zapier",
    label: "Zapier",
    purpose: "Actions in thousands of other apps",
    url: "https://mcp.zapier.com/api/v1/connect",
    key: true,
    reach: "open",
    setup:
      "At mcp.zapier.com: Add MCP server, choose Other, add the actions agents may use, then Settings → Generate token.",
  },
];

const byId = new Map(READY.map((entry) => [entry.service, entry]));
const plainUrl = (url: string) => url.replace(/\/+$/, "").toLowerCase();
const byUrl = new Map(READY.map((entry) => [plainUrl(entry.url), entry]));

export const readyLabels = READY.map(({ service, label }) => ({ service, label }));
export const readyService = (service: string) => byId.get(service);

/** A connection's service id: its preset, or the ready service at its address. */
export const serviceIdOf = (row: {
  readonly preset: AvalonConnectionPreset | null;
  readonly url: string | null;
}): string | null =>
  row.preset ?? (row.url === null ? null : (byUrl.get(plainUrl(row.url))?.service ?? null));

/** The ready services as the Add sheets list them. */
export const readyServices = (signInAddress: string): ReadonlyArray<AvalonConnectionService> =>
  READY.map((entry) => ({
    service: AvalonReadyServiceId.make(entry.service),
    label: entry.label,
    purpose: entry.purpose,
    available: true,
    setup: entry.setup?.replace("{return}", () => `${new URL(signInAddress).origin}/**`) ?? null,
    connect: entry.key ? "key" : "sign_in",
    fields: entry.key ? ["key"] : [],
    needsSetup: false,
  }));
