import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { injectHtmlRenderBootstrap } from "./htmlRender.ts";

export const AVALON_VISUAL_TOOL_NAME = "avalon_visual";
export const AVALON_VISUAL_CARD_TYPE = "visual";
// The cap T3 already puts on an MCP app's page. A hand-written dashboard is tens of kilobytes,
// so this leaves room for thousands of data rows or a few inlined images.
export const AVALON_VISUAL_MAX_BYTES = 5 * 1024 * 1024;
export const AVALON_VISUAL_MAX_TITLE_LENGTH = 120;
export const AVALON_VISUAL_DEFAULT_HEIGHT = 360;
export const AVALON_VISUAL_MAX_HOSTS = 50;
export const AVALON_VISUAL_LIBRARY_ROUTE = "/api/avalon/visual-lib";
/** The outer document frames the same URL with this query; only that request gets the page. */
export const AVALON_VISUAL_PAGE_QUERY = "frame";
/** A viewer's own tap on a page that waits, carried from the outer document to the page. */
export const AVALON_VISUAL_TAP_QUERY = "tap";

/** The viewer's page address with their own tap on it; the server checks it on every serve. */
export function avalonVisualTapUrl(url: string, tap: string | null): string {
  if (tap === null) return url;
  const at = url.indexOf("#");
  const base = at === -1 ? url : url.slice(0, at);
  const hash = at === -1 ? "" : url.slice(at);
  return `${base}${base.includes("?") ? "&" : "?"}${AVALON_VISUAL_TAP_QUERY}=${encodeURIComponent(tap)}${hash}`;
}
/** `kin-file:<attachment id>` in a page becomes that chat file's URL when the page is served. */
export const AVALON_VISUAL_FILE_SCHEME = STORED_ID.file;
const AVALON_VISUAL_FILE_REFERENCE = new RegExp(
  String.raw`${STORED_ID.file}([A-Za-z0-9_-]{1,200})`,
  "g",
);

/** Pinned in `apps/server/package.json`; a test there fails when the two drift. */
export const AVALON_VISUAL_LIBRARIES = [
  {
    name: "echarts",
    version: "6.1.0",
    license: "Apache-2.0",
    file: "dist/echarts.min.js",
    draws:
      "any chart: sankey, treemap, sunburst, heatmap, funnel, gauge, radar, scatter and bubble, network graph, candlestick, boxplot, parallel, calendar, pie, bar and line",
  },
  {
    name: "mermaid",
    version: "12.2.0",
    license: "MIT",
    file: "dist/mermaid.min.js",
    draws:
      "diagrams from text: flowchart, sequence, gantt, timeline, state, class, entity-relationship, mindmap, quadrant, git graph",
  },
  {
    name: "d3",
    version: "7.9.0",
    license: "ISC",
    file: "dist/d3.min.js",
    draws: "anything custom in SVG, and map shapes from GeoJSON you put in the page",
  },
] as const;
export type AvalonVisualLibrary = (typeof AVALON_VISUAL_LIBRARIES)[number];

/** The version is in the path so a cached file never outlives an upgrade. */
const avalonVisualLibraryUrl = (library: AvalonVisualLibrary) =>
  `${AVALON_VISUAL_LIBRARY_ROUTE}/${library.version}/${library.name}.js`;

export const avalonVisualLibraryTag = (library: AvalonVisualLibrary) =>
  `<script src="${avalonVisualLibraryUrl(library)}"></script>`;

// Names that mean this machine or its local network, never a host on the internet.
const LOCAL_HOST = /(?:^|\.)(?:localhost|localdomain|local|internal|lan|home\.arpa)$/;

/**
 * A bare DNS name on the internet: no scheme, port, path, wildcard, address, single-label or
 * local-network host.
 */
export function avalonVisualHost(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/\/.*$/, "");
  return host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host) &&
    !LOCAL_HOST.test(host)
    ? host
    : null;
}

