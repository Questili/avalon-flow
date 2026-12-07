// @effect-diagnostics globalTimers:off -- browser waits are bounded by Playwright.
import * as Schema from "effect/Schema";
import type { Locator, Page } from "playwright-core";
import type { Settle, SimHandle, Step, WebAction, WebAnchor, WebProof } from "../types.ts";

export const webTimeout = 25_000;
type Root = Locator | Page;
type Role = Parameters<Page["getByRole"]>[0];

function named(root: Root, text: string, exact = true) {
  return root
    .getByText(text, { exact })
    .or(root.getByLabel(text, { exact }))
    .or(root.getByRole("alert").filter({ hasText: text }))
    .or(root.getByRole("status", { name: text, exact }));
}

export function targetOf(root: Root, target: string, action: Step["do"] = "wait"): Locator {
  if (target.includes(" › ")) {
    const [region, name] = target.split(" › ", 2);
    const options = { name: region!, exact: true };
    return targetOf(
      root
        .getByRole("region", options)
        .or(root.getByRole("dialog", options))
        .or(root.getByRole("alertdialog", options)),
      name!,
      action,
    );
  }
  if (target.startsWith("css:") || target.startsWith("css=")) return root.locator(target.slice(4));
  if (target.startsWith("label=")) return root.getByLabel(target.slice(6), { exact: true });
  if (target.startsWith("text:")) return root.getByText(target.slice(5), { exact: true });
  if (target.startsWith("prefix:"))
    return root.getByText(new RegExp(`^${RegExp.escape(target.slice(7))}`));
  if (target.startsWith("contains:")) return root.getByText(target.slice(9));
  const role = /^(?:role:([^:]+)(?::(.*))?|(button|option|link):(.*))$/.exec(target);
  if (role) {
    const name = role[2] ?? role[4];
    return root.getByRole((role[1] ?? role[3]) as Role, {
      ...(name === undefined ? {} : { name }),
      exact: role[3] !== "link",
    });
  }
  if (target.startsWith("busy:"))
    return root
      .getByRole("button", { name: target.slice(5), exact: true })
      .and(root.locator('[aria-busy="true"]'));
  if (action === "type") {
    const options = { name: target, exact: true };
    return root
      .getByLabel(target, { exact: true })
      .or(root.getByPlaceholder(target, { exact: true }))
      .or(root.getByRole("textbox", options))
      .or(root.getByRole("combobox", options))
      .or(root.getByRole("searchbox", options))
      .or(root.getByRole("spinbutton", options));
  }
  if (action === "tap") {
    const roles = [
      "button",
      "link",
      "tab",
      "option",
      "menuitem",
      "menuitemradio",
      "checkbox",
      "switch",
      "radio",
      "combobox",
    ] as const;
    const name = new RegExp(`^${RegExp.escape(target)}(?:$|\\s|:|,)`);
    return roles.reduce(
      (loc, role) => loc.or(root.getByRole(role, { name })),
      root.locator('button, [role="menuitem"], [role="option"], summary').filter({ hasText: name }),
    );
  }
  return named(root, target);
}

export async function inViewport(locator: Locator) {
  return locator.evaluate(
    (element) =>
      new Promise<boolean>((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect();
          const rect = entry?.intersectionRect;
          if (!entry?.isIntersecting || !rect || rect.width <= 0 || rect.height <= 0) {
            resolve(false);
            return;
          }
          for (let current: Element | null = element; current; current = current.parentElement) {
            if (Number(getComputedStyle(current).opacity) === 0) {
              resolve(false);
              return;
            }
          }
          resolve(
            [0.25, 0.5, 0.75].some((fraction) => {
              const top = element.ownerDocument.elementFromPoint(
                rect.left + rect.width * fraction,
                rect.top + rect.height / 2,
              );
              return top !== null && (element.contains(top) || top.contains(element));
            }),
          );
        });
        observer.observe(element);
      }),
    undefined,
    { timeout: 1500 },
  );
}

