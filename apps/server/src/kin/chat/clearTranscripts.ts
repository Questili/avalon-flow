import type { KinOrgId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Provider transcripts of the agents' conversations, found by every provider session their T3
 * threads used (a rotated one too) and by the path Kin recorded. Only a regular file, not a link,
 * whose real path is inside a provider's own transcript folder is taken; everything else is listed
 * as skipped with why.
 */

export type TranscriptRoots = {
  /** Claude's `projects` folders: `CLAUDE_CONFIG_DIR` or `~/.claude`, and those Kin recorded. */
  readonly claude: ReadonlyArray<string>;
  /** Codex's `sessions` folder: `CODEX_HOME` or `~/.codex`. */
  readonly codex: ReadonlyArray<string>;
};

export type TranscriptFile = {
  readonly path: string;
  readonly root: string;
  readonly bytes: number;
};
export type TranscriptPlan = {
  readonly files: ReadonlyArray<TranscriptFile>;
  readonly skipped: ReadonlyArray<{ readonly what: string; readonly why: string }>;
};

/** The roots on this host, from the environment the agents ran with. */
export const transcriptRoots = (
  path: Path.Path,
  env: { readonly home: string; readonly claudeConfigDir?: string; readonly codexHome?: string },
): TranscriptRoots => {
  const claude = env.claudeConfigDir?.trim();
  const codex = env.codexHome?.trim();
  return {
    claude: [path.join(claude ? path.resolve(claude) : path.join(env.home, ".claude"), "projects")],
    codex: [path.join(codex ? path.resolve(codex) : path.join(env.home, ".codex"), "sessions")],
  };
};

const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/;

export const findTranscripts = Effect.fn("KinClearTranscripts.find")(function* (
  orgId: KinOrgId,
  threadIds: ReadonlyArray<ThreadId>,
  given: TranscriptRoots,
) {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const skipped: Array<{ what: string; why: string }> = [];
  const seen = yield* sql<{ file: string | null; session: string }>`SELECT DISTINCT
      transcript_path AS file, native_session_id AS session
    FROM kin_session_seen WHERE org_id = ${orgId}`;
  const hasProviderThreads =
    (yield* sql`SELECT 1 FROM sqlite_schema WHERE type = 'table'
      AND name = 'orchestration_v2_projection_provider_threads'`).length > 0;
  // T3's own provider-thread id is its key, not the provider's: the session is the native ref.
  const native =
    threadIds.length === 0 || !hasProviderThreads
      ? []
      : yield* sql<{ id: string; driver: string }>`SELECT DISTINCT
            json_extract(payload_json, '$.nativeThreadRef.nativeId') AS id,
            COALESCE(json_extract(payload_json, '$.nativeThreadRef.driver'), provider) AS driver
          FROM orchestration_v2_projection_provider_threads
          WHERE thread_id IN ${sql.in(threadIds)}
            AND json_extract(payload_json, '$.nativeThreadRef.nativeId') IS NOT NULL
          ORDER BY 1`;
  // A session Kin saw but T3 no longer lists (a rotated one) may be either provider's.
  const sessions = [
    ...native,
    ...seen.flatMap((row) =>
      native.some((one) => one.id === row.session)
        ? []
        : [
            { id: row.session, driver: "claudeAgent" },
            { id: row.session, driver: "codex" },
          ],
    ),
  ];
  // Kin records where Claude wrote a session: its `projects` folder is a root too.
  const recorded = seen.flatMap((row) =>
    row.file !== null && path.isAbsolute(row.file) ? [path.dirname(path.dirname(row.file))] : [],
  );
  const claudeRoots = [...new Set([...given.claude, ...recorded])];

  const realOf = (file: string) => fs.realPath(file).pipe(Effect.option);
  /** The file itself, if it is a regular file (not a link) inside one of `roots`. */
  const inside = Effect.fn("KinClearTranscripts.inside")(function* (
    file: string,
    roots: ReadonlyArray<string>,
  ) {
    const real = yield* realOf(file);
    const parent = yield* realOf(path.dirname(file));
    if (Option.isNone(real) || Option.isNone(parent))
      return { file: undefined, why: "not on this computer" };
    if (real.value !== path.join(parent.value, path.basename(file)))
      return { file: undefined, why: "a link, not a file" };
    for (const root of roots) {
      const realRoot = yield* realOf(root);
      if (Option.isNone(realRoot) || !real.value.startsWith(`${realRoot.value}${path.sep}`))
        continue;
      const info = yield* fs.stat(real.value).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File")
        return { file: undefined, why: "not a regular file" };
      const file: TranscriptFile = {
        path: real.value,
        root: realRoot.value,
        bytes: Number(info.value.size),
      };
      return { file, why: "" };
    }
    return { file: undefined, why: "outside the providers' transcript folders" };
  });
  const listing = (directory: string) =>
    fs.readDirectory(directory).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

  const files = new Map<string, TranscriptFile>();
  const take = Effect.fn("KinClearTranscripts.take")(function* (
    file: string,
    roots: ReadonlyArray<string>,
  ) {
    const found = yield* inside(file, roots);
    if (found.file !== undefined) files.set(found.file.path, found.file);
    else skipped.push({ what: file, why: found.why });
  });

  for (const row of seen) {
    if (row.file === null) continue;
    if (!path.isAbsolute(row.file) || path.basename(row.file) !== `${row.session}.jsonl`) {
      skipped.push({ what: row.file, why: "not named for its session" });
      continue;
    }
    if (yield* fs.exists(row.file)) yield* take(row.file, claudeRoots);
  }
  for (const session of sessions) {
    if (!SESSION.test(session.id)) {
      skipped.push({ what: `${session.driver} session ${session.id}`, why: "not a session id" });
      continue;
    }
    if (session.driver === "claudeAgent" || session.driver === "claude") {
      for (const root of claudeRoots)
        for (const project of yield* listing(root)) {
          const file = path.join(root, project, `${session.id}.jsonl`);
          if (yield* fs.exists(file)) yield* take(file, claudeRoots);
        }
    } else if (session.driver === "codex") {
      for (const root of given.codex)
        for (const year of yield* listing(root))
          for (const month of yield* listing(path.join(root, year)))
            for (const day of yield* listing(path.join(root, year, month)))
              for (const name of yield* listing(path.join(root, year, month, day)))
                if (name.endsWith(`-${session.id}.jsonl`))
                  yield* take(path.join(root, year, month, day, name), given.codex);
    } else {
      skipped.push({
        what: `${session.driver} session ${session.id}`,
        why: "this provider's transcript folder isn't known here",
      });
    }
  }
  return {
    files: [...files.values()].toSorted((a, b) => a.path.localeCompare(b.path)),
    skipped,
  } satisfies TranscriptPlan;
});
