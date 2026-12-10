import {
  directoryOf,
  extensionFamily,
  joinPath,
  parseLastDirectories,
  serializeLastDirectories,
} from "./last-directory";

describe("extensionFamily", () => {
  it("keeps the editor's own extensions", () => {
    expect(extensionFamily("excalidraw")).toBe("excalidraw");
    expect(extensionFamily("excalidrawlib")).toBe("excalidrawlib");
  });

  it("counts a scene embedded in an image as an image", () => {
    expect(extensionFamily("excalidraw.png")).toBe("png");
    expect(extensionFamily("excalidraw.svg")).toBe("svg");
    expect(extensionFamily("png")).toBe("png");
    expect(extensionFamily("svg")).toBe("svg");
  });

  it("normalizes the extension", () => {
    expect(extensionFamily(".PNG")).toBe("png");
    expect(extensionFamily("Excalidraw")).toBe("excalidraw");
  });

  it("gives an unknown extension a family of its own", () => {
    expect(extensionFamily("gif")).toBe("gif");
  });
});

describe("directoryOf", () => {
  it("takes the folder of a Windows path", () => {
    expect(directoryOf("C:\\Users\\Devi\\Documents\\drawing.excalidraw")).toBe(
      "C:\\Users\\Devi\\Documents",
    );
  });

  it("takes the folder of a posix path", () => {
    expect(directoryOf("/home/devi/drawing.excalidraw")).toBe("/home/devi");
  });

  it("has no folder for a bare file name", () => {
    expect(directoryOf("drawing.excalidraw")).toBe("");
  });
});

describe("joinPath", () => {
  it("puts a file name into a Windows folder", () => {
    expect(
      joinPath("C:\\Users\\Devi\\Documents", "drawing.excalidraw", "win32"),
    ).toBe("C:\\Users\\Devi\\Documents\\drawing.excalidraw");
  });

  it("puts a file name into a posix folder", () => {
    expect(joinPath("/home/devi", "drawing.excalidraw", "linux")).toBe(
      "/home/devi/drawing.excalidraw",
    );
  });

  it("does not double the separator", () => {
    expect(joinPath("C:\\Users\\Devi\\", "drawing.excalidraw", "win32")).toBe(
      "C:\\Users\\Devi\\drawing.excalidraw",
    );
  });

  it("leaves the file name alone when there is no folder", () => {
    expect(joinPath("", "drawing.excalidraw", "win32")).toBe(
      "drawing.excalidraw",
    );
  });
});

describe("parseLastDirectories", () => {
  it("reads the folders back", () => {
    const stored = serializeLastDirectories({
      excalidraw: "C:\\Users\\Devi\\Documents",
      png: "C:\\Users\\Devi\\Pictures",
    });

    expect(parseLastDirectories(stored)).toEqual({
      excalidraw: "C:\\Users\\Devi\\Documents",
      png: "C:\\Users\\Devi\\Pictures",
    });
  });

  it("survives a value that is not JSON", () => {
    expect(parseLastDirectories("{not json")).toEqual({});
  });

  it("survives a value that is not a map", () => {
    expect(parseLastDirectories('["C:\\\\a"]')).toEqual({});
  });

  it("drops the entries that are not usable", () => {
    const stored = JSON.stringify({
      excalidraw: "C:\\Users\\Devi\\Documents",
      png: 42,
      svg: "",
    });

    expect(parseLastDirectories(stored)).toEqual({
      excalidraw: "C:\\Users\\Devi\\Documents",
    });
  });

  it("reads nothing out of an empty store", () => {
    expect(parseLastDirectories(null)).toEqual({});
    expect(parseLastDirectories("")).toEqual({});
  });
});
