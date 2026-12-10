import {
  MAX_RECENT_FILES,
  mergeRecentFile,
  parseRecentFiles,
  serializeRecentFiles,
} from "./recent-files";

import type { DesktopRecentFile } from "../shared/bridge-contract";

const file = (
  path: string,
  overrides: Partial<DesktopRecentFile> = {},
): DesktopRecentFile => ({
  path,
  name: path.split(/[\\/]/).pop() ?? path,
  ext: "excalidraw",
  ts: 1700000000000,
  ...overrides,
});

describe("mergeRecentFile", () => {
  it("puts the newest document first", () => {
    const merged = mergeRecentFile(
      [file("C:\\a.excalidraw"), file("C:\\b.excalidraw")],
      file("C:\\c.excalidraw"),
    );

    expect(merged.map((entry) => entry.path)).toEqual([
      "C:\\c.excalidraw",
      "C:\\a.excalidraw",
      "C:\\b.excalidraw",
    ]);
  });

  it("moves a document that is already in the list to the front", () => {
    const merged = mergeRecentFile(
      [file("C:\\a.excalidraw"), file("C:\\b.excalidraw")],
      file("C:\\a.excalidraw", { ts: 1800000000000 }),
    );

    expect(merged.map((entry) => entry.path)).toEqual([
      "C:\\a.excalidraw",
      "C:\\b.excalidraw",
    ]);
    expect(merged).toHaveLength(2);
  });

  it("keeps the list at ten entries", () => {
    let files: DesktopRecentFile[] = [];

    for (let i = 0; i < 25; i++) {
      files = mergeRecentFile(files, file(`C:\\${i}.excalidraw`));
    }

    expect(files).toHaveLength(MAX_RECENT_FILES);
    // The newest is first, the oldest fell off the end.
    expect(files[0].path).toBe("C:\\24.excalidraw");
    expect(files[files.length - 1].path).toBe("C:\\15.excalidraw");
  });
});

describe("parseRecentFiles", () => {
  it("reads a list back", () => {
    const stored = serializeRecentFiles([
      file("C:\\a.excalidraw"),
      file("C:\\b.excalidraw"),
    ]);

    expect(parseRecentFiles(stored)).toEqual([
      file("C:\\a.excalidraw"),
      file("C:\\b.excalidraw"),
    ]);
  });

  it("survives a value that is not JSON", () => {
    expect(parseRecentFiles("{not json")).toEqual([]);
  });

  it("survives a value that is not a list", () => {
    expect(parseRecentFiles('{"path":"C:\\\\a.excalidraw"}')).toEqual([]);
  });

  it("drops the entries that are not usable", () => {
    const stored = JSON.stringify([
      {
        path: "C:\\a.excalidraw",
        name: "a.excalidraw",
        ext: "excalidraw",
        ts: 1,
      },
      { name: "no-path.excalidraw" },
      "not an object",
      null,
    ]);

    expect(parseRecentFiles(stored)).toEqual([
      {
        path: "C:\\a.excalidraw",
        name: "a.excalidraw",
        ext: "excalidraw",
        ts: 1,
      },
    ]);
  });

  it("fills in what an entry is missing", () => {
    const stored = JSON.stringify([{ path: "C:\\docs\\a.excalidraw" }]);

    expect(parseRecentFiles(stored)).toEqual([
      {
        path: "C:\\docs\\a.excalidraw",
        name: "a.excalidraw",
        ext: "",
        ts: 0,
      },
    ]);
  });

  it("reads nothing out of an empty store", () => {
    expect(parseRecentFiles(null)).toEqual([]);
    expect(parseRecentFiles("")).toEqual([]);
  });
});