/** RFC 3492: one `xn--` label's Unicode, or null when it does not decode. */
function decodePunycodeLabel(input: string): string | null {
  const base = 36;
  const split = input.lastIndexOf("-");
  const output = Array.from(split > 0 ? input.slice(0, split) : "", (char) => char.codePointAt(0)!);
  let n = 128;
  let bias = 72;
  let i = 0;
  for (let index = split > 0 ? split + 1 : 0; index < input.length;) {
    const oldi = i;
    for (let w = 1, k = base; ; k += base) {
      if (index >= input.length) return null;
      const code = input.charCodeAt(index++);
      const digit =
        code >= 48 && code < 58
          ? code - 22
          : code >= 97 && code < 123
            ? code - 97
            : code >= 65 && code < 91
              ? code - 65
              : base;
      if (digit >= base) return null;
      i += digit * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= base - t;
      if (i > 0x10ffff * 64) return null;
    }
    const length = output.length + 1;
    let delta = oldi === 0 ? Math.floor((i - oldi) / 700) : (i - oldi) >> 1;
    delta += Math.floor(delta / length);
    let k = 0;
    for (; delta > 455; k += base) delta = Math.floor(delta / 35);
    bias = Math.floor(k + (36 * delta) / (delta + 38));
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

/** How a host reads to a person, when any label is punycode; null when it is plain ASCII. */
export function avalonVisualHostUnicode(host: string): string | null {
  const labels = host.split(".");
  if (!labels.some((label) => label.startsWith("xn--"))) return null;
  const decoded = labels.map((label) =>
    label.startsWith("xn--") ? decodePunycodeLabel(label.slice(4)) : label,
  );
  return decoded.every((label) => label !== null) ? decoded.join(".") : null;
}

// What a visual may hand the reader to keep. HTML is refused: opened from disk it runs as a page
// of its own, outside the seal.
const AVALON_VISUAL_SAVE_TYPES: Readonly<Record<string, string>> = {
  "text/csv": "csv",
  "text/plain": "txt",
  "application/json": "json",
  "application/pdf": "pdf",
  "image/png": "png",
  "image/svg+xml": "svg",
};

/**
 * The file a visual's save becomes: the extension comes from the type, never the page's name,
 * and the name loses path, control and direction characters. Null for a type it may not save.
 */
export function avalonVisualSaveFile(
  name: string,
  mimeType: string,
): { readonly name: string; readonly mimeType: string } | null {
  const type = mimeType.split(";", 1)[0]!.trim().toLowerCase();
  if (!Object.hasOwn(AVALON_VISUAL_SAVE_TYPES, type)) return null;
  const extension = AVALON_VISUAL_SAVE_TYPES[type]!;
  const base = name
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/^[\s.-]+|[\s.]+$/g, "")
    .slice(0, 120);
  const bare = base.toLowerCase().endsWith(`.${extension}`)
    ? base.slice(0, -extension.length - 1).replace(/[\s.]+$/, "")
    : base;
  return { name: `${bare === "" ? "visual" : bare}.${extension}`, mimeType: type };
}

export function avalonVisualFileReferences(html: string): ReadonlyArray<string> {
  return [
    ...new Set(Array.from(html.matchAll(AVALON_VISUAL_FILE_REFERENCE), (match) => match[1]!)),
  ];
}

/** A reference with no URL is left as written, so it fails to load and nothing else changes. */
export function resolveAvalonVisualFileReferences(
  html: string,
  urls: Readonly<Record<string, string>>,
): string {
  return html.replace(AVALON_VISUAL_FILE_REFERENCE, (reference, id: string) =>
    Object.hasOwn(urls, id) ? urls[id]! : reference,
  );
}

// No allow-same-origin, allow-popups, allow-top-navigation, allow-forms or allow-downloads: a file
// leaves only through the app, after the reader's tap.
const SANDBOX = "sandbox allow-scripts";

/**
 * What a page may load from outside besides Avalon: any https address (the default), or, once the
 * owner seals visuals, only the hosts they allowed.
 */
export const AVALON_VISUAL_OPEN = "open";
export type AvalonVisualOutside = ReadonlyArray<string> | typeof AVALON_VISUAL_OPEN;

const outsideSources = (outside: AvalonVisualOutside): ReadonlyArray<string> =>
  outside === AVALON_VISUAL_OPEN
    ? ["https:"]
    : outside.flatMap((host) => (avalonVisualHost(host) === host ? [`https://${host}`] : []));

/**
 * Two documents share one URL. The outer one holds no agent content and frames the page, so the
 * page's own navigation is checked against the outer `frame-src`: a page cannot send itself to
 * another host. 'self' is this Avalon server. Only the outside sources differ between open and
 * sealed: scripts, frames, workers, forms and the sandbox are the same either way.
 */
export function avalonVisualContentSecurityPolicy(
  part: "outer" | "page",
  outside: AvalonVisualOutside = [],
): string {
  if (part === "outer") {
    return [
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline'",
      "frame-src 'self'",
      "worker-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      SANDBOX,
    ].join("; ");
  }
  const allowed = outsideSources(outside);
  const sources = (...fixed: ReadonlyArray<string>) => [...fixed, ...allowed].join(" ");
  return [
    "default-src 'none'",
    // Eval adds nothing inline script lacks, and d3's CSV parser needs it. Never an outside host.
    "script-src 'unsafe-inline' 'unsafe-eval' 'self'",
    `style-src ${sources("'unsafe-inline'")}`,
    `img-src ${sources("data:", "blob:", "'self'")}`,
    `font-src ${sources("data:", "'self'")}`,
    `media-src ${sources("data:", "blob:", "'self'")}`,
    `connect-src ${allowed.length === 0 ? "'none'" : allowed.join(" ")}`,
    // No library needs a worker, and a blob or data worker would be a second realm.
    "worker-src 'none'",
    "child-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    // Chromium ignores this; AVALON_VISUAL_PRELUDE is what removes WebRTC. Kept for engines that honour it.
    "webrtc 'block'",
    // Every HTML string meets the prelude's policy, and the page cannot make one of its own.
    "require-trusted-types-for 'script'",
    "trusted-types default avalon",
    SANDBOX,
  ].join("; ");
}

const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
const OPEN_LINK_METHOD = "ui/open-link";
const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
const BLOCKED_METHOD = "avalon/notifications/blocked";
const SAVE_METHOD = "avalon/save";
/** A file a visual hands the app to save. Base64 grows it by a third on the way. */
const AVALON_VISUAL_MAX_SAVE_BYTES = 8 * 1024 * 1024;
const MAX_SAVE_BASE64 = Math.ceil(AVALON_VISUAL_MAX_SAVE_BYTES / 3) * 4;
const MESSAGE_KEY = "avalonVisual";

// Only an open wrapper relays links and saves. It passes the theme down and takes its light or dark
// itself: a browser paints an opaque box behind a frame whose scheme isn't its parent's. Served
// waiting for a tap, the page still draws at once under the strict hosts=[] policy, and `waits` is
// said only when it tries an outside load.
const outerScript = (waits: boolean) =>
  `(function(){var t,f=document.createElement("iframe"),up=window.parent!==window?window.parent:null,rn=window.ReactNativeWebView;function look(a){if(a==="dark"||a==="light")document.documentElement.style.colorScheme=a;}try{look(JSON.parse(new URLSearchParams(location.hash.slice(1)).values().next().value).appearance);}catch(x){}f.setAttribute("sandbox","allow-scripts");f.setAttribute("title","Visual");t=new URLSearchParams(location.search).get(${JSON.stringify(AVALON_VISUAL_TAP_QUERY)});f.src=location.pathname+"?${AVALON_VISUAL_PAGE_QUERY}=1"+(t?"&${AVALON_VISUAL_TAP_QUERY}="+encodeURIComponent(t):"")+location.hash;function send(m){m.${MESSAGE_KEY}=true;if(rn)rn.postMessage(JSON.stringify(m));else if(up)up.postMessage(m,"*");}send({type:"policy",shareable:${!waits}});document.body.appendChild(f);window.addEventListener("message",function(e){var d=e.data,p;if(!d||d.jsonrpc!=="2.0")return;p=d.params;if(e.source===f.contentWindow){if(!p)return;if(d.method===${JSON.stringify(SIZE_CHANGED_METHOD)}&&typeof p.height==="number")send({type:"height",height:p.height});else if(${!waits}&&d.method===${JSON.stringify(OPEN_LINK_METHOD)}&&typeof p.url==="string")send({type:"link",url:p.url});else if(d.method===${JSON.stringify(BLOCKED_METHOD)}&&typeof p.host==="string")send(${waits ? '{type:"waits"}' : '{type:"blocked",host:p.host}'});else if(${!waits}&&d.method===${JSON.stringify(SAVE_METHOD)}&&typeof p.name==="string"&&typeof p.mimeType==="string"&&typeof p.data==="string")send({type:"save",name:p.name,mimeType:p.mimeType,data:p.data});}else if(d.method===${JSON.stringify(HOST_CONTEXT_CHANGED_METHOD)}&&f.contentWindow){look(p&&p.theme);f.contentWindow.postMessage(d,"*");}});})();`;

/** The document that frames a page; `waits` when the page loads nothing from outside until a tap. */
export const avalonVisualOuterDocument = (waits: boolean) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><script>${outerScript(waits)}</script></body></html>`;
export const AVALON_VISUAL_OUTER_DOCUMENT = avalonVisualOuterDocument(false);

export type AvalonVisualMessage =
  | { readonly type: "policy"; readonly shareable: boolean }
  | { readonly type: "height"; readonly height: number }
  | { readonly type: "link"; readonly url: string }
  | { readonly type: "blocked"; readonly host: string }
  /** The page waits for a tap. A page can forge it too: it only offers the tap the server checks. */
  | { readonly type: "waits" }
  | {
      readonly type: "save";
      readonly name: string;
      readonly mimeType: string;
      readonly data: string;
    };

/** What the outer document reports. A page can forge any of these, so none of them acts alone. */
export function readAvalonVisualMessage(data: unknown): AvalonVisualMessage | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const message = data as Record<string, unknown>;
  if (message[MESSAGE_KEY] !== true) return undefined;
  if (message.type === "policy" && typeof message.shareable === "boolean")
    return { type: "policy", shareable: message.shareable };
  if (message.type === "height") {
    const { height } = message;
    return typeof height === "number" && Number.isFinite(height) && height > 0
      ? { type: "height", height }
      : undefined;
  }
  if (message.type === "link") {
    const { url } = message;
    return typeof url === "string" && url.length <= 2048 && /^https?:\/\//i.test(url)
      ? { type: "link", url }
      : undefined;
  }
  if (message.type === "save") {
    const { name, mimeType, data } = message;
    return typeof name === "string" &&
      name.length > 0 &&
      name.length <= 200 &&
      typeof mimeType === "string" &&
      /^[\w.+-]+\/[\w.+-]+$/.test(mimeType) &&
      typeof data === "string" &&
      data.length <= MAX_SAVE_BASE64 &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(data)
      ? { type: "save", name, mimeType, data }
      : undefined;
  }
  if (message.type === "waits") return { type: "waits" };
  if (message.type === "blocked" && typeof message.host === "string") {
    const host = avalonVisualHost(message.host);
    return host === null ? undefined : { type: "blocked", host };
  }
  return undefined;
}

const AVALON_CSS =
  ":root{--space-1:4px;--space-2:8px;--space-3:12px;--space-4:16px;--space-6:24px;--text-xs:12px;--text-sm:13px;--text-base:14px;--text-lg:18px;--text-xl:24px}" +
  // The page sits on the card's own surface, inside the card's padding.
  "html{background:transparent;padding:2px}table{border-collapse:collapse}" +
  "@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:0s!important;animation-iteration-count:1!important;transition-duration:0s!important;scroll-behavior:auto!important}}";

// `avalon` is a convenience for the page, never a control: the policy holds without it. Pages saved
// before the rename call it `kin`; no saved page is ever rewritten.
const AVALON_SCRIPT = `(function(){var root=document.documentElement,subs=[],sheet=document.getElementById("t3-theme");function token(n){return getComputedStyle(root).getPropertyValue(n).trim();}function dark(){return getComputedStyle(root).colorScheme!=="light";}function still(){return window.matchMedia("(prefers-reduced-motion: reduce)").matches;}var avalon=window.avalon=window.kin={token:token,dark:dark,reducedMotion:still,colors:function(){return [1,2,3,4,5,6].map(function(i){return token("--chart-"+i);});},onTheme:function(fn){subs.push(fn);},echartsTheme:function(){var fg=token("--foreground"),muted=token("--muted-foreground"),line=token("--border"),surface=token("--card"),font=token("--font-sans"),text={color:fg,fontFamily:font},label={color:fg,textBorderWidth:0},axis={axisLine:{lineStyle:{color:line}},axisTick:{lineStyle:{color:line}},axisLabel:{color:muted},splitLine:{lineStyle:{color:line}},nameTextStyle:{color:muted}};return {darkMode:dark(),color:avalon.colors(),backgroundColor:"transparent",textStyle:text,title:{textStyle:{color:fg},subtextStyle:{color:muted}},legend:{textStyle:{color:muted},pageTextStyle:{color:muted}},tooltip:{backgroundColor:token("--popover")||surface,borderColor:line,textStyle:{color:token("--popover-foreground")||fg}},categoryAxis:axis,valueAxis:axis,logAxis:axis,timeAxis:axis,radar:{axisName:{color:muted},axisLine:{lineStyle:{color:line}},splitLine:{lineStyle:{color:line}},splitArea:{show:false}},visualMap:{textStyle:{color:muted}},dataZoom:{textStyle:{color:muted},borderColor:line},calendar:{dayLabel:{color:muted},monthLabel:{color:muted},yearLabel:{color:muted},itemStyle:{color:surface,borderColor:line}},treemap:{itemStyle:{borderColor:surface},label:label,upperLabel:{color:fg},breadcrumb:{itemStyle:{color:token("--muted"),borderColor:line,textStyle:{color:fg}},emphasis:{itemStyle:{color:token("--accent")}}}},sunburst:{label:label,itemStyle:{borderColor:surface}},sankey:{label:label,lineStyle:{color:"gradient",opacity:0.35}},graph:{label:label,lineStyle:{color:line}},tree:{label:label,lineStyle:{color:line}},funnel:{label:label,itemStyle:{borderColor:surface}},pie:{label:label,itemStyle:{borderColor:surface}},gauge:{axisLabel:{color:muted},title:{color:muted},detail:{color:fg}},heatmap:{label:label}};},echarts:function(el,option){if(typeof el==="string")el=document.querySelector(el);var chart;function draw(){if(chart)chart.dispose();["avalon","kin"].forEach(function(n){window.echarts.registerTheme(n,avalon.echartsTheme());});chart=window.echarts.init(el,"avalon");var o=typeof option==="function"?option(avalon):option,base={animation:!still()};for(var k in o)base[k]=o[k];chart.setOption(base);}draw();subs.push(draw);if(window.ResizeObserver)new ResizeObserver(function(){chart.resize();}).observe(el);return {get chart(){return chart;},redraw:draw};},mermaid:function(selector){var nodes=[].slice.call(document.querySelectorAll(selector||".mermaid")),source=nodes.map(function(n){return n.textContent;});function draw(){nodes.forEach(function(n,i){n.removeAttribute("data-processed");n.textContent=source[i];});window.mermaid.initialize({startOnLoad:false,securityLevel:"strict",htmlLabels:false,theme:"base",themeVariables:{darkMode:dark(),background:token("--card"),primaryColor:token("--secondary"),primaryTextColor:token("--foreground"),primaryBorderColor:token("--border"),lineColor:token("--muted-foreground"),secondaryColor:token("--muted"),tertiaryColor:token("--card"),textColor:token("--foreground"),fontFamily:token("--font-sans"),fontSize:"14px"}});return window.mermaid.run({nodes:nodes});}subs.push(draw);return draw();}};if(sheet&&window.MutationObserver)new MutationObserver(function(){subs.slice().forEach(function(fn){try{fn();}catch(e){}});}).observe(sheet,{childList:true,characterData:true,subtree:true});document.addEventListener("securitypolicyviolation",function(e){var u;if(!/^(?:img|font|style|media|connect)-src/.test(e.effectiveDirective||""))return;try{u=new URL(e.blockedURI);}catch(x){return;}if(/^https?:$/.test(u.protocol)&&window.parent!==window)window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(BLOCKED_METHOD)},params:{host:u.hostname}},"*");});var blobs=new Map(),mk=URL.createObjectURL,ac=HTMLAnchorElement.prototype.click;URL.createObjectURL=function(o){var u=mk.call(URL,o);if(o instanceof Blob)blobs.set(u,o);return u;};function blobOf(href){var m,t;if(blobs.has(href))return blobs.get(href);m=/^data:([^,]*?)(;base64)?,([\\s\\S]*)$/.exec(href);if(!m)return null;try{t=m[2]?atob(m[3]):decodeURIComponent(m[3]);}catch(x){return null;}return new Blob([Uint8Array.from(t,function(c){return c.charCodeAt(0)&255;})],{type:m[1].split(";")[0]||"application/octet-stream"});}function hand(name,blob){var r;if(blob.size>${AVALON_VISUAL_MAX_SAVE_BYTES})return;r=new FileReader();r.onload=function(){var v=String(r.result);window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(SAVE_METHOD)},params:{name:String(name||"download").slice(0,200),mimeType:blob.type||"application/octet-stream",data:v.slice(v.indexOf(",")+1)}},"*");};r.readAsDataURL(blob);}function caught(a){var b;if(!a.hasAttribute("download"))return false;b=blobOf(a.getAttribute("href")||"");if(!b)return false;hand(a.getAttribute("download")||"download",b);return true;}document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[download]"):null;if(a&&caught(a))e.preventDefault();},true);HTMLAnchorElement.prototype.click=function(){if(!this.isConnected&&caught(this))return;return ac.call(this);};avalon.save=function(name,data,type){hand(name,data instanceof Blob?data:new Blob([data],{type:type||"text/plain"}));};})();`;

