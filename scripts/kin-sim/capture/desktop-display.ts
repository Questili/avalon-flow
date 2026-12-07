// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalConsole:off -- owns a private X server.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterBounded } from "../core/delay.ts";
import { withCleanup } from "./lifecycle.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
export const desktopSizes = [
  { width: 1440, height: 900 },
  { width: 420, height: 520 },
] as const;
const [large] = desktopSizes;

export async function desktopDisplayUnavailable(
  platform = HostProcess.Platform.defaultValue(),
  has = async (command: string) =>
    exec("which", [command]).then(
      () => true,
      () => false,
    ),
) {
  if (platform !== "linux") return "The hidden desktop runner requires Linux and Xvfb";
  for (const command of ["Xvfb", "xauth", "import", "xwininfo", "python3"]) {
    if (!(await has(command)))
      return `No private X display available: ${command} is missing (the runner never uses the active display)`;
  }
  return undefined;
}

export interface DesktopDisplay {
  readonly env: { readonly DISPLAY: string; readonly XAUTHORITY: string };
  readonly pid: number;
}

export async function withDesktopDisplay<A>(
  scratch: string,
  run: (display: DesktopDisplay) => Promise<A>,
) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(scratch, "xvfb-"));
  return withCleanup(
    async () => {
      const XAUTHORITY = NodePath.join(dir, "auth");
      const cookie = NodeCrypto.randomBytes(16).toString("hex");
      await NodeFSP.writeFile(XAUTHORITY, "", { mode: 0o600 });
      await exec("xauth", ["-f", XAUTHORITY, "add", ":0", ".", cookie]);
      const xvfb = NodeChildProcess.spawn(
        "Xvfb",
        [
          "-displayfd",
          "3",
          "-screen",
          "0",
          `${large.width + 80}x${large.height + 80}x24`,
          "-nolisten",
          "tcp",
          "-nolisten",
          "unix",
          "-auth",
          XAUTHORITY,
        ],
        { stdio: ["ignore", "ignore", "pipe", "pipe"] },
      );
      let diagnostic = "";
      xvfb.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        diagnostic += chunk;
      });
      const stop = () => {
        if (xvfb.exitCode === null && xvfb.signalCode === null) xvfb.kill();
      };
      process.once("exit", stop);
      const exited = new Promise<void>((resolve) => xvfb.once("close", () => resolve()));
      const ready = new Promise<string>((resolve, reject) => {
        const cancelTimer = afterBounded(8_000, () =>
          reject(new Error("Xvfb did not report a display")),
        );
        xvfb.once("error", reject);
        xvfb.once("close", (code) =>
          reject(new Error(`Xvfb exited before capture (${code}): ${diagnostic.trim()}`)),
        );
        const output = xvfb.stdio[3] as NodeJS.ReadableStream;
        output.once("data", (data: Buffer) => {
          const number = data.toString().trim();
          if (/^\d+$/.test(number)) resolve(`:${number}`);
          else reject(new Error("Xvfb returned an invalid display number"));
        });
        void exited.then(() => cancelTimer());
      });
      return withCleanup(
        async () => {
          const DISPLAY = await ready;
          if (xvfb.pid === undefined) throw new Error("No owned Xvfb PID");
          await exec("xauth", ["-f", XAUTHORITY, "add", DISPLAY, ".", cookie]);
          console.log(`Xvfb PID ${xvfb.pid} on private display ${DISPLAY}`);
          return run({ env: { DISPLAY, XAUTHORITY }, pid: xvfb.pid });
        },
        async () => {
          stop();
          await exited;
          process.off("exit", stop);
          if (xvfb.pid !== undefined) console.log(`Xvfb PID ${xvfb.pid} exited`);
        },
        "Desktop capture and Xvfb shutdown both failed",
      );
    },
    () => NodeFSP.rm(dir, { recursive: true, force: true }),
    "Desktop display and authority cleanup both failed",
  );
}

type Bounds = { x: number; y: number; width: number; height: number };

export type DesktopPicture = {
  readonly shot: Buffer;
  readonly dialogs: ReadonlyArray<{ left: number; top: number; width: number; height: number }>;
};

