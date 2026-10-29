/**
 * Desktop-mode Vite plugin: the editor's fonts must come from the local disk.
 *
 * Upstream's `woff2BrowserPlugin` (`scripts/woff2/woff2-vite-plugins.js`)
 * rewrites `packages/excalidraw/fonts/fonts.css` so that every `@font-face`
 * points at `https://excalidraw.nyc3.cdn.digitaloceanspaces.com` **first** and
 * only falls back to a local copy. That is the right trade-off for the hosted
 * web app — one CDN serves the fonts to every visitor — and the wrong one for
 * the desktop app:
 *
 *   - the CDN becomes a third-party runtime dependency of the core editor, so
 *     the app loses its hand-drawn font the moment the machine is offline;
 *   - the local fallback in the rewritten rule (`url(./Assistant-Regular.woff2)`)
 *     resolves relative to the emitted stylesheet (`assets/index-<hash>.css`),
 *     i.e. to `assets/Assistant-Regular.woff2` — a path the build never emits.
 *     The only copy that exists sits at the build root, copied from `public/`.
 *     So offline, the Assistant UI font has *no* working source at all.
 *
 * In desktop mode we therefore do **not** install the upstream plugin, so
 * `fonts.css` keeps its upstream local-only form (`url(../fonts/Assistant/…)`)
 * and Vite emits the four Assistant weights into `build/fonts/Assistant/`,
 * reachable at `app://excalidraw/fonts/Assistant/…` (D-18).
 *
 * This plugin adds the two remaining pieces:
 *
 *   1. it strips the `<link rel="preconnect">` tags that point at the Google
 *      font CDNs — they open a connection to a CDN on every launch even though
 *      the desktop app never loads a webfont from there;
 *   2. it fails the build when a font CDN URL reaches the output, so the
 *      offline guarantee cannot regress silently.
 */
import type { Plugin } from "vite";

/**
 * `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />`
 *
 * The upstream template carries two of them — `fonts.googleapis.com` and
 * `fonts.gstatic.com` — both outside the `PROD`-gated block, so they survive
 * into the desktop build.
 */
const FONT_PRECONNECT_LINK =
  /<link\b[^>]*\brel="preconnect"[^>]*\bhref="https:\/\/fonts\.[^"]*"[^>]*>/gi;

/**
 * The font families the desktop build must ship locally.
 *
 * These are the four Assistant weights that `packages/excalidraw/fonts/fonts.css`
 * declares; they are the UI font, and they are the only fonts referenced from
 * CSS (every other family is loaded from JavaScript).
 */
const REQUIRED_LOCAL_FONTS = [
  "fonts/Assistant/Assistant-Regular.woff2",
  "fonts/Assistant/Assistant-Medium.woff2",
  "fonts/Assistant/Assistant-SemiBold.woff2",
  "fonts/Assistant/Assistant-Bold.woff2",
];

/**
 * Hosts that must never be referenced by an emitted stylesheet or by the
 * document itself.
 *
 * The upstream JavaScript keeps one more CDN reference — `esm.sh`, the
 * last-resort font fallback in `packages/excalidraw/fonts/ExcalidrawFontFace.ts`
 * — which is only reached when the local `app://` fetch fails. That file is
 * outside the diff-surface budget (§0.3), so the reference stays; the offline
 * exercise in D-18 proves it is never requested.
 */
const FORBIDDEN_DOCUMENT_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "excalidraw.nyc3.cdn.digitaloceanspaces.com",
];

const readAssetSource = (source: string | Uint8Array): string =>
  typeof source === "string" ? source : new TextDecoder().decode(source);

export const desktopLocalFontsPlugin = (): Plugin => {
  let isDev = false;

  return {
    name: "desktop-local-fonts",
    enforce: "post",

    config(_config, { command }) {
      isDev = command === "serve";
    },

    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (isDev) {
          return html;
        }

        return html.replace(FONT_PRECONNECT_LINK, "");
      },
    },

    /**
     * The offline guarantee, enforced.
     *
     * A build that ships a font CDN reference is a build whose editor renders
     * with fallback fonts as soon as the machine is offline — so this fails
     * the build instead of shipping the defect.
     */
    generateBundle(_options, bundle) {
      const emitted = new Set<string>();
      const violations: string[] = [];

      for (const output of Object.values(bundle)) {
        if (output.type !== "asset") {
          continue;
        }

        emitted.add(output.fileName);

        const source = readAssetSource(output.source);

        if (output.fileName.endsWith(".css")) {
          // A stylesheet in the desktop build must not point at the network.
          // Only a `url()` is fetched; an absolute URL elsewhere is inert (the
          // SVG XML namespace, for instance, is an identifier, and it only
          // ever appears inside a `data:` URL).
          const fetchable = source.match(
            /url\(\s*['"]?(https?:\/\/[^\s'")]+)/gi,
          );

          if (fetchable) {
            violations.push(
              `${
                output.fileName
              } loads a remote resource:\n    ${fetchable.join("\n    ")}`,
            );
          }

          for (const host of FORBIDDEN_DOCUMENT_HOSTS) {
            if (source.includes(host)) {
              violations.push(
                `${output.fileName} references ${host} (a font CDN)`,
              );
            }
          }
        }

        if (output.fileName.endsWith(".html")) {
          for (const host of FORBIDDEN_DOCUMENT_HOSTS) {
            if (source.includes(host)) {
              violations.push(
                `${output.fileName} references ${host} (a font CDN)`,
              );
            }
          }
        }
      }

      for (const font of REQUIRED_LOCAL_FONTS) {
        if (!emitted.has(font)) {
          violations.push(
            `the local font ${font} is missing from the build output`,
          );
        }
      }

      if (violations.length) {
        throw new Error(
          [
            "[desktop] the desktop build must not depend on a font CDN:",
            ...violations.map((violation) => `  - ${violation}`),
            "",
            "See packages/desktop/README.md — the offline/asset-origin audit (D-18).",
          ].join("\n"),
        );
      }
    },
  };
};
