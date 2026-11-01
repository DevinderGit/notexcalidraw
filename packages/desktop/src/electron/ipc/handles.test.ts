import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HandleRegistry } from "./handles";

describe("HandleRegistry", () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "excalidraw-handles-"));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("mints a distinct token for every path", () => {
    const registry = new HandleRegistry();

    const first = registry.register("C:\\a.excalidraw");
    const second = registry.register("C:\\b.excalidraw");

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).toMatch(/^[0-9a-f]{32}$/);
    expect(registry.size).toBe(2);
  });

  it("mints a distinct token for the same path", () => {
    const registry = new HandleRegistry();

    expect(registry.register("C:\\a.excalidraw")).not.toBe(
      registry.register("C:\\a.excalidraw"),
    );
  });

  it("resolves a token back to its path", () => {
    const registry = new HandleRegistry();

    const token = registry.register("C:\\scenes\\drawing.excalidraw");

    expect(registry.resolve(token)).toBe("C:\\scenes\\drawing.excalidraw");
  });

  it("does not resolve an unknown token", () => {
    const registry = new HandleRegistry();

    expect(registry.resolve("nope")).toBeUndefined();
    expect(registry.resolve("")).toBeUndefined();
  });

  it("releases a token", () => {
    const registry = new HandleRegistry();

    const token = registry.register("C:\\a.excalidraw");

    expect(registry.release(token)).toBe(true);
    expect(registry.release(token)).toBe(false);
    expect(registry.resolve(token)).toBeUndefined();
    expect(registry.size).toBe(0);
  });

  it("prunes the tokens whose file is gone", () => {
    const registry = new HandleRegistry();

    const file = path.join(directory, "there.excalidraw");
    writeFileSync(file, "{}");

    const kept = registry.register(file);
    const dropped = registry.register(path.join(directory, "gone.excalidraw"));

    expect(registry.prune()).toBe(1);
    expect(registry.resolve(kept)).toBe(file);
    expect(registry.resolve(dropped)).toBeUndefined();
    expect(registry.size).toBe(1);
  });

  it("clears every handle", () => {
    const registry = new HandleRegistry();

    registry.register("C:\\a.excalidraw");
    registry.register("C:\\b.excalidraw");

    registry.clear();

    expect(registry.size).toBe(0);
  });
});
