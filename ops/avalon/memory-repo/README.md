# Memory repo templates (retired)

Older hosts kept memory in a private Git repository, and these files guarded its default branch. Memory now lives in the server's database ([Memory storage and upgrades](../host/README.md#memory-storage-and-upgrades)). Don't install these on a new host.

They stay because the memory tests still read them: `apps/server/src/avalon/memory/lint.test.ts` checks the lint against `CODEOWNERS.template` and the secret rules in `gitleaks.toml`.
