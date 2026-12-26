#!/usr/bin/env bash
# The owner opens Zoya's page in Settings, sees how much she still looks after and hands all of it to
# Arjun in one step: each task becomes his, Undo gives them back, and given for good his phone hears of it
# once. One of hers is private: Arjun's own count leaves it out, and what he hands over
# doesn't touch it.
source "$(dirname "$0")/lib.sh"
ZOYA="$(id_of zoya)"
ARJUN="$(id_of arjun)"
held_by() { kv as "$1" rpc avalon.engine.many.held "{\"person\":\"$2\"}" | jq -er .count; }
arjun_sees="$(held_by arjun "$ZOYA")"
secret="$(added owner tasks "{\"what\":\"Proof $RUN: a private one\",\"owner\":\"$ZOYA\",\"private\":\"yes\"}")"
hers="$(held_by owner "$ZOYA")"
[[ "$arjun_sees" -ge 1 && "$hers" -gt "$arjun_sees" ]] || fail "Zoya looks after $hers records and Arjun sees $arjun_sees, which proves nothing"
his="$(held_by owner "$ARJUN")"
TOKEN="$(printf '%s' "arjun-hand-$RUN" | shasum -a 256 | cut -c1-64)"
kv as arjun rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null

# What Arjun may see of hers, and may hand over, leaves the private one out.
[[ "$(held_by arjun "$ZOYA")" == "$arjun_sees" ]] || fail "Arjun's count of Zoya's work gives the private task away"
check="$(kv as arjun rpc avalon.engine.many.check "{\"pick\":{\"_tag\":\"person\",\"person\":\"$ZOYA\"},\"change\":{\"_tag\":\"give\",\"to\":\"$ARJUN\"}}")"
[[ "$(jq -r .count <<<"$check")" == "$arjun_sees" ]] || fail "Arjun's hand-over would touch the private task: $check"
by_id() { kv as arjun rpc avalon.engine.many.check "{\"pick\":{\"_tag\":\"some\",\"ids\":[\"$1\"]},\"change\":{\"_tag\":\"set\",\"with\":{\"owner\":\"$ARJUN\"}}}" 2>&1 || true; }
taken="$(by_id "$secret")"
expect_in "$taken" '"changes":0' "Arjun could take the private task by its id"
[[ "${taken//$secret/}" == "$(by_id tasks:99999 | sed 's/tasks:99999//')" ]] || fail "asked by id, the private task answers unlike one that isn't there: $taken"

kv as owner web open "/avalon?settings=team" >/dev/null
kv as owner web click --name "Zoya Sheikh" >/dev/null || fail "Settings has no Zoya Sheikh to open"
kv as owner web click --name "Sign-in and devices" >/dev/null || fail "Zoya's page has no Sign-in and devices"
kv as owner web wait "still looks after $hers records" >/dev/null || fail "Zoya's page doesn't say she looks after $hers records"
kv as owner web click --name "Hand over" >/dev/null || fail "Zoya's page offers no Hand over"
kv as owner web type --name "Who takes them?" "Arjun" >/dev/null
kv as owner web click --name "Arjun Rao" --role option >/dev/null || fail "the dialog doesn't offer Arjun"
kv as owner web wait "$hers tasks will go to Arjun Rao." >/dev/null || fail "the dialog doesn't say what will go to him"
kv as owner web click --name "Hand over $hers" >/dev/null
moved() { [[ "$(held_by owner "$ZOYA")" == 0 && "$(held_by owner "$ARJUN")" == "$((his + hers))" ]]; }
eventually moved || fail "after it Zoya still looks after $(held_by owner "$ZOYA") and Arjun $(held_by owner "$ARJUN")"
kv as owner web click --name "Undo" >/dev/null || fail "nothing offers to undo it"
back() { [[ "$(held_by owner "$ZOYA")" == "$hers" && "$(held_by owner "$ARJUN")" == "$his" ]]; }
eventually back || fail "undone, Zoya looks after $(held_by owner "$ZOYA"), not $hers"
cant_open arjun tasks "$secret"

# Given again, they are back with him, and his phone hears of all of them at once: a tap opens what is new on his Home.
# A few are named one by one ("4 notifications"), more are one line ("gave you 6 tasks").
flush_news
told() { kv push sent --json | jq -c --arg t "$TOKEN" '[.[] | select(.device as $d | $t | startswith($d)) | select((.title // "") + (.body // "") | contains("Rhea Kapoor gave"))]'; }
before="$(told | jq length)"
give="{\"pick\":{\"_tag\":\"person\",\"person\":\"$ZOYA\"},\"change\":{\"_tag\":\"give\",\"to\":\"$ARJUN\"}}"
mark="$(kv as owner rpc avalon.engine.many.check "$give" | jq -er .fingerprint)"
give="$(jq -c --arg id "$SCRIPT-$RUN" --arg mark "$mark" '. + {requestId:$id,fingerprint:$mark}' <<<"$give")"
batch="$(kv as owner rpc avalon.engine.many.apply "$give" | jq -er .batch)" || fail "the owner couldn't hand it over again"
record arjun tasks "$secret" >/dev/null || fail "now his, Arjun can't open the private task"
flush_news
heard() { [[ "$(told | jq length)" -gt "$before" ]]; }
eventually heard || fail "Arjun's phone never heard he was given $hers tasks"
sleep 3
[[ "$(told | jq length)" == "$((before + 1))" ]] || fail "Arjun's phone heard of it more than once: $(told)"
expect_in "$(told | jq -r '.[-1].title')" "$hers " "the notice doesn't say how many"
lands="$(keep push-tap.json kv push tap last --to arjun | jq -r '.opens[0]')"
[[ "$lands" == */bell ]] || fail "a tap on it opens $lands, not what is new on his Home"
kv as owner rpc avalon.engine.many.undo "{\"batch\":\"$batch\"}" >/dev/null
eventually back || fail "Zoya didn't get her work back"
pass "the owner gave Arjun all $hers of Zoya's records from her page and undid it; given again, his phone heard once and a tap opens his Home; Arjun's count and hand-over leave her private task out"
