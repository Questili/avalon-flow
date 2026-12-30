import { capText } from "../text.ts";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../config.ts";
import { ProcessRunner } from "../../processRunner.ts";
import { forkParked, ServerActivation } from "../../serverActivation.ts";

/**
 * Typst, the one renderer recipes use for PDF: a single static binary with its own fonts,
 * Apache-2.0. Fetched after server activation or on demand from the release named here, checked
 * against the checksum pinned here, kept under the T3 home, and run by the server (`render.ts`).
 */

const TYPST_VERSION = "0.15.1";
const TYPST_RELEASES: Readonly<
  Record<string, { readonly target: string; readonly sha256: string }>
> = {
  "linux-x64": {
    target: "x86_64-unknown-linux-musl",
    sha256: "a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c",
  },
  "linux-arm64": {
    target: "aarch64-unknown-linux-musl",
    sha256: "5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee",
  },
  "darwin-arm64": {
    target: "aarch64-apple-darwin",
    sha256: "48f62ed034aa3a7978309579ac6ca00045e2ef0da73114e8af27cfd8e74dc05a",
  },
  "darwin-x64": {
    target: "x86_64-apple-darwin",
    sha256: "7f9fdd9584866245de9a79e0add8f9236fae6f40a8a45e2c4771ccc14db4e0fa",
  },
};
/**
 * Open-licence fonts recipes may name besides Typst's own (Libertinus Serif, New Computer Modern,
 * DejaVu Sans Mono): Poppins, a geometric sans, and Mukta, a humanist sans, each with Latin, the
 * rupee sign and Devanagari. SIL OFL 1.1, from google/fonts at this commit, checked by checksum.
 */
const FONTS_COMMIT = "35e77c3854970a550d9894a85aba21420813a019";
const FONT_FILES: ReadonlyArray<{ readonly path: string; readonly sha256: string }> = [
  {
    path: "ofl/poppins/Poppins-Regular.ttf",
    sha256: "7e65201e9b79159e2300267cc885e16c8dcef2424cdfa09a29bfb0980a94a7ba",
  },
  {
    path: "ofl/poppins/Poppins-Bold.ttf",
    sha256: "983676516167748b74de6f4771fb384c664fd913acb8b471122ecacf5da5ea6c",
  },
  {
    path: "ofl/mukta/Mukta-Regular.ttf",
    sha256: "2958e4af564507df2a856164df6f9978dacb03f999a4f34a0c269dc8a4de9688",
  },
  {
    path: "ofl/mukta/Mukta-Bold.ttf",
    sha256: "7d22891cd57507b04af95a67ffaf59b7073b3595a27d1cfbbcefb418de820a12",
  },
];
/** What a page says, and the company's country: Japan and China write one character differently. */
export type PageText = { readonly text: string; readonly country?: string | null | undefined };
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAN = /\p{Script=Han}/u;
const isJapanese = ({ text, country }: PageText) => country === "JP" || KANA.test(text);
/**
 * Scripts the fonts above would print as empty boxes. Each font, regular to bold in one file, is
 * fetched the first time a page holds its script. Same source and licence.
 */