function anchorLocator(page: Page, anchor: WebAnchor) {
  const root = anchor.within ? targetOf(page, anchor.within) : page;
  return targetOf(root, anchor.target).filter({ visible: true });
}

export class WitnessMismatch extends Schema.TaggedError<WitnessMismatch>()("WitnessMismatch", {
  message: Schema.String,
}) {}

export async function checkAnchor(page: Page, anchor: WebAnchor, viewport = true, sample = false) {
  const candidates = anchorLocator(page, anchor);
  if (anchor.hidden) {
    if (!sample) await candidates.first().waitFor({ state: "hidden" });
    else if (await candidates.count())
      throw new WitnessMismatch({ message: `Expected hidden: ${anchor.target}` });
    return;
  }
  const matching =
    anchor.disabled === undefined
      ? candidates
      : candidates.and(
          page.locator(
            anchor.disabled
              ? ':disabled, [aria-disabled="true"]'
              : ':not(:disabled, [aria-disabled="true"])',
          ),
        );
  const first = matching.first();
  if (!sample) await first.waitFor();
  else if ((await matching.count()) === 0)
    throw new WitnessMismatch({ message: `Not visible: ${anchor.target}` });
  if (!viewport) return;
  if (anchor.scroll) await first.scrollIntoViewIfNeeded();
  for (const candidate of await matching.all()) {
    try {
      if (await inViewport(candidate)) return;
    } catch (error) {
      if (
        sample &&
        error instanceof Error &&
        (/Element is not attached to the DOM/.test(error.message) ||
          error.message.startsWith("locator.evaluate:")) &&
        (await matching.count()) === 0
      )
        continue;
      throw error;
    }
  }
  throw new WitnessMismatch({
    message: `Witness outside the viewport or covered: ${anchor.target}`,
  });
}

function frameFrom(page: Page, title: string) {
  const iframe = page.locator(`iframe[title=${JSON.stringify(title)}]`).last();
  return { iframe, frame: iframe.contentFrame().locator("iframe").contentFrame() };
}

