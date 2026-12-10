import { app, Menu, dialog, shell } from "electron";

import { clearRecentDocuments } from "./ipc/fs";
import { clearRecentFiles, getRecentFiles } from "./recent";

import type { MenuItemConstructorOptions, BrowserWindow } from "electron";

import type { MenuCommandId } from "../shared/bridge-contract";

/**
 * The native application menu (D-24).
 *
 * The menu is the app's **single dispatch path** for the commands it owns.
 * On Windows a menu accelerator is handled by the menu itself, so the page
 * never sees `Ctrl+S` or `Ctrl+O` — the editor's own in-page shortcuts for
 * those keys are replaced by the menu items, which reach the renderer as
 * commands (D-25) and are dispatched to the ActionManager there.
 *
 * The **Edit** menu is the exception: it carries the standard editing roles
 * but *no accelerators*, so the canvas keeps its own `Ctrl+C` / `Ctrl+V` /
 * `Ctrl+Z` / `Ctrl+A` handling, while the menu items still work for the text
 * fields the app has (the layer name, the scene name, ...).
 */

declare const __APP_VERSION__: string;

/** The channel the renderer's menu subscription listens on. */
export const MENU_CHANNEL = "desktop:menu";

/** The channel the renderer's open-with subscription listens on. */
export const OPEN_FILES_CHANNEL = "desktop:open-files";

/**
 * Sends a command to the renderer.
 *
 * The renderer turns it into an ActionManager call (D-25); the main process
 * never touches the editor's state itself.
 */
const sendCommand = (win: BrowserWindow, command: MenuCommandId): void => {
  if (!win.isDestroyed()) {
    win.webContents.send(MENU_CHANNEL, command);
  }
};

/**
 * The native About box.
 *
 * The renderer never uses `alert()` — the box is a native message box, shown
 * by the main process, which is also where the version numbers live.
 */
const showAboutBox = async (win: BrowserWindow): Promise<void> => {
  await dialog.showMessageBox(win, {
    type: "info",
    title: "About Excalidraw",
    message: "Excalidraw",
    detail: [
      `Version ${__APP_VERSION__}`,
      `Electron ${process.versions.electron}`,
      `Chromium ${process.versions.chrome}`,
      `Node ${process.versions.node}`,
    ].join("\n"),
    buttons: ["OK"],
    defaultId: 0,
    noLink: true,
  });
};

/**
 * The Recent Documents submenu.
 *
 * The entries are the documents **this app** has opened or saved — not the
 * operating system's own recent-items list, which on Windows holds every file
 * the user has opened anywhere.
 *
 * The list is the renderer's (D-28 keeps it in the app's `localStorage`);
 * the main process holds a mirror of it, which the renderer hands over.
 */
const buildRecentSubmenu = (
  win: BrowserWindow,
): MenuItemConstructorOptions[] => {
  const recent = getRecentFiles();

  if (!recent.length) {
    return [{ label: "No Recent Documents", enabled: false }];
  }

  return recent.map((file) => ({
    label: file.path,
    // Clicking a recent document opens it, through the same open-with
    // delivery the second-instance flow uses (D-26).
    click: () => {
      if (!win.isDestroyed()) {
        win.webContents.send(OPEN_FILES_CHANNEL, [file.path]);
      }
    },
  }));
};

/**
 * Builds the whole menu.
 */
export const buildApplicationMenu = (win: BrowserWindow): Menu => {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        {
          label: "New",
          accelerator: "CmdOrCtrl+N",
          click: () => sendCommand(win, "file:new"),
        },
        {
          label: "Open…",
          accelerator: "CmdOrCtrl+O",
          click: () => sendCommand(win, "file:open"),
        },
        {
          label: "Recent Documents",
          submenu: buildRecentSubmenu(win),
        },
        {
          label: "Clear Recent Files",
          click: () => {
            app.clearRecentDocuments();
            clearRecentDocuments();
            clearRecentFiles();
            // The list itself belongs to the renderer, so it is told to
            // clear its own copy (D-28).
            sendCommand(win, "file:clearRecents");
            refreshApplicationMenu(win);
          },
        },
        { type: "separator" },
        {
          label: "Save",
          accelerator: "CmdOrCtrl+S",
          click: () => sendCommand(win, "file:save"),
        },
        {
          label: "Save As…",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => sendCommand(win, "file:saveAs"),
        },
        {
          label: "Export Image…",
          accelerator: "CmdOrCtrl+Shift+E",
          click: () => sendCommand(win, "file:exportImage"),
        },
        { type: "separator" },
        {
          label: "Exit",
          accelerator: "Alt+F4",
          click: () => app.quit(),
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        // The standard roles, with their accelerators **explicitly cleared**.
        // A role carries a default accelerator (Ctrl+Z for undo, Ctrl+C for
        // copy, ...) and the native menu would consume those keys before the
        // page ever sees them — which would take the canvas's own undo, copy,
        // paste and select-all away from the editor. The menu items still
        // work for the app's text fields.
        { role: "undo", accelerator: "" },
        { role: "redo", accelerator: "" },
        { type: "separator" },
        { role: "cut", accelerator: "" },
        { role: "copy", accelerator: "" },
        { role: "paste", accelerator: "" },
        { role: "pasteAndMatchStyle", accelerator: "" },
        { type: "separator" },
        { role: "selectAll", accelerator: "" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" },
        { type: "separator" },
        {
          label: "Toggle Developer Tools",
          accelerator: "CmdOrCtrl+Shift+I",
          // DevTools are a development affordance; the shipped app has none.
          visible: process.env.EXCALIDRAW_DESKTOP_DEVTOOLS === "1",
          click: () => {
            win.webContents.toggleDevTools();
          },
        },
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "About Excalidraw",
          click: () => {
            // The renderer is told as well, so the command stream stays
            // uniform; the box itself is native.
            sendCommand(win, "help:about");
            void showAboutBox(win);
          },
        },
        {
          label: "Excalidraw Documentation",
          click: () => {
            void shell.openExternal("https://docs.excalidraw.com");
          },
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
};

/**
 * Installs the menu.
 */
export const installApplicationMenu = (win: BrowserWindow): Menu => {
  const menu = buildApplicationMenu(win);

  Menu.setApplicationMenu(menu);

  return menu;
};

/**
 * Rebuilds the menu — after a document was opened or saved, the recent
 * documents changed (D-28).
 */
export const refreshApplicationMenu = (win: BrowserWindow): Menu => {
  const menu = buildApplicationMenu(win);

  Menu.setApplicationMenu(menu);

  return menu;
};