/**
 * A page inherits the reader's theme, so a card it fills with a fixed pale colour takes the dark
 * theme's light words and can't be read; the light theme does the same over a fixed dark fill. Text
 * still in the theme's own ink takes one that reads on what is really behind it. A colour the page
 * chose, and words over a picture, are left alone.
 */
const AVALON_INK_CSS =
  "[data-avalon-ink=dark]{color:#18181b!important}[data-avalon-ink=dark-muted]{color:#52525b!important}[data-avalon-ink=light]{color:#fafafa!important}[data-avalon-ink=light-muted]{color:#d4d4d8!important}[data-avalon-ink]{transition:none!important}";
const AVALON_INK_SCRIPT = `(function(){
var root=document.documentElement,INK={dark:"#18181b","dark-muted":"#52525b",light:"#fafafa","light-muted":"#d4d4d8"},
THEME=["--foreground","--card-foreground","--popover-foreground","--secondary-foreground","--accent-foreground","--muted-foreground"],
MOST=4000,seen={},ctx=null,left=0,waiting=false;
function drawing(){var c;if(!ctx){c=document.createElement("canvas");c.width=c.height=1;ctx=c.getContext("2d",{willReadFrequently:true});}return ctx!==null;}
function rgba(v){var d;if(seen[v])return seen[v];ctx.clearRect(0,0,1,1);ctx.fillStyle="#000";ctx.fillStyle=v;ctx.fillRect(0,0,1,1);d=ctx.getImageData(0,0,1,1).data;return seen[v]=[d[0],d[1],d[2],d[3]/255];}
function over(top,base){return [0,1,2].map(function(i){return top[i]*top[3]+base[i]*(1-top[3]);}).concat(1);}
function light(c){var l=c.slice(0,3).map(function(n){n/=255;return n<=0.03928?n/12.92:Math.pow((n+0.055)/1.055,2.4);});return 0.2126*l[0]+0.7152*l[1]+0.0722*l[2];}
function contrast(a,b){var x=light(a),y=light(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}
function read(){
var page=getComputedStyle(root),base=rgba(page.getPropertyValue("--background").trim()||"#000"),own={},fills=new Map(),done=new Set(),marks=[],walk,node,el,style,ink,fill,reads,tone,muted;
THEME.forEach(function(n){var v=page.getPropertyValue(n).trim();if(v)own[rgba(v).join()]=n==="--muted-foreground";});
Object.keys(INK).forEach(function(n){own[rgba(INK[n]).join()]=/muted/.test(n);});
function behind(el){var under,s,c,g,stops;if(!el)return base;if(fills.has(el))return fills.get(el);under=behind(el.parentElement);s=getComputedStyle(el);c=rgba(s.backgroundColor);under=c[3]>0.95?c:under&&over(c,under);
if(s.backgroundImage!=="none"){g=/url\\(/.test(s.backgroundImage)?null:s.backgroundImage.match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\\([^()]*\\)/g);
stops=g&&g.map(rgba);
// A see-through wash over a picture is still a picture.
under=!stops||(!under&&stops.some(function(one){return one[3]<=0.95;}))?null:stops.reduce(function(sum,one,i){var full=under?over(one,under):one;return sum.map(function(n,at){return (n*i+full[at])/(i+1);});},[0,0,0,1]);}
fills.set(el,under);return under;}
walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(done.size<MOST&&(node=walk.nextNode())){el=node.parentElement;if(!el||done.has(el)||!/\\S/.test(node.data))continue;done.add(el);if(el.namespaceURI!=="http://www.w3.org/1999/xhtml"||/^(?:script|style|template|noscript)$/.test(el.localName))continue;
style=getComputedStyle(el);ink=rgba(style.color);muted=own[ink.join()];if(muted===undefined)continue;fill=behind(el);if(!fill)continue;reads=(light(fill)>0.18)===(light(base)>0.18)?3:4.5;if(contrast(over(ink,fill),fill)>=reads)continue;
tone=contrast(rgba(INK.dark),fill)>=contrast(rgba(INK.light),fill)?"dark":"light";if(muted&&contrast(rgba(INK[tone+"-muted"]),fill)>=4.5)tone+="-muted";
if(el.getAttribute("data-avalon-ink")!==tone)marks.push([el,tone]);}
marks.forEach(function(one){one[0].setAttribute("data-avalon-ink",one[1]);});return marks.length>0;}
// What sits inside a corrected card inherits its new ink, so it is read again.
// Every ink goes back first: a class may have given the words their own colour, which ours would
// hide. Inked words don't transition, so none is read halfway from one colour to another.
function inks(q){return [].slice.call(document.querySelectorAll(q));}
function settle(){var i;if(!document.body||!drawing())return;inks("[data-avalon-ink]").forEach(function(el){el.setAttribute("data-avalon-ink","");});for(i=0;i<4&&read();i++);inks("[data-avalon-ink='']").forEach(function(el){el.removeAttribute("data-avalon-ink");});}
function again(){left=40;settle();}
// A page that never stops changing is read less often, not left with an ink that no longer fits.
function soon(){if(waiting)return;waiting=true;left-=1;setTimeout(function(){waiting=false;settle();},left<0?2000:200);}
function start(){again();new MutationObserver(soon).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["class"]});document.addEventListener("transitionend",function(e){if(/^background/.test(e.propertyName))soon();},true);}
window.avalon.onTheme(again);if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();
})();`;

