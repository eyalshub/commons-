import { expect, test } from "vitest";
import { namedIn } from "../src/tool-name.ts";

test("namedIn: a bare name, or an MCP-prefixed one whose last part is listed", () => {
  expect(namedIn(["reach_read"], "reach_read")).toBe(true);
  expect(namedIn(["reach_read"], "mcp__commons__reach_read")).toBe(true);
  expect(namedIn(["reach_read"], "mcp__commons__reach_readx")).toBe(false);
  expect(namedIn(["reach_read"], "xreach_read")).toBe(false);
  expect(namedIn([], "mcp__commons__reach_read")).toBe(false);
});
