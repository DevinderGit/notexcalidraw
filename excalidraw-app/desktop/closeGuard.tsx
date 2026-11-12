/**
 * The close-flow guard, renderer side (D-27).
 *
 * The main process owns the *decision* — it is the one that would let the
 * window go — but it cannot ask the user anything: only the renderer knows
 * what the document looks like, and only the renderer can reach the editor's
 * actions. So the two halves are:
 *
 * - the main process asks (`desktop:app:confirmClose`) and waits;
 * - this component asks the user, and answers `save`, `discard` or `cancel`.
 *
 * ## Why the renderer saves the document
 *
 * The obvious split is for the main process to answer "save" and then run the
 * save itself. It cannot: the save lives in the editor's action manager, and
 * the action is fire-and-forget (`executeAction` does not await it), so the
 * main process would have no way of knowing that the file has really been
 * written — and a window that closes before the write lands loses the
 * document it just promised to save.
 *
 * So the renderer does the whole job: it shows the prompt, it dispatches the
 * very same save the File ▸ Save menu item dispatches, it waits for the write
 * to land (the adapter publishes the outcome — see `fs-adapter.ts`), and only
 * then does it answer "save".
 *
 * ## The prompt
 *
 * An in-app dialog, built from upstream's own `Dialog`, so it looks like the
 * rest of the editor. A native message box would need a bridge member that
 * the frozen contract (PU §5.3) does not have.
 *
 * The labels are English, like the native application menu (D-24): adding
 * locale keys would mean editing `packages/excalidraw/locales/en.json`, which
 * is outside the diff-surface budget (TaskList.md §0.3).
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import DialogActionButton from "@excalidraw/excalidraw/components/DialogActionButton";

import {
  getSaveSeq,
  onSaveOutcome,
} from "../../packages/desktop/src/renderer/fs-adapter";

import "./closeGuard.scss";

import type { SaveOutcome } from "../../packages/desktop/src/renderer/fs-adapter";

/** What the user chose when the window was asked to close. */
export type CloseDecision = "save" | "discard" | "cancel";

/**
 * How long the renderer waits for a save to land before it gives up and keeps
 * the window open.
 *
 * A save that opens a dialog can take as long as the user needs, so this is
 * generous — it only bounds the case where the save never happens at all
 * (the editor refuses to export while another export is running, for
 * instance). It is shorter than the main process's own patience, so that this
 * side gets to answer first.
 */
const SAVE_TIMEOUT_MS = 4 * 60 * 1000;

interface DesktopCloseGuardProps {
  /**
   * Whether the document has unsaved changes.
   *
   * A function rather than a value: the answer must be the one that is true
   * at the moment the user closes the window, not the one that was true when
   * the component last rendered.
   */
  isDirty: () => boolean;
  /**
   * Saves the document, the way the File ▸ Save menu item does.
   *
   * Resolves when the save has been *dispatched*; the write itself settles
   * later, and the adapter announces it.
   */
  save: () => Promise<void>;
}

/**
 * Waits for the save that starts after `seq` to settle.
 *
 * A save that was already in flight carries a lower number, so it cannot be
 * mistaken for the one this is waiting for.
 */
const waitForSaveAfter = (seq: number): Promise<SaveOutcome> =>
  new Promise<SaveOutcome>((resolve) => {
    // The subscription lives in an object, so that the timeout and the
    // listener can both reach it without one of them having to be declared
    // before the other.
    const subscription: { unsubscribe?: () => void } = {};

    const timer = setTimeout(() => {
      subscription.unsubscribe?.();

      // The save never happened. The window stays open.
      resolve({ saved: false, seq: -1 });
    }, SAVE_TIMEOUT_MS);

    subscription.unsubscribe = onSaveOutcome((outcome) => {
      if (outcome.seq <= seq) {
        // An older save, settling late.
        return;
      }

      clearTimeout(timer);
      subscription.unsubscribe?.();

      resolve(outcome);
    });
  });

export const DesktopCloseGuard: React.FC<DesktopCloseGuardProps> = ({
  isDirty,
  save,
}) => {
  /** Resolves the promise the main process is waiting on. */
  const answerRef = useRef<((decision: CloseDecision) => void) | null>(null);

  const [isPromptOpen, setIsPromptOpen] = useState(false);

  /**
   * Asks the user what to do, and waits for the answer.
   */
  const askUser = useCallback(
    () =>
      new Promise<CloseDecision>((resolve) => {
        answerRef.current = resolve;
        setIsPromptOpen(true);
      }),
    [],
  );

  /**
   * Answers the main process and closes the prompt.
   */
  const answer = useCallback((decision: CloseDecision) => {
    const resolve = answerRef.current;

    answerRef.current = null;
    setIsPromptOpen(false);

    resolve?.(decision);
  }, []);

  useEffect(() => {
    const bridge = window.excalidrawDesktop;

    if (!bridge) {
      return;
    }

    return bridge.onConfirmClose(async () => {
      if (!isDirty()) {
        // Nothing unsaved — the window may go. This is also the answer for
        // the page's own unload veto (an image that is still being written):
        // the document is on disk, so there is nothing to lose.
        return "discard";
      }

      const decision = await askUser();

      if (decision !== "save") {
        return decision;
      }

      // The number of the last save that started. The save below will get a
      // higher one, and that is the one this flow waits for.
      const seq = getSaveSeq();

      const outcome = waitForSaveAfter(seq);

      await save();

      const result = await outcome;

      if (!result.saved) {
        // The user dismissed the save dialog, or the write failed. The
        // document is still unsaved, so the window stays open.
        return "cancel";
      }

      return "save";
    });
  }, [askUser, isDirty, save]);

  if (!isPromptOpen) {
    return null;
  }

  return (
    <Dialog
      onCloseRequest={() => answer("cancel")}
      title="Unsaved changes"
      size="small"
      className="desktop-close-dialog"
    >
      <p>Do you want to save the changes to this drawing before closing?</p>
      <div className="desktop-close-dialog__buttons">
        <DialogActionButton label="Cancel" onClick={() => answer("cancel")} />
        <DialogActionButton
          label="Don't save"
          onClick={() => answer("discard")}
          actionType="danger"
        />
        <DialogActionButton
          label="Save"
          onClick={() => answer("save")}
          actionType="primary"
        />
      </div>
    </Dialog>
  );
};
