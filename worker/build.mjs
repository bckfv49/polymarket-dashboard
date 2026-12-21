import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname } from "node:path";

// Pack Vite assets and the dated fallback into one portable Worker ES module.
const assets = {};
const mime = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
};
for (const name of [
  "index.html",
  "mark.svg",
  ...readdirSync("dist/assets").map((file) => "assets/" + file),
]) {
  assets["/" + name] = [
    mime[extname(name)],
    readFileSync("dist/" + name).toString("base64"),
  ];
}
const read = (file) => readFileSync(file, "utf8");
mkdirSync("site-dist/server", { recursive: true });
writeFileSync(
  "site-dist/server/index.js",
  [
    read("worker/feeds.mjs"),
    "const assets=" + JSON.stringify(assets),
    "const sample=" + read("sample.json"),
    read("worker/handler.mjs"),
  ].join("\n;\n"),
);
