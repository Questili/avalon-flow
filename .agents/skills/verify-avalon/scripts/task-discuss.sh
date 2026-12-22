#!/usr/bin/env bash
# Task discussion end-to-end:
# 1. Two people: direct discussion. Add Meera and the task gets its own group on first use.
# 2. First opens Discuss and writes; second sees the task in Waiting on you with unread = 1,
#    reads and replies (unread clears).
# 3. Coding agent key calls /avalon/you/mcp: comment_on_task is absent, send_message(task + files)
#    posts an update + file, read_chat(task) returns it.
# 4. Another person not on the task cannot read the chat; reassigning the task to them lets them
#    see the earlier messages posted before they joined.
source "$(dirname "$0")/lib.sh"

# Resolve seeded person IDs for Zoya and Arjun (not on the task).
ZOYA_ID="$(kv people | awk -F'\t' '$1=="zoya"{print $3}')"
ARJUN_ID="$(kv people | awk -F'\t' '$1=="arjun"{print $3}')"
MEERA_ID="$(kv people | awk -F'\t' '$1=="meera"{print $3}')"
[[ -n "$ZOYA_ID" && -n "$ARJUN_ID" && -n "$MEERA_ID" ]] || fail "seeded people zoya/arjun/meera not found"

# 1. Owner creates a task held by Zoya; no chat exists yet.
created="$(kv as owner rpc avalon.work.create "{\"title\":\"Discuss check $RUN\",\"owner\":{\"_tag\":\"person\",\"personId\":\"$ZOYA_ID\"},\"clientRequestId\":\"td-create-$RUN\"}")"
TASK_KEY="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.key || d.discussion?.chatId !== null) process.exit(1); console.log(d.key);' "$created")" \
  || fail "task creation failed or unexpectedly created a chat: $created"

# A pair uses the same direct chat from either side. Inviting Meera to the task is a separate edit.
direct_input="{\"key\":\"$TASK_KEY\",\"direct\":{}}"
direct="$(keep direct.json kv as owner rpc avalon.work.discuss "$direct_input")"
peer="$(kv as zoya rpc avalon.work.discuss "$direct_input")"
node -e '
  const [a,b] = process.argv.slice(1,3).map(value => JSON.parse(value));
  if (a._tag !== "direct" || b._tag !== "direct" || !a.chatId || a.chatId !== b.chatId ||
    a.task?.key !== process.argv[3] || b.task?.key !== process.argv[3]) process.exit(1);
' "$direct" "$peer" "$TASK_KEY" || fail "Discuss did not reuse the direct chat for a pair"
rev="$(node -e 'console.log(JSON.parse(process.argv[1]).rev)' "$created")"
kv as owner rpc avalon.work.update "{\"key\":\"$TASK_KEY\",\"rev\":$rev,\"alsoOn\":[{\"_tag\":\"person\",\"personId\":\"$MEERA_ID\"}]}" >/dev/null
# 2. Owner opens Discuss -> lazily creates the task group chat with chat.task and leadAgentId=null.
discussed="$(keep discuss.json kv as owner rpc avalon.work.discuss "$direct_input")"
CHAT_ID="$(node -e '
  const d = JSON.parse(process.argv[1]);
  if (d._tag !== "chat" || d.created !== true || d.chat?.kind !== "team_group") process.exit(1);
  if (d.chat?.leadAgentId !== null || d.chat?.task?.key !== process.argv[2]) process.exit(1);
  console.log(d.chat.chatId);
' "$discussed" "$TASK_KEY")" || fail "avalon.work.discuss did not create expected task chat: $discussed"

# 3. Owner posts a message in the task chat.
sent1="$(kv as owner rpc avalon.messages.send "{\"chatId\":\"$CHAT_ID\",\"body\":\"First note $RUN: please confirm the numbers\",\"clientMessageId\":\"td-m1-$RUN\"}")"
SEQ1="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.seq) process.exit(1); console.log(d.seq);' "$sent1")" \
  || fail "owner could not send to task chat: $sent1"

# 4. Zoya sees the task lifted into Waiting on you (needsYou) with unread = 1.
zoya_moves="$(keep zoya-moves-before.json kv as zoya rpc avalon.work.list '{"byMove":true}')"
node -e '
  const data = JSON.parse(process.argv[1]);
  const key = process.argv[2];
  const chatId = process.argv[3];
  const move = (data.moves ?? []).find((m) => m.key === key);
  const rec = (data.records ?? []).find((r) => r.key === key);
  if (!move || move.group !== "needsYou" || move.under != null) {
    console.error("Unexpected move:", move);
    process.exit(1);
  }
  if (!rec || rec.discussion?.chatId !== chatId || rec.discussion?.unread !== 1) {
    console.error("Unexpected discussion:", rec?.discussion);
    process.exit(1);
  }
' "$zoya_moves" "$TASK_KEY" "$CHAT_ID" || fail "Zoya did not see $TASK_KEY in Waiting on you with unread=1"

