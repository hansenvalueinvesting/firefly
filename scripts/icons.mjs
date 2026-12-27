#!/usr/bin/env node
// `npm run icons`: draw every firefly icon from the one logo, docs/logos/firefly.svg.
// Run it on a Mac after changing the logo. The logo is also written out in
// ui/src/Logo.tsx and in the header of each page in docs, to be changed by
// hand; src/logo.test.ts fails while any of them differs.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => path.join(root, ...parts);
const BACKGROUND = "#0B0B0F";

const logo = fs.readFileSync(at("docs/logos/firefly.svg"), "utf8");
const mark = logo.replace(/^<svg[^>]*>\n/, "").replace(/<\/svg>\s*$/, "").trimEnd();

// The browser tab, the server's icon in MCP clients, and the benchmark table.
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="${BACKGROUND}"/>
${mark}
</svg>
`;
fs.writeFileSync(at("docs/favicon.svg"), favicon);
fs.writeFileSync(at("ui/public/favicon.svg"), favicon);

// The app: the logo on Apple's icon shape, 824 of 1024, centred.
const app = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="${BACKGROUND}"/>
  <g transform="translate(512 512) scale(25.5) translate(-16 -16)">
${mark}
  </g>
</svg>
`;
fs.writeFileSync(at("app/icons/app.svg"), app);

const png = (svg, size, file) => sharp(Buffer.from(svg)).resize(size, size).ensureAlpha().png().toFile(file);
await png(app, 32, at("app/icons/32x32.png"));
await png(app, 128, at("app/icons/128x128.png"));
await png(app, 256, at("app/icons/128x128@2x.png"));
await png(app, 512, at("app/icons/icon.png"));

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-icons-"));
const iconset = path.join(temporary, "icon.iconset");
fs.mkdirSync(iconset);
for (const size of [16, 32, 128, 256, 512]) {
  await png(app, size, path.join(iconset, `icon_${size}x${size}.png`));
  await png(app, size * 2, path.join(iconset, `icon_${size}x${size}@2x.png`));
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", at("app/icons/icon.icns")]);
// Windows wants every size in one file, which Tauri can draw.
execFileSync("npx", ["--yes", "@tauri-apps/cli@2.13.1", "icon", at("app/icons/icon.png"), "-o", temporary], { stdio: "ignore" });
fs.copyFileSync(path.join(temporary, "icon.ico"), at("app/icons/icon.ico"));
fs.rmSync(temporary, { recursive: true });

await png(fs.readFileSync(at("app/icons/tray.svg"), "utf8"), 44, at("app/icons/tray.png"));
