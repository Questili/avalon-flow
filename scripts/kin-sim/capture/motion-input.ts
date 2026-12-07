import type { CDPSession, Locator, Page } from "playwright-core";

export const rendererNow = (page: Page) =>
  page.evaluate(() => performance.timeOrigin + performance.now());

export const paintOpportunity = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

export async function raster(cdp: CDPSession) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  return Buffer.from(data, "base64");
}

export async function locatePress(page: Page, target: Locator) {
  await target.click({ trial: true });
  const box = await target.boundingBox();
  if (!box) throw new Error("Press target disappeared before dispatch");
  const point = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const right = Math.min(innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(innerHeight, rect.bottom);
    for (const fy of [0.5, 0.25, 0.75]) {
      for (const fx of [0.5, 0.25, 0.75]) {
        const x = left + (right - left) * fx;
        const y = top + (bottom - top) * fy;
        if (element.contains(document.elementFromPoint(x, y))) return { x, y };
      }
    }
    return null;
  });
  if (!point) throw new Error("No visible hit point on the held-press target");
  const { x, y } = point;
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (!touch) await page.mouse.move(x, y);
  return { x, y, touch, box };
}

export async function probePress(page: Page, target: Locator, holdMs = 100) {
  const { x, y, touch, box } = await locatePress(page, target);
  const cdp = await page.context().newCDPSession(page);
  try {
    await target.evaluate((element) => {
      const state = { down: null as number | null, ended: null as number | null };
      const start = (event: PointerEvent) => {
        if (!event.isTrusted || !event.composedPath().includes(element)) return;
        state.down = performance.timeOrigin + event.timeStamp;
        for (const type of ["pointerup", "pointercancel"])
          addEventListener(
            type,
            (end) => {
              if (end.isTrusted) state.ended = performance.timeOrigin + end.timeStamp;
            },
            { capture: true, once: true },
          );
      };
      addEventListener("pointerdown", start, { capture: true, once: true });
      Reflect.set(window, "kinSimHeldPress", state);
    });
    const state = () =>
      page.evaluate(
        () =>
          Reflect.get(window, "kinSimHeldPress") as { down: number | null; ended: number | null },
      );
    await paintOpportunity(page);
    const before = await raster(cdp);
    if (touch)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    else await page.mouse.down();
    const held = await (async () => {
      await page.waitForTimeout(holdMs);
      await paintOpportunity(page);
      const from = await rendererNow(page);
      const held = await raster(cdp);
      const until = await rendererNow(page);
      const observed = await state();
      if (observed.down === null || observed.down > from || observed.ended !== null)
        throw new Error(
          "Held raster did not follow a trusted down on the target with no intervening up/cancel",
        );
      return { held, captureMs: [from - observed.down, until - observed.down] };
    })().finally(async () => {
      if (touch)
        await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      else {
        // Release over another target, not over the control being probed.
        await page.mouse.move(
          x > page.viewportSize()!.width / 2 ? 0 : page.viewportSize()!.width - 1,
          0,
        );
        await page.mouse.up();
      }
    });
    await paintOpportunity(page);
    const after = await raster(cdp);
    return { before, ...held, after, box, input: touch ? "touch" : "mouse" };
  } finally {
    await cdp.detach();
  }
}

export async function scrollGesture(
  page: Page,
  cdp: CDPSession,
  box: { x: number; y: number; width: number; height: number },
  delta: number,
) {
  const viewport = page.viewportSize()!;
  const top = Math.max(0, box.y);
  const bottom = Math.min(viewport.height, box.y + box.height);
  const left = Math.max(0, box.x);
  const right = Math.min(viewport.width, box.x + box.width);
  if (bottom - top < 80 || right - left < 20 || !delta)
    throw new Error("Scroll gesture needs a visible scroll surface and a nonzero distance");
  const x = (left + right) / 2;
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  const nextFrame = () => page.evaluate(() => new Promise<number>(requestAnimationFrame));
  if (!touch) {
    await page.mouse.move(x, (top + bottom) / 2);
    for (let i = 0; i < 24; i++) {
      await nextFrame();
      await page.mouse.wheel(0, Math.round((delta * (i + 1)) / 24) - Math.round((delta * i) / 24));
    }
    return;
  }

  const distance = Math.sign(delta) * Math.min(Math.abs(delta), (bottom - top) * 0.68);
  await cdp.send("Input.synthesizeScrollGesture", {
    x,
    y: (top + bottom + distance) / 2,
    yDistance: -distance,
    gestureSourceType: "touch",
    preventFling: false,
    speed: 1000,
  });
}