async function desktopFrame(display: DesktopDisplay, bounds: Bounds) {
  const env = { ...display.env, PATH: process.env.PATH, LC_ALL: "C" };
  const { stdout: tree } = await exec("xwininfo", ["-root", "-children"], { env, timeout: 3000 });
  const windows = tree.matchAll(/^\s+(0x[0-9a-f]+)\s/gm);
  let { x, y } = bounds;
  let right = x + bounds.width;
  let bottom = y + bounds.height;
  const dialogs: Bounds[] = [];
  for (const [, id] of windows) {
    const info = await exec("xwininfo", ["-id", id!], { env, timeout: 3000 }).catch(() => null);
    if (!info?.stdout.includes("Map State: IsViewable")) continue;
    const fields = [
      ...info.stdout.matchAll(/(?:Absolute upper-left [XY]|Width|Height):\s*(-?\d+)/g),
    ].map((match) => Number(match[1]));
    if (fields.length !== 4) throw new Error("Could not measure a visible native X window");
    const [left, top, width, height] = fields as [number, number, number, number];
    if (width <= 24 || height <= 24) continue;
    if (left === bounds.x && top === bounds.y && width === bounds.width && height === bounds.height)
      continue;
    dialogs.push({ x: left, y: top, width, height });
    x = Math.min(x, left);
    y = Math.min(y, top);
    right = Math.max(right, left + width);
    bottom = Math.max(bottom, top + height);
  }
  x = Math.max(0, x);
  y = Math.max(0, y);
  right = Math.min(right, large.width + 80);
  bottom = Math.min(bottom, large.height + 80);
  return {
    bounds: { x, y, width: right - x, height: bottom - y },
    dialogs: dialogs.flatMap((rect) => {
      const left = Math.max(rect.x, x);
      const top = Math.max(rect.y, y);
      const width = Math.min(rect.x + rect.width, right) - left;
      const height = Math.min(rect.y + rect.height, bottom) - top;
      return width > 0 && height > 0 ? [{ left: left - x, top: top - y, width, height }] : [];
    }),
  };
}

export async function captureDesktopWindow(
  display: DesktopDisplay,
  bounds: Bounds,
  includeDialogs = false,
): Promise<DesktopPicture> {
  // GTK can place its transient outside the window the simulator resized.
  const frame = includeDialogs ? await desktopFrame(display, bounds) : { bounds, dialogs: [] };
  const { x, y, width, height } = frame.bounds;
  const { stdout } = await exec(
    "import",
    ["-window", "root", "-crop", `${width}x${height}+${x}+${y}`, "+repage", "png:-"],
    {
      env: { ...display.env, PATH: process.env.PATH, MAGICK_THREAD_LIMIT: "1" },
      encoding: "buffer",
      maxBuffer: 12 * 1024 * 1024,
      timeout: 5000,
    },
  );
  return { shot: stdout, dialogs: frame.dialogs };
}

// XTest delivers gestures to the native Chromium and GTK widgets as well as the web contents.
const xInput = `
import ctypes as c
import sys

x = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x.XOpenDisplay.restype = c.c_void_p
opened = x.XOpenDisplay(None)
if not opened:
    raise RuntimeError("Could not open the owned X display")
display = c.c_void_p(opened)
if sys.argv[1] == "right-click":
    xtest.XTestFakeMotionEvent(display, 0, int(sys.argv[2]), int(sys.argv[3]), 0)
    xtest.XTestFakeButtonEvent(display, 3, 1, 0)
    xtest.XTestFakeButtonEvent(display, 3, 0, 0)
else:
    x.XKeysymToKeycode.argtypes = [c.c_void_p, c.c_ulong]
    key = x.XKeysymToKeycode(display, 0xff1b)
    xtest.XTestFakeKeyEvent(display, key, 1, 0)
    xtest.XTestFakeKeyEvent(display, key, 0, 0)
x.XSync(display, 0)
x.XCloseDisplay(display)
`;

export async function desktopInput(
  display: DesktopDisplay,
  action: "escape" | { readonly x: number; readonly y: number },
) {
  const args = action === "escape" ? [action] : ["right-click", String(action.x), String(action.y)];
  await exec("python3", ["-c", xInput, ...args], {
    env: { ...display.env, PATH: process.env.PATH },
    timeout: 5000,
  });
}
