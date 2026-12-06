// @effect-diagnostics nodeBuiltinImport:off -- OCR and disk safeguards for disposable browser runs.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const normalize = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\.local\b/g, "")
    .replace(/[^a-z0-9]/g, "");

export async function hostAudit() {
  const names = [NodeOS.hostname()];
  if (HostProcess.Platform.defaultValue() === "darwin") {
    for (const kind of ["ComputerName", "LocalHostName", "HostName"]) {
      const result = await exec("/usr/sbin/scutil", ["--get", kind]).catch(() => undefined);
      if (result?.stdout.trim()) names.push(result.stdout.trim());
    }
  }
  const forbidden = new Set(names.map(normalize).filter((name) => name.length >= 4));
  if (!forbidden.size) throw new Error("No local host name available for the OCR check");
  await exec("tesseract", ["--version"]);
  return async (shot: Buffer, checkPixels?: (transcript: string) => void) => {
    const ocr = await new Promise<string>((resolve, reject) => {
      const child = NodeChildProcess.execFile(
        "tesseract",
        ["stdin", "stdout", "--psm", "11"],
        { timeout: 30_000, env: { ...process.env, OMP_THREAD_LIMIT: "1" } },
        (error, stdout) =>
          error ? reject(new Error("Screenshot OCR did not complete")) : resolve(stdout),
      );
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(shot);
    });
    if ([...forbidden].some((name) => normalize(ocr).includes(name)))
      throw new Error("OCR matched a local machine name; screenshot not retained");
    checkPixels?.(ocr);
    return ocr
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\bT3(?:\s+Code)?\b/i.test(line));
  };
}

export async function requireFreeDisk(minimumGiB: number) {
  const { bavail, bsize } = await NodeFSP.statfs("/", { bigint: true });
  const free = Number(bavail * bsize) / 2 ** 30;
  if (free < minimumGiB)
    throw new Error(
      `System disk has ${free.toFixed(1)} GiB free, below the ${minimumGiB} GiB safety floor`,
    );
  return free;
}
