import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
const code = (f: string) => read(f).split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n");

describe("launcher scripts (static)", () => {
  it("launch.ps1 has exactly one docker compose line, and it is the D2 one", () => {
    const lines = code("launch.ps1").split("\n").filter((l) => /docker\s+compose/i.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0].trim()).toMatch(/up -d searxng extract tts$/);
  });

  it("launch.ps1 never downs, stops, rebuilds or touches Open WebUI", () => {
    expect(code("launch.ps1")).not.toMatch(/\b(down|stop|rm|restart|build)\b|--build|open-webui|owui/i);
  });

  it("launch.ps1 never writes the dashboard url anywhere", () => {
    expect(read("launch.ps1")).not.toMatch(/(Out-File|Add-Content|Set-Content|Write-(Host|Output)).*\$url/);
  });

  it("install-shortcuts.ps1 launches hidden and points at launch.ps1", () => {
    const s = read("install-shortcuts.ps1");
    expect(s).toContain("-WindowStyle Hidden");
    expect(s).toContain("launch.ps1");
    expect(s).toContain("-Remove");
  });
});
