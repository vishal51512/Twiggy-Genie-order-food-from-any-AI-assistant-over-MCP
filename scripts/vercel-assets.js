import { copyFile } from "node:fs/promises";
const paths = {
  "icons.js": "lucide/dist/umd/lucide.min.js",
  "sans.woff2":
    "@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  "italic.woff2": "@fontsource/fraunces/files/fraunces-latin-500-italic.woff2",
};
await Promise.all(
  Object.entries(paths).map(([name, file]) =>
    copyFile(
      new URL("../node_modules/" + file, import.meta.url),
      new URL("../public/" + name, import.meta.url),
    ),
  ),
);
