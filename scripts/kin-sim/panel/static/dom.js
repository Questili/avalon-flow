export function h(tag, attrs, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "dataset") Object.assign(element.dataset, value);
    else if (key === "class") element.className = value;
    else if (key.startsWith("on") && typeof value === "function")
      element.addEventListener(key.slice(2), value);
    else element.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat())
    if (child !== undefined && child !== null && child !== false)
      element.append(child instanceof Node ? child : String(child));
  return element;
}

/** Text with the characters at `marks` wrapped in <mark>. */
export function marked(text, marks) {
  if (!marks || marks.length === 0) return [text];
  const set = new Set(marks);
  const parts = [];
  let run = "";
  let inMark = false;
  for (let index = 0; index < text.length; index++) {
    const isMark = set.has(index);
    if (isMark !== inMark && run) {
      parts.push(inMark ? h("mark", null, run) : run);
      run = "";
    }
    inMark = isMark;
    run += text[index];
  }
  if (run) parts.push(inMark ? h("mark", null, run) : run);
  return parts;
}
