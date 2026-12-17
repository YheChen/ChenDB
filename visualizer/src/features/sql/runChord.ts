/**
 * How to spell the run shortcut, on the keyboard the reader actually has.
 *
 * The chord itself was never wrong. Monaco binds `KeyMod.CtrlCmd`, and
 * `createSimpleKeybinding` in monaco-editor/esm/vs/base/common/keybindings.js
 * reads that bit as `metaKey` when the detected OS is Macintosh and as
 * `ctrlKey` otherwise, so the same binding is Cmd+Enter on a Mac and
 * Ctrl+Enter everywhere else without anyone doing anything.
 *
 * The labels were wrong. Five user-visible strings spelled the chord "⌘↵"
 * with no platform detection anywhere in the tree, and `npm run build:wasm`
 * publishes this explorer as a static site that carries the engine with it, so
 * the first thing a reader on Windows or Linux met was a blue primary button
 * naming a key their keyboard does not have.
 *
 * Resolved once at import. A user agent does not change mid-session, and
 * making every label a render-time decision would buy nothing.
 */

/**
 * Exported so both branches can be tested: the constant below is fixed at
 * import time and cannot be re-derived under a different agent.
 */
export function chordFor(userAgent: string): string {
  return /Mac|iPhone|iPad|iPod/.test(userAgent) ? "⌘↵" : "Ctrl+Enter";
}

export const RUN_CHORD = chordFor(
  typeof navigator === "undefined" ? "" : navigator.userAgent,
);