const AVALON_MARKUP = `<style id="avalon-visual">${AVALON_CSS}${AVALON_INK_CSS}</style><script>${AVALON_SCRIPT}</script><script>${AVALON_INK_SCRIPT}</script>`;

const SEALED_GLOBALS = [
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "mozRTCPeerConnection",
  "RTCDataChannel",
  "RTCSessionDescription",
  "RTCIceCandidate",
  "RTCRtpSender",
  "RTCRtpReceiver",
  "RTCRtpTransceiver",
  "RTCCertificate",
  "RTCDtlsTransport",
  "RTCIceTransport",
  "RTCSctpTransport",
  "RTCPeerConnectionIceEvent",
  "RTCEncodedAudioFrame",
  "RTCEncodedVideoFrame",
  // Its output is markup no string check sees.
  "XSLTProcessor",
];

// WebKit preconnects a <link> the moment it is inserted, with no policy check, so none may exist.
// Frames would be a second realm with the globals above. A `meta` counts when it has http-equiv.
const SEALED_ELEMENTS = ["link", "iframe", "frame", "object", "embed", "fencedframe", "portal"];
const RAW_TEXT_ELEMENTS = [
  "script",
  "style",
  "xmp",
  "noembed",
  "noframes",
  "noscript",
  "textarea",
  "title",
  "plaintext",
];
/** The page loads Avalon's own files from these paths and nowhere else on Avalon. */
export const AVALON_VISUAL_FILE_ROUTE = "/api/assets";
/** Avalon's pinned fonts, public and the same on every host, under the path a page may load from. */
export const AVALON_VISUAL_FONT_ROUTE = `${AVALON_VISUAL_FILE_ROUTE}/avalon-fonts`;
/** The files of `AvalonToolchain`'s pinned fonts a page may name; a test there holds the two together. */
export const AVALON_VISUAL_FONTS = [
  { family: "Poppins", weight: 400, file: "Poppins-Regular.ttf" },
  { family: "Poppins", weight: 700, file: "Poppins-Bold.ttf" },
  { family: "Mukta", weight: 400, file: "Mukta-Regular.ttf" },
  { family: "Mukta", weight: 700, file: "Mukta-Bold.ttf" },
] as const;
/** In a page, the company's logo: its file where there is one, an empty picture where not. */
const AVALON_BRAND_LOGO = "avalon-brand:logo";
/** The company's brand as documents use it; each part absent falls back to the theme. */
export interface AvalonVisualBrand {
  readonly primary: string | null;
  readonly secondary: string | null;
  readonly font: string | null;
  /** The logo's URL: a `data:` image or a path on Avalon. */
  readonly logo: string | null;
}
export interface AvalonVisualLook {
  readonly brand?: AvalonVisualBrand | undefined;
  /** A picture fills its frame edge to edge on the theme's background, rather than a card's. */
  readonly picture?: boolean | undefined;
  /**
   * Served to readers: the page writes its markup only inside a frame, so opened on its own
   * (where nothing holds its navigation) it is empty. The picture renderer loads it top-level.
   */
  readonly framed?: boolean | undefined;
}
const BLANK_LOGO =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxIiBoZWlnaHQ9IjEiLz4=";
// Fonts only Typst carries are named first, for a host that has them, then the closest stack.
const FONT_STACKS: Readonly<Record<string, string>> = {
  Poppins: '"Poppins",var(--font-sans)',
  Mukta: '"Mukta",var(--font-sans)',
  "Libertinus Serif": '"Libertinus Serif",Georgia,"Times New Roman",serif',
  "New Computer Modern": '"New Computer Modern",Georgia,"Times New Roman",serif',
  "DejaVu Sans Mono": '"DejaVu Sans Mono",var(--font-mono)',
};
const BRAND_COLOR = /^#[0-9a-fA-F]{6}$/;
const BRAND_LOGO_URL =
  /^(?:data:image\/(?:png|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}|\/[A-Za-z0-9_./-]+)$/;

/** The look's own sheet: Avalon's fonts, the brand's variables and, for a picture, its frame. */
function lookSheet(look: AvalonVisualLook): string {
  const brand = look.brand;
  const color = (value: string | null | undefined, fallback: string) =>
    value != null && BRAND_COLOR.test(value) ? value : fallback;
  const font = brand?.font != null ? FONT_STACKS[brand.font] : undefined;
  return (
    AVALON_VISUAL_FONTS.map(
      (one) =>
        `@font-face{font-family:"${one.family}";font-weight:${one.weight};font-style:normal;font-display:block;src:url("${AVALON_VISUAL_FONT_ROUTE}/${one.file}") format("truetype")}`,
    ).join("") +
    `:root{--brand-primary:${color(brand?.primary, "var(--primary)")};--brand-secondary:${color(brand?.secondary, "var(--chart-2)")};--brand-font:${font ?? "var(--font-sans)"}}` +
    // A page sizes its logo before it knows there is none; the empty one keeps no space.
    `img[src="${BLANK_LOGO}"]{display:none!important}` +
    (look.picture === true
      ? "html{padding:0;background:var(--background);overflow:hidden}body{margin:0}"
      : "")
  );
}

/** What a page saved before the rename names in its markup, in today's names. */
const withTodaysNames = (html: string) =>
  html
    .replaceAll("kin-brand:logo", AVALON_BRAND_LOGO)
    .replaceAll("/api/kin/visual-lib/", `${AVALON_VISUAL_LIBRARY_ROUTE}/`);

/** `avalon-brand:logo` as the brand's logo, or an empty picture: never a load that leaves Avalon. */
function withLogo(html: string, brand: AvalonVisualBrand | undefined): string {
  const logo = brand?.logo;
  return html.replaceAll(
    AVALON_BRAND_LOGO,
    logo != null && BRAND_LOGO_URL.test(logo) ? logo : BLANK_LOGO,
  );
}
// Sinks and creators the prelude knows; any other method whose name says HTML is closed.
const KNOWN_HTML_METHODS = [
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "setHTMLUnsafe",
  "setHTML",
  "getHTML",
  "parseHTMLUnsafe",
  "parseHTML",
];

/**
 * The page's first script. It removes WebRTC and keeps every `<link>`, frame and http-equiv `<meta>`
 * unconnected: markup reaches a parser only scrubbed, and each insertion checks its node. Only the
 * page document's own `document.write` reaches the parser, so no tag is assembled across calls.
 * It takes its natives before any other script runs, so a page cannot blind it.
 */
