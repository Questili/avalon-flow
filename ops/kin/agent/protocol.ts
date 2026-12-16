// must stay dependency-free: imported by the server and copied alone to /opt/kin-agent
export const FRAME_HEADER_BYTES = 4;
export const FRAME_MAX_BYTES = 1024 * 1024;
export const SAFE_ID_PATTERN = /^[a-z0-9-]{1,64}$/;
export const SAFE_ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const DEFAULT_RUNNER_SOCKET = "/run/kin-agent/runner.sock";
export const DEFAULT_AGENT_ROOT = "/var/lib/kin-agent";
/** In a thread's own folder: its Claude runs' sessions, kept across runs so a turn can resume one. */
export const KEPT_CLAUDE_PROJECTS = ".claude-projects";
/** A protocol bound against a malformed request (one file is written per argument), not a limit. */
export const MAX_ARGV_ENTRIES = 65_536;

/**
 * A launcher (the Claude SDK, for one) appends its own arguments after the wrapped command, so
 * everything after the wrapper's `--` belongs at the end of the agent's argv.
 */
export function splitTrailingArgs(args: ReadonlyArray<string>): {
  readonly own: ReadonlyArray<string>;
  readonly trailing: ReadonlyArray<string>;
} {
  const at = args.indexOf("--");
  return at === -1
    ? { own: args, trailing: [] }
    : { own: args.slice(0, at), trailing: args.slice(at + 1) };
}

export type InternetMode = "full" | "trusted" | "none";

export interface InternetPolicy {
  readonly mode: InternetMode;
  readonly trusted: ReadonlyArray<string>;
}

export type AgentProviderId = "claude" | "codex" | "none";

export interface SelftestRequestOptions {
  readonly forbiddenPort: number;
  readonly hostIp?: string | undefined;
  readonly hostCanaryPath?: string | undefined;
  readonly onlineCheckUrl?: string | undefined;
  readonly skipOnline?: boolean | undefined;
}

/** Sign-ins beyond the provider's own that a run asks for by name. */
export interface RunCredentials {
  readonly github?: boolean | undefined;
}

export interface RunRequest {
  readonly type: "request";
  readonly kind: "run" | "selftest";
  readonly thread: string;
  readonly run: string;
  readonly argv: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly internet: InternetPolicy;
  readonly provider: AgentProviderId;
  readonly credentials?: RunCredentials | undefined;
  readonly selftest?: SelftestRequestOptions | undefined;
}

export type ClientFrame =
  | RunRequest
  | { readonly type: "stdin"; readonly data: string }
  | { readonly type: "stdin_eof" }
  | { readonly type: "signal"; readonly signal: "SIGTERM" | "SIGINT" | "SIGKILL" };

export type RunnerFrame =
  | { readonly type: "started"; readonly pid: number }
  | { readonly type: "stdout"; readonly data: string }
  | { readonly type: "stderr"; readonly data: string }
  | {
      readonly type: "exit";
      readonly code: number | null;
      readonly signal: string | null;
      readonly oomKilled: boolean;
    }
  | { readonly type: "error"; readonly message: string };

export function encodeFrame(payload: ClientFrame | RunnerFrame): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  if (body.length > FRAME_MAX_BYTES) {
    throw new Error(`Frame exceeds ${FRAME_MAX_BYTES} bytes (${body.length})`);
  }
  const header = Buffer.allocUnsafe(FRAME_HEADER_BYTES);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class FrameReader {
  private buffered: Buffer = Buffer.alloc(0);

  push(chunk: Buffer, onFrame: (frame: unknown) => void): void {
    this.buffered = this.buffered.length === 0 ? chunk : Buffer.concat([this.buffered, chunk]);
    while (this.buffered.length >= FRAME_HEADER_BYTES) {
      const length = this.buffered.readUInt32BE(0);
      if (length === 0 || length > FRAME_MAX_BYTES) {
        throw new Error(`Invalid frame length: ${length}`);
      }
      const total = FRAME_HEADER_BYTES + length;
      if (this.buffered.length < total) return;
      const body = this.buffered.subarray(FRAME_HEADER_BYTES, total).toString("utf8");
      this.buffered = this.buffered.subarray(total);
      const parsed: unknown = JSON.parse(body);
      onFrame(parsed);
    }
  }
}
