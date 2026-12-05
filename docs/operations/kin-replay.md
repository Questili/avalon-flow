# Developer replay on a sealed copy

Replay is a developer tool for the owner of a detached Avalon Flow SQLite backup. It does not fetch a
backup, connect to a live host, or rewind to an earlier point. A copy still contains private chats and
work history. Keep the source and replay directory out of repositories, shared folders, and model
sessions. Recorded messages and tool history can contain private text, including text people pasted
from elsewhere; sealing isn't anonymization.

From the checkout, with the workspace installed and its Node 26 runtime on PATH:

```sh
kv() { node scripts/kin-verify.ts "$@"; }
kv replay import <snapshot>
kv replay up
kv replay doctor
kv replay people
kv replay as owner
kv replay as <person-id>
kv replay moments
kv replay open <moment-number>
kv replay down
```

Use `--dir <new-directory>` to keep more than one backup; pass the same directory to each command.
The default is `~/.local/share/kin-rehearsal/replay/default`. The original is opened read-only; the
strip happens in memory before publishing the sealed baseline, so import needs RAM for multiple
copies of the database. “Data from” is the snapshot file's modification time. Preserve that time
when copying a backup to the Mac. If you import a newer schema, use a checkout that knows its
columns rather than bypassing the review.

Open the one-time link in a separate browser profile for each person. A moment prints a sign-in
link and, separately, the chat address; some records no longer identify a visible chat or person.
Permissions use the person's current access in that snapshot. `down` removes only this run; `up`
starts again from the sealed baseline.

Use the launcher, not a hand-started development server. It requires the macOS network sandbox;
there is no unrestricted fallback. Both server and browser bind to loopback, and the local web
client receives a policy that blocks third-party subresources. No setup files, attachments, or
memory repository are transferred. SQLite credentials and pending external work are stripped or
neutralized; normal sign-in creates local-only sessions. A background turn is never required to
sign in or inspect a chat.
