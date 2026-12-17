/**
 * Prettier for the visualizer, which until now had no formatter at all while
 * the Python beside it was held to `ruff format --check`.
 *
 * Everything is left at the default. 57 of this tree's files differed from
 * those defaults and the differences were not a house style: the same alert
 * container was formatted two ways in two files, and one four-entry lookup
 * table wrapped three of its entries and not the fourth. There was nothing
 * here to preserve, so there is nothing here to configure.
 *
 * The one addition is the Tailwind plugin, which sorts class lists. It is
 * here because class order had already drifted, and because `cn` joins rather
 * than merging: two conflicting utilities both land on the element and the
 * stylesheet decides which paints, so the attribute's order is free to be
 * mechanical and no reordering can change what renders.
 */

/** @type {import("prettier").Config} */
export default {
  plugins: ["prettier-plugin-tailwindcss"],
  // Tailwind v4 keeps the theme in the stylesheet, so the plugin has to read
  // the same entry point Vite does to know this project's utilities.
  tailwindStylesheet: "./src/index.css",
  // `cn` is this codebase's class joiner, so its string arguments are class
  // lists too. Without this the sorting would stop at the JSX attribute and
  // leave every variant table in primitives.tsx unsorted.
  tailwindFunctions: ["cn"],
};
