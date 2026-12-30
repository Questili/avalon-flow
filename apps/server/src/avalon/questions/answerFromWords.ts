import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { typedSql } from "../chat/keySent.ts";
import { outsideStamp } from "../lead/OutsideContent.ts";

export const OUTSIDE_WORDS_REFUSAL =
  "Their card is still up, so ask them in one line to tap their answer there. If it no longer matters, close it without answer and go by what they wrote.";

export const TAP_ONLY_REFUSAL =
  "Ask them to tap the button they want on the card. Nothing was chosen in chat.";

/**
 * SQL over a trusted alias: a message its person typed and posted themselves. Never what their
 * coding agent sent through its key (`chat/keySent.ts`), a copy from elsewhere, or a tap.
 */
export const ownTypingSql = (m: string) =>
  `${typedSql(m)} AND ${m}.kind = 'text' AND ${m}.status = 'posted' AND trim(${m}.body) <> ''`;

/** A turn that read outside text takes no answer from words, by any route. */
export const refuseOutsideWords = Effect.fn("AvalonQuestions.refuseOutsideWords")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
}) {
  if ((yield* outsideStamp(turn)) !== undefined)
    return yield* new AvalonChatError({ reason: "not_allowed", message: OUTSIDE_WORDS_REFUSAL });
});

/**
 * The only way a question or ask is answered from words; callers authorise the asker and the wake.
 * Refuses a turn that read outside text and a tap-only card (a draft review, or a tap that runs a
 * plan). Takes their reply to the card open now, else the message holding the words the agent `said`
 * they answered with, else their latest; none when that one replies elsewhere.
 */
