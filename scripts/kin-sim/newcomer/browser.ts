// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off -- drives a disposable browser and uses its loopback controls and renderer timers.
import { sleepBounded } from "../core/delay.ts";
import { chromium, type Page } from "playwright-core";
import { chromePath } from "../../kin-verify/web.ts";
import { instanceOf } from "../../kin-verify/instance.ts";
import { addresses } from "../core/instance.ts";
import { personFor, readHost } from "../capture/host.ts";
import { webTimeout } from "../capture/web-actions.ts";
import { sampleHitAreas } from "../kit/web/hit.ts";
import type { SimState } from "../types.ts";
import type { Rect, Target } from "./journal.ts";
import { isolatedOrigin, type LookOptions, type SurfaceFactory } from "./surface.ts";
import type { Input, Point, Start } from "./protocol.ts";

async function openBrowser(config: Start) {
  const endpoint = addresses(instanceOf(config.instance));
  const web = isolatedOrigin(endpoint.web);
  const server = isolatedOrigin(endpoint.server);
  const control = isolatedOrigin(endpoint.control);
  const host = await readHost(config.instance, process.env, true);
  const person = personFor(config.as);
  const signIn = await host.signIn(person);
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    // The daemon drains the active command and closes this browser itself.
    handleSIGTERM: false,
    handleSIGINT: false,
    handleSIGHUP: false,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: config.width, height: config.height },
      colorScheme: config.theme,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    context.setDefaultTimeout(webTimeout);
    const allowed = (url: URL) => url.origin === web || url.origin === server;
    await context.route(/^https?:/, (route) =>
      allowed(new URL(route.request().url())) ? route.continue() : route.abort("blockedbyclient"),
    );
    await context.routeWebSocket(/^wss?:/, (socket) => {
      const url = new URL(socket.url());
      url.protocol = url.protocol === "ws:" ? "http:" : "https:";
      if (allowed(url)) socket.connectToServer();
      else void socket.close();
    });
    await context.addInitScript(
      ({ origin, theme }) => {
        if (location.origin === origin) localStorage.setItem("t3code:theme-appearance-mode", theme);
      },
      { origin: web, theme: config.theme },
    );
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    page.on("requestfailed", (request) =>
      failedRequests.push(
        `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ""}`.trim(),
      ),
    );
    page.on("response", (response) => {
      if (response.status() >= 400)
        failedRequests.push(
          `${response.request().method()} ${response.url()} HTTP ${response.status()}`,
        );
    });
    page.on("popup", (popup) => void popup.close().catch(() => undefined));
    // Like verify-kin: pairing for the owner, an invite for an existing seeded teammate.
    if (person === "owner") {
      await page.goto(signIn.pairingUrl(), { waitUntil: "domcontentloaded" });
      await page.waitForURL((url) => url.origin === web && !url.pathname.startsWith("/pair"));
    } else {
      await page.goto(`${web}/kin/invite#${await signIn.inviteSecret()}`, {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: "Continue in the browser" })
        .click({ timeout: 15_000 })
        .catch(() => undefined);
      await page.waitForURL((url) => url.origin === web && !url.pathname.startsWith("/kin/invite"));
    }
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
    const cdp = await context.newCDPSession(page);
    const diagnostics = async () => {
      const ruleHits = await fetch(`${control}/sim/state`, {
        redirect: "error",
        signal: AbortSignal.timeout(750),
      })
        .then(async (response) =>
          response.ok ? (((await response.json()) as SimState).ruleHits ?? {}) : null,
        )
        .catch(() => null);
      return {
        ruleHits,
        consoleErrors: consoleErrors.splice(0),
        failedRequests: failedRequests.splice(0),
      };
    };
    return { browser, page, cdp, diagnostics };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

type OpenBrowser = Awaited<ReturnType<typeof openBrowser>>;

