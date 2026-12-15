import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { promptLine as connectionsLine } from "../../connections/ConnectionRows.ts";
import { companyAccounts } from "../../github/githubWatchStore.ts";
import { triggerWords } from "../../reply/turnVoice.ts";
import { encoded } from "../quote.ts";
import { setInChat, pausedInDirect } from "../tracked.ts";
import {
  FALLBACK_LEAD_NAME,
  GITHUB_ACCOUNTS_SHOWN,
  INDEX_NEARLY_FULL,
  PASSED_ON_SPEAKER,
  PROMPT_HEADINGS,
  REPLY_SHAPE,
  SHARED_TURN_LINE,
  indexLines,
  ownMailboxLine,
  ownMailboxUnreadLine,
  promptSectionPlaces,
  sendHeader,
} from "./constants.ts";
import {
  LEAD_CONTEXT_SCOPES,
  dividerEntry,
  legacyHeaderEntry,
  ownerPart,
  partEntry,
  readFailed,
  sharedPart,
  type LeadContextProvider,
  type Part,
} from "./types.ts";
import { toldToPostPage } from "../../pulse/briefPage.ts";

export const seatAndHeaderProviders: ReadonlyArray<LeadContextProvider> = [
  {
    id: "confined.agent-name",
    priority: 10,
    requiredScopes: [LEAD_CONTEXT_SCOPES.confined],
    entries: Effect.fnUntraced(function* (ctx) {
      const agent = yield* ctx.chat
        .getAgent({ orgId: ctx.orgId, agentId: ctx.agentId })
        .pipe(
          Effect.map(Option.getOrUndefined),
          Effect.catch(readFailed("Kin outside GitHub turn agent name unavailable")),
        );
      const name =
        Array.from(agent?.displayName.trim() ?? "")
          .slice(0, 80)
          .join("") || FALLBACK_LEAD_NAME;
      return [
        partEntry(
          agent === null
            ? sharedPart(
                "message",
                "Avalon Flow couldn't read your name this turn, so leave your name out of the reply.",
              )
            : sharedPart("standing", `Agent name: ${encoded(name, true)}`),
        ),
      ];
    }),
  },
  {
    id: "confined.events",
    priority: 20,
    requiredScopes: [LEAD_CONTEXT_SCOPES.confined],
    required: true,
    entries: (ctx) =>
      Effect.succeed([
        partEntry(sharedPart("message", PROMPT_HEADINGS.events)),
        partEntry(sharedPart("message", ctx.boundedEvents(ctx.events))),
      ]),
  },
  {
    id: "seat.character",
    priority: 100,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      if (seat?.character === undefined) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.character, PROMPT_HEADINGS.character)),
        partEntry(sharedPart("standing", seat.character)),
      ];
    }),
  },
  {
    id: "turn.divider",
    priority: 170,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    required: true,
    entries: () => Effect.succeed([dividerEntry()]),
  },
  {
    id: "turn.header",
    priority: 180,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    required: true,
    entries: Effect.fnUntraced(function* (ctx) {
      const agent = yield* ctx.chat.getAgent({ orgId: ctx.orgId, agentId: ctx.agentId }).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.catch((cause) =>
          Effect.logWarning("Kin lead name unavailable", cause).pipe(Effect.as(undefined)),
        ),
      );
      const leadName =
        Array.from(agent?.displayName.trim() ?? "")
          .slice(0, 80)
          .join("") || FALLBACK_LEAD_NAME;
      const speaking = yield* ctx.speakers(ctx.input.events, agent?.ownerPersonId);
      const addresses = (ctx.ownRows ?? []).map((row) => encoded(row.accountLabel ?? row.label));
      const mailboxLine: ReadonlyArray<Part> =
        ctx.ownRows === null
          ? [
              sharedPart(
                "header",
                "Avalon Flow couldn't read the mailboxes for this chat this turn, so don't guess which mailbox belongs to the person.",
              ),
            ]
          : [
              ...(addresses.length === 0
                ? []
                : [sharedPart("header", ownMailboxLine(addresses, ctx.ownLevel))]),
              ...(!ctx.ownElsewhere && ctx.ownLapsed.length === 0
                ? []
                : [
                    sharedPart(
                      "header",
                      ownMailboxUnreadLine(
                        ctx.ownLapsed.map((address) => encoded(address)),
                        ctx.ownElsewhere,
                      ),
                    ),
                  ]),
            ];
      const hasSpeaker = speaking !== undefined && speaking !== PASSED_ON_SPEAKER;

      const [intro] = yield* ctx.sql<{ text: string }>`SELECT public_intro AS text FROM kin_leads
          WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} ORDER BY agent_id`.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Kin lead intro unavailable", cause).pipe(Effect.as([])),
        ),
      );

      const pausedHere =
        ctx.laneChat?.kind === "direct" && ctx.directWith
          ? yield* pausedInDirect(
              ctx.orgId,
              ctx.laneChat.chatId,
              ctx.directWith.personId,
              ctx.agentId,
            ).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined;
      const setHere =
        ctx.laneChat == null || ctx.laneChat.kind === "direct"
          ? undefined
          : yield* setInChat(ctx.orgId, ctx.laneChat.chatId).pipe(
              Effect.provideService(SqlClient.SqlClient, ctx.sql),
              Effect.map((items) =>
                items.length === 0 ? undefined : ctx.setInChatLine(items, ctx.timeZone),
              ),
              Effect.catch((cause) =>
                Effect.logWarning("Kin chat's reminders unavailable", cause).pipe(
                  Effect.as(
                    "Set in this chat: Avalon Flow couldn't read this chat's reminders and routines this turn, so this is not a sign none are set.",
                  ),
                ),
              ),
            );

      const connected = ctx.ownerOnly
        ? yield* connectionsLine(ctx.orgId).pipe(
            Effect.provideService(SqlClient.SqlClient, ctx.sql),
            Effect.catch(readFailed("Kin connections line unavailable")),
          )
        : undefined;
      const github = ctx.ownerOnly
        ? yield* companyAccounts(ctx.orgId).pipe(
            Effect.provideService(SqlClient.SqlClient, ctx.sql),
            Effect.catch(readFailed("Kin GitHub accounts unavailable")),
          )
        : [];

      const budgetLeft = Number.parseInt(ctx.input.budgetContext ?? "", 10);

      const header: ReadonlyArray<Part> = [
        sharedPart("standing", `Agent name: ${encoded(leadName, true)}`),
        ...(intro === undefined || intro.text.trim() === ""
          ? []
          : [sharedPart("standing", `Intro: ${encoded(intro.text.trim(), true)}`)]),
        ...(ctx.charter === undefined
          ? []
          : [
              ownerPart("standing", `Domain: ${encoded(ctx.charter.domain)}`),
              ...(ctx.charter.charter === ""
                ? []
                : [ownerPart("standing", `Charter: ${encoded(ctx.charter.charter, true)}`)]),
            ]),
        ...(ctx.input.lane === undefined
          ? []
          : [
              sharedPart(
                "header",
                ctx.inTeamRoom
                  ? `This turn is in the Team room, chat ${encoded(ctx.input.lane.chatId)}.`
                  : `Your reply goes to chat ${encoded(ctx.input.lane.chatId)}${
                      ctx.laneChat == null
                        ? ""
                        : ctx.laneChat.kind === "direct"
                          ? ctx.directWith === null
                            ? ", your direct chat"
                            : ctx.directWith?.access === "co_owner"
                              ? ", your direct chat with a co-owner"
                              : ctx.ownerOnly
                                ? ", your direct chat with the owner"
                                : ", your direct chat with a teammate"
                          : ctx.laneChat.title === null
                            ? ", a group"
                            : `, the group ${encoded(ctx.laneChat.title)}`
                    }.`,
              ),
              ...(ctx.laneChat === null
                ? [
                    sharedPart(
                      "header",
                      "Avalon Flow couldn't read the reply chat details this turn, so don't guess the chat type or who is in it.",
                    ),
                  ]
                : []),
              ...(ctx.directWith === null
                ? [
                    sharedPart(
                      "header",
                      "Avalon Flow couldn't check the other person's role in this direct chat this turn, so don't guess it.",
                    ),
                  ]
                : []),
              ...(hasSpeaker ? [] : mailboxLine),
              ...(ctx.room === null
                ? [
                    sharedPart(
                      "header",
                      "Avalon Flow couldn't read who is in this group this turn, so don't guess who is here.",
                    ),
                  ]
                : ctx.room === undefined || ctx.laneChat == null
                  ? []
                  : [
                      sharedPart(
                        "header",
                        ctx.groupLine(
                          ctx.room,
                          ctx.agentId,
                          ctx.laneChat.leadAgentId ?? null,
                          ctx.inTeamRoom,
                        ),
                      ),
                    ]),
              ...(pausedHere === undefined ? [] : [sharedPart("header", pausedHere)]),
              ...(setHere === undefined ? [] : [sharedPart("header", setHere)]),
              ...(ctx.input.lane.mode === "reply" || ctx.inTeamRoom
                ? []
                : ctx.input.lane.voice === "send" && ctx.input.lane.quiet !== true
                  ? [
                      sharedPart(
                        "header",
                        sendHeader({
                          words: triggerWords(ctx.input.events),
                          asker:
                            ctx.input.lane.owed !== true
                              ? undefined
                              : ctx.laneChat?.kind === "direct" &&
                                  ctx.directWith?.access !== "co_owner" &&
                                  ctx.ownerOnly
                                ? "The owner"
                                : "The person who asked",
                          scheduled: toldToPostPage(ctx.input.lane, ctx.input.events),
                          mustSend:
                            ctx.briefDue ||
                            ctx.input.events.some(
                              (event) =>
                                event._tag === "deferral.due" && event.subject.type === "reminder",
                            ),
                        }),
                      ),
                    ]
                  : ctx.replyDue || ctx.briefDue
                    ? []
                    : [sharedPart("header", "Nobody is waiting on this turn.")]),
            ]),
        ...(speaking === undefined || ctx.inTeamRoom
          ? []
          : [{ ...sharedPart("header", speaking), transient: true }]),
        ...(hasSpeaker ? mailboxLine : []),
        {
          ...sharedPart(
            "header",
            `Owner time: ${ctx.ownerClock(ctx.now, ctx.timeZone)}${
              ctx.timeZone === undefined
                ? ` (UTC; ${ctx.zone._tag === "invalid" ? "invalid owner timezone" : "owner timezone unavailable"})`
                : ` (${encoded(ctx.timeZone)})`
            }`,
          ),
          transient: true,
        },
        ...(ctx.ownerOnly ? [] : [sharedPart("header", SHARED_TURN_LINE)]),
        ...(Number.isFinite(budgetLeft) && budgetLeft <= ctx.limits.budgetLowPercent
          ? [ownerPart("header", `Budget: ${ctx.input.budgetContext}. Keep this turn light.`)]
          : []),
        ...(connected === null
          ? [
              ownerPart(
                "header",
                "Avalon Flow couldn't read the company's connections this turn, so don't say there are none.",
              ),
            ]
          : connected === undefined
            ? []
            : [ownerPart("header", connected)]),
        ...(github === null
          ? [
              ownerPart(
                "header",
                "Avalon Flow couldn't read the company's GitHub accounts this turn, so don't guess which accounts belong to the company.",
              ),
            ]
          : github.length === 0
            ? []
            : [
                ownerPart(
                  "header",
                  `The company's GitHub accounts, the owner's and their organisations': ${github
                    .slice(0, GITHUB_ACCOUNTS_SHOWN)
                    .map((account) => encoded(account))
                    .join(", ")}${github.length > GITHUB_ACCOUNTS_SHOWN ? ", …" : ""}.`,
                ),
              ]),
      ];

      return [legacyHeaderEntry(header, ctx.ownerOnly)];
    }),
  },
  {
    id: "seat.own",
    priority: 190,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      if (seat === undefined || seat.seat.length === 0) return [];
      return [
        partEntry(ownerPart(promptSectionPlaces.seat, PROMPT_HEADINGS.seat)),
        partEntry({
          ...ownerPart("standing", seat.seat.join("\n")),
          key: seat.keys.seat.join("\n"),
        }),
      ];
    }),
  },
  {
    id: "seat.colleagues",
    priority: 200,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      if (seat === undefined || seat.colleagues.length === 0) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.colleagues, PROMPT_HEADINGS.colleagues)),
        partEntry({
          ...sharedPart("standing", seat.colleagues.join("\n")),
          key: seat.keys.colleagues.join("\n"),
        }),
      ];
    }),
  },
  {
    id: "seat.people",
    priority: 210,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      if (seat === undefined || seat.team.length === 0) return [];
      return [
        partEntry(sharedPart(promptSectionPlaces.people, PROMPT_HEADINGS.people)),
        partEntry({
          ...sharedPart("standing", seat.team.join("\n")),
          key: seat.keys.team.join("\n"),
        }),
      ];
    }),
  },
  {
    id: "seat.now",
    priority: 220,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.ownerOnly],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      const snapshot = yield* ctx.getSnapshot();
      const lines = snapshot === undefined ? 0 : indexLines(snapshot.index);
      const indexSize =
        lines >= INDEX_NEARLY_FULL
          ? `Memory index size: ${lines}/${ctx.limits.indexMaxLines} lines`
          : undefined;
      if (seat === undefined || (seat.now.length === 0 && indexSize === undefined)) return [];
      return [
        partEntry({ ...ownerPart("seatNow", PROMPT_HEADINGS.seatNow), legacyText: null }),
        partEntry({
          ...ownerPart(
            "seatNow",
            [...seat.now, ...(indexSize === undefined ? [] : [indexSize])].join("\n"),
          ),
          legacyText: null,
        }),
      ];
    }),
  },
  {
    id: "turn.events",
    priority: 460,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    required: true,
    entries: (ctx) =>
      Effect.succeed([
        partEntry(sharedPart(promptSectionPlaces.events, PROMPT_HEADINGS.events)),
        partEntry(sharedPart("message", ctx.boundedEvents(ctx.events))),
      ]),
  },
  {
    id: "turn.reply-shape",
    priority: 470,
    requiredScopes: [LEAD_CONTEXT_SCOPES.standard],
    entries: Effect.fnUntraced(function* (ctx) {
      const seat = yield* ctx.getSeat();
      if (
        seat?.character === undefined ||
        ctx.inTeamRoom ||
        !(ctx.input.lane?.mode === "reply" || ctx.replyDue)
      ) {
        return [];
      }
      return [partEntry(sharedPart("message", REPLY_SHAPE))];
    }),
  },
];