# 5. Zoya reads the chat, marks read, and replies; unread clears and task leaves needsYou.
zoya_hist="$(kv as zoya rpc avalon.chat.history "{\"chatId\":\"$CHAT_ID\",\"beforeSeq\":999999,\"limit\":20}")"
expect_in "$zoya_hist" "First note $RUN" "Zoya did not read owner's message"
kv as zoya rpc avalon.messages.markRead "{\"chatId\":\"$CHAT_ID\",\"seq\":$SEQ1}" >/dev/null
kv as zoya rpc avalon.messages.send "{\"chatId\":\"$CHAT_ID\",\"body\":\"Second note $RUN: numbers confirmed\",\"clientMessageId\":\"td-m2-$RUN\"}" >/dev/null
zoya_after="$(kv as zoya rpc avalon.work.get "{\"key\":\"$TASK_KEY\"}")"
node -e '
  const d = JSON.parse(process.argv[1]);
  if (d.discussion?.unread !== 0) {
    console.error("Expected unread 0 for Zoya after reading, got:", d.discussion);
    process.exit(1);
  }
' "$zoya_after" || fail "Zoya unread did not clear after markRead"

# 6. Coding agent key posts an update with a file via /avalon/you/mcp; comment_on_task is absent.
doctor="$(kv doctor 2>&1 || true)"
SERVER_ORIGIN="$(sed -n 's/.*server \(http[^ ]*\).*/\1/p' <<<"$doctor")"
[[ -n "$SERVER_ORIGIN" ]] || fail "could not determine server origin from kv doctor: $doctor"
issued="$(kv as owner rpc avalon.tasksKeys.issue '{"reach":"tasks","label":"Verify key"}')"
KEY_SECRET="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.secret) process.exit(1); console.log(d.secret);' "$issued")" \
  || fail "could not issue coding agent key: $issued"

mcp_out="$(keep mcp-send.json node -e '
  const origin = process.argv[1];
  const token = process.argv[2];
  const taskKey = process.argv[3];
  const run = process.argv[4];
  const url = `${origin}/avalon/you/mcp`;
  async function rpc(method, params, sessionId, id) {
    const headers = {
      "content-type": "application/json",
      "accept": "application/json, text/event-stream",
      "authorization": `Bearer ${token}`,
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const text = await res.text();
    const sid = res.headers.get("mcp-session-id") ?? sessionId;
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
    const line = text.split("\n").find((l) => l.startsWith("data:"))?.slice(5).trim() ?? text.trim();
    return { json: JSON.parse(line), sessionId: sid };
  }
  (async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "verify-avalon", version: "1" },
    }, undefined, 1);
    const list = await rpc("tools/list", {}, init.sessionId, 2);
    const names = (list.json.result?.tools ?? []).map((t) => t.name);
    if (names.includes("comment_on_task")) throw new Error("comment_on_task still listed");
    if (!names.includes("send_message") || !names.includes("read_chat")) {
      throw new Error(`send_message/read_chat missing from tools/list: ${names.join(",")}`);
    }
    const payloadB64 = Buffer.from(`verify-patch-${run}\n`).toString("base64");
    const sent = await rpc("tools/call", {
      name: "send_message",
      arguments: {
        task: taskKey,
        text: `Coding agent update ${run}`,
        files: [{ name: `patch-${run}.txt`, mimeType: "text/plain", dataBase64: payloadB64 }],
        requestId: `mcp-send-${run}`,
      },
    }, init.sessionId, 3);
    if (sent.json.result?.isError) throw new Error(`send_message failed: ${JSON.stringify(sent.json)}`);
    const read = await rpc("tools/call", {
      name: "read_chat",
      arguments: { task: taskKey },
    }, init.sessionId, 4);
    if (read.json.result?.isError) throw new Error(`read_chat failed: ${JSON.stringify(read.json)}`);
    console.log(JSON.stringify({ sent: sent.json.result.structuredContent, read: read.json.result.structuredContent }));
  })().catch((err) => { console.error(err); process.exit(1); });
' "$SERVER_ORIGIN" "$KEY_SECRET" "$TASK_KEY" "$RUN")" || fail "coding agent MCP task send/read failed"
expect_in "$mcp_out" "Coding agent update $RUN" "coding agent update missing from read_chat"
expect_in "$mcp_out" "patch-$RUN.txt" "coding agent uploaded file missing"

# 7. Another person (Arjun, not on the task) cannot read the task chat.
if arjun_denied="$(kv as arjun rpc avalon.chat.history "{\"chatId\":\"$CHAT_ID\",\"beforeSeq\":999999,\"limit\":20}" 2>&1)"; then
  fail "Arjun should not be able to read task chat before joining: $arjun_denied"
fi

# 8. Owner reassigns the task to Arjun -> Arjun joins automatically and sees earlier messages.
kv as owner rpc avalon.work.assign "{\"key\":\"$TASK_KEY\",\"to\":{\"_tag\":\"person\",\"personId\":\"$ARJUN_ID\"}}" >/dev/null
arjun_hist="$(keep arjun-history.json kv as arjun rpc avalon.chat.history "{\"chatId\":\"$CHAT_ID\",\"beforeSeq\":999999,\"limit\":20}")"
expect_in "$arjun_hist" "First note $RUN" "Arjun cannot see earlier message posted before he joined"
expect_in "$arjun_hist" "Second note $RUN" "Arjun cannot see Zoya's earlier reply"
expect_in "$arjun_hist" "Coding agent update $RUN" "Arjun cannot see coding agent's earlier update"
expect_in "$arjun_hist" "patch-$RUN.txt" "Arjun cannot see coding agent's uploaded file"

pass "$TASK_KEY discuss chat ($CHAT_ID): lazy open, Waiting on you lift/clear, coding agent file post, access block + reassign history all verified"