async function act(
  page: Page,
  firstAddress: string,
  input: Input,
  point: Point | null,
  timeout: number,
) {
  const { command, args } = input;
  if (point) {
    const { x, y } = point;
    const size = page.viewportSize();
    if (!size || x < 0 || y < 0 || x >= size.width || y >= size.height)
      throw new Error("Pointer coordinates are outside the picture");
    switch (command) {
      case "click":
        return page.mouse.click(x, y);
      case "double-click":
        return page.mouse.dblclick(x, y);
      case "right-click":
        return page.mouse.click(x, y, { button: "right" });
      case "hover":
        return page.mouse.move(x, y);
      case "scroll":
        await page.mouse.move(x, y);
        return page.mouse.wheel(0, Number(args[2]));
    }
  }
  switch (command) {
    case "type":
      return page.keyboard.insertText(String(args[0]));
    case "key":
      if (args[0] === "Alt+ArrowLeft" || args[0] === "Alt+ArrowRight") {
        await act(
          page,
          firstAddress,
          { command: args[0] === "Alt+ArrowLeft" ? "back" : "forward", args: [] },
          null,
          timeout,
        );
        return;
      }
      return page.keyboard.press(String(args[0]));
    case "back":
      await page.goBack({ waitUntil: "commit", timeout });
      return;
    case "forward":
      await page.goForward({ waitUntil: "commit", timeout });
      return;
    case "reload":
      await page.reload({ waitUntil: "commit", timeout });
      return;
    case "open-app":
      await page.goto(firstAddress, { waitUntil: "commit", timeout });
      return;
    case "wait":
      await sleepBounded(Number(args[0]));
      return;
  }
}

const actionable =
  "a[href],button,input,textarea,select,label,summary,[role],[contenteditable=true],[data-testid]";

function pointerElement({ x, y }: Point, controls: string) {
  const hit = document.elementFromPoint(x, y);
  const target = hit?.closest(controls) ?? hit;
  return target instanceof HTMLLabelElement && target.control ? target.control : target;
}

type Geometry = {
  readonly selector: string;
  readonly box: Rect;
  readonly visibleSize: Target["visibleSize"];
  readonly tag: string;
  readonly testId: string | null;
  readonly state: string;
};

async function geometry(this: Element): Promise<Geometry> {
  const path: string[] = [];
  for (let node: Element | null = this; node; node = node.parentElement) {
    const parent: Element | null = node.parentElement;
    const index = parent ? Array.from(parent.children).indexOf(node) + 1 : 1;
    path.unshift(`:nth-child(${index})`);
  }
  const { x, y, width, height } = this.getBoundingClientRect();
  const visibleSize = await new Promise<Target["visibleSize"]>((resolve) => {
    let settled = false;
    const done = (size: Target["visibleSize"]) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      resolve(size);
    };
    const observer = new IntersectionObserver(([entry]) => {
      const rect = entry?.intersectionRect;
      done({ width: rect?.width ?? 0, height: rect?.height ?? 0 });
    });
    AbortSignal.timeout(250).addEventListener("abort", () => done({ width: 0, height: 0 }), {
      once: true,
    });
    observer.observe(this);
  });
  return {
    selector: path.join(" > "),
    box: { x, y, width, height },
    visibleSize,
    tag: this.tagName.toLowerCase(),
    testId: this.getAttribute("data-testid"),
    state: JSON.stringify({
      text: this.textContent?.trim(),
      attrs: Array.from(this.attributes)
        .filter(({ name }) =>
          /^(aria-|data-state$|href$|disabled$|open$|checked$|readonly$)/.test(name),
        )
        .map(({ name, value }) => [name, value])
        .sort(([a], [b]) => a!.localeCompare(b!)),
      value:
        this instanceof HTMLInputElement ||
        this instanceof HTMLSelectElement ||
        this instanceof HTMLTextAreaElement
          ? this.value
          : undefined,
      checked: this instanceof HTMLInputElement ? this.checked : undefined,
      editingFocus:
        document.activeElement === this &&
        (this instanceof HTMLTextAreaElement ||
          (this instanceof HTMLElement && this.isContentEditable) ||
          (this instanceof HTMLInputElement &&
            /^(text|search|email|tel|url|password|number)$/.test(this.type))),
    }),
  };
}

async function targetAt(
  { page, cdp }: Pick<OpenBrowser, "page" | "cdp">,
  point: Point,
): Promise<Target | null> {
  const evaluated = await cdp.send("Runtime.evaluate", {
    expression: `(${pointerElement.toString()})(${JSON.stringify(point)},${JSON.stringify(actionable)})`,
  });
  const objectId = evaluated.result.objectId;
  if (!objectId) return null;
  try {
    const [measure, ax] = await Promise.all([
      cdp.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: geometry.toString(),
        returnByValue: true,
        awaitPromise: true,
      }),
      cdp.send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false }),
    ]);
    const measured = measure.result.value as Geometry | undefined;
    if (!measured) return null;
    const { box, selector, visibleSize, tag, testId, state } = measured;
    const [hit] = await page.evaluate(sampleHitAreas, [{ selector, rect: box, text: "" }]);
    return {
      box,
      visibleSize,
      tag,
      testId,
      state,
      role: ax.nodes[0]?.role?.value ?? null,
      name: ax.nodes[0]?.name?.value ?? null,
      hitRect: hit?.hitRect ?? null,
      hitArea: hit?.hitArea ?? 0,
      sampleStep: hit?.step ?? 0,
    };
  } finally {
    await cdp.send("Runtime.releaseObject", { objectId }).catch(() => undefined);
  }
}

