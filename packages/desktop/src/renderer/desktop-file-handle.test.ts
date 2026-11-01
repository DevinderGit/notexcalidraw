/**
 * The conformance of the duck-typed desktop handle (D-22).
 *
 * Upstream holds the handle in `appState.fileHandle` and asks it exactly two
 * things: whether it is there, and what its name is. These tests pin that
 * down against the real upstream consumers, so a change to the shape cannot
 * quietly break the editor.
 */
import {
  getFileHandleType,
  isImageFileHandle,
} from "@excalidraw/excalidraw/data/blob";

import { createElectronFileSystemAdapter } from "./fs-adapter";

import type { DesktopBridge } from "../shared/bridge-contract";

const fakeBridge = (options: { token?: string; name?: string } = {}) =>
  ({
    isDesktop: true,
    platform: "win32",
    appVersion: "0.0.0-test",
    fs: {
      open: async () => null,
      save: async () => ({
        path: `C:\\scenes\\${options.name ?? "drawing.excalidraw"}`,
        name: options.name ?? "drawing.excalidraw",
        token: options.token ?? "tok-1",
      }),
      readPath: async () => ({
        data: new Uint8Array(),
        name: options.name ?? "drawing.excalidraw",
        lastModifiedMs: 0,
      }),
    },
  } as unknown as DesktopBridge);

describe("the desktop handle", () => {
  it("is truthy, so the editor offers 'save to the active file'", async () => {
    // `actionSaveToActiveFile` is enabled only when the handle is set.
    const adapter = createElectronFileSystemAdapter(fakeBridge());

    const handle = await adapter.save(new Blob(["{}"]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    expect(!!handle).toBe(true);
  });

  it("carries the name the editor reads the file type from", async () => {
    const adapter = createElectronFileSystemAdapter(fakeBridge());

    const handle = await adapter.save(new Blob(["{}"]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    });

    // `getFileHandleType` is what upstream branches on.
    expect(getFileHandleType(handle)).toBe("excalidraw");
    expect(isImageFileHandle(handle)).toBe(false);
  });

  it("is recognised as an image handle when it points at a PNG", async () => {
    const adapter = createElectronFileSystemAdapter(
      fakeBridge({ name: "drawing.png" }),
    );

    const handle = await adapter.save(new Blob(["{}"]), {
      name: "drawing",
      extension: "png",
      description: "Export to PNG",
    });

    // the type is decided by the name, so an image handle is recognised by it
    expect(getFileHandleType(handle)).toBe("png");
    expect(isImageFileHandle(handle)).toBe(true);
  });

  it("has none of the members upstream would have to call", async () => {
    const adapter = createElectronFileSystemAdapter(fakeBridge());

    const handle = (await adapter.save(new Blob(["{}"]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    })) as unknown as Record<string, unknown>;

    // Upstream never calls `getFile()` on the handle it holds (the one call
    // in the editor is in the web-only launchQueue path), and it never asks
    // for a reader or for permissions. The shape therefore carries none of
    // them — if it did, the adapter would have to implement them, and the
    // "silent overwrite" would depend on the browser's File System Access
    // implementation rather than on the main process.
    expect(handle.getFile).toBeUndefined();
    expect(handle.createWritable).toBeUndefined();
    expect(handle.createReader).toBeUndefined();
    expect(handle.queryPermission).toBeUndefined();
    expect(handle.requestPermission).toBeUndefined();
  });

  it("carries the token the main process minted", async () => {
    const adapter = createElectronFileSystemAdapter(
      fakeBridge({ token: "tok-42" }),
    );

    const handle = (await adapter.save(new Blob(["{}"]), {
      name: "drawing",
      extension: "excalidraw",
      description: "Excalidraw file",
    })) as unknown as { token: string; isDesktopHandle: boolean };

    expect(handle.isDesktopHandle).toBe(true);
    expect(handle.token).toBe("tok-42");
  });
});
