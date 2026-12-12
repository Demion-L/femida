import { describe, expect, it } from "vitest";
import { extractJson } from "../../src/llm/parse.js";

describe("extractJson", () => {
  it("parses plain, fenced, prose-wrapped and braces-in-strings", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Sure!\n```json\n{"a":{"b":[1,2]}}\n```\nbye')).toEqual({ a: { b: [1, 2] } });
    expect(extractJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here: {"a":"x } y"} thanks')).toEqual({ a: "x } y" });
    expect(extractJson('```json\n{"a":1}')).toEqual({ a: 1 });
  });
  it("throws without JSON", () => {
    expect(() => extractJson("no json {broken")).toThrow();
    expect(() => extractJson("")).toThrow();
  });
});