const SCRIPT_FONTS: ReadonlyArray<{
  readonly path: string;
  readonly sha256: string;
  readonly writes: (page: PageText) => boolean;
}> = [
  {
    path: "ofl/notosansjp/NotoSansJP[wght].ttf",
    sha256: "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f",
    writes: (page) => isJapanese(page) && (KANA.test(page.text) || HAN.test(page.text)),
  },
  {
    path: "ofl/notosanssc/NotoSansSC[wght].ttf",
    sha256: "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
    writes: (page) => !isJapanese(page) && HAN.test(page.text),
  },
  {
    path: "ofl/notosanskr/NotoSansKR[wght].ttf",
    sha256: "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
    writes: ({ text }) => /\p{Script=Hangul}/u.test(text),
  },
  {
    path: "ofl/notosansarabic/NotoSansArabic[wdth,wght].ttf",
    sha256: "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
    writes: ({ text }) => /\p{Script=Arabic}/u.test(text),
  },
  {
    path: "ofl/notosansthai/NotoSansThai[wdth,wght].ttf",
    sha256: "5a1c559bb539583c8a1fd99d1c5b9491e5e14478c9cd2bd0970d5c3096cc9ef8",
    writes: ({ text }) => /\p{Script=Thai}/u.test(text),
  },
  {
    path: "ofl/notosansbengali/NotoSansBengali[wdth,wght].ttf",
    sha256: "dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a",
    writes: ({ text }) => /\p{Script=Bengali}/u.test(text),
  },
  {
    path: "ofl/notosansgujarati/NotoSansGujarati[wdth,wght].ttf",
    sha256: "9901d8552f1dd5d2c50dbd4caa6f6e174e74e8264f06594ab259ae6e7b1ac428",
    writes: ({ text }) => /\p{Script=Gujarati}/u.test(text),
  },
  {
    path: "ofl/notosansgurmukhi/NotoSansGurmukhi[wdth,wght].ttf",
    sha256: "1e6f728fa620e566f842d81e220265813faa12771214765d289c98e035adc5f2",
    writes: ({ text }) => /\p{Script=Gurmukhi}/u.test(text),
  },
  {
    path: "ofl/notosanskannada/NotoSansKannada[wdth,wght].ttf",
    sha256: "cca4f3b3a8cb12fb261f1b43baf5d2f7f59d90fe123d41f0065ed3a183997ec9",
    writes: ({ text }) => /\p{Script=Kannada}/u.test(text),
  },
  {
    path: "ofl/notosansmalayalam/NotoSansMalayalam[wdth,wght].ttf",
    sha256: "312e0e7c3cc15fa09eb42a8f749eeb246b593ed420e3c81aafe8d910c3a6fb56",
    writes: ({ text }) => /\p{Script=Malayalam}/u.test(text),
  },
  {
    path: "ofl/notosanstamil/NotoSansTamil[wdth,wght].ttf",
    sha256: "aa3a9b321f4b0bb2c40203ffbde9af89713227866e0e13f76e5b9eeea727cf88",
    writes: ({ text }) => /\p{Script=Tamil}/u.test(text),
  },
  {
    path: "ofl/notosanstelugu/NotoSansTelugu[wdth,wght].ttf",
    sha256: "e618af7bf999df192ed4f388eba2e563f2b5015034e9cbb317b5bd793bd7334d",
    writes: ({ text }) => /\p{Script=Telugu}/u.test(text),
  },
  // In one colour, as the rest of a page. Those typed as text (❤, ☎) are in the fonts there already,
  // but for the ones named here and every one past U+1F000.
  {
    path: "ofl/notoemoji/NotoEmoji[wght].ttf",
    sha256: "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551",
    writes: ({ text }) =>
      /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|(?=[\u{1F000}-\u{1FAFF}])\p{Extended_Pictographic}|[\u26B0\u26B1\u26C8\u26CF\u26D1\u26D3\u26E9\u26F0\u26F1\u26F4\u26F7-\u26F9\u2716\u303D\u3297\u3299]/u.test(
        text,
      ),
  },
];
const MAX_FONT_BYTES = 20 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
const MAX_MEMBERS = 200;

/**
 * Why a Typst archive's listing isn't one Avalon trusts: every member a plain file or folder inside
 * `root`, no absolute or climbing name, no link. `verbose` is `tar -tv` for the same members.
 */
export const tarProblem = (
  names: ReadonlyArray<string>,
  verbose: ReadonlyArray<string>,
  root: string,
): string | undefined => {
  if (names.length === 0 || names.length > MAX_MEMBERS || names.length !== verbose.length)
    return "a listing that doesn't add up";
  for (const [index, name] of names.entries()) {
    const line = verbose[index]!;
    if (
      name.startsWith("/") ||
      name.split("/").includes("..") ||
      (name !== root && name !== `${root}/` && !name.startsWith(`${root}/`))
    )
      return `a member named ${name}`;
    if (!/^[-d]/.test(line) || line.includes(" -> ") || line.includes(" link to "))
      return `a link at ${name}`;
  }
  return undefined;
};

const toolsRoot = (baseDir: string) => `${baseDir}/avalon-tools`;
/** The directories an agent's shell reads and finds on its PATH; one per pinned tool. */
export const toolDirectories = (baseDir: string) => [
  `${toolsRoot(baseDir)}/typst-${TYPST_VERSION}`,
];
/** Typst's release download gives up after this so a stalled fetch never hangs a turn. */
const TYPST_FETCH_TIMEOUT = "1 minute";
/** A font fetch gives up after this, and a failed one isn't tried again for the pause. */
const FONT_FETCH_TIMEOUT = "20 seconds";
const FONT_RETRY_PAUSE_MS = 10 * 60_000;
/** One for a whole script is up to 17 MB. */
const SCRIPT_FONT_FETCH_TIMEOUT = "10 minutes";
const fontsDirectory = (baseDir: string) =>
  `${toolsRoot(baseDir)}/fonts-${FONTS_COMMIT.slice(0, 12)}`;
