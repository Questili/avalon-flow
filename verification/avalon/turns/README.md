# One agent answering several people at once (`node scripts/avalon-model.ts turns`)

**Rules.** Two turns never run together in one chat. A turn holds only what was said in its own chat. Up to a fixed number of people (`AvalonTurnOverlap`) are answered at once, and one piece of background work runs besides, in a place of its own, so nobody waits behind it from another chat. Background work never starts where someone is waiting, and steps aside once for someone who writes in its chat while it has shown nothing and done nothing another run would repeat. A restart gives back what the running turns held, except a turn that already acted: that one ends, and its chat hears it stopped partway.

**Harm guarded.** A teammate's 60-second question holding up everyone else; a check-in holding a person's place; two answers at once in one chat; a check-in put off for ever by a talkative chat, or posted twice; a booking made twice because its turn was cut off.

**Bound.** Three people (one writes twice), background work in one of their chats and in a chat of its own, places for two people, one restart; the background work in that person's chat changes something outside.

**Left out.** The budget's say, which only delays a start while another turn runs; several agents (their turns share nothing here); priorities among people, which order starts but refuse none; how a reply is posted (`reply`).

**Covers**: `apps/server/src/avalon/lead/AvalonEventQueue.ts` `turnRoomSql`, `claim`, `steer`, `giveWay`, `actedAlready`, `finish` and `requeueUnfinished`; `apps/server/src/avalon/lead/WakeupRunner.ts` `recoverOrg`; the unique index of `apps/server/src/avalon/persistence/migrations/K271_RunningChatKey.ts`, which keeps the first rule in the database; and `apps/server/src/avalon/persistence/migrations/K326_TurnsPerChat.ts`, which drops the older index that let an agent run only one turn at all.