export const AVALON_VISUAL_PRELUDE = `(function(){"use strict";
var W=window,D=document,O=Object,A=Reflect.apply,DP=O.defineProperty,GD=O.getOwnPropertyDescriptor,S=String,TE=TypeError,WM=WeakMap,
X="http://www.w3.org/1999/xhtml",SEALED=${JSON.stringify(SEALED_ELEMENTS)},RAW=${JSON.stringify(RAW_TEXT_ELEMENTS)},KNOWN=${JSON.stringify(KNOWN_HTML_METHODS)},
SP=S.prototype,lower=SP.toLowerCase,code=SP.charCodeAt,cut=SP.slice,find=SP.indexOf,last=SP.lastIndexOf,test=RegExp.prototype.test,AP=Array.prototype,pos=AP.indexOf,join=AP.join,names=O.getOwnPropertyNames,
LOC=W.location,proto=LOC.protocol,host=LOC.host,hostname=LOC.hostname;
function call(f,t,a){return A(f,t,a||[]);}
function low(v){return call(lower,S(v));}
function one(list,v){return call(pos,list,[v])!==-1;}
function acc(p,n){return (p&&GD(p,n))||{};}
function gone(o,n){try{DP(o,n,{configurable:false,enumerable:false,get:function(){return undefined;},set:function(){}});}catch(e){}}
${JSON.stringify(SEALED_GLOBALS)}.forEach(function(n){gone(W,n);});
["mediaDevices","getUserMedia","webkitGetUserMedia","mozGetUserMedia"].forEach(function(n){gone(Navigator.prototype,n);});
var NP=Node.prototype,EP=Element.prototype,DcP=Document.prototype,FP=DocumentFragment.prototype,
gType=acc(NP,"nodeType").get,gFirst=acc(NP,"firstChild").get,gLastChild=acc(NP,"lastChild").get,gNext=acc(NP,"nextSibling").get,gParent=acc(NP,"parentNode").get,gConnected=acc(NP,"isConnected").get,rm=NP.removeChild,ins=NP.insertBefore,swap=NP.replaceChild,
gLocal=acc(EP,"localName").get,gNs=acc(EP,"namespaceURI").get,gAttrs=acc(EP,"attributes").get,gShadow=acc(EP,"shadowRoot").get,setAttr=EP.setAttribute,
gMapLen=acc(NamedNodeMap.prototype,"length").get,mapItem=NamedNodeMap.prototype.item,gAttrLocal=acc(Attr.prototype,"localName").get,gAttrValue=acc(Attr.prototype,"value").get,
gContent=acc(HTMLTemplateElement.prototype,"content").get,gRoot=acc(DcP,"documentElement").get,gBody=acc(DcP,"body").get,gHead=acc(DcP,"head").get,gCurrent=acc(DcP,"currentScript").get,
gText=acc(NP,"textContent").get,setText=acc(NP,"textContent").set,setAsync=acc(HTMLScriptElement.prototype,"async").set,
IH=GD(EP,"innerHTML")||acc(HTMLElement.prototype,"innerHTML"),OH=GD(EP,"outerHTML")||acc(HTMLElement.prototype,"outerHTML"),
mkEl=DcP.createElement,Parser=W.DOMParser,pfs=Parser.prototype.parseFromString,parser=new Parser(),queryAll=FP.querySelectorAll,listLen=acc(NodeList.prototype,"length").get,item=NodeList.prototype.item,
MO=W.MutationObserver,watch=MO.prototype.observe,gAdded=acc(MutationRecord.prototype,"addedNodes").get,
marks=new WM(),markGet=WM.prototype.get,markSet=WM.prototype.set,
TT=W.trustedTypes,avalon=null,avalonHTML=null;
function trusted(s){return avalon?call(avalonHTML,avalon,[s]):s;}
function html(n){return call(gType,n)===1&&call(gNs,n)===X;}
function equiv(n){var m=call(gAttrs,n),i,l=m?call(gMapLen,m):0;for(i=0;i<l;i++)if(low(call(gAttrLocal,call(mapItem,m,[i])))==="http-equiv")return true;return false;}
function sealed(n){var name;if(!html(n))return false;name=call(gLocal,n);return one(SEALED,name)||(name==="meta"&&equiv(n));}
function after(n,root){var s;while(n&&n!==root){s=call(gNext,n);if(s)return s;n=call(gParent,n);}return null;}
function clean(root){var n=call(gFirst,root),c,r;while(n){if(sealed(n)){c=after(n,root);call(rm,call(gParent,n),[n]);n=c;}else{if(call(gType,n)===1){if(html(n)&&call(gLocal,n)==="template")clean(call(gContent,n));r=call(gShadow,n);if(r)clean(r);}c=call(gFirst,n);n=c||after(n,root);}}return root;}
function ws(c){return c===9||c===10||c===12||c===13||c===32;}
function ends(c){return c!==c||ws(c)||c===47||c===62;}
function named(s,i,name){var j,c;for(j=0;j<name.length;j++){c=call(code,s,[i+1+j]);if(c>=65&&c<=90)c+=32;if(c!==call(code,name,[j]))return false;}return ends(call(code,s,[i+1+j]));}
// The tokenizer's own reading of a start tag's attributes, from just past its name.
function equivTag(s,j){var n=s.length,c,k,from;for(;;){while(j<n&&(ws(c=call(code,s,[j]))||c===47))j++;if(j>=n||c===62)return false;from=j++;while(j<n&&!(ws(c=call(code,s,[j]))||c===47||c===62||c===61))j++;if(low(call(cut,s,[from,j]))==="http-equiv")return true;while(j<n&&ws(call(code,s,[j])))j++;if(j<n&&call(code,s,[j])===61){j++;while(j<n&&ws(call(code,s,[j])))j++;c=call(code,s,[j]);if(c===34||c===39){k=call(find,s,[c===34?'"':"'",j+1]);if(k===-1)return false;j=k+1;}else if(c===62)return false;else while(j<n&&!(ws(c=call(code,s,[j]))||c===62))j++;}}}
function opens(s,i){var k;for(k=0;k<SEALED.length;k++)if(named(s,i,SEALED[k]))return true;return named(s,i,"meta")&&equivTag(s,i+5);}
function risky(s){var i=-1;for(;;){i=call(find,s,["<",i+1]);if(i===-1)return false;if(opens(s,i))return true;}}
function neutral(s){var out="",from=0,i=-1;for(;;){i=call(find,s,["<",i+1]);if(i===-1)break;if(opens(s,i)){out+=call(cut,s,[from,i])+"&lt;";from=i+1;}}return out+call(cut,s,[from]);}
function scrub(v,whole){var s=S(v),d,t;if(!risky(s))return s;
if(whole){d=call(pfs,parser,[trusted(s),"text/html"]);clean(d);s=call(OH.get,call(gRoot,d));}
else{t=call(mkEl,D,["template"]);call(IH.set,t,[trusted(s)]);clean(call(gContent,t));s=call(IH.get,t);}
return neutral(s);}
// Checked before a node joins any tree: a sealed one is left out, anything else loses its sealed nodes.
function admit(n){var t;if(n===null||typeof n!=="object")return true;try{t=call(gType,n);}catch(e){return true;}if(sealed(n))return false;if(t===1||t===11||t===9)clean(n);return true;}
function lock(p,n,d){try{d.configurable=false;d.enumerable=true;if("value" in d)d.writable=false;DP(p,n,d);}catch(e){}}
function wrap(p,n,make){var f=p&&GD(p,n);if(f&&typeof f.value==="function")lock(p,n,{value:make(f.value)});}
function first(p,n,miss){wrap(p,n,function(f){return function(node){var a=[],i;for(i=0;i<arguments.length;i++)a[i]=arguments[i];if(!admit(node))return miss?a[1]:node;return call(f,this,a);};});}
function every(p,n){wrap(p,n,function(f){return function(){var a=[],i;for(i=0;i<arguments.length;i++)if(admit(arguments[i]))a[a.length]=arguments[i];return call(f,this,a);};});}
function sink(p,n){var d=p&&GD(p,n),set=d&&d.set;if(set)lock(p,n,{get:d.get,set:function(v){var s=S(v);call(set,this,[trusted(html(this)&&one(RAW,call(gLocal,this))?neutral(s):scrub(s,false))]);}});}
function local(q){var s=S(q);return low(call(cut,s,[call(last,s,[":"])+1]));}
if(TT&&typeof TT.createPolicy==="function"){try{avalon=TT.createPolicy("avalon",{createHTML:function(s){return s;}});avalonHTML=avalon.createHTML;}catch(e){avalon=null;}
if(avalon)try{TT.createPolicy("default",{createHTML:function(s,t,where){var k=low(where);return scrub(s,call(find,k,["write"])!==-1||call(find,k,["parse"])!==-1);},createScript:function(s){return s;},createScriptURL:function(s){return s;}});}catch(e){}}
sink(EP,"innerHTML");sink(HTMLElement.prototype,"innerHTML");sink(EP,"outerHTML");sink(HTMLElement.prototype,"outerHTML");sink(W.ShadowRoot&&ShadowRoot.prototype,"innerHTML");
wrap(EP,"insertAdjacentHTML",function(f){return function(where,v){return call(f,this,[where,trusted(scrub(v,false))]);};});
wrap(Range.prototype,"createContextualFragment",function(f){return function(v){return clean(call(f,this,[trusted(scrub(v,false))]));};});
[EP,W.ShadowRoot&&ShadowRoot.prototype].forEach(function(p){wrap(p,"setHTMLUnsafe",function(f){return function(v,o){return call(f,this,[trusted(scrub(v,false)),o]);};});wrap(p,"setHTML",function(f){return function(v,o){return call(f,this,[scrub(v,false),o]);};});});
["parseHTMLUnsafe","parseHTML"].forEach(function(n){wrap(Document,n,function(f){return function(v,o){return clean(call(f,this,[trusted(scrub(v,true)),o]));};});});
wrap(Parser.prototype,"parseFromString",function(f){return function(v,type){return clean(call(f,this,[trusted(S(v)),S(type)]));};});
wrap(DcP,"execCommand",function(f){return function(c,ui,v){var n=S(c);return call(f,this,low(n)==="inserthtml"?[n,ui,scrub(v,false)]:[n,ui,v]);};});
[EP,HTMLElement.prototype,W.ShadowRoot&&ShadowRoot.prototype,DcP,Document,FP,HTMLTemplateElement.prototype,Range.prototype].forEach(function(p){if(p)names(p).forEach(function(n){var d=GD(p,n);if(d&&typeof d.value==="function"&&call(test,/html/i,[n])&&!one(KNOWN,n))lock(p,n,{value:function(){throw new TE("avalon: not here");}});});});
// A page's own writes: each call alone, scrubbed and placed after the script that made it.
function revive(f){var l=call(queryAll,f,["script"]),i,old,n,m,j,a;for(i=call(listLen,l)-1;i>=0;i--){old=call(item,l,[i]);if(!html(old))continue;n=call(mkEl,D,["script"]);m=call(gAttrs,old);for(j=0;j<call(gMapLen,m);j++){a=call(mapItem,m,[j]);call(setAttr,n,[call(gAttrLocal,a),call(gAttrValue,a)]);}call(setAsync,n,[false]);call(setText,n,[call(gText,old)]);call(swap,call(gParent,old),[n,old]);}return f;}
function place(doc,s){var t=call(mkEl,D,["template"]),f,cur=doc===D?call(gCurrent,D):null,at,parent,end;call(IH.set,t,[trusted(scrub(s,false))]);f=revive(clean(call(gContent,t)));end=call(gLastChild,f);
if(cur&&call(gConnected,cur)){at=call(markGet,marks,[cur]);if(!at||!call(gParent,at))at=cur;parent=call(gParent,at);if(parent){call(ins,parent,[f,call(gNext,at)]);if(end)call(markSet,marks,[cur,end]);return;}}
parent=call(gBody,doc)||call(gRoot,doc);if(parent)call(ins,parent,[f,null]);}
function policy(extra){var self=proto+"//"+host,files=self+${JSON.stringify(AVALON_VISUAL_FILE_ROUTE)}+"/",more=call(test,/^(?:https:(?:\\/\\/[a-z0-9.-]+)? ?)*$/,[extra])?" "+extra:"";
return "script-src 'unsafe-inline' 'unsafe-eval' "+self+${JSON.stringify(AVALON_VISUAL_LIBRARY_ROUTE)}+"/; img-src data: blob: "+files+more+"; font-src data: "+files+more+"; media-src data: blob: "+files+more;}
var own=true;
[DcP,W.HTMLDocument&&HTMLDocument.prototype].forEach(function(p){["write","writeln"].forEach(function(n){wrap(p,n,function(f){return function(){var a=[],i,m;for(i=0;i<arguments.length;i++)a[a.length]=S(arguments[i]);
if(own&&this===D&&n==="write"){own=false;
// 'self' as the paths the page needs, from the address it was loaded from; IPv6 hosts cannot be written in a policy.
if(call(test,/^https?:$/,[proto])&&!call(test,/[\\[:]/,[hostname])){call(f,D,[trusted('<meta http-equiv="Content-Security-Policy" content="'+policy(a.length>1?a[1]:"")+'">')]);m=call(gHead,D);clean(m||D);}
return call(f,D,[trusted(scrub(a[0]===undefined?"":a[0],true))]);}
place(this,call(join,a,[""])+(n==="writeln"?"\\n":""));};});});});
[DcP,W.HTMLDocument&&HTMLDocument.prototype].forEach(function(p){wrap(p,"open",function(){return function(u,name,features){return arguments.length>2?null:this;};});wrap(p,"close",function(){return function(){};});});
wrap(DcP,"createElement",function(f){return function(n,o){var s=S(n);return call(f,this,[one(SEALED,low(s))?"avalon-blocked":s,o]);};});
wrap(DcP,"createElementNS",function(f){return function(ns,q,o){var u=ns==null?ns:S(ns),s=S(q);return call(f,this,[u,u===X&&one(SEALED,local(s))?"avalon-blocked":s,o]);};});
wrap(DOMImplementation.prototype,"createDocument",function(f){return function(ns,q,t){var u=ns==null?ns:S(ns),s=q==null?q:S(q);return call(f,this,[u,u===X&&s&&one(SEALED,local(s))?"avalon-blocked":s,t]);};});
wrap(W.CustomElementRegistry&&CustomElementRegistry.prototype,"define",function(f){return function(n,c,o){var e=o==null?undefined:o.extends,s=e===undefined?e:S(e);if(s!==undefined&&(one(SEALED,low(s))||low(s)==="meta"))throw new TE("avalon: not here");return call(f,this,[n,c,s===undefined?o:{extends:s}]);};});
first(NP,"appendChild");first(NP,"insertBefore");first(NP,"replaceChild",true);
[EP,DcP,FP].forEach(function(p){every(p,"append");every(p,"prepend");every(p,"replaceChildren");first(p,"moveBefore");});
[EP,W.CharacterData&&CharacterData.prototype,W.DocumentType&&DocumentType.prototype].forEach(function(p){every(p,"before");every(p,"after");every(p,"replaceWith");});
wrap(EP,"insertAdjacentElement",function(f){return function(where,n){return admit(n)?call(f,this,[where,n]):null;};});
first(Range.prototype,"insertNode");first(Range.prototype,"surroundContents");
(function(){var d=GD(DcP,"body");if(d&&d.set)lock(DcP,"body",{get:d.get,set:function(n){if(admit(n))call(d.set,this,[n]);}});})();
// An http-equiv attribute is never set; a meta is only ever inserted without one. A name is made
// text once and that text is what the native call gets, so it cannot read differently there.
function attr(s){return low(local(s))==="http-equiv";}
wrap(EP,"setAttribute",function(f){return function(q,v){var s=S(q);if(attr(s))return;return call(f,this,[s,v]);};});
wrap(EP,"setAttributeNS",function(f){return function(ns,q,v){var s=S(q);if(attr(s))return;return call(f,this,[ns,s,v]);};});
wrap(EP,"toggleAttribute",function(f){return function(q,force){var s=S(q);if(attr(s))return false;return call(f,this,arguments.length>1?[s,force]:[s]);};});
[[EP,"setAttributeNode"],[EP,"setAttributeNodeNS"],[NamedNodeMap.prototype,"setNamedItem"],[NamedNodeMap.prototype,"setNamedItemNS"]].forEach(function(e){wrap(e[0],e[1],function(f){return function(a){if(a&&attr(call(gAttrLocal,a)))return null;return call(f,this,[a]);};});});
(function(){var d=GD(HTMLMetaElement.prototype,"httpEquiv");if(d&&d.set)lock(HTMLMetaElement.prototype,"httpEquiv",{get:d.get,set:function(){}});})();
// What the reader pastes or drops arrives as text or through the scrubbed insertHTML path.
(function(){var EvP=Event.prototype,prevent=EvP.preventDefault,gPrevented=acc(EvP,"defaultPrevented").get,gClip=acc(W.ClipboardEvent&&ClipboardEvent.prototype,"clipboardData").get,gDrag=acc(W.DragEvent&&DragEvent.prototype,"dataTransfer").get,getData=W.DataTransfer&&DataTransfer.prototype.getData,exec=GD(DcP,"execCommand").value;
["paste","drop"].forEach(function(type){W.addEventListener(type,function(e){var t,h;if(!getData||call(gPrevented,e))return;try{t=type==="paste"?gClip&&call(gClip,e):gDrag&&call(gDrag,e);h=t?call(getData,t,["text/html"]):"";}catch(x){return;}if(!h)return;call(prevent,e);if(type==="paste")call(exec,D,["insertHTML",false,h]);},true);});})();
call(watch,new MO(function(m){var i,j,l,n,p;for(i=0;i<m.length;i++){l=call(gAdded,m[i]);for(j=call(listLen,l)-1;j>=0;j--){n=call(item,l,[j]);if(sealed(n)){p=call(gParent,n);if(p)call(rm,p,[n]);}else if(call(gType,n)===1)clean(n);}}}),[D,{childList:true,subtree:true}]);
})();`;

