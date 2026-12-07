/** The first screen's own look: the app's light and dark tokens, without the app's stylesheet. */
export const KIN_FIRST_CSS = `
body:has(#boot-error)>.kf{display:none}#root:has(#boot-error)>#boot-shell{display:flex!important}
.kf{position:fixed;inset:0;z-index:2147483000;--bg:#fafafa;--fg:#18181b;--mute:#71717a;--line:#e4e4e7;--press:#f4f4f5;--accent:#1d4ed8;--warn:#b45309;--warnbg:#fef3c7;--late:#b91c1c;height:100dvh;overflow-y:auto;background:var(--bg);color:var(--fg);font:14px/1.4 -apple-system,BlinkMacSystemFont,"Inter Variable","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
html.dark .kf{--bg:#000;--fg:#f5f5f5;--mute:#a3a3a3;--line:rgba(255,255,255,.08);--press:#171717;--accent:#3b82f6;--warn:#fbbf24;--warnbg:rgba(245,158,11,.16);--late:#f87171}
.kf *{box-sizing:border-box}
.kf ul{list-style:none;margin:0;padding:0}
.kf :where(a){color:inherit;text-decoration:none}
.kf :where(button){font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.kf-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;height:52px;padding:0 12px;background:var(--bg)}
.kf-head h1{margin:0;font-size:15px;font-weight:500}
.kf-grow{flex:1}
.kf-icon{display:grid;place-items:center;width:32px;height:32px;border-radius:6px;color:var(--mute)}
.kf-icon svg{width:16px;height:16px}
.kf-body{padding:0 8px 8px}
.kf-row{display:flex;align-items:center;gap:10px;padding:8px;border-radius:6px}
.kf-pressed,.kf-row:active{background:var(--press)}
.kf-av{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;color:#fff;font-weight:600;font-size:13px;letter-spacing:-.01em}
.kf-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.kf-line{display:flex;align-items:baseline;gap:8px;min-width:0}
.kf-title{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-weight:500}
.kf-unread .kf-title{font-weight:600}
.kf-time{flex:none;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums}
.kf-sub{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;color:var(--mute)}
.kf-unread .kf-sub{color:var(--fg)}
.kf-text{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.kf-badge{flex:none;min-width:18px;height:18px;padding:0 5px;border-radius:5px;background:var(--accent);color:#fff;font-size:11px;font-weight:600;line-height:18px;text-align:center}
.kf-needs{background:var(--warnbg);color:var(--warn)}
.kf-section{margin:12px 8px 4px;font-size:13px;color:var(--mute)}
.kf-fold{display:flex;align-items:center;gap:6px;width:100%;padding:6px 8px;color:var(--mute);font-size:13px}
.kf-fold svg{width:14px;height:14px}
.kf-skel{height:44px;margin:4px 8px;border-radius:6px;background:var(--press)}
.kf-leaving{cursor:progress}
.kf-leaving .kf-head::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--accent);animation:kf-load 1.2s ease-in-out 2}
@keyframes kf-load{from{transform:scaleX(0);transform-origin:left}to{transform:scaleX(1);transform-origin:left}}
.kf-tabs{display:inline-flex;gap:2px;padding:3px;margin:4px 8px 8px;border-radius:8px;background:var(--press)}
.kf-tab{padding:6px 12px;border-radius:6px;font-size:14px;color:var(--mute)}
.kf-tab[aria-selected=true]{background:var(--bg);color:var(--fg);box-shadow:0 1px 2px rgba(0,0,0,.06)}
.kf-tab b{font-weight:400;margin-left:6px;color:var(--mute)}
.kf-search{display:block;margin:0 8px 8px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;color:var(--mute);font-size:16px;width:calc(100% - 16px);text-align:start}
.kf-filter{display:inline-flex;align-items:center;gap:6px;margin:0 8px 8px;padding:6px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px}
.kf-filter svg{width:14px;height:14px}
.kf-new{display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 12px;border-radius:8px;background:var(--accent);color:#fff;font-size:14px;font-weight:500}
.kf-new svg{width:14px;height:14px}
.kf-group{display:flex;align-items:baseline;gap:8px;margin:12px 16px 4px;font-size:14px;font-weight:500}
.kf-group b{font-weight:400;font-size:12px;color:var(--mute)}
.kf-task{display:flex;gap:12px;margin:0 -8px;padding:10px 24px;border-bottom:1px solid var(--line)}
.kf-dot{flex:none;width:16px;height:16px;margin-top:2px;border:1.5px solid var(--mute);border-radius:50%}
.kf-late{color:var(--late)}
`;

const PATHS: Record<string, string> = {
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  settings:
    '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  filter: '<path d="M2 5h20"/><path d="M6 12h12"/><path d="M9 19h6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};

/** One of the app's icons (Lucide's own paths), drawn the way Lucide draws them. */
export const kinFirstIcon = (name: keyof typeof PATHS) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const kinFirstEscape = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const TONES = [
  "#1d4ed8",
  "#047857",
  "#b45309",
  "#be123c",
  "#0e7490",
  "#6d28d9",
  "#a21caf",
  "#475569",
];

/** `kinInitialsTone`'s fill for an id: FNV-1a over UTF-16 units. */
export function kinFirstTone(id: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return TONES[hash % TONES.length]!;
}

export function kinFirstInitials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/u)
    .flatMap((word) => {
      const found = /[\p{L}\p{N}]/u.exec(word);
      return found === null ? [] : [found[0].toLocaleUpperCase()];
    });
  if (letters.length === 0) return "?";
  return letters.length > 1 ? `${letters[0]}${letters.at(-1)}` : letters[0]!;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** T3's sidebar row words: "now", "5m", "2h", "3d", "2w", then a date. */
export function kinFirstAgo(iso: string | null, now: number): string {
  if (iso === null) return "";
  const ms = now - Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  const date = new Date(iso);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}
