/** Strict JSON parser that preserves number literal text (no float conversion). Objects are Maps. */
export class NumLit {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
}
export type JsonVal = string | NumLit | boolean | null | JsonVal[] | Map<string, JsonVal>;
export type JsonResult = { ok: true; value: JsonVal } | { ok: false; error: string };

const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const MAX_DEPTH = 64;

export function parseJson(input: string): JsonResult {
  const s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  let i = 0;
  const n = s.length;
  class Err extends Error {}
  const bad = (m: string): never => { throw new Err(`${m} at offset ${i}`); };
  const ws = () => { while (i < n) { const c = s.charCodeAt(i); if (c === 32 || c === 10 || c === 13 || c === 9) i++; else break; } };
  const str = (): string => {
    i++; // opening quote
    let out = "";
    for (;;) {
      if (i >= n) bad("unterminated string");
      const c = s[i]!;
      if (c === '"') { i++; return out; }
      if (c.charCodeAt(0) < 0x20) bad("control character in string");
      if (c === "\\") {
        const e = s[i + 1];
        const map: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (e !== undefined && e in map) { out += map[e]; i += 2; }
        else if (e === "u") {
          const hex = s.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) bad("bad unicode escape");
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else bad("bad escape");
      } else { out += c; i++; }
    }
  };
  const val = (depth: number): JsonVal => {
    if (depth > MAX_DEPTH) bad("nesting too deep");
    ws();
    const c = s[i];
    if (c === "{") {
      i++;
      const m = new Map<string, JsonVal>();
      ws();
      if (s[i] === "}") { i++; return m; }
      for (;;) {
        ws();
        if (s[i] !== '"') bad("expected string key");
        const k = str();
        ws();
        if (s[i] !== ":") bad("expected ':'");
        i++;
        m.set(k, val(depth + 1));
        ws();
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "}") { i++; return m; }
        bad("expected ',' or '}'");
      }
    }
    if (c === "[") {
      i++;
      const a: JsonVal[] = [];
      ws();
      if (s[i] === "]") { i++; return a; }
      for (;;) {
        a.push(val(depth + 1));
        ws();
        if (s[i] === ",") { i++; continue; }
        if (s[i] === "]") { i++; return a; }
        bad("expected ',' or ']'");
      }
    }
    if (c === '"') return str();
    if (s.startsWith("true", i)) { i += 4; return true; }
    if (s.startsWith("false", i)) { i += 5; return false; }
    if (s.startsWith("null", i)) { i += 4; return null; }
    NUM.lastIndex = i;
    const m = NUM.exec(s);
    if (m) { i += m[0].length; return new NumLit(m[0]); }
    return bad("unexpected token");
  };
  try {
    const v = val(0);
    ws();
    if (i < n) bad("trailing content");
    return { ok: true, value: v };
  } catch (e) {
    if (e instanceof Err) return { ok: false, error: e.message };
    throw e;
  }
}
