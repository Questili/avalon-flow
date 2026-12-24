# Ready services

Settings › Connections › Add service lists services with an official hosted MCP server. The list is
one table, [readyServices.ts](../../apps/server/src/avalon/connections/readyServices.ts). A service
belongs in it only when all of these hold:

- The vendor's own documentation names the server address.
- The server asks for a sign-in with a 401, its sign-in server names itself consistently, supports
  PKCE with S256, and lets a client register itself (`OAuth.ts` refuses anything less).
- The vendor lets **any** client in. Metadata doesn't show this: several vendors advertise open
  registration and then refuse a return address they haven't approved. Only their documentation says.
- Or it takes a key as a bearer token, as Zapier does for apps outside its own list.

The table never says what a tool may do. Each tool is judged when the service lists it, and one that
sends, pays, deletes, changes access or couldn't be judged waits for a person's tap.

A ready service is stored with no preset and is known by its address, so adding one needs no
migration, and an older phone still reads the list (`moreServices` is apart from `services`).
If a vendor moves its address, connections already made keep theirs.

## Checked on 24 December 2026

No one signed in anywhere; the metadata was read without an account.

| Service       | Vendor's page                                                                                                                                                                                                                                     | First step there                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Airtable      | [Getting started](https://airtable.com/developers/agents/mcp/getting-started)                                                                                                                                                                     |                                                 |
| Atlassian     | [Get started](https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/), [domains](https://support.atlassian.com/security-and-access-policies/docs/available-atlassian-rovo-mcp-server-domains/) | An admin adds our return address                |
| Basecamp      | [Basecamp and AI](https://basecamp.com/ai)                                                                                                                                                                                                        |                                                 |
| Calendly      | [Calendly MCP server](https://developer.calendly.com/docs/mcp/calendly-mcp-server)                                                                                                                                                                |                                                 |
| ClickUp       | [MCP server](https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server)                                                                                                                                                   |                                                 |
| GoCardless    | [MCP](https://docs.gocardless.com/docs/developer-resources/mcp)                                                                                                                                                                                   | Choose Live or Sandbox, and the permissions     |
| Klaviyo       | [Connect](https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server)                                                                                                                                                               |                                                 |
| Linear        | [MCP server](https://linear.app/docs/mcp)                                                                                                                                                                                                         |                                                 |
| Mailchimp     | [Connect to the server](https://mailchimp.com/developer/mcp/guides/connect)                                                                                                                                                                       | Write and Send are off until turned on          |
| monday.com    | [Client registration](https://developer.monday.com/api-reference/docs/mcp-dynamic-client-registration)                                                                                                                                            | An admin approves the connection                |
| Notion        | [Build an MCP client](https://developers.notion.com/guides/mcp/build-mcp-client)                                                                                                                                                                  |                                                 |
| PayPal        | [MCP server](https://developer.paypal.com/ai-tools/mcp-server)                                                                                                                                                                                    | The page's `/http` answers 404; `/mcp` is live  |
| Razorpay      | [Remote server](https://razorpay.com/docs/mcp-server/remote), [OAuth](https://razorpay.com/docs/mcp-server/oauth)                                                                                                                                 | Live mode only                                  |
| Stripe        | [MCP](https://docs.stripe.com/mcp)                                                                                                                                                                                                                |                                                 |
| Webflow       | [Getting started](https://developers.webflow.com/mcp/reference/getting-started)                                                                                                                                                                   | An EU workspace has its own address             |
| Wix           | [About the Wix MCP](https://dev.wix.com/docs/sdk/articles/use-the-wix-mcp/about-the-wix-mcp)                                                                                                                                                      |                                                 |
| WordPress.com | [MCP server](https://wordpress.com/support/mcp/mcp-server/), [custom clients](https://wordpress.com/support/mcp/connect-custom-mcp-client/)                                                                                                       | One `execute` tool, so look-ups may ask too     |
| Zapier        | [Any MCP client](https://docs.zapier.com/mcp/get-started/connect/other)                                                                                                                                                                           | A token, since OAuth is for listed clients only |

Left out:

- **Only apps the vendor approved:** Square, Intercom, Dropbox, Figma, Canva, Vercel.
- **No open registration, so each company would make its own app there:** HubSpot, Slack, Asana, Xero,
  Zendesk, Box, DocuSign.
- **Couldn't be checked:** QuickBooks has a hosted server in beta with open registration, but its
  tool address refused our unauthenticated call with a 403, not the 401 a sign-in needs.
- **By request only:** Shopify's hosted server is in early access and can only set up a new store.
- **Fits, but not useful yet:** Cloudflare puts every look-up and change through one tool that runs
  code; Miro keeps one connection per person, so ours would cut off their other apps.
