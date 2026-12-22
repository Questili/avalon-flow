#!/usr/bin/env bash
# Start with an unnumbered entry, then make, revise and issue its PDF in three separate turns.
source "$(dirname "$0")/lib.sh"

TITLE="Studio review $RUN"
out="$(kv tool finance record_create "{\"records\":[{\"list\":\"invoices\",\"title\":\"$TITLE\",\"client\":\"C-1\",\"amount\":\"18000\"}]}" --say "Create a draft invoice for $TITLE for 18000")"
expect_in "$out" "record_create: ok" "Finance couldn't create the draft: $out"
INV="$(rows "select key from avalon_records where register_id = 'invoices' and title = '$TITLE' and confirmed = 1")"
[[ "$INV" =~ ^INV-[0-9]+$ ]] || fail "expected one kept draft, got '$INV'"
CHAT="$(rows "select owner_chat_id from avalon_leads where domain = 'finance'")"
[[ -n "$CHAT" ]] || fail "missing Finance chat"

# Re-read all the earlier cards after every turn. Matching a changed widget without a new
# message must fail even if the file version itself was saved correctly.
history() {
  kv as owner rpc avalon.chat.history "{\"chatId\":\"$CHAT\",\"beforeSeq\":999999999,\"limit\":50}"
}
DOC=
previous='[]'
turn() {
  local version="$1" tool="$2" args="$3" say="$4" result cards
  result="$(kv tool finance "$tool" "$args" --say "$say")"
  expect_in "$result" "$tool: ok" "turn $version: $result"
  if [[ -z "$DOC" ]]; then
    DOC="$(rows "select d.key from avalon_records i join avalon_doc_jobs j on j.entry_record_id = i.record_id
      join avalon_doc_versions v on v.worker_id = j.worker_id join avalon_records d on d.record_id = v.record_id
      where i.key = '$INV' and v.version = 1 and json_extract(v.file_json, '$.mimeType') = 'application/pdf'")"
    [[ "$DOC" =~ ^D-[0-9]+$ ]] || fail "no unique PDF for $INV: $result"
  fi
  cards="$(keep "turn-$version.json" history | jq -ce --arg key "$DOC" --arg say "$say" --argjson n "$version" --argjson old "$previous" '
    . as $page |
    [.messages[] | select(.body | endswith($say)) | .seq] as $asks |
    [.widgets[] | select(.type == "doc" and .state.key == $key) as $w |
      $page.messages[] | select(.messageId == $w.messageId) |
      {seq, messageId, id:$w.widgetId, version:$w.state.version, file:$w.state.file, summary:$w.state.change.summary}]
    | sort_by(.seq)
    | select(length == $n and (map(.id) | unique | length) == $n and .[:-1] == $old)
    | select(($asks | length) == 1 and .[-1].seq > $asks[0] and .[-1].version == $n)
    | select(.[-1].summary | test("\\S") and (test("recipe";"i") | not))
    | select(.[-1].file | .mimeType == "application/pdf" and .bytes > 0 and
        (.attachmentId | length) > 0 and (.sha256 | length) == 64 and
        .draft == ($n < 3) and (if $n < 3 then .number == null else (.number | length) > 0 end))')" ||
    fail "$INV turn $version did not post a fresh, clean PDF card or changed an older one"
  previous="$cards"
}

turn 1 avalon_document "{\"entry\":\"$INV\",\"recipe\":\"invoice\",\"title\":\"$TITLE\"}" "Draft the PDF for $INV"
turn 2 avalon_document "{\"entry\":\"$INV\",\"recipe\":\"invoice\",\"title\":\"$TITLE\",\"inputs\":{\"notes\":\"Please quote $RUN when paying.\"}}" "Revise $INV to add payment reference $RUN"
turn 3 avalon_issue "{\"entry\":\"$INV\"}" "Issue $INV now"
jq -e 'map(.file.sha256) | unique | length == 3' <<<"$previous" >/dev/null || fail "the PDFs did not change"

for n in 1 2 3; do
  kv as owner rpc avalon.docs.get "{\"key\":\"$DOC\",\"version\":$n}" |
    jq -e --argjson cards "$previous" --argjson n "$n" '
      .bodyKind == "file" and .version.version == $n and .version.file == $cards[$n-1].file' >/dev/null ||
    fail "$DOC version $n did not reopen the card's original file"
done
if refusal="$(kv as owner rpc avalon.docs.restore "{\"key\":\"$DOC\",\"version\":1,\"latest\":3}" 2>&1)"; then
  fail "restore rewound generated $DOC"
fi
expect_in "$refusal" "generated file" "restore didn't explain why: $refusal"
expect_row "select 1 from avalon_doc_versions v join avalon_records r on r.record_id = v.record_id where r.key = '$DOC' group by r.key having max(v.version) = 3" "restore changed $DOC"
pass "$INV: three turns, three distinct cards, immutable PDFs and no text restore"
