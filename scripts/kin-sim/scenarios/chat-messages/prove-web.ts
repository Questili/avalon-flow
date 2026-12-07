// @effect-diagnostics globalConsole:off nodeBuiltinImport:off - isolated browser capture CLI.
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import {
  agentOf,
  deviceInvite,
  directChat,
  personIdOf,
  rpcAs,
} from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, ORG } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimHandle, SimScenario } from "../../types.ts";
import { madeUpFile } from "./attachment-fixtures.ts";
import { teamRoomOf } from "./fixtures.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" } as const;

async function chatRoute(instance: ReturnType<typeof instanceOf>, person: string, alias: string) {
  const rpc = await rpcAs(instance, person);
  try {
    if (alias === "team")
      return teamRoomOf(await rpc.call("kin.chats.subscribe", { orgId: ORG, resumeFrom: null }))
        .chatId;
    if (alias.startsWith("person/")) {
      const chat = await rpc.call("kin.chats.withPerson", {
        orgId: ORG,
        personId: personIdOf(instance, alias.slice(7)),
      });
      if (
        typeof chat === "object" &&
        chat !== null &&
        "chatId" in chat &&
        typeof chat.chatId === "string"
      )
        return chat.chatId;
      throw new Error("The peer route did not return a chat");
    }
    return await directChat(rpc, agentOf(instance, alias).agentId);
  } finally {
    rpc.close();
  }
}

function visualFrame(page: Web.WebSession["page"], title: string) {
  return page
    .locator(`iframe[title=${JSON.stringify(title)}]`)
    .last()
    .contentFrame()
    .locator("iframe")
    .contentFrame();
}

async function perform(
  session: Web.WebSession,
  sim: SimHandle,
  step: NonNullable<SimScenario["steps"]>[number],
) {
  const { page } = session;
  switch (step.do) {
    case "tap":
      if (step.target === undefined) throw new Error("A tap needs an accessible name");
      if (
        (step.target === "Attach files" || step.target === "Add a file") &&
        step.value !== undefined
      ) {
        const files = await Promise.all(step.value.split("\n").map(madeUpFile));
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser"),
          page.getByRole("button", { name: step.target, exact: true }).click(),
        ]);
        await chooser.setFiles(files);
        break;
      }
      if (step.target.startsWith("frame:") && step.value !== undefined) {
        await visualFrame(page, step.target.slice(6))
          .getByRole("link", { name: step.value, exact: true })
          .or(
            visualFrame(page, step.target.slice(6)).getByRole("button", {
              name: step.value,
              exact: true,
            }),
          )
          .click();
        break;
      }
      await page
        .getByRole("button", { name: step.target, exact: true })
        .or(page.getByRole("link", { name: step.target, exact: true }))
        .or(page.getByRole("option", { name: step.target, exact: true }))
        .or(page.getByRole("switch", { name: step.target, exact: true }))
        .or(page.getByRole("menuitemradio", { name: step.target, exact: true }))
        .or(page.getByRole("menuitem", { name: step.target, exact: true }))
        .filter({ visible: true })
        .click();
      break;
    case "type":
      if (step.value === undefined) throw new Error("Type needs a value");
      if (step.target === undefined) throw new Error("Type needs an accessible field name");
      await page
        .getByRole("textbox", { name: step.target, exact: true })
        .or(page.getByRole("combobox", { name: step.target, exact: true }))
        .or(page.getByLabel(step.target, { exact: true }))
        .filter({ visible: true })
        .fill(step.value);
      break;
    case "wait":
      if (step.target === "sim:offline" && step.ms !== undefined) {
        await sim.offline(step.ms);
      } else if (step.target === "sim:resume") {
        await sim.clock(1);
      } else if (step.target === "browser:fast-forward" && step.ms !== undefined) {
        await page.clock.fastForward(step.ms);
      } else if (step.target?.startsWith("rule:")) {
        const id = step.target.slice(5);
        if (!(await sim.state()).rules.some((rule) => rule.id === id && rule.hits > 0)) {
          throw new Error(`The scenario did not exercise rule ${id}`);
        }
      } else if (step.target?.startsWith("busy:")) {
        await page
          .getByRole("button", { name: step.target.slice(5), exact: true })
          .and(page.locator('[aria-busy="true"]'))
          .waitFor();
      } else if (step.target?.startsWith("frame:") && step.value !== undefined) {
        const iframe = page.locator(`iframe[title=${JSON.stringify(step.target.slice(6))}]`).last();
        await iframe.scrollIntoViewIfNeeded();
        const frame = visualFrame(page, step.target.slice(6));
        try {
          await frame.getByText(step.value, { exact: true }).first().waitFor();
        } catch (cause) {
          const body = await frame
            .locator("body")
            .innerText({ timeout: 1000 })
            .catch(() => "(no frame body)");
          throw new Error(`Visual frame did not render ${step.value}: ${body.slice(0, 240)}`, {
            cause,
          });
        }
      } else if (step.target?.startsWith("image:")) {
        const image = page.getByRole("img", { name: step.target.slice(6), exact: true });
        await image.evaluate((value) =>
          (value as unknown as { decode: () => Promise<void> }).decode(),
        );
      } else if (step.target?.startsWith("broken-image:")) {
        const image = page.getByRole("img", { name: step.target.slice(13), exact: true });
        await image.evaluate(async (value) => {
          const thumbnail = value as unknown as {
            decode: () => Promise<void>;
            naturalWidth: number;
          };
          await thumbnail.decode().catch(() => undefined);
          if (thumbnail.naturalWidth > 0)
            throw new Error("The supposedly broken thumbnail rendered");
        });
      } else if (step.target?.startsWith("button:")) {
        await page.getByRole("button", { name: step.target.slice(7), exact: true }).waitFor();
      } else if (step.target?.startsWith("option:")) {
        await page.getByRole("option", { name: step.target.slice(7), exact: true }).waitFor();
      } else if (step.target?.startsWith("link:")) {
        await page.getByRole("link", { name: step.target.slice(5) }).waitFor();
      } else if (step.target !== undefined)
        await page.getByText(step.target).filter({ visible: true }).first().waitFor();
      else if (step.ms !== undefined) await page.waitForTimeout(step.ms);
      break;
    case "scroll":
      if (step.target === undefined) throw new Error("A scroll needs a visible text target");
      await page.getByText(step.target).filter({ visible: true }).last().scrollIntoViewIfNeeded();
      break;
  }
}

