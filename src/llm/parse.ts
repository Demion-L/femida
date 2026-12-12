/** Robust JSON extraction from model text: direct parse, code fences, then first balanced {...} object. */
export function extractJson(text: string): unknown {
  const candidates: string[] = [text.trim()];
  const fence = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/g;
  for (const m of text.matchAll(fence)) candidates.push(m[1]!.trim());
  // unterminated fence
  const open = text.match(/```(?:json|JSON)?\s*\n?([\s\S]*)$/);
  if (open) candidates.push(open[1]!.trim());
  for (const c of [...candidates]) candidates.push(...balancedObjects(c));
  for (const c of candidates) {
    if (!c) continue;
    try {
      const v = JSON.parse(c);
      if (typeof v === "object" && v !== null) return v;
    } catch { /* try next */ }
  }
  throw new Error("no JSON object found in model output");
}

function balancedObjects(s: string): string[] {
  const out: string[] = [];
  for (let start = s.indexOf("{"); start >= 0 && out.length < 5; start = s.indexOf("{", start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const ch = s[i]!;
      if (inStr) {
        if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) { out.push(s.slice(start, i + 1)); break; }
    }
  }
  return out;
}
