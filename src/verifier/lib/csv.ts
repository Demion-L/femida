/** Strict RFC-4180 CSV parser: quotes, embedded commas/newlines, CRLF/LF/CR, leading BOM. No floating point, no eval. */
export type CsvResult = { ok: true; records: string[][] } | { ok: false; error: string };

export function parseCsv(input: string): CsvResult {
  const s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const n = s.length;
  if (n === 0) return { ok: true, records: [] };
  const fail = (msg: string, at: number): CsvResult => {
    let line = 1;
    for (let k = 0; k < at && k < n; k++) if (s[k] === "\n") line++;
    return { ok: false, error: `${msg} (near line ${line})` };
  };
  const records: string[][] = [];
  let rec: string[] = [];
  let i = 0;
  for (;;) {
    let field = "";
    if (s[i] === '"') {
      i++;
      for (;;) {
        const j = s.indexOf('"', i);
        if (j < 0) return fail("unterminated quoted field", i);
        field += s.slice(i, j);
        if (s[j + 1] === '"') { field += '"'; i = j + 2; } else { i = j + 1; break; }
      }
      if (i < n && s[i] !== "," && s[i] !== "\r" && s[i] !== "\n") return fail("unexpected character after closing quote", i);
    } else {
      let j = i;
      while (j < n && s[j] !== "," && s[j] !== "\n" && s[j] !== "\r") {
        if (s[j] === '"') return fail("quote inside unquoted field", j);
        j++;
      }
      field = s.slice(i, j);
      i = j;
    }
    rec.push(field);
    if (i >= n) { records.push(rec); break; }
    if (s[i] === ",") {
      i++;
      if (i >= n) { rec.push(""); records.push(rec); break; }
      continue;
    }
    if (s[i] === "\r") { i++; if (s[i] === "\n") i++; } else i++;
    records.push(rec);
    rec = [];
    if (i >= n) break;
  }
  while (records.length > 0) {
    const last = records[records.length - 1]!;
    if (last.length === 1 && last[0] === "") records.pop(); else break;
  }
  return { ok: true, records };
}