async function main() {
  const { values, positionals } = NodeUtil.parseArgs({
    options: {
      instance: { type: "string", default: "scchatmsg" },
      out: { type: "string" },
      theme: { type: "string", default: "light" },
    },
    allowPositionals: true,
  });
  const { instance: name, out, theme } = values;
  if (out === undefined || (theme !== "light" && theme !== "dark") || positionals.length === 0)
    throw new Error(
      "prove-web.ts --instance NAME --out DIR [--theme light|dark] SCENARIO [SCENARIO …]",
    );
  const instance = instanceOf(name);
  const sim = simHandle(instance);
  const modules = await listScenarios(import.meta.dirname);
  let failed = false;
  const actors = new Map<string, Web.WebSession>();
  for (const id of positionals) {
    const item = modules.find(
      ({ scenario }) => scenario.id === id || scenario.id === `chat-messages.${id}`,
    );
    if (item === undefined) throw new Error(`Unknown scenario ${id}`);
    const { scenario } = item;
    if (scenario.open.web === undefined) throw new Error(`${scenario.id} has no web route`);
    try {
      const person = people[scenario.as];
      await sim.online();
      const signedIn =
        actors.get(person) ??
        (await Web.openWeb(instance, person, {
          pairingUrl: () =>
            sim.web + "/pair#token=" + mintPairing(instance, "kin-sim chat proof").token,
          inviteSecret: () => deviceInvite(instance, person),
        }));
      actors.set(person, signedIn);
      const browser = signedIn.page.context().browser();
      if (browser === null) throw new Error("The isolated browser is not connected");
      const storageState = await signedIn.page.context().storageState();
      await applyScenario(sim, item);
      const route = scenario.open.web.startsWith("chat:")
        ? await chatRoute(instance, person, scenario.open.web.slice(5))
        : scenario.open.web;
      const context = await browser.newContext({
        viewport: { width: SIZES[0].width, height: SIZES[0].height },
        colorScheme: theme,
        reducedMotion: "reduce",
        storageState,
      });
      try {
        if (
          scenario.steps?.some(
            ({ do: action, target }) => action === "tap" && target === "Copy text",
          )
        ) {
          await context.grantPermissions(["clipboard-write"], { origin: sim.web });
        }
        await context.addInitScript(
          ({ origin, mode }) => {
            if (location.origin === origin)
              localStorage.setItem("t3code:theme-appearance-mode", mode);
          },
          { origin: sim.web, mode: theme },
        );
        const page = await context.newPage();
        page.setDefaultTimeout(20_000);
        const session = { ...signedIn, page };
        if (scenario.steps?.some(({ target }) => target === "browser:fast-forward")) {
          await page.clock.install();
        }
        await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
        try {
          for (const step of scenario.steps ?? []) await perform(session, sim, step);
          const settle = scenario.settle;
          if (settle === "idle") await page.waitForLoadState("networkidle");
          else if ("ms" in settle) await page.waitForTimeout(settle.ms);
          else await page.getByText(settle.text).filter({ visible: true }).first().waitFor();
        } catch (cause) {
          const route = new URL(page.url()).pathname;
          const body = (
            await page
              .locator("body")
              .first()
              .innerText({ timeout: 800 })
              .catch(() => "No chat main region")
          ).slice(-550);
          const detail = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
          throw new Error(
            `State not reached at ${route}: ${detail}; page: ${body.replaceAll("\n", " | ")}`,
            { cause },
          );
        }
        const touch = await context.newCDPSession(page);
        for (const size of SIZES) {
          await page.setViewportSize({ width: size.width, height: size.height });
          await touch.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
          for (const step of scenario.steps ?? [])
            if (step.do === "scroll") await perform(session, sim, step);
          await page.waitForFunction(
            `document.getAnimations().every(
              ({ effect, playState }) => playState !== "running"
                || effect?.getComputedTiming().endTime === Infinity,
            )`,
          );
          const file = await Web.screenshot(
            session,
            NodePath.join(out, `${scenario.id}-${size.width}.png`),
            false,
          );
          console.log(`${scenario.id} ${size.width}px: ${file}`);
        }
      } finally {
        await context.close();
      }
    } catch (error) {
      console.error(`${scenario.id}: ${error instanceof Error ? error.message : String(error)}`);
      failed = true;
    } finally {
      await sim.online();
      await sim.setRules([]);
      await sim.unloadTape();
      await sim.clock(1);
    }
  }
  if (failed) process.exitCode = 1;
}

if (import.meta.main) {
  process.env.KIN_VERIFY_HEADLESS = "1";
  void main().then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