/** What a reader's page checks before writing its markup: that it sits in a frame. */
export const AVALON_VISUAL_FRAMED_GUARD = "if(window.parent!==window)";

const LEADING_DOCTYPE = /^\uFEFF?\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)*<!doctype[^>]*>/i;
const THEME_SHEET = '<style id="t3-theme">';

/**
 * T3's theme bootstrap, then Avalon's tokens and helper, ahead of anything the agent wrote. The
 * agent's markup reaches the parser only through the prelude's `document.write`, which takes out
 * what must not exist with the browser's own parser, so no string reading of ours can disagree.
 * `outside` is what the response's policy allows; the page's own policy repeats it.
 */
export function avalonVisualPageDocument(
  html: string,
  outside: AvalonVisualOutside = [],
  look: AvalonVisualLook = {},
): string {
  const page = injectHtmlRenderBootstrap(withLogo(withTodaysNames(html), look.brand));
  const sheet = page.indexOf(THEME_SHEET);
  const close = sheet === -1 ? -1 : page.indexOf("</script>", sheet);
  const themed =
    close === -1
      ? page
      : page.slice(0, close + "</script>".length) +
        AVALON_MARKUP +
        `<style id="avalon-look">${lookSheet(look)}</style>` +
        page.slice(close + "</script>".length);
  const doctype = LEADING_DOCTYPE.exec(themed);
  const at = doctype === null ? 0 : doctype[0].length;
  const markup = JSON.stringify(themed.slice(at)).replace(/</g, "\\u003c");
  const allowed = outsideSources(outside);
  const guard = look.framed === true ? AVALON_VISUAL_FRAMED_GUARD : "";
  // Nothing the agent wrote lands outside the write: a comment a browser closes early (`<!-->`)
  // ahead of its doctype would run a script before the prelude and the guard.
  return `${doctype === null ? "" : "<!doctype html>"}<script>${AVALON_VISUAL_PRELUDE}</script><script>${guard}document.write(${markup},${JSON.stringify(allowed.join(" "))})</script>`;
}