// The pointer marker is drawn only on sheets; suppress focus decoration in comparison frames.
const focusStyle = `:focus, :focus-visible {
  outline: none !important;
  outline-color: transparent !important;
  --tw-ring-color: transparent !important;
  --tw-ring-offset-color: transparent !important;
  --tw-inset-ring-color: transparent !important;
}`;

function readPageStructure(controlsSelector: string) {
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const controls = Array.from(document.querySelectorAll(controlsSelector))
    .filter(visible)
    .map((el) => {
      const attrs = Array.from(el.attributes)
        .filter(({ name }) =>
          /^(role$|aria-expanded$|aria-selected$|aria-checked$|aria-pressed$|aria-current$|aria-invalid$|aria-disabled$|data-state$|href$|disabled$|open$|checked$|readonly$)/.test(
            name,
          ),
        )
        .map(({ name, value }) => [name, value])
        .sort(([a], [b]) => a!.localeCompare(b!));
      const editingFocus =
        document.activeElement === el &&
        (el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLElement && el.isContentEditable) ||
          (el instanceof HTMLInputElement &&
            /^(text|search|email|tel|url|password|number)$/.test(el.type)));
      return {
        tag: el.tagName.toLowerCase(),
        text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
        attrs,
        value:
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement
            ? el.value
            : undefined,
        checked: el instanceof HTMLInputElement ? el.checked : undefined,
        editingFocus: editingFocus || undefined,
      };
    });
  const overlays = Array.from(
    document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[role="alert"],[role="status"],[role="tooltip"],[role="menu"],[role="listbox"],dialog[open],[aria-live]',
    ),
  )
    .filter(visible)
    .map((el) => ({
      role: el.getAttribute("role") ?? el.tagName.toLowerCase(),
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    }));
  const bodyText = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
  return JSON.stringify({
    scrollX: Math.round(window.scrollX),
    scrollY: Math.round(window.scrollY),
    bodyText,
    overlays,
    controls,
  });
}

export function pageSurface(
  page: Page,
  cdp: OpenBrowser["cdp"],
  diagnostics: OpenBrowser["diagnostics"],
) {
  const firstAddress = page.url();
  const view = page.viewportSize();
  if (!view) throw new Error("A fixed viewport is required");
  return {
    look: async (timeout: number, options?: LookOptions) => {
      const started = performance.now();
      const address = page.url();
      const [title, structure, focused] = await Promise.all([
        page.title(),
        page.evaluate(readPageStructure, actionable),
        page.evaluate(() => {
          const element = document.activeElement;
          if (!element || element === document.body || element === document.documentElement)
            return false;
          const style = getComputedStyle(element);
          return style.outlineStyle !== "none" || style.boxShadow !== "none";
        }),
      ]);
      const remaining = () => Math.max(1, Math.ceil(timeout - (performance.now() - started)));
      const png = await page.screenshot({ scale: "css", caret: "hide", timeout: remaining() });
      let comparisonPng: Buffer | undefined;
      if (options?.parkPointer || focused) {
        if (options?.parkPointer) await page.mouse.move(-1, -1);
        try {
          comparisonPng = await page.screenshot({
            scale: "css",
            caret: "hide",
            timeout: remaining(),
            style: focusStyle,
          });
        } finally {
          if (options?.restorePointer) {
            await page.mouse.move(options.restorePointer.x, options.restorePointer.y);
          }
        }
      }
      return { png, address, title, structure, ...(comparisonPng ? { comparisonPng } : {}) };
    },
    act: (input: Input, point: Point | null, timeout: number) =>
      act(page, firstAddress, input, point, timeout),
    targetAt: (point: Point) => targetAt({ page, cdp }, point),
    diagnostics,
    view,
  };
}

export const webSurface: SurfaceFactory = {
  open: async (config) => {
    const { page, cdp, browser, diagnostics } = await openBrowser(config);
    return { ...pageSurface(page, cdp, diagnostics), close: () => browser.close() };
  },
};
