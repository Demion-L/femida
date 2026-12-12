import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = new URL("../../src/ui/public", import.meta.url).pathname;
const files = readdirSync(dir);

describe("UI static assets", () => {
  it("has the expected entry files", () => {
    for (const f of ["index.html", "app.js", "styles.css", "start.js"]) expect(files).toContain(f);
  });
  for (const f of files.filter((x) => x.endsWith(".js"))) {
    it(`${f} passes node --check as an ES module`, () => {
      execFileSync(process.execPath, ["--check", join(dir, f)], { stdio: "pipe" });
    });
    it(`${f} never assigns HTML from data`, () => {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src).not.toMatch(/\.(innerHTML|outerHTML)\s*[+]?=/);
      expect(src).not.toMatch(/insertAdjacentHTML|document\.write|\beval\(/);
    });
  }
  it("html/css/js reference no external network assets", () => {
    for (const f of files) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/(src|href)=["']https?:\/\//);
      expect(src, f).not.toMatch(/@import\s+url\(["']?https?:/);
      expect(src, f).not.toMatch(/fetch\(["']https?:/);
    }
  });
  it("start screen offers the three primary actions and no form", () => {
    const src = readFileSync(join(dir, "start.js"), "utf8");
    for (const t of ["Run demo", "Import JSON", "Advanced setup"]) expect(src).toContain(`"${t}"`);
    const home = src.slice(src.indexOf("export async function renderHome"), src.indexOf("/** Short, visible mode note"));
    expect(home).not.toMatch(/h\("(form|fieldset|input|textarea)"/);
  });
  it("index.html has lang=en, viewport, skip link and no inline scripts", () => {
    const html = readFileSync(join(dir, "index.html"), "utf8");
    expect(html).toContain('lang="en"');
    expect(html).toContain("viewport");
    expect(html).toContain('class="skip-link"');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });
});