/** What a page or a picture may hold: sealed, Avalon's libraries, the theme and the brand. */
const AVALON_VISUAL_PAGE_BASE = [
  "It runs sealed, with no network: put the data in the page. No fetch, CDN script, or remote image, font or stylesheet (the owner is told the host); CSS goes in <style>; <link>, <iframe>, <object> and <embed> are removed. The only outside scripts, exactly as written:",
  `${avalonVisualLibraryTag(AVALON_VISUAL_LIBRARIES[0])} (any chart), then avalon.echarts("#c", option) on an element with a fixed pixel height; leave text, axis and background colours unset.`,
  `${avalonVisualLibraryTag(AVALON_VISUAL_LIBRARIES[1])} (diagrams from text), then <pre class="mermaid">flowchart LR; Visit-->Paid</pre><script>avalon.mermaid()</script>.`,
  `${avalonVisualLibraryTag(AVALON_VISUAL_LIBRARIES[2])} (custom SVG, map shapes from GeoJSON in the page).`,
  "Use theme variables, not fixed colours: text in --foreground or --muted-foreground; fills --background, --muted, --card; --border, --primary, --accent, --destructive, --success, --warning, --chart-1 to --chart-6, --radius, --font-sans, --space-1 to --space-6; in script avalon.colors() is the chart colours and avalon.dark() the theme.",
  `The brand is --brand-primary, --brand-secondary, --brand-font and <img src="${AVALON_BRAND_LOGO}">. A file sent in this chat shows by its id: <img src="${AVALON_VISUAL_FILE_SCHEME}ATTACHMENT_ID">; an image of your own is a data: URL.`,
].join("\n");

/** The agent-facing account of a page in the chat: the base, then the chat frame. */
export const AVALON_VISUAL_PAGE_GUIDE = [
  AVALON_VISUAL_PAGE_BASE,
  "Make one when told to, else if layout beats two lines. Figures, tables or cards first, short labels, no prose. Every required fact once; then aim for 120 visible words, 5 sections.",
  "Phone first: about 300px wide (680px on desktop), in a card that shows the title. Give html and body no background, border, title heading or side padding; fluid widths, a wide table in its own overflow-x:auto box, height from content (no vh or height:100%). No looping animation. Links open on tap and confirm; avalon.save(fileName, data, mimeType) on tap saves CSV, text, JSON, PDF, PNG or SVG.",
].join("\n");

// What a chat page may show at rest before it goes back to the agent. The guide above aims for 120
// words in 5 sections; these leave room for a brief of many cards, and a table's rows never count.
const AVALON_VISUAL_MAX_WORDS = 300;
/** Words in blocks of `PROSE_BLOCK` words or more, in a table or out of one. */
const AVALON_VISUAL_MAX_PROSE_WORDS = 150;
const AVALON_VISUAL_MAX_SECTIONS = 6;
const PROSE_BLOCK = 20;
/** A block this long is a sentence to read, not a label. */
const SENTENCE_BLOCK = 12;
/** A shorter sentence can be on the page and beside it by chance. */
const REPEATED_CAPTION = 8;

const nameSet = (list: string): ReadonlySet<string> => new Set(list.split(" "));
const NEVER_TEXT = nameSet("script style template noscript title textarea xmp noembed noframes");
const VOID_ELEMENTS = nameSet("area base br col embed hr img input link meta source track wbr");
/** Tags inside a run of text; a side-by-side one ends the word, and any other ends the block. */
const JOINS_TEXT = nameSet("a abbr b code em i mark s small strong sub sup time u wbr");
const SIDE_BY_SIDE = nameSet("button img input label span");
/** Anything that shows facts as more than a paragraph; a script may draw, so it counts. */
const DRAWS = nameSet(
  "audio button canvas details dl figure img input meter ol picture progress script select svg table textarea ul video",
);

const TAG_NAME = /[a-z][^\s/>]*/y;
const TAG_ATTRIBUTE = /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)))?/y;
/** The tag at a `<`, as a browser reads it: a `>` in a quoted value doesn't end it. */
function tagAt(source: string, at: number) {
  const closing = source[at + 1] === "/";
  TAG_NAME.lastIndex = at + (closing ? 2 : 1);
  const name = TAG_NAME.exec(source)?.[0];
  if (name === undefined) return undefined;
  const attributes = new Map<string, string>();
  let end = TAG_NAME.lastIndex;
  const nextAttribute = () => {
    TAG_ATTRIBUTE.lastIndex = end;
    return TAG_ATTRIBUTE.exec(source);
  };
  // Every match takes at least a character, so the source's length bounds this.
  for (let attribute = nextAttribute(); attribute !== null; attribute = nextAttribute()) {
    end += attribute[0].length;
    const key = attribute[1]!;
    if (!attributes.has(key))
      attributes.set(key, attribute[2] ?? attribute[3] ?? attribute[4] ?? "");
  }
  const close = source.indexOf(">", end);
  end = close === -1 ? source.length : close + 1;
  return { name, closing, attributes, end, selfClosed: source[end - 2] === "/" };
}

const HIDES = /display\s*:\s*none|visibility\s*:\s*hidden/;
/**
 * Class and id names a page's own styles hide, such as a tab's panel. A rule for one screen or state
 * counts as well: what it hides is left out of every limit, but never makes a page empty or only prose.
 */