/** The pinned fonts' file names, as a page loads them (`AVALON_VISUAL_FONTS`). */
export const PINNED_FONT_FILES = FONT_FILES.map((font) =>
  font.path.slice(font.path.lastIndexOf("/") + 1),
);
/** Where a pinned font's file is once fetched; `undefined` for a name that isn't one of them. */
export const pinnedFontPath = (baseDir: string, file: string) =>
  PINNED_FONT_FILES.includes(file) ? `${fontsDirectory(baseDir)}/${file}` : undefined;

export class AvalonToolchain extends Context.Service<
  AvalonToolchain,
  {
    /** The pinned Typst's path on this host, fetched first if need be, or why there is none. */
    readonly ensure: () => Effect.Effect<string, AvalonChatError>;
    /** The pinned Typst's path when this host already has it; never fetches. */
    readonly present: () => Effect.Effect<string | undefined>;
    /**
     * The folders of the fonts a page needs, fetched first if need be: Avalon's own, left out when they
     * can't be, and one for each other script it holds, without which it isn't made.
     */
    readonly fonts: (page?: PageText) => Effect.Effect<ReadonlyArray<string>, AvalonChatError>;
  }
>()("t3/avalon/gendocs/toolchain/AvalonToolchain") {}

const isChatError = Schema.is(AvalonChatError);
const unavailable = (message: string) => new AvalonChatError({ reason: "unavailable", message });

