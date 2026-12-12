// Minimal DOM builder. All text goes through text nodes / textContent: XSS-safe by construction.
export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function announce(msg) {
  const live = document.getElementById("live");
  if (live) live.textContent = String(msg);
}

export function badge(value) {
  return h("span", { class: `badge ${/^[a-z_]+$/.test(String(value)) ? value : "neutral"}` }, String(value ?? "—"));
}

export function kv(pairs) {
  const dl = h("dl", { class: "kv" });
  for (const [k, v] of pairs) {
    if (v === undefined || v === null || v === "") continue;
    dl.append(h("dt", null, k), h("dd", null, v));
  }
  return dl;
}

export function table(headers, rows, caption) {
  const t = h("table", null, caption ? h("caption", null, caption) : null,
    h("thead", null, h("tr", null, headers.map((x) => h("th", { scope: "col" }, x)))),
    h("tbody", null, rows.map((r) => h("tr", null, r.map((c) => h("td", null, c))))));
  return h("div", { class: "table-wrap", role: "region", tabindex: "0", "aria-label": caption || "Таблица" }, t);
}

export function jsonBlock(value) {
  let s;
  try { s = JSON.stringify(value, null, 2); } catch { s = String(value); }
  return h("pre", null, s ?? "null");
}

export function errorBox(title, lines) {
  return h("div", { class: "alert error", role: "alert" }, h("strong", null, title),
    lines && lines.length ? h("ul", null, lines.map((l) => h("li", null, l))) : null);
}