function hiddenNames(source: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (let at = source.indexOf("<style"); at !== -1; at = source.indexOf("<style", at)) {
    const close = source.indexOf("</style", at);
    const end = close === -1 ? source.length : close;
    for (const rule of source.slice(at, end).split("}")) {
      const body = rule.lastIndexOf("{");
      if (body === -1 || !HIDES.test(rule.slice(body))) continue;
      for (const selector of rule.slice(rule.lastIndexOf("{", body - 1) + 1, body).split(",")) {
        const name = /([.#][\w-]+)(?::not\([^()]*\))?$/.exec(selector.trim())?.[1];
        if (name !== undefined) names.add(name);
      }
    }
    at = end;
  }
  return names;
}

const wordsOf = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
/** Sentences as they compare: case, punctuation and entities apart. */
const sentenceKeys = (text: string) => {
  const keyed = (sentence: string) => {
    const words = wordsOf(sentence).map((word) =>
      word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
    );
    return { sentence, key: words.join(" "), words: words.length };
  };
  // A mark alone, as in "Paid. ✅", is no sentence: the whole text would then equal its own one.
  const sentences = text
    .trim()
    .split(/(?<=[.?!])\s+/)
    .map(keyed)
    .filter((one) => one.words > 0);
  return sentences.length > 1 ? [keyed(text.trim()), ...sentences] : sentences;
};

/** Text as a reader sees it, near enough to count: a space for a space entity, nothing for others. */
const withoutEntities = (text: string) =>
  text.replace(/&(?:nbsp|ensp|emsp|thinsp|#160|#xa0);/gi, " ").replace(/&#?[a-z0-9]{1,31};/gi, "");

export interface AvalonVisualPageText {
  /** Words shown at rest outside tables and drawings. */
  readonly words: number;
  readonly proseWords: number;
  readonly sections: number;
  readonly empty: boolean;
  /** Sentences to read and nothing that shows a fact: no figure, card, list, table or drawing. */
  readonly onlyProse: boolean;
  /** The first sentence the page says twice. */
  readonly repeated: string | undefined;
  /** The page's longer sentences, compared with the words beside it (`avalonVisualRepeats`). */
  readonly sentences: ReadonlySet<string>;
}

/**
 * What a reader sees of a page before touching it, in one pass over the markup. What a tap reveals
 * is left out, and so is text a script writes, which no reading of the markup can know.
 */
export function readAvalonVisualPage(html: string): AvalonVisualPageText {
  // Only ASCII is lowered, so a position in `source` is the same position in `html`.
  const source = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const hidden = hiddenNames(source);
  const sentences = new Set<string>();
  const headings = { h1: 0, h2: 0 };
  let [words, proseWords, elements, sectionDepth, tableDepth, labels, long] = [0, 0, 0, 0, 0, 0, 0];
  let drawn = false;
  let repeated: string | undefined;
  // `byRule`: only the page's styles hide it, so it may show on another screen or in another state.
  let skip: { readonly name: string; readonly byRule: boolean; depth: number } | undefined;
  let mayShow = false;
  // The block's text, and the parts of it that stand apart: inline elements side by side with no
  // words between them, such as a figure over its line or a row of chips.
  let block = "";
  let parts: Array<readonly [start: number, end: number]> = [];
  let inline: Array<{ name: string; start: number; parts: number; worded: boolean }> = [];
  let worded = false;
  const endInline = () => {
    const ended = inline.pop();
    if (ended?.worded !== true) return;
    parts.length = ended.parts;
    parts.push([ended.start, block.length]);
  };
  const addText = (raw: string) => {
    const text = withoutEntities(raw);
    block += text;
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    const within = inline.at(-1);
    if (within === undefined) worded = true;
    else within.worded = true;
  };
  const endBlock = () => {
    while (inline.length > 0) endInline();
    if (worded) countText(block);
    else for (const [start, end] of parts) countText(block.slice(start, end));
    block = "";
    parts = [];
    worded = false;
  };
  const countText = (text: string) => {
    const count = wordsOf(text).length;
    if (count === 0) return;
    if (count >= SENTENCE_BLOCK) long += 1;
    else labels += 1;
    if (count <= 4 && /\d/.test(text)) drawn = true;
    if (count >= PROSE_BLOCK) proseWords += count;
    if (tableDepth > 0) return;
    words += count;
    for (const one of sentenceKeys(text)) {
      if (one.words < REPEATED_CAPTION) continue;
      if (one.words >= SENTENCE_BLOCK && sentences.has(one.key)) repeated ??= one.sentence;
      sentences.add(one.key);
    }
  };
  for (let at = 0; at < source.length;) {
    const open = source.indexOf("<", at);
    const text = html.slice(at, open === -1 ? undefined : open);
    if (skip === undefined) addText(text);
    else if (skip.byRule && /[\p{L}\p{N}]/u.test(withoutEntities(text))) mayShow = true;
    if (open === -1) break;
    if (source.startsWith("<!--", open)) {
      const close = source.indexOf("-->", open + 2);
      at = close === -1 ? source.length : close + 3;
      continue;
    }
    const tag = tagAt(source, open);
    if (tag === undefined) {
      const close = /[!?/]/.test(source[open + 1] ?? "") ? source.indexOf(">", open) : open;
      at = close === -1 ? source.length : close + 1;
      continue;
    }
    at = tag.end;
    const { name, closing, attributes } = tag;
    if (!closing && NEVER_TEXT.has(name)) {
      if (skip === undefined && DRAWS.has(name)) drawn = true;
      const close = source.indexOf(`</${name}`, at);
      at = close === -1 ? source.length : close;
      continue;
    }
    if (skip !== undefined) {
      if (skip.byRule && DRAWS.has(name)) mayShow = true;
      if (name === skip.name) skip.depth += closing ? -1 : 1;
      if (skip.depth === 0) skip = undefined;
      continue;
    }
    if (SIDE_BY_SIDE.has(name)) block += " ";
    else if (!JOINS_TEXT.has(name)) endBlock();
    if (closing) {
      if (inline.at(-1)?.name === name) endInline();
      if (name === "table") tableDepth = Math.max(0, tableDepth - 1);
      if (name === "section") sectionDepth = Math.max(0, sectionDepth - 1);
      continue;
    }
    const classes = (attributes.get("class") ?? "").split(/\s+/);
    const closed =
      attributes.has("hidden") ||
      (name === "dialog" && !attributes.has("open")) ||
      HIDES.test(attributes.get("style") ?? "");
    const byRule =
      !closed &&
      (hidden.has(`#${attributes.get("id") ?? ""}`) ||
        classes.some((one) => hidden.has(`.${one}`)));
    const unseen = closed || byRule;
    const diagram = name === "svg" || name === "select" || classes.includes("mermaid");
    if (DRAWS.has(name) || diagram) {
      if (byRule) mayShow = true;
      else if (!closed) drawn = true;
    }
    if (unseen || diagram || (name === "details" && !attributes.has("open"))) {
      if (!VOID_ELEMENTS.has(name) && !(name === "svg" && tag.selfClosed))
        skip = { name, byRule, depth: 1 };
      continue;
    }
    if (!VOID_ELEMENTS.has(name) && (SIDE_BY_SIDE.has(name) || JOINS_TEXT.has(name)))
      inline.push({ name, start: block.length, parts: parts.length, worded: false });
    if (name === "h1" || name === "h2") headings[name] += 1;
    if (name === "table") tableDepth += 1;
    if (name === "section" && sectionDepth++ === 0) elements += 1;
  }
  endBlock();
  return {
    words,
    proseWords,
    // One h1 is the page's title. An h3 or lower titles a card, not a section.
    sections: headings.h1 > 1 ? headings.h1 : headings.h2 > 0 ? headings.h2 : elements,
    empty: labels + long === 0 && !drawn && !mayShow,
    onlyProse: long > 0 && !drawn && !mayShow && labels < 3,
    repeated,
    sentences,
  };
}

/** Why a chat page goes back to the agent that drew it, and what to change; undefined when it may post. */
export function avalonVisualPageRefusal(page: AvalonVisualPageText): string | undefined {
  const wall = (count: string) =>
    `The page has ${count}. Aim for 120 words in all: turn prose into large figures, cards with short labels or a table, each fact once. Long reading belongs in a doc. Then call avalon_visual again.`;
  if (page.empty)
    return "The page shows nothing: no words, figure or drawing. Put its facts in the HTML, then call avalon_visual again.";
  if (page.onlyProse)
    return "The page is only a paragraph. Show its facts as figures, cards or a table and call avalon_visual again, or say it in your reply with no page.";
  if (page.proseWords > AVALON_VISUAL_MAX_PROSE_WORDS)
    return wall(`${page.proseWords} words of running text`);
  if (page.words > AVALON_VISUAL_MAX_WORDS) return wall(`${page.words} words outside its tables`);
  if (page.sections > AVALON_VISUAL_MAX_SECTIONS)
    return `The page has ${page.sections} sections; keep the 5 that matter most. Merge or drop the rest, title a card inside a section with h3, then call avalon_visual again.`;
  if (page.repeated !== undefined) {
    const words = page.repeated.split(/\s+/);
    return `The page says this twice: "${words.slice(0, 12).join(" ").slice(0, 120)}${words.length > 12 ? "…" : ""}". Say each fact once, then call avalon_visual again.`;
  }
  return undefined;
}

/** Whether words beside a page say one of its sentences again, word for word. */
export const avalonVisualRepeats = (text: string, sentences: ReadonlySet<string>) =>
  text
    .split("\n")
    .some((line) =>
      sentenceKeys(line).some((one) => one.words >= REPEATED_CAPTION && sentences.has(one.key)),
    );
