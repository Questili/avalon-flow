// oxlint-disable effecttsgo/node-builtin-import -- attaches leak evidence to the screenshot's existing kit.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { measure } from "../kit/web/measure.ts";
import { checkBrandLeaks } from "./leaks.ts";

export async function measureBrandedWeb(
  page: Page,
  dir: string,
  shot: Buffer,
  options: { readonly transcript?: string; readonly focusLimit?: number } = {},
) {
  const brandLeaks = await checkBrandLeaks(page, shot, options.transcript);
  const kit = await measure(page, dir, {
    shot,
    ...(options.focusLimit === undefined ? {} : { focusLimit: options.focusLimit }),
  });
  const path = NodePath.join(dir, "kit.json");
  const numbers = JSON.parse(await NodeFSP.readFile(path, "utf8")) as Record<string, unknown>;
  await NodeFSP.writeFile(path, JSON.stringify({ ...numbers, brandLeaks }, null, 2) + "\n");
  return { kit, brandLeakCount: brandLeaks.findings.length, brandLeaks };
}
