import { IMAGE_MIME_TYPES, MIME_TYPES } from "@excalidraw/common";

import {
  buildOpenFilters,
  buildSaveFilters,
  createCancelError,
  createElectronFileSystemAdapter,
  fileFromOpenResult,
  getHandleMeta,
  getSaveSeq,
  IMAGE_FILE_FILTERS,
  mimeFromExtension,
  onSaveOutcome,
  SCENE_FILE_FILTERS,
} from "./fs-adapter";

import type { SaveOutcome } from "./fs-adapter";
import type { DesktopBridge, OpenResult } from "../shared/bridge-contract";

const bytes = (content: string): Uint8Array<ArrayBuffer> => {
  const buffer = new ArrayBuffer(Buffer.byteLength(content, "utf8"));
  new Uint8Array(buffer).set(Buffer.from(content, "utf8"));

  return new Uint8Array(buffer);
};

/**
 * jsdom's `File` has no `text()`, so the contents are read with a
 * `FileReader` — the same fallback upstream's own blob helper uses.
 */
const readFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const openResult = (overrides: Partial<OpenResult> = {}): OpenResult => ({
  path: "C:\\scenes\\drawing.excalidraw",
  name: "drawing.excalidraw",
  ext: "excalidraw",
  lastModifiedMs: 1700000000000,
  size: 12,
  ...overrides,
});

/**
 * A bridge that answers the two calls the adapter makes, and records them.
 */
const createFakeBridge = (
  options: {
    open?: OpenResult[] | null;
    contents?: Uint8Array;
    name?: string;
    lastModifiedMs?: number;
    saved?: { path: string; name: string; token: string } | null;
  } = {},
) => {
  const calls = {
    open: [] as unknown[],
    readPath: [] as string[],
    save: [] as unknown[],
  };

  const bridge = {
    isDesktop: true,
    platform: "win32",
    appVersion: "0.0.0-test",
    fs: {
      open: async (opts: unknown) => {
        calls.open.push(opts);
        return options.open === undefined ? [openResult()] : options.open;
      },
      save: async (opts: unknown) => {
        calls.save.push(opts);
        return options.saved === undefined
          ? {
              path: "C:\\scenes\\out.excalidraw",
              name: "out.excalidraw",
              token: "tok-1",
            }
          : options.saved;
      },
      readPath: async (path: string) => {
        calls.readPath.push(path);
        return {
          data: options.contents ?? bytes("{}"),
          name: options.name ?? "drawing.excalidraw",
          lastModifiedMs: options.lastModifiedMs ?? 1700000000000,
        };
      },
    },
  } as unknown as DesktopBridge;

  return { bridge, calls };
};

describe("mimeFromExtension", () => {
  it("maps the extensions the editor uses to their MIME type", () => {
    expect(mimeFromExtension("excalidraw")).toBe(MIME_TYPES.excalidraw);
    expect(mimeFromExtension("excalidrawlib")).toBe(MIME_TYPES.excalidrawlib);
    expect(mimeFromExtension("png")).toBe(MIME_TYPES.png);
    expect(mimeFromExtension("svg")).toBe(MIME_TYPES.svg);
    expect(mimeFromExtension("jpg")).toBe(MIME_TYPES.jpg);
  });

  it("treats .jpeg as .jpg", () => {
    expect(mimeFromExtension("jpeg")).toBe(MIME_TYPES.jpg);
  });

  it("tolerates a leading dot and mixed case", () => {
    expect(mimeFromExtension(".PNG")).toBe(MIME_TYPES.png);
  });

  it("falls back to a binary type for unknown extensions", () => {
    expect(mimeFromExtension("wat")).toBe(MIME_TYPES.binary);
  });
});

describe("buildOpenFilters", () => {
  it("offers the scene formats when no extension is requested", () => {
    expect(buildOpenFilters()).toEqual(SCENE_FILE_FILTERS);
    expect(buildOpenFilters([])).toEqual(SCENE_FILE_FILTERS);
  });

  it("offers the image formats when the editor asks for images", () => {
    const filters = buildOpenFilters(["png", "svg", "jpg"]);

    expect(filters[0].name).toBe("Images");
    expect(filters[0].extensions).toEqual(["png", "svg", "jpg", "jpeg"]);
    expect(filters[1]).toEqual({ name: "All files", extensions: ["*"] });
  });

  it("offers every image type the editor can insert", () => {
    const filters = buildOpenFilters(Object.keys(IMAGE_MIME_TYPES));

    expect(filters[0].name).toBe("Images");
    expect(filters[0].extensions).toEqual(IMAGE_FILE_FILTERS[0].extensions);
    expect(filters[1]).toEqual(IMAGE_FILE_FILTERS[1]);
  });

  it("maps the scene-embedded PNG/SVG keys onto their file extension", () => {
    const filters = buildOpenFilters(["excalidraw.png", "excalidraw.svg"]);

    expect(filters[0].extensions).toEqual(["png", "svg"]);
  });
});

