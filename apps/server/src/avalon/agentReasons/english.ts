import type { AvalonWhyCode } from "./schema.ts";

export const AVALON_WHY_ENGLISH = {
  space: ["Disk full", "The host ran out of disk space."],
  signin: ["Sign-in needed", "The provider needs someone to sign in again."],
  access: ["Access refused", "The provider did not allow the request."],
  model: ["Model unavailable", "The provider could not run the selected model."],
  program: ["Program unavailable", "The host could not start the provider's program."],
  usage_limit: ["Provider limit", "The provider reported that its usage limit was reached."],
  daily_limit: ["Daily limit", "Avalon Flow reached its daily allowance."],
  unreachable: ["Provider unreachable", "The host could not reach the provider."],
  connection: ["Connection problem", "The provider connection failed during the turn."],
  restart: ["Host restarted", "The host restarted before the turn finished."],
  backup: ["Backup overdue", "The host has no recent successful backup."],
  unknown: ["Cause not recorded", "Avalon Flow does not have a more specific reason."],
  memory: ["Memory unavailable", "The agent's memory could not be opened."],
  failed: ["Turn failed", "The turn failed without a more specific recorded cause."],
  timed_out: ["Timed out", "The agent did not finish before the turn timed out."],
  aborted: ["Chat changed", "The turn ended because who can read this chat changed."],
  stopped: ["Interrupted", "The turn stopped before it finished."],
  agent_paused: ["Agent paused", "This agent is paused, so its queued work cannot start yet."],
  paused: ["Company paused", "The company was paused before this turn could finish."],
  queued: ["Queued", "Avalon Flow accepted the work but the agent has not started it."],
  working: ["Working", "The turn has not finished yet."],
  waiting: ["Waiting", "This work is waiting before it can continue."],
  retrying: [
    "Retrying",
    "Avalon Flow put the work back in the queue after an unsuccessful attempt.",
  ],
  turn_retried: ["Provider retried", "The turn needed more than one provider attempt."],
  schedule_paused: ["Schedule paused", "This item is waiting for someone to resume its schedule."],
  scheduled_limit: [
    "Scheduled allowance used",
    "This scheduled run is waiting for the person’s daily allowance to reset.",
  ],
  budget: ["Waiting for allowance", "Avalon Flow deferred the work until an allowance resets."],
  slow: [
    "Slow turn",
    "The turn took at least five minutes or went quiet long enough for the host to check on it.",
  ],
  skipped_reply: ["Reply skipped", "The agent ended the turn without sending a reply."],
  no_reply: ["No reply recorded", "The event ended without a reply recorded for it."],
  reach_restricted: ["Agent not reachable", "This person is not allowed to wake that agent."],
  person_turn_limit: [
    "Teammate turn limit",
    "This person used their allowance for agent turns in the last 24 hours.",
  ],
  agent_retired: ["Agent retired", "The agent was retired and did not start a turn."],
  no_turn: ["No turn recorded", "No turn was recorded for this message."],
  expired: ["Expired", "Avalon Flow took this event out of the queue without a reply."],
  section_off: ["Section turned off", "This slot was skipped while its company section was off."],
  record_set_aside: [
    "Record set aside",
    "The scheduled work was not needed because its record was set aside.",
  ],
  nothing_new: ["Nothing new", "There was nothing new to report in this check-in."],
  folded: ["Covered by another check-in", "Another check-in covered this slot."],
  past_its_day: ["Day ended", "The check-in was not sent after its day ended."],
  overlap: [
    "Previous run still going",
    "This slot did not start because the previous run had not finished.",
  ],
  awaiting_confirmation: [
    "Waiting for confirmation",
    "A person needs to confirm this before it can continue.",
  ],
  no_agent: ["No agent available", "The scheduled work had no agent to run it."],
  not_due: ["No longer due", "The reminder changed before this slot could run."],
  no_chat: ["No chat available", "Avalon Flow could not find a chat for the reminder."],
  no_longer_armed: ["Schedule changed", "The original schedule was no longer armed for this slot."],
  invalid_data: [
    "Invalid schedule data",
    "Avalon Flow gave up because it could not read the stored data for this slot.",
  ],
  gave_up: ["Retry window ended", "Avalon Flow gave up once this slot was too old to retry."],
  trigger_skipped: [
    "Slot skipped",
    "This slot did not run and no more specific reason was recorded.",
  ],
  retried: ["Retried", "This slot needed at least one retry."],
  offline_old: ["Too old to catch up", "This message was older than the host's catch-up window."],
  offline_limit: ["Catch-up limit", "There were more missed items than the host could catch up."],
  offline_time: ["Scheduled time passed", "This slot was missed and was not run late."],
  offline_hours: [
    "Outside catch-up hours",
    "This slot was missed and could not run within its catch-up hours.",
  ],
  delivery_fallback: [
    "Fallback used",
    "The agent did not deliver the expected result, so Avalon Flow used its fallback.",
  ],
  mail_rule_limit: ["Mail-rule limit", "The company mail rule had used its monthly allowance."],
  mail_sender_unverified: [
    "Mail sender unverified",
    "The rule did not start because the sender could not be verified.",
  ],
  mail_rule_held: [
    "Mail rule held",
    "The company mail rule did not run because its admission conditions changed.",
  ],
  mail_rule_nothing: [
    "No mail rule result",
    "The company mail rule ended without a posted result or card.",
  ],
  push_sent: ["Sent", "The phone's notification gateway accepted the push."],
  watching_chat: [
    "Chat already open",
    "This device was watching the chat, so Avalon Flow did not send it a push.",
  ],
  no_longer_reads: [
    "Message no longer readable",
    "Avalon Flow dropped the push because this person could no longer read its message.",
  ],
  muted: ["Chat muted", "This person's chat is muted, so the message did not ring."],
  quiet_hours: [
    "Quiet hours",
    "This item was held or delivered quietly during the person's quiet hours.",
  ],
  off_hours: [
    "Outside working hours",
    "This item was held or delivered quietly outside the person's working hours.",
  ],
  away: ["Away", "Avalon Flow did not ring while this person was away."],
  card_silent: ["Silent card", "This card was not meant to ring."],
  ring_rationed: [
    "Ring already used",
    "Avalon Flow limited another unsolicited ring for this person.",
  ],
  not_configured: [
    "Push not configured",
    "The host has no notification sender for this device's platform.",
  ],
  no_device: ["No registered device", "There was no registered phone to send this push to."],
  token_dead: [
    "Device registration expired",
    "The gateway reported that the device's push registration no longer works.",
  ],
  gateway_rate_limited: [
    "Gateway throttled",
    "The phone's notification gateway did not accept the push because it was rate-limiting requests.",
  ],
  gateway_error: [
    "Gateway refused push",
    "The phone's notification gateway did not accept the push.",
  ],
  badge_unsupported: [
    "Badge not supported",
    "This device cannot show a standalone badge update for this push.",
  ],
  quiet_unsupported: [
    "Quiet delivery unavailable",
    "This device cannot show quiet pushes without ringing.",
  ],
  badge_unchanged: [
    "Badge already current",
    "The host already sent this badge count to the device.",
  ],
  card_waits_for_turn: [
    "Card waiting for turn end",
    "The card's notification was held until the agent finished its turn.",
  ],
  covered_by_message: [
    "Already notified by message",
    "The message from this turn already covered the card's notification.",
  ],
  badge_update: [
    "Badge updated",
    "Avalon Flow sent a new unread count without a ringing notification.",
  ],
  post_held: ["Post held", "Avalon Flow has not delivered this post yet."],
  route_approval: [
    "Handoff waiting for approval",
    "Avalon Flow asked someone to approve where the request should go.",
  ],
  awaiting_answer: [
    "Waiting for an answer",
    "The agent is still waiting for someone to answer its card.",
  ],
  next_check_in: ["Held for check-in", "Avalon Flow held the post for a later check-in."],
  allowance: ["Allowance", "The current period counts work against this limit."],
  no_allowance_limit: ["No separate limit", "This allowance has no separate limit configured."],
  hidden_model: ["Model hidden", "This host does not offer this model in its pickers."],
  plan_weekly: [
    "Weekly plan warning",
    "The provider's weekly plan usage reached the company's warning level.",
  ],
  plan_monthly: [
    "Monthly plan warning",
    "The provider's monthly plan usage reached the company's warning level.",
  ],
  migration_applied: [
    "Database version",
    "This is the latest Avalon Flow database migration this host has applied.",
  ],
  memory_configured: [
    "Memory repository configured",
    "The host selected a memory repository for this company.",
  ],
  health_unconfigured: ["Not configured", "This feature has not been configured on the host."],
  guard_ready: [
    "GitHub guard ready",
    "The host installed the GitHub command guard for agent sessions.",
  ],
  guard_unavailable: [
    "GitHub guard unavailable",
    "The host could not prepare a working GitHub command guard.",
  ],
  background_error_count: [
    "Background errors",
    "This process counted these background failures without stopping the main operation.",
  ],
  mail_sender_checks_unreadable: [
    "Sender checks unreadable",
    "Avalon Flow couldn't read the mail server's sender check on most recent mail in this mailbox.",
  ],
} as const satisfies Record<AvalonWhyCode, readonly [label: string, explanation: string]>;