export async function webAction(page: Page, sim: SimHandle, step: WebAction, proof?: WebProof) {
  if (step.do === "reload") {
    await page.reload({ waitUntil: "domcontentloaded" });
    return;
  }
  if (step.do === "resize") {
    await page.setViewportSize({ width: step.width, height: step.height });
    return;
  }
  if (step.do === "check") return checkAnchor(page, step.anchor, false);
  if (
    step.do === "files" ||
    (step.do === "tap" &&
      step.value !== undefined &&
      ["Attach files", "Add a file"].includes(step.target ?? ""))
  ) {
    if (!proof?.file || !step.target) throw new Error("File action needs a fixture");
    const names = step.do === "files" ? step.names : step.value!.split("\n");
    const files = await Promise.all(names.map(proof.file));
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: step.target, exact: true }).click(),
    ]);
    await chooser.setFiles(files);
    return;
  }
  const { target } = step;
  if (target === "sim:offline" && step.ms !== undefined) return sim.offline(step.ms);
  if (target === "sim:resume") return sim.clock(1);
  if (target === "browser:fast-forward" && step.ms !== undefined)
    return page.clock.fastForward(step.ms);
  if (target?.startsWith("rule:")) {
    const id = target.slice(5);
    const hit = async () => ((await sim.state()).ruleHits?.[id] ?? 0) > 0;
    if (await hit()) return;
    if (sim.events) {
      const deadline = AbortSignal.timeout(webTimeout);
      const subscription = new AbortController();
      try {
        const events = await sim.events(AbortSignal.any([deadline, subscription.signal]));
        if (await hit()) return;
        for await (const event of events) if (event.kind === "rule" && event.rule === id) return;
      } catch (error) {
        if (!deadline.aborted) throw error;
      } finally {
        subscription.abort();
      }
    }
    throw new Error(`Rule did not hit: ${id}`);
  }
  if (target?.startsWith("frame:") && step.value !== undefined) {
    const { iframe, frame } = frameFrom(page, target.slice(6));
    await iframe.scrollIntoViewIfNeeded();
    if (step.do === "tap")
      await frame
        .getByRole("link", { name: step.value, exact: true })
        .or(frame.getByRole("button", { name: step.value, exact: true }))
        .click();
    else await frame.getByText(step.value, { exact: true }).first().waitFor();
    return;
  }
  if (target?.startsWith("image:") || target?.startsWith("broken-image:")) {
    const broken = target.startsWith("broken-image:");
    const image = page.getByRole("img", { name: target.slice(broken ? 13 : 6), exact: true });
    await image.evaluate(async (element, expectedBroken) => {
      const image = element as HTMLImageElement;
      await image.decode().catch((error: unknown) => {
        if (!expectedBroken) throw error;
      });
      if (expectedBroken && image.naturalWidth > 0) throw new Error("Expected a broken thumbnail");
    }, broken);
    return;
  }
  if (step.do === "wait" && target === undefined) {
    if (step.ms === undefined) await page.waitForLoadState("networkidle");
    else await page.waitForTimeout(step.ms);
    return;
  }
  if (
    step.do === "scroll" &&
    (!target || (step.value !== undefined && Number.isFinite(Number(step.value))))
  ) {
    if (target) await targetOf(page, target).filter({ visible: true }).first().hover();
    else {
      const size = page.viewportSize();
      if (size) await page.mouse.move(size.width / 2, size.height / 2);
    }
    await page.mouse.wheel(0, Number(step.value ?? 400));
    return;
  }
  if (!target) throw new Error(`${step.do} needs a target`);
  const candidates = targetOf(page, target, step.do).filter({ visible: true });
  const locator = step.do === "scroll" ? candidates.last() : candidates.first();
  if (step.do === "wait") await locator.waitFor({ timeout: step.ms ?? webTimeout });
  if (step.do === "tap") {
    await locator.waitFor();
    let pool = candidates;
    if (!target.includes(" › ")) {
      const dialogs = page
        .locator('[role="dialog"], [role="alertdialog"]')
        .filter({ visible: true });
      if ((await dialogs.count()) > 0) {
        const scoped = targetOf(dialogs.last(), target, step.do).filter({ visible: true });
        if ((await scoped.count()) === 0)
          await scoped
            .first()
            .waitFor({ timeout: 2_000 })
            .catch(() => undefined);
        if ((await scoped.count()) > 0) pool = scoped;
      }
    }
    const exact = await pool.all();
    const name = (
      await Promise.all(
        exact.map(
          async (one) => (await one.getAttribute("aria-label")) ?? (await one.innerText()).trim(),
        ),
      )
    ).findIndex((label) => label === target);
    await (exact[name] ?? pool.first()).click();
  }
  if (step.do === "type") {
    if (step.value === undefined) throw new Error("Type needs a value");
    await locator.fill(step.value);
  }
  if (step.do === "scroll") {
    await locator.scrollIntoViewIfNeeded();
    if (step.value === "top") {
      await locator.hover();
      await page.mouse.wheel(0, -3000);
    } else if (step.value === "end") {
      await locator.evaluate((element) => {
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          if (
            parent.scrollHeight > parent.clientHeight &&
            /auto|scroll/.test(getComputedStyle(parent).overflowY)
          ) {
            parent.scrollTop = parent.scrollHeight;
            return;
          }
        }
        throw new Error("No enclosing vertical scroll container");
      });
    }
  }
}

export async function settleWeb(page: Page, settle: Settle) {
  if (settle === "idle") await page.waitForLoadState("networkidle");
  else if ("text" in settle)
    await targetOf(page, settle.text).filter({ visible: true }).first().waitFor();
  else if (settle.ms > 0) await page.waitForTimeout(settle.ms);
}