describe("buildSaveFilters", () => {
  it("offers the scene formats for a scene save", () => {
    expect(buildSaveFilters("excalidraw")).toEqual(SCENE_FILE_FILTERS);
  });

  it("offers only the exported format for an image export", () => {
    expect(buildSaveFilters("png")).toEqual([
      { name: "PNG", extensions: ["png"] },
      { name: "All files", extensions: ["*"] },
    ]);
    expect(buildSaveFilters("excalidraw.png")).toEqual([
      { name: "PNG", extensions: ["png"] },
      { name: "All files", extensions: ["*"] },
    ]);
  });

  it("offers the library format for a library save", () => {
    expect(buildSaveFilters("excalidrawlib")[0].extensions).toEqual([
      "excalidrawlib",
    ]);
  });
});

describe("createCancelError", () => {
  it("is the abort error upstream treats as a cancellation", () => {
    const error = createCancelError();

    expect(error).toBeInstanceOf(DOMException);
    expect(error.name).toBe("AbortError");
  });
});

describe("fileFromOpenResult", () => {
  it("rebuilds the file with its name, type and modification time", async () => {
    const contents = bytes('{"type":"excalidraw"}');

    const file = fileFromOpenResult(
      openResult({ name: "drawing.excalidraw", ext: "excalidraw" }),
      contents,
      1700000000000,
    );

    expect(file.name).toBe("drawing.excalidraw");
    expect(file.type).toBe(MIME_TYPES.excalidraw);
    expect(file.lastModified).toBe(1700000000000);
    expect(file.size).toBe(contents.length);
    expect(await readFile(file)).toBe('{"type":"excalidraw"}');
  });

  it("gives an image its image MIME type", () => {
    const file = fileFromOpenResult(
      openResult({ name: "photo.png", ext: "png" }),
      bytes("not really a png"),
      1,
    );

    expect(file.type).toBe(MIME_TYPES.png);
  });
});

