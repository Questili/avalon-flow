import { avalonOpeningLineIn } from "./avalonOpeningTime";

/**
 * Says under the page's splash that it is still opening, while the app's own code is on its way.
 * `AvalonOpening` carries on from there, in the same place. The desktop app's splash has its own
 * line for this.
 */
const card =
  typeof document === "undefined" || window.desktopBridge !== undefined
    ? null
    : document.getElementById("boot-shell-card");
if (card !== null) {
  const line = document.createElement("p");
  line.setAttribute("role", "status");
  line.style.cssText =
    "position:absolute;top:calc(100% + 8px);width:min(280px,80vw);margin:0;text-align:center;font-size:14px;line-height:20px;opacity:0.7";
  card.append(line);
  setTimeout(() => {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- AVALON_READ_COPY.slow, before any language has loaded
    line.textContent = "This is taking longer than usual.";
  }, avalonOpeningLineIn(performance.now()));
}
