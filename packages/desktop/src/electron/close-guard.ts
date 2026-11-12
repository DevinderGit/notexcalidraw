/**
 * The close-flow guard (D-27).
 *
 * ## Why it exists
 *
 * A desktop window that closes with unsaved changes loses them. The web app
 * leans on the browser's `beforeunload` prompt, which Electron does not
 * render as a page-unload warning at all — and even where it does, it is not
 * the dialog a desktop user expects.
 *
 * So the guard asks the *renderer* what to do, and the renderer asks the
 * *user*. The renderer reports whether the document has unsaved changes (the
 * D-25 document-state reporter); when it does, the window is held open and a
 * Save / Don't Save / Cancel prompt is shown.
 *
 * ## The flow
 *
 * ```
 *   window "close" ──▶ dirty? ──no──▶ close
 *                        │yes
 *                        ▼
 *         desktop:app:confirmClose ──▶ renderer asks the user
 *                        │
 *                        ▼
 *         the renderer saves the document (if the user said so) and answers
 *                        │
 *         desktop:app:confirmClose:response ──▶ "save" | "discard" | "cancel"
 *                        │
 *                   "save" ──▶ the document is on disk ──▶ close
 *                   "discard" ──▶ win.destroy()
 *                   "cancel" ──▶ the window stays open, the scene is untouched
 * ```
 *
 * The renderer owns the save, because that is where the editor's actions
 * live — and because the save has to be *awaited*: a window that closes
 * before the write lands loses the document it just promised to save. See
 * `excalidraw-app/desktop/closeGuard.tsx` for the other half.
 *
 * The renderer may also veto the unload itself (upstream's `beforeunload`
 * handler does, when an embedded image has not been written yet). That
 * arrives as `will-prevent-unload` and is routed into the same negotiation,
 * so the user is asked rather than left with a window that silently refuses
 * to close.
 *
 * ## A note on `will-prevent-unload`
 *
 * Its `preventDefault()` means the *opposite* of what it does everywhere
 * else: it ignores the renderer's `beforeunload` handler and lets the page
 * unload. Leaving it alone keeps the veto in force, which is what we want
 * while the user has not answered yet.
 */
import { randomBytes } from "node:crypto";

import { ipcMain } from "electron";

import type { BrowserWindow } from "electron";

/** What the user chose when the window was asked to close. */
export type CloseDecision = "save" | "discard" | "cancel";

/**
 * How long the renderer has to answer before the close is abandoned.
 *
 * A prompt the user is still reading must not time out, so this is
 * generous — it only bounds the case where the renderer never answers at all.
 */
const DECISION_TIMEOUT_MS = 5 * 60 * 1000;

interface WindowGuard {
  /** Whether the renderer last reported unsaved changes. */
  dirty: boolean;
  /** Whether the close has been approved and the window may go away. */
  allowing: boolean;
  /** Whether a negotiation is already in flight. */
  negotiating: boolean;
}

const guards = new Map<number, WindowGuard>();

const pendingDecisions = new Map<string, (decision: CloseDecision) => void>();

/**
 * Records whether the document has unsaved changes.
 *
 * Called by the D-25 document-state reporter, which the renderer sends
 * whenever the document changes. The flag is what decides whether closing the
 * window needs the user's consent.
 */
export const setDocumentDirty = (win: BrowserWindow, dirty: boolean): void => {
  const guard = guards.get(win.id);

  if (guard) {
    guard.dirty = dirty;
  }
};

/**
 * Registers the IPC the negotiation runs over.
 *
 * Called once, when the app starts.
 */
export const registerCloseGuardIpc = (): void => {
  ipcMain.on(
    "desktop:app:confirmClose:response",
    (_event, requestId: unknown, decision: unknown) => {
      const resolve = pendingDecisions.get(String(requestId));

      if (!resolve) {
        return;
      }

      pendingDecisions.delete(String(requestId));

      resolve(
        decision === "save" || decision === "discard" ? decision : "cancel",
      );
    },
  );
};

/**
 * Asks the renderer what to do about the close.
 */
const requestDecision = (win: BrowserWindow): Promise<CloseDecision> =>
  new Promise<CloseDecision>((resolve) => {
    const requestId = randomBytes(16).toString("hex");

    pendingDecisions.set(requestId, resolve);

    const timer = setTimeout(() => {
      pendingDecisions.delete(requestId);

      // The renderer never answered — it has probably not mounted yet.
      // Keeping the window open is the safe answer.
      resolve("cancel");
    }, DECISION_TIMEOUT_MS);

    win.webContents.send("desktop:app:confirmClose", requestId);

    // The timer must not hold the process open.
    timer.unref?.();
  });

/**
 * Runs the negotiation for a window that wants to close.
 */
const negotiateClose = async (
  win: BrowserWindow,
  guard: WindowGuard,
): Promise<void> => {
  if (guard.negotiating) {
    return;
  }

  guard.negotiating = true;

  try {
    const decision = await requestDecision(win);

    if (decision === "save") {
      // The renderer has already written the file — it only answers "save"
      // once the write has landed.
      guard.allowing = true;

      if (!win.isDestroyed()) {
        win.close();
      }

      return;
    }

    if (decision === "discard") {
      // `destroy()` closes the window without asking the page, which is what
      // "don't save" means: the page's own unload veto (an image that is
      // still being written) must not keep the window alive.
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  } finally {
    guard.negotiating = false;
  }
};

/**
 * Installs the close guard on a window.
 */
export const installCloseGuard = (win: BrowserWindow): void => {
  const guard: WindowGuard = {
    dirty: false,
    allowing: false,
    negotiating: false,
  };

  guards.set(win.id, guard);

  win.on("close", (event) => {
    if (guard.allowing) {
      // The user already answered; the window may go.
      return;
    }

    if (!guard.dirty) {
      // Nothing unsaved. The page may still veto the unload on its own
      // (upstream does, for an image that has not been written yet); that
      // arrives as `will-prevent-unload` and is handled there.
      return;
    }

    // Unsaved changes: hold the window open and ask the user.
    event.preventDefault();

    void negotiateClose(win, guard);
  });

  win.webContents.on("will-prevent-unload", (event) => {
    if (guard.allowing) {
      // The user already answered and the scene is on disk — the page may
      // go. Note the inverted meaning: here `preventDefault()` *allows* the
      // unload.
      event.preventDefault();

      return;
    }

    // The renderer asked to stay. Leaving the default in force keeps the
    // veto, so the window stays open, and the user is asked what to do.
    void negotiateClose(win, guard);
  });

  win.on("closed", () => {
    guards.delete(win.id);
  });
};