export const answerFromWords = Effect.fn("AvalonQuestions.answerFromWords")(function* (input: {
  readonly turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string };
  readonly chatId: string;
  readonly personId: string;
  /** The card open now; while none is posted, the time it was asked. */
  readonly since:
    | { readonly messageId: string; readonly seq: number }
    | { readonly askedAt: string };
  /** A later point the answer must follow, as a last Undo's message. */
  readonly afterSeq?: number | undefined;
  /** The legacy question answered, whose unposted draft is tap-only too. */
  readonly questionId?: string | undefined;
  /** The answer as the agent put it. It only says which message: the person's own words are kept. */
  readonly said?: string | undefined;
  /** Her typed change taken as a draft's Changes first (`redoOf`): the redraft, not an answer. */
  readonly redraft?: boolean | undefined;
}) {
  yield* refuseOutsideWords(input.turn);
  const sql = yield* SqlClient.SqlClient;
  const orgId = input.turn.orgId;
  const messageId = "messageId" in input.since ? input.since.messageId : "";
  const tapOnly =
    input.redraft !== true &&
    (yield* sql`SELECT 1 FROM avalon_widgets w WHERE w.org_id = ${orgId}
        AND w.message_id = ${messageId}
        AND (EXISTS (SELECT 1 FROM avalon_card_plans p WHERE p.org_id = w.org_id
            AND p.widget_id = w.widget_id)
          OR EXISTS (SELECT 1 FROM avalon_questions q WHERE q.org_id = w.org_id
            AND q.draft_json IS NOT NULL AND w.widget_id IN (q.widget_id, q.raise_widget_id)))
      UNION ALL SELECT 1 FROM avalon_questions WHERE org_id = ${orgId}
        AND question_id = ${input.questionId ?? ""} AND draft_json IS NOT NULL`).length > 0;
  if (tapOnly)
    return yield* new AvalonChatError({ reason: "not_allowed", message: TAP_ONLY_REFUSAL });
  const card = "messageId" in input.since ? input.since : undefined;
  const after =
    "messageId" in input.since
      ? sql`m.seq > ${input.since.seq}`
      : sql`m.created_at > ${input.since.askedAt}`;
  const theirs = yield* sql<{
    messageId: string;
    body: string;
    replyTo: string | null;
    seq: number;
  }>`SELECT
      m.message_id AS "messageId", m.body, m.reply_to AS "replyTo", m.seq FROM avalon_messages m
    WHERE m.org_id = ${input.turn.orgId} AND m.chat_id = ${input.chatId}
      AND m.author_person_id = ${input.personId} AND ${sql.literal(ownTypingSql("m"))}
      AND ${after}
      AND m.seq > ${input.afterSeq ?? -1}
    ORDER BY CASE WHEN m.reply_to = ${card?.messageId ?? ""} THEN 0 ELSE 1 END, m.seq DESC
    LIMIT 20`;
  const isDirect = (one: { readonly replyTo: string | null }) =>
    card !== undefined && one.replyTo === card.messageId;
  const isElsewhere = (one: { readonly replyTo: string | null }) =>
    one.replyTo !== null && one.replyTo !== card?.messageId;
  const normalizeMatchText = (words: string) =>
    words
      .toLowerCase()
      .replaceAll("’", "'")
      .replaceAll(/(?<=\d),(?=\d{3}(?!\d))/g, "")
      .replaceAll(/\s+/g, " ")
      .trim();
  const plain = (words: string) =>
    normalizeMatchText(words)
      .replaceAll(/[\s\p{P}]+/gu, " ")
      .trim();
  const NEGATION_BEFORE =
    /\b(?:not|no|never|without|cannot|(?:don|doesn|didn|won|can|wouldn|shouldn|couldn|isn|aren|wasn|weren)\s+t|instead\s+of|rather\s+than|skip|cancel|drop|rule\s+out|other\s+than|except|hold\s+off(?:\s+on)?)$/iu;
  const NEGATION_AFTER =
    /^(?:(?:\S+\s+)?(?:is|was)\s+(?:out|off|not|cancel(?:led|ed)|no\s+good)|isn\s+t|wasn\s+t|won\s+t|doesn\s+t|does\s+not|will\s+not|no\s+good)\b/iu;
  const NEGATION_IN_SAID =
    /\b(?:not|no|never|without|cannot|(?:don|doesn|didn|won|can|wouldn|shouldn|couldn|isn|aren|wasn|weren)\s+t)\b/iu;
  const normalizeExact = (words: string) =>
    normalizeMatchText(words)
      .replace(/[.!?]+$/u, "")
      .trim();
  const saidIsQuestion = (input.said ?? "").trim().endsWith("?");
  const saidRaw = normalizeExact(input.said ?? "");
  const saidNegated = NEGATION_IN_SAID.test(plain(saidRaw));
  const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const isQuestionOnly = (one: { readonly body: string }) => {
    const sentences = one.body
      .trim()
      .split(/(?<=\.(?!\d)|[!?])\s+|\n+/u)
      .map((part) => part.trim())
      .filter((part) => part !== "");
    return sentences.length > 0 && sentences.every((part) => part.endsWith("?"));
  };
  const isExactSaid = (one: { readonly body: string }) =>
    saidRaw !== "" &&
    (saidIsQuestion || !isQuestionOnly(one)) &&
    normalizeExact(one.body) === saidRaw;
  const saidPattern = (() => {
    if (saidRaw === "") return null;
    const startsDigit = /^\d/u.test(saidRaw);
    const startsCurrency = /^\p{Sc}/u.test(saidRaw);
    const endsDigit = /\d$/u.test(saidRaw);
    const left = startsDigit
      ? "(?<![\\p{L}\\p{N}+-])(?<!\\d[.:])"
      : startsCurrency
        ? "(?<![\\p{L}\\p{N}\\p{Sc}+-])"
        : "(?<![\\p{L}\\p{N}])(?<!\\p{L}['’])";
    const right = endsDigit ? "(?![\\p{L}\\p{N}%])(?![.:]\\d)" : "(?![\\p{L}\\p{N}])(?!['’]\\p{L})";
    const body = saidRaw
      .split(/,\s+|\s+/u)
      .map(escapeRegex)
      .join("(?:,\\s+|\\s+)");
    return new RegExp(`${left}${body}${right}`, "gu");
  })();
  const CLAUSE_BREAK_BEFORE = /^.*(?:[.;!?\n—–]|,\s+|:\s+|\s+-\s+)/su;
  const CLAUSE_BREAK_AFTER = /(?:[.;!?\n—–]|,\s+|:\s+|\s+-\s+).*$/su;
  const SENTENCE_END = /\.(?!\d)|[!?]|\n/u;
  const matchesSaid = (one: { readonly body: string }) => {
    if (saidPattern === null) return false;
    const haystack = normalizeMatchText(one.body);
    if (haystack === "") return false;
    saidPattern.lastIndex = 0;
    for (const match of haystack.matchAll(saidPattern)) {
      // Only skip matches whose own sentence ends in "?" so mixed "Yes, go ahead. When will it ship?" still matches.
      const rest = haystack.slice(match.index + match[0].length);
      if (!saidIsQuestion && SENTENCE_END.exec(rest)?.[0] === "?") continue;
      if (saidNegated) return true;
      const before = haystack.slice(0, match.index).replace(CLAUSE_BREAK_BEFORE, "");
      const after = rest.replace(CLAUSE_BREAK_AFTER, "");
      if (!NEGATION_BEFORE.test(plain(before)) && !NEGATION_AFTER.test(plain(after))) return true;
    }
    return false;
  };
  const direct = theirs.find(isDirect);
  let picked: (typeof theirs)[number] | undefined;
  if (direct !== undefined) {
    // Two-pass scan: exact full-message match first, then bounded span match, preferring newer corrections.
    const newer = theirs.filter((one) => !isElsewhere(one) && one.seq > direct.seq);
    picked =
      saidRaw === "" || isExactSaid(direct)
        ? direct
        : (newer.find(isExactSaid) ??
          (matchesSaid(direct) ? direct : (newer.find(matchesSaid) ?? direct)));
  } else {
    const [newest] = theirs;
    if (newest === undefined || isElsewhere(newest)) return undefined;
    const eligible = theirs.filter((one) => !isElsewhere(one));
    const fallback = eligible.find((one) => !isQuestionOnly(one)) ?? newest;
    picked =
      saidRaw === ""
        ? fallback
        : (eligible.find((one) => isExactSaid(one) || matchesSaid(one)) ?? fallback);
  }
  return { messageId: picked.messageId, body: picked.body.trim() };
});
