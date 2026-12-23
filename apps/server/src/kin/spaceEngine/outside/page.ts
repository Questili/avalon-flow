// oxlint-disable effecttsgo/node-builtin-import -- hashes of the page's own script and style, once at start.
// The page someone outside sees. The host writes all of it as plain HTML: no app bundle, no cookie, nothing from
// elsewhere, and one small script of its own that an old phone can run.
import * as NodeCrypto from "node:crypto";

import { KIN_OUTSIDE_ROUTE } from "@t3tools/contracts";

import { pageWords, type PageWords } from "./pageWords.ts";
import type { OutsideCell, OutsideForm, OutsidePage } from "./SpaceOutside.ts";
import { OUTSIDE_ACCEPT, type OutsideField } from "./values.ts";

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escaped = (text: string) => text.replace(/[&<>"']/g, (one) => ENTITIES[one]!);

const STYLE = `
:root{--bg:#fafafa;--card:#fff;--fg:#18181b;--soft:#65656e;--line:#e4e4e7;--edge:#8b8b94;--main:#2050d0;--on:#fff;--bad:#c81e1e;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#0f0f0f;--fg:#f5f5f5;--soft:#a3a3a3;--line:#262626;--edge:#737373;--main:#3b6cf0;--on:#fff;--bad:#f87171}}
*{box-sizing:border-box}
body{margin:0;background:#fafafa;background:var(--bg);color:#18181b;color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;-webkit-text-size-adjust:100%}
main{max-width:36rem;margin:0 auto;padding:2rem 1rem 4rem}
h1{font-size:1.5rem;line-height:1.25;font-weight:600;margin:0 0 1.5rem}
h1:focus{outline:none}
h2{font-size:1rem;font-weight:600;margin:2rem 0 .5rem}
p{margin:0}
.co{color:#65656e;color:var(--soft);margin-bottom:.25rem}
.soft{color:#65656e;color:var(--soft);font-size:.875rem;margin-top:.5rem}
dl{margin:0}
dl div{padding:.5rem 0;border-bottom:1px solid #e4e4e7;border-bottom:1px solid var(--line);overflow:hidden}
dt{float:left;max-width:45%;color:#65656e;color:var(--soft);padding-right:1rem}
dd{margin:0;text-align:right;overflow-wrap:anywhere;word-wrap:break-word;white-space:pre-wrap}
ul{list-style:none;margin:0;padding:0}
li{border:1px solid #e4e4e7;border:1px solid var(--line);border-radius:.5rem;background:#fff;background:var(--card);padding:.25rem .75rem;margin-bottom:.5rem}
li dl div:last-child{border-bottom:0}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;vertical-align:top;padding:.5rem .5rem .5rem 0;border-bottom:1px solid #e4e4e7;border-bottom:1px solid var(--line);font-weight:400;overflow-wrap:anywhere;word-wrap:break-word}
th{color:#65656e;color:var(--soft);font-size:.875rem}
.n{text-align:right;padding-right:0}
form{margin-top:1.5rem}
.get{display:inline;margin:0}
.f{margin-bottom:1rem}
label{display:block;font-weight:500;margin-bottom:.25rem}
label span{color:#65656e;color:var(--soft);font-weight:400}
input,select,textarea{display:block;width:100%;min-height:2.75rem;padding:.5rem .75rem;font:inherit;color:inherit;background:#fff;background:var(--card);border:1px solid #8b8b94;border:1px solid var(--edge);border-radius:.5rem}
textarea{min-height:7rem;resize:vertical}
input[type=file]{padding:.6rem .75rem}
[aria-invalid=true]{border-color:#c81e1e;border-color:var(--bad)}
.bad{color:#c81e1e;color:var(--bad);font-size:.875rem;margin-top:.25rem}
button{font:inherit;font-weight:500;min-height:2.75rem;padding:.5rem 1.25rem;border-radius:.5rem;border:1px solid #8b8b94;border:1px solid var(--edge);background:transparent;color:inherit;margin:.5rem .5rem 0 0;cursor:pointer}
button.main{background:#2050d0;background:var(--main);border-color:transparent;color:#fff;color:var(--on)}
button.link{min-height:2rem;padding:0;margin:0;border:0;color:#2050d0;color:var(--main);text-decoration:underline;text-align:inherit;overflow-wrap:anywhere;word-wrap:break-word}
button[disabled]{opacity:.6}
:focus-visible{outline:2px solid #2050d0;outline:2px solid var(--main);outline-offset:2px}
`.trim();

/**
 * What the page does by itself: hands the part of its address after `#` to the host in a header, puts
 * what comes back on the page, and sends its one form. Written for browsers of ten years ago.
 */
const SCRIPT = `
(function(){
var m=document.getElementById("m"),last=null,going=false;
function key(){return location.hash.slice(1)}
function ask(path,body,done){
var x=new XMLHttpRequest();x.open("POST","${KIN_OUTSIDE_ROUTE}/"+path);
x.setRequestHeader("Authorization","Link "+key());
x.onload=function(){var a=null;try{a=JSON.parse(x.responseText)}catch(e){}done(a)};
x.onerror=x.ontimeout=function(){done(null)};x.timeout=180000;x.send(body)}
function draw(a){
m.innerHTML=a.html;if(a.title)document.title=a.title;if(a.language)document.documentElement.lang=a.language;
m.removeAttribute("aria-busy");var h=m.querySelector("h1");if(h){h.tabIndex=-1;h.focus()}window.scrollTo(0,0)}
function open(){m.setAttribute("aria-busy","true");
ask("page",null,function(a){if(a&&a.html)draw(a);else{m.removeAttribute("aria-busy");m.textContent=a&&a.say||m.getAttribute("data-failed")}})}
function mark(f,wrong,say){
var old=f.querySelectorAll(".bad"),i,first=null,n,p,e;
for(i=0;i<old.length;i++)old[i].parentNode.removeChild(old[i]);
old=f.querySelectorAll("[aria-invalid]");
for(i=0;i<old.length;i++){old[i].removeAttribute("aria-invalid");old[i].removeAttribute("aria-describedby")}
for(n in wrong||{}){e=f.querySelector('[name="'+n+'"]');if(!e)continue;
p=document.createElement("p");p.className="bad";p.id="bad-"+n;p.textContent=wrong[n];e.parentNode.appendChild(p);
e.setAttribute("aria-invalid","true");e.setAttribute("aria-describedby",p.id);if(!first)first=e}
if(say){p=document.createElement("p");p.className="bad";p.setAttribute("role","alert");p.textContent=say;f.appendChild(p)}
if(first)first.focus()}
document.addEventListener("click",function(e){var b=e.target;if(b&&b.tagName==="BUTTON")last=b});
document.addEventListener("submit",function(e){
var f=e.target;
if(f.className==="get"){f.elements.t.value=key();return}
e.preventDefault();if(going)return;going=true;
var d=new FormData(f),b=last&&last.form===f?last:f.querySelector("button"),all=f.querySelectorAll("button"),i;
d.append("act",b.value);for(i=0;i<all.length;i++)all[i].disabled=true;
ask("send",d,function(a){going=false;for(i=0;i<all.length;i++)all[i].disabled=false;
if(a&&a.html)draw(a);else mark(f,a&&a.wrong,a?a.say:f.getAttribute("data-failed"))})});
window.addEventListener("hashchange",open);open()})();
`.trim();

const hashed = (text: string) =>
  `'sha256-${NodeCrypto.createHash("sha256").update(text).digest("base64")}'`;
const POLICY = [
  "default-src 'none'",
  `script-src ${hashed(SCRIPT)}`,
  `style-src ${hashed(STYLE)}`,
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const PAGE_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": POLICY,
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-robots-tag": "noindex, nofollow",
} as const;

/** The same for every link and for none: what it is for isn't known until its page asks. */
export const shell = (language: string) => {
  const words = pageWords(language);
  return `<!doctype html><html lang="${escaped(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>…</title><style>${STYLE}</style></head><body><main id="m" aria-busy="true" data-failed="${escaped(words.failed)}"><noscript><p>${escaped(words.script)}</p></noscript></main><script>${SCRIPT}</script></body></html>`;
};

const files = (cell: OutsideCell) =>
  (cell.files ?? [])
    .map(
      ({ ref, name }) =>
        `<form class="get" method="post" action="${KIN_OUTSIDE_ROUTE}/file"><input type="hidden" name="t"><input type="hidden" name="f" value="${escaped(ref)}"><button class="link">${escaped(name)}</button></form>`,
    )
    .join("<br>");
const said = (cell: OutsideCell) => (cell.files ? files(cell) : escaped(cell.text));
const isSaid = (cell: OutsideCell) => cell.text !== "" || (cell.files?.length ?? 0) > 0;
const pairs = (cells: ReadonlyArray<OutsideCell & { readonly label: string }>) =>
  `<dl>${cells
    .filter(isSaid)
    .map((cell) => `<div><dt>${escaped(cell.label)}</dt><dd>${said(cell)}</dd></div>`)
    .join("")}</dl>`;

/** Up to this many columns read side by side on a phone; more are each a small list of their own. */
const SIDE_BY_SIDE = 3;
const list = (one: OutsidePage["lists"][number], words: PageWords) => {
  const label = `<h2>${escaped(one.label)}</h2>`;
  if (one.rows.length === 0) return `${label}<p class="soft">${escaped(words.none)}</p>`;
  const more = one.more
    ? `<p class="soft">${escaped(words.first.replace("{n}", String(one.rows.length)))}</p>`
    : "";
  if (one.columns.length > SIDE_BY_SIDE)
    return `${label}<ul>${one.rows
      .map(
        (row) => `<li>${pairs(row.map((cell, i) => ({ ...cell, label: one.columns[i]! })))}</li>`,
      )
      .join("")}</ul>${more}`;
  const side = (i: number) => (i > 0 && i === one.columns.length - 1 ? ' class="n"' : "");
  return `${label}<table><thead><tr>${one.columns
    .map((column, i) => `<th scope="col"${side(i)}>${escaped(column)}</th>`)
    .join("")}</tr></thead><tbody>${one.rows
    .map((row) => `<tr>${row.map((cell, i) => `<td${side(i)}>${said(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>${more}`;
};

const KEYBOARD = {
  email: "email",
  tel: "tel",
  date: "date",
  time: "datetime-local",
  text: "text",
} as const;
const FILL: Readonly<Record<string, string>> = { email: "email", tel: "tel" };
const input = (field: OutsideField, need: boolean, words: PageWords) => {
  const name = `id="f-${field.name}" name="${field.name}"${need ? " required" : ""}`;
  switch (field.holds) {
    case "long":
      return `<textarea ${name} maxlength="10000"></textarea>`;
    case "choice":
      return `<select ${name}><option value="">${escaped(words.choose)}</option>${field
        .of!.map((one) => `<option value="${escaped(one.id)}">${escaped(one.label)}</option>`)
        .join("")}</select>`;
    case "file":
      return `<input type="file" ${name} accept="${OUTSIDE_ACCEPT}"${field.many ? " multiple" : ""}>`;
    case "number":
      return `<input type="number" ${name} inputmode="${field.places ? "decimal" : "numeric"}" step="${field.places ? (10 ** -field.places).toFixed(field.places) : "1"}"${field.signed ? "" : ' min="0"'}>`;
    default:
      return `<input type="${KEYBOARD[field.holds]}" ${name}${field.holds === "text" ? ' maxlength="500"' : ""}${FILL[field.holds] ? ` autocomplete="${FILL[field.holds]}"` : ""}>`;
  }
};
/** One form for all it offers: what they all ask is needed at once, the rest when its button is tapped. */
const form = (forms: ReadonlyArray<OutsideForm>, words: PageWords, once: string) => {
  if (forms.length === 0) return "";
  const fields = new Map(
    forms.flatMap((one) => one.fields.map((field) => [field.name, field] as const)),
  );
  const isNeeded = (name: string) =>
    forms.every((one) => one.fields.some((field) => field.name === name && field.need));
  const drawn = [...fields.values()].map((field) => {
    const need = isNeeded(field.name);
    const beside = [...(field.unit ? [field.unit] : []), ...(need ? [] : [words.optional])];
    return `<div class="f"><label for="f-${field.name}">${escaped(field.label)}${beside.length ? ` <span>(${escaped(beside.join(", "))})</span>` : ""}</label>${input(field, need, words)}</div>`;
  });
  const buttons = forms.map(
    (one, i) =>
      `<button${i === 0 ? ' class="main"' : ""} value="${escaped(one.act)}">${escaped(one.button || words.send)}</button>`,
  );
  return `<form data-failed="${escaped(words.failed)}"><input type="hidden" name="once" value="${escaped(once)}">${drawn.join("")}${buttons.join("")}</form>`;
};

export type Drawn = {
  readonly html: string;
  readonly title?: string;
  readonly language?: string;
};
export const drawPage = (page: OutsidePage, once: string, isSent = false): Drawn => {
  const words = pageWords(page.language ?? "en");
  const isForm = page.forms.some((one) => one.act === "");
  return {
    title: `${page.heading} · ${page.company}`,
    language: page.language ?? "en",
    html: [
      `<p class="co">${escaped(page.company)}</p>`,
      `<h1>${escaped(isSent ? words.sent : page.heading)}</h1>`,
      ...(page.shown.length ? [pairs(page.shown)] : []),
      ...page.lists.map((one) => list(one, words)),
      ...(isSent && isForm ? [] : [form(page.forms, words, once)]),
    ].join(""),
  };
};
/** The one answer for a link that is wrong, over, taken back or not theirs. */
export const drawDead = (language: string): Drawn => ({
  html: `<h1>${escaped(pageWords(language).dead)}</h1>`,
  title: "…",
  language,
});