export const layer = Layer.effect(
  AvalonToolchain,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig;
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const runner = yield* ProcessRunner;
    const digest = yield* Digest.Digest;
    const typstLock = yield* Semaphore.make(1);
    const fontLock = yield* Semaphore.make(1);
    const [directory] = toolDirectories(baseDir);
    const binary = `${directory!}/typst`;

    const sha256 = (bytes: Uint8Array) =>
      digest.digest(Digest.sha256, bytes).pipe(Effect.map(Hex.encode));
    // The program is hashed again only when the file changed since it last matched.
    const verified = yield* Ref.make<string | undefined>(undefined);
    /** The stamp names the pinned archive and the program it held; the program must still be it. */
    const installed = Effect.fn("AvalonToolchain.installed")(
      function* (archive: string) {
        const [stamped = "", program = ""] = (yield* fs.readFileString(`${directory!}/.sha256`))
          .trim()
          .split("\n");
        if (stamped !== archive || program === "") return false;
        const info = yield* fs.stat(binary);
        const seen = [
          program,
          info.dev,
          Option.getOrUndefined(info.ino),
          info.size,
          Option.getOrUndefined(info.mtime)?.getTime(),
        ].join(":");
        if ((yield* Ref.get(verified)) === seen) return true;
        const same = (yield* sha256(yield* fs.readFile(binary))) === program;
        yield* Ref.set(verified, same ? seen : undefined);
        return same;
      },
      Effect.orElseSucceed(() => false),
    );

    const typst = Effect.fn("AvalonToolchain.typst")(function* () {
      const platform = yield* HostProcess.Platform;
      const release = TYPST_RELEASES[`${platform}-${yield* HostProcess.Architecture}`];
      if (release === undefined)
        return yield* unavailable(
          `Avalon Flow has no Typst build for ${platform} on this processor, so it can't make PDFs here.`,
        );
      if (yield* installed(release.sha256)) return binary;
      yield* Effect.logInfo("Avalon is fetching Typst for documents", { version: TYPST_VERSION });
      const url = `https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-${release.target}.tar.xz`;
      const bytes = yield* Effect.gen(function* () {
        const response = yield* http.get(url);
        // Counted as it arrives: a length header is the sender's word, not a limit.
        const chunks: Array<Uint8Array> = [];
        let received = 0;
        const tooLarge = unavailable("Typst's download was larger than expected.");
        yield* response.stream.pipe(
          Stream.runForEach((chunk) => {
            received += chunk.length;
            if (received > MAX_DOWNLOAD_BYTES) return Effect.fail(tooLarge);
            chunks.push(chunk);
            return Effect.void;
          }),
        );
        const combined = new Uint8Array(received);
        let at = 0;
        for (const chunk of chunks) {
          combined.set(chunk, at);
          at += chunk.length;
        }
        return combined;
      }).pipe(Effect.timeout(TYPST_FETCH_TIMEOUT));
      const sum = yield* sha256(bytes);
      if (sum !== release.sha256)
        return yield* unavailable(
          "Typst's download didn't match its pinned checksum, so Avalon Flow didn't use it.",
        );
      yield* fs.makeDirectory(toolsRoot(baseDir), { recursive: true });
      const scratch = yield* fs.makeTempDirectory({
        directory: toolsRoot(baseDir),
        prefix: ".typst-",
      });
      yield* Effect.gen(function* () {
        const archive = path.join(scratch, "typst.tar.xz");
        yield* fs.writeFile(archive, bytes);
        const root = `typst-${release.target}`;
        const list = (flags: string) =>
          runner
            .run({ command: "tar", args: [flags, archive], timeout: "2 minutes" })
            .pipe(
              Effect.map((out) => (out.code === 0 ? out.stdout.split("\n").filter(Boolean) : [])),
            );
        const problem = tarProblem(yield* list("-tJf"), yield* list("-tvJf"), root);
        if (problem !== undefined)
          return yield* unavailable(
            `Typst's archive holds ${problem}, so Avalon Flow didn't use it.`,
          );
        const unpacked = yield* runner.run({
          command: "tar",
          args: ["-xJf", archive, "-C", scratch, "--no-same-owner", "--no-same-permissions"],
          timeout: "2 minutes",
        });
        if (unpacked.code !== 0)
          return yield* unavailable(
            `Avalon Flow couldn't unpack Typst: ${capText(unpacked.stderr.trim(), 200) || "tar failed"}. The host needs tar with xz.`,
          );
        // What tar made, looked at before anything in it runs: no links, and within the cap.
        let size = 0;
        for (const entry of yield* fs.readDirectory(path.join(scratch, root), {
          recursive: true,
        })) {
          const at = path.join(scratch, root, entry);
          if (
            yield* fs.readLink(at).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            )
          )
            return yield* unavailable(
              "Typst's archive unpacked a link, so Avalon Flow didn't use it.",
            );
          size += Number((yield* fs.stat(at)).size);
          if (size > MAX_UNPACKED_BYTES)
            return yield* unavailable(
              "Typst unpacked larger than expected, so Avalon Flow didn't use it.",
            );
        }
        const unpackedBinary = path.join(scratch, `typst-${release.target}`, "typst");
        const info = yield* fs.stat(unpackedBinary);
        if (info.type !== "File") return yield* unavailable("Typst's archive held no program.");
        yield* fs.chmod(unpackedBinary, 0o755);
        const version = yield* runner.run({
          command: unpackedBinary,
          args: ["--version"],
          timeout: "30 seconds",
        });
        if (!version.stdout.includes(TYPST_VERSION))
          return yield* unavailable("The Typst Avalon Flow fetched doesn't run on this host.");
        yield* fs.remove(directory!, { recursive: true, force: true });
        yield* fs.rename(path.dirname(unpackedBinary), directory!);
        yield* fs.writeFileString(
          `${directory!}/.sha256`,
          `${release.sha256}\n${yield* sha256(yield* fs.readFile(binary))}\n`,
        );
      }).pipe(
        Effect.ensuring(fs.remove(scratch, { recursive: true, force: true }).pipe(Effect.ignore)),
      );
      return binary;
    });

    const installTypst = typst().pipe(typstLock.withPermits(1));
    const ensure: AvalonToolchain["Service"]["ensure"] = Effect.fn("AvalonToolchain.ensure")(
      () => installTypst,
      Effect.catchIf(
        (cause) => !isChatError(cause),
        (cause) =>
          Effect.logWarning("Avalon couldn't fetch a document tool", { cause }).pipe(
            Effect.andThen(
              Effect.fail(
                unavailable(
                  "Avalon Flow couldn't fetch Typst, which it renders documents with. Try again in a minute.",
                ),
              ),
            ),
          ),
      ),
    );
    const fontsDir = fontsDirectory(baseDir);
    const failedAt = yield* Ref.make<number | undefined>(undefined);
    /** A pinned font in `folder`, fetched once and checked. */
    const fetchFont = Effect.fn("AvalonToolchain.fetchFont")(function* (
      font: { readonly path: string; readonly sha256: string },
      folder: string,
    ) {
      const target = path.join(folder, path.basename(font.path));
      const have = yield* fs.readFile(target).pipe(
        Effect.flatMap(sha256),
        Effect.orElseSucceed(() => ""),
      );
      if (have === font.sha256) return;
      const response = yield* http.get(
        `https://cdn.jsdelivr.net/gh/google/fonts@${FONTS_COMMIT}/${font.path.split("/").map(encodeURIComponent).join("/")}`,
      );
      const chunks: Array<Uint8Array> = [];
      let received = 0;
      yield* response.stream.pipe(
        Stream.runForEach((chunk) => {
          received += chunk.length;
          if (received > MAX_FONT_BYTES) return Effect.fail(unavailable("font too large"));
          chunks.push(chunk);
          return Effect.void;
        }),
      );
      const bytes = new Uint8Array(received);
      let at = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.length;
      }
      if ((yield* sha256(bytes)) !== font.sha256)
        return yield* unavailable(`${font.path} didn't match its pinned checksum`);
      yield* fs.makeDirectory(folder, { recursive: true });
      const scratch = `${target}.tmp`;
      yield* fs.writeFile(scratch, bytes).pipe(
        Effect.andThen(fs.rename(scratch, target)),
        Effect.onError(() => fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
      );
    });
    const recentFontFailure = Effect.gen(function* () {
      const last = yield* Ref.get(failedAt);
      return last !== undefined && (yield* Clock.currentTimeMillis) - last < FONT_RETRY_PAUSE_MS;
    });
    const isTimeoutCause = (cause: Cause.Cause<unknown>) =>
      cause.reasons.some(
        (reason) =>
          Cause.isFailReason(reason) &&
          typeof reason.error === "object" &&
          reason.error !== null &&
          "_tag" in reason.error &&
          reason.error._tag === "TimeoutError",
      );
    /** Avalon's own fonts; one that won't fetch leaves Typst's own. */
    const fetchFonts = Effect.fn("AvalonToolchain.fetchFonts")(
      function* () {
        for (const font of FONT_FILES) yield* fetchFont(font, fontsDir);
        return fontsDir;
      },
      Effect.timeout(FONT_FETCH_TIMEOUT),
      fontLock.withPermits(1),
    );
    const scriptLock = yield* Semaphore.make(1);
    /** By itself, so a page waiting for a large font keeps no other from being made. */
    const scriptFont = (font: (typeof SCRIPT_FONTS)[number]) => {
      const folder = `${fontsDir}/${path.basename(font.path).replace(/[[.].*$/, "")}`;
      return fetchFont(font, folder).pipe(
        Effect.timeout(SCRIPT_FONT_FETCH_TIMEOUT),
        Effect.as(folder),
        scriptLock.withPermits(1),
        Effect.catch((cause) =>
          Effect.logWarning("Avalon couldn't fetch a script's font", {
            font: font.path,
            cause,
          }).pipe(
            Effect.andThen(
              Effect.fail(
                unavailable(
                  "Avalon Flow couldn't fetch the font this page's writing needs. Try again in a minute.",
                ),
              ),
            ),
          ),
        ),
      );
    };
    const ownFonts = Effect.fn("AvalonToolchain.ownFonts")(function* () {
      if (yield* recentFontFailure) return undefined;
      return yield* fontLock.withPermits(1)(
        Effect.gen(function* () {
          if (yield* recentFontFailure) return undefined;
          for (const font of FONT_FILES) yield* fetchFont(font, fontsDir);
          return fontsDir;
        }).pipe(
          Effect.timeout(FONT_FETCH_TIMEOUT),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't fetch its fonts; recipes get Typst's own", {
              cause,
            }).pipe(
              Effect.andThen(Clock.currentTimeMillis),
              Effect.flatMap((now) => Ref.set(failedAt, now)),
              Effect.as(undefined),
            ),
          ),
        ),
      );
    });
    const fonts: AvalonToolchain["Service"]["fonts"] = Effect.fn("AvalonToolchain.fonts")(
      function* (page) {
        const own = yield* ownFonts();
        const scripts = page === undefined ? [] : SCRIPT_FONTS.filter((font) => font.writes(page));
        return [
          ...(own === undefined ? [] : [own]),
          ...(yield* Effect.forEach(scripts, scriptFont)),
        ];
      },
    );
    const present: AvalonToolchain["Service"]["present"] = Effect.fn("AvalonToolchain.present")(
      function* () {
        const release =
          TYPST_RELEASES[`${yield* HostProcess.Platform}-${yield* HostProcess.Architecture}`];
        return release !== undefined && (yield* installed(release.sha256)) ? binary : undefined;
      },
      typstLock.withPermits(1),
    );
    if ((yield* ServerActivation) !== undefined) {
      yield* installTypst.pipe(
        Effect.andThen(
          fetchFonts().pipe(
            Effect.tapCause((cause) =>
              isTimeoutCause(cause)
                ? Clock.currentTimeMillis.pipe(Effect.flatMap((now) => Ref.set(failedAt, now)))
                : Effect.void,
            ),
          ),
        ),
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning(
              "Avalon couldn't warm the document toolchain. The next use tries again.",
              {
                cause,
              },
            ),
        ),
        forkParked,
      );
    }
    return AvalonToolchain.of({ ensure, present, fonts });
  }),
);
