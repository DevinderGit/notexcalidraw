import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

/**
 * The in-memory registry of open documents (D-21).
 *
 * When a file is saved, the main process hands the renderer an **opaque
 * token** instead of the path. The renderer passes the token back with the
 * next save, and the main process writes to the registered path — silently,
 * with no dialog. That is what makes `Ctrl+S` a real desktop "save" rather
 * than "save as" every time.
 *
 * The registry is **session-scoped**: it lives in memory and dies with the
 * app. Paths survive across sessions through the recent-files store (D-28),
 * not through the tokens.
 */
export class HandleRegistry {
  private readonly handles = new Map<string, string>();

  /**
   * Registers a path and returns the token that stands for it.
   *
   * The token is 16 random bytes, hex-encoded — 32 characters of
   * unguessable noise, so the renderer can never derive a path from it.
   */
  register(path: string): string {
    const token = randomBytes(16).toString("hex");

    this.handles.set(token, path);

    return token;
  }

  /** The path a token stands for, if the token is known. */
  resolve(token: string): string | undefined {
    return this.handles.get(token);
  }

  /** Forgets a token. Returns whether it was known. */
  release(token: string): boolean {
    return this.handles.delete(token);
  }

  /**
   * Forgets the tokens whose file no longer exists.
   *
   * A file can be deleted or moved while the app is running; the token would
   * then point at nothing. Returns how many were dropped.
   */
  prune(): number {
    let removed = 0;

    for (const [token, path] of this.handles) {
      if (!existsSync(path)) {
        this.handles.delete(token);
        removed++;
      }
    }

    return removed;
  }

  /** How many handles are open. */
  get size(): number {
    return this.handles.size;
  }

  /** Forgets every handle. */
  clear(): void {
    this.handles.clear();
  }
}

/**
 * The registry the app uses.
 *
 * One per process: the tokens are meaningless outside the session that
 * minted them.
 */
export const handleRegistry = new HandleRegistry();
