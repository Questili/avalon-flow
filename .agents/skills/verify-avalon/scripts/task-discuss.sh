#!/usr/bin/env bash
# A task's talk, end to end:
# 1. Two people on it share their own chat. With Meera on it too, it gets a chat of its own.
# 2. The owner writes there; Zoya's list shows it unread, and reading it clears that.
# 3. A coding agent's key posts words and a file on the task and reads them back.
# 4. Arjun, not on the task, can't read any of it. Once the task is his and he opens its talk, he
#    reads it from the start; Zoya, no longer on it, can't.
source "$(dirname "$0")/lib.sh"
TITLE="Discuss check $RUN"
TASK_KEY="$(added owner tasks "{\"what\":\"$TITLE\",\"owner\":\"$(id_of zoya)\"}")"
talk() { kv as "$1" rpc avalon.work.discuss "{\"key\":\"$TASK_KEY\",\"direct\":{}}" 2>&1; }
history() { kv as "$1" rpc avalon.chat.history "{\"chatId\":\"$CHAT_ID\",\"beforeSeq\":999999,\"limit\":20}" 2>&1; }

# 1.
direct="$(keep direct.json talk owner)"
pair="$(jq -er --arg task "$TASK_KEY" 'select(._tag == "direct" and .task.key == $task) | .chatId' <<<"$direct")" ||
  fail "the owner's talk about Zoya's task isn't their own chat: $direct"
[[ "$(talk zoya | jq -r .chatId)" == "$pair" ]] || fail "Zoya's talk about it is another chat than the owner's"
acted owner "[{\"do\":\"edit\",\"id\":\"$TASK_KEY\",\"with\":{\"with\":[\"$(id_of meera)\"]}}]" >/dev/null
discussed="$(keep discuss.json talk owner)"
CHAT_ID="$(jq -er --arg task "$TASK_KEY" 'select(._tag == "chat" and .created and .chat.kind == "team_group" and .chat.leadAgentId == null and .chat.task.key == $task) | .chat.chatId' <<<"$discussed")" ||
  fail "with Meera on it the task got no chat of its own: $discussed"

# 2.
send() { kv as "$1" rpc avalon.messages.send "{\"chatId\":\"$CHAT_ID\",\"body\":\"$2\",\"clientMessageId\":\"td-$3-$RUN\"}"; }
SEQ1="$(send owner "First note $RUN: please confirm the numbers" m1 | jq -er .seq)" || fail "the owner couldn't write in the task's chat"
row() { kv as zoya web snapshot --full | grep "Task: $TITLE, group"; }
listed() { contains "$(row)" "First note $RUN"; }
unread() { contains "$(row)" "1 unread"; }
kv as zoya web open home >/dev/null
eventually listed || fail "Zoya's chats don't list the task's chat"
eventually unread || fail "Zoya's list doesn't show the owner's note as unread"
expect_in "$(history zoya)" "First note $RUN" "Zoya can't read the owner's note"
kv as zoya rpc avalon.messages.markRead "{\"chatId\":\"$CHAT_ID\",\"seq\":$SEQ1}" >/dev/null
is_read() { listed && ! unread; }
eventually is_read || fail "the note stayed unread after Zoya read it"
send zoya "Second note $RUN: numbers confirmed" m2 >/dev/null

# 3.
doctor="$(kv doctor 2>&1 || true)"
SERVER_ORIGIN="$(sed -n 's/.*server \(http[^ ]*\).*/\1/p' <<<"$doctor")"
[[ -n "$SERVER_ORIGIN" ]] || fail "could not determine server origin from kv doctor: $doctor"
issued="$(kv as owner rpc avalon.tasksKeys.issue '{"reach":"everything","label":"Verify key"}')"
KEY_SECRET="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.secret) process.exit(1); console.log(d.secret);' "$issued")" \
  || fail "could not issue coding agent key: $issued"

mcp_out="$(keep mcp-send.json node -e '
  const origin = process.argv[1];
  const token = process.argv[2];
  const chat = process.argv[3];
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
        chat,
        text: `Coding agent update ${run}`,
        files: [{ name: `patch-${run}.txt`, mimeType: "text/plain", dataBase64: payloadB64 }],
        requestId: `mcp-send-${run}`,
      },
    }, init.sessionId, 3);
    if (sent.json.result?.structuredContent === undefined) throw new Error(`send_message failed: ${JSON.stringify(sent.json)}`);
    const read = await rpc("tools/call", {
      name: "read_chat",
      arguments: { chat },
    }, init.sessionId, 4);
    if (read.json.result?.structuredContent === undefined) throw new Error(`read_chat failed: ${JSON.stringify(read.json)}`);
    console.log(JSON.stringify({ sent: sent.json.result.structuredContent, read: read.json.result.structuredContent }));
  })().catch((err) => { console.error(err); process.exit(1); });
' "$SERVER_ORIGIN" "$KEY_SECRET" "$CHAT_ID" "$RUN")" || fail "coding agent MCP task send/read failed"
expect_in "$mcp_out" "Coding agent update $RUN" "coding agent update missing from read_chat"
expect_in "$mcp_out" "patch-$RUN.txt" "coding agent uploaded file missing"

# 4.
expect_in "$(history arjun)" "not_found" "Arjun reads the task's chat before he is on it"
acted owner "[{\"do\":\"edit\",\"id\":\"$TASK_KEY\",\"with\":{\"owner\":\"$(id_of arjun)\"}}]" >/dev/null
[[ "$(talk arjun | jq -r '.chat.chatId')" == "$CHAT_ID" ]] || fail "Arjun's talk about his new task is another chat"
arjun_hist="$(keep arjun-history.json history arjun)"
for said in "First note $RUN" "Second note $RUN" "Coding agent update $RUN" "patch-$RUN.txt"; do
  expect_in "$arjun_hist" "$said" "Arjun can't see what was said before the task was his"
done
expect_in "$(history zoya)" "not_found" "Zoya still reads the chat of a task that left her"
pass "$TASK_KEY: a pair's own chat, then its own; unread shown and cleared; a coding agent's words and file; closed to Arjun until it was his, then to Zoya"