describe("the adapter", () => {
  it("opens through the bridge and reconstructs the file", async () => {
    const { bridge, calls } = createFakeBridge({
      contents: bytes('{"type":"excalidraw"}'),
      name: "drawing.excalidraw",
      lastModifiedMs: 1700000000000,
    });

    const adapter = createElectronFileSystemAdapter(bridge);

    const file = (await adapter.open({
      description: "Excalidraw files",
    })) as File;

    expect(calls.open).toHaveLength(1);
    expect(calls.open[0]).toEqual({
      filters: SCENE_FILE_FILTERS,
      multiSelections: false,
    });
    expect(calls.readPath).toEqual(["C:\\scenes\\drawing.excalidraw"]);

    expect(file.name).toBe("drawing.excalidraw");
    expect(file.type).toBe(MIME_TYPES.excalidraw);
    expect(file.lastModified).toBe(1700000000000);
    expect(await readFile(file)).toBe('{"type":"excalidraw"}');
  });

  it("asks for multiple selections when the editor wants several files", async () => {
    const { bridge, calls } = createFakeBridge({
      open: [openResult({ name: "a.png", ext: "png" })],
    });

    const adapter = createElectronFileSystemAdapter(bridge);

    const files = (await adapter.open({
      description: "Image",
      multiple: true,
    })) as File[];

    expect(calls.open[0]).toMatchObject({ multiSelections: true });
    expect(Array.isArray(files)).toBe(true);
    expect(files).toHaveLength(1);
  });

  it("records the metadata of every file it hands over", async () => {
    const { bridge } = createFakeBridge();

    const adapter = createElectronFileSystemAdapter(bridge);

    const file = (await adapter.open({
      description: "Excalidraw files",
    })) as File;

    expect(getHandleMeta(file)).toEqual({
      path: "C:\\scenes\\drawing.excalidraw",
      name: "drawing.excalidraw",
      ext: "excalidraw",
      token: "",
    });
  });

  it("attaches the desktop handle the editor reads off the file", async () => {
    const { bridge } = createFakeBridge();

    const adapter = createElectronFileSystemAdapter(bridge);

    const file = (await adapter.open({
      description: "Excalidraw files",
    })) as File;
    const handle = (file as unknown as { handle?: unknown }).handle as {
      kind: string;
      name: string;
      isFile: boolean;
      isDesktopHandle: boolean;
      token: string;
    };

    expect(handle.kind).toBe("file");
    expect(handle.name).toBe("drawing.excalidraw");
    expect(handle.isFile).toBe(true);
    expect(handle.isDesktopHandle).toBe(true);
    expect(handle.token).toBe("");
  });

  it("cancels with an abort error when the user dismisses the open dialog", async () => {
    const { bridge } = createFakeBridge({ open: null });

    const adapter = createElectronFileSystemAdapter(bridge);

    await expect(
      adapter.open({ description: "Excalidraw files" }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("saves the bytes through the bridge and returns a desktop handle", async () => {
    const { bridge, calls } = createFakeBridge();

    const adapter = createElectronFileSystemAdapter(bridge);

    const handle = await adapter.save(new Blob([bytes("hello")]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toEqual({
      contents: bytes("hello"),
      filters: SCENE_FILE_FILTERS,
      defaultPath: "drawing.excalidraw",
      token: undefined,
    });

    expect(handle).toMatchObject({
      kind: "file",
      name: "out.excalidraw",
      isFile: true,
      isDesktopHandle: true,
      token: "tok-1",
    });
  });

  it("passes the token of an existing handle so the file is overwritten silently", async () => {
    const { bridge, calls } = createFakeBridge();

    const adapter = createElectronFileSystemAdapter(bridge);

    const handle = await adapter.save(new Blob([bytes("hello")]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
      fileHandle: {
        kind: "file",
        name: "drawing.excalidraw",
        isFile: true,
        isDesktopHandle: true,
        token: "tok-42",
      } as unknown as FileSystemFileHandle,
    });

    expect((calls.save[0] as { token?: string }).token).toBe("tok-42");
    expect(handle).toMatchObject({ token: "tok-1" });
  });

  it("cancels with an abort error when the user dismisses the save dialog", async () => {
    const { bridge } = createFakeBridge({ saved: null });

    const adapter = createElectronFileSystemAdapter(bridge);

    await expect(
      adapter.save(new Blob([bytes("hello")]), {
        name: "drawing",
        extension: "excalidraw",
        description: "Excalidraw file",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("the save outcome", () => {
  it("announces that the file was written", async () => {
    const { bridge } = createFakeBridge();

    const adapter = createElectronFileSystemAdapter(bridge);

    const outcomes: SaveOutcome[] = [];
    const unsubscribe = onSaveOutcome((outcome) => outcomes.push(outcome));

    await adapter.save(new Blob([bytes("hello")]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    unsubscribe();

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].saved).toBe(true);
  });

  it("announces that nothing was written when the user dismisses the dialog", async () => {
    const { bridge } = createFakeBridge({ saved: null });

    const adapter = createElectronFileSystemAdapter(bridge);

    const outcomes: SaveOutcome[] = [];
    const unsubscribe = onSaveOutcome((outcome) => outcomes.push(outcome));

    await expect(
      adapter.save(new Blob([bytes("hello")]), {
        name: "drawing",
        extension: "excalidraw",
        description: "Excalidraw file",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    unsubscribe();

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].saved).toBe(false);
  });

  it("numbers the saves by the order they started, not by the order they settled", async () => {
    // The close guard (D-27) waits for *its own* save. A save that was
    // already in flight must not be mistaken for it, so the number is
    // claimed when the save starts, not when it settles.
    const releases: Array<() => void> = [];

    const bridge = {
      isDesktop: true,
      platform: "win32",
      appVersion: "0.0.0-test",
      fs: {
        open: async () => [],
        readPath: async () => ({
          data: bytes("{}"),
          name: "drawing.excalidraw",
          lastModifiedMs: 0,
        }),
        save: async () => {
          await new Promise<void>((resolve) => {
            releases.push(resolve);
          });

          return {
            path: "C:\\scenes\\out.excalidraw",
            name: "out.excalidraw",
            token: "tok-1",
          };
        },
      },
    } as unknown as DesktopBridge;

    const adapter = createElectronFileSystemAdapter(bridge);

    const outcomes: SaveOutcome[] = [];
    const unsubscribe = onSaveOutcome((outcome) => outcomes.push(outcome));

    const first = adapter.save(new Blob([bytes("one")]), {
      name: "first",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    const second = adapter.save(new Blob([bytes("two")]), {
      name: "second",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    const firstSeq = getSaveSeq() - 1;
    const secondSeq = getSaveSeq();

    // Wait for both writes to reach the bridge.
    for (let i = 0; i < 100 && releases.length < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // The second save lands first.
    releases[1]();
    await second;

    releases[0]();
    await first;

    unsubscribe();

    expect(outcomes.map((outcome) => outcome.seq)).toEqual([
      secondSeq,
      firstSeq,
    ]);
    expect(outcomes.every((outcome) => outcome.saved)).toBe(true);
  });
});
