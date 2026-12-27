#!/usr/bin/env node
// `npm run app`: build firefly as an app for the system this runs on, ready to
// release, in app/release:
//   Mac      firefly.dmg to download, firefly.app.tar.gz for updates
//   Windows  firefly-setup.exe to download, firefly-update.exe for updates
//   Linux    firefly.AppImage to download, firefly-update.AppImage for updates
//            (the same file twice, so that the website counts only installs)
//   latest-<system>.json   this system's part of latest.json, which tells an
//                          installed firefly which version is the newest
//
// The app carries everything firefly needs: Node (the one running this
// script), firefly's server with the packages it uses, and the map. They are
// gathered into app/server and app/binaries, then Tauri builds the app.
// Needs Rust, and firefly's update key in TAURI_SIGNING_PRIVATE_KEY: an
// installed firefly takes only updates signed with it.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TAURI = "@tauri-apps/cli@2.13.1";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "app");
const server = path.join(app, "server");

const SYSTEMS = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", updates: "darwin-aarch64", update: "firefly.app.tar.gz" },
  "win32-x64": { triple: "x86_64-pc-windows-msvc", updates: "windows-x86_64", update: "firefly-update.exe", download: "firefly-setup.exe" },
  "linux-x64": { triple: "x86_64-unknown-linux-gnu", updates: "linux-x86_64", update: "firefly-update.AppImage", download: "firefly.AppImage" },
};
const system = SYSTEMS[`${process.platform}-${process.arch}`];
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
if (!system) {
  console.error("The app is built on a Mac with Apple silicon, or on Windows or Linux with an x64 processor.");
  process.exit(1);
}

if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error("Set TAURI_SIGNING_PRIVATE_KEY to firefly's update key first.");
  process.exit(1);
}

const cargo = path.join(os.homedir(), ".cargo", "bin");
const env = { ...process.env, PATH: [path.dirname(process.execPath), cargo, process.env.PATH].join(path.delimiter) };
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, env, stdio: "inherit" });
// On Windows npm and npx are scripts, which only a shell can start.
const npm = (command, args, cwd = root) => execFileSync(command, args, { cwd, env, stdio: "inherit", shell: windows });

npm("npm", ["run", "build"]);

// firefly's server, laid out as it is in the repository.
fs.rmSync(server, { recursive: true, force: true });
fs.mkdirSync(server, { recursive: true });
for (const part of ["dist", "ui/dist", "templates", "src/skill", "package.json", "package-lock.json", "LICENSE"]) {
  fs.cpSync(path.join(root, part), path.join(server, part), { recursive: true });
}
npm("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], server);

// Packages carry files for every system. Keep the ones for this one.
const modules = path.join(server, "node_modules");
const drop = (...parts) => fs.rmSync(path.join(modules, ...parts), { recursive: true, force: true });
const runtime = path.join(modules, "onnxruntime-node", "bin", "napi-v6");
for (const other of fs.readdirSync(runtime)) {
  if (other !== process.platform) drop("onnxruntime-node", "bin", "napi-v6", other);
}
for (const arch of fs.readdirSync(path.join(runtime, process.platform))) {
  if (arch !== process.arch) drop("onnxruntime-node", "bin", "napi-v6", process.platform, arch);
}
drop("onnxruntime-web"); // The search library's version for browsers.
drop(".bin");
const trim = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) trim(at);
    else if (/\.(map|d\.ts|d\.mts|d\.cts)$/.test(entry.name)) fs.rmSync(at);
    // Sign the libraries here: Tauri signs the app and Node, not what is among its resources.
    else if (mac && /\.(node|dylib)$/.test(entry.name)) {
      const identity = process.env.APPLE_SIGNING_IDENTITY || "-";
      const stamp = identity === "-" ? [] : ["--timestamp"];
      run("codesign", ["--force", "--options", "runtime", ...stamp, "--sign", identity, at]);
    }
  }
};
trim(modules);

fs.mkdirSync(path.join(app, "binaries"), { recursive: true });
const node = path.join(app, "binaries", `node-${system.triple}${windows ? ".exe" : ""}`);
fs.rmSync(node, { force: true });
fs.copyFileSync(fs.realpathSync(process.execPath), node);
fs.chmodSync(node, 0o755);

const bundles = path.join(app, "target", "release", "bundle");
fs.rmSync(bundles, { recursive: true, force: true });
npm("npx", ["--yes", TAURI, "build", ...process.argv.slice(2)], app);

const release = path.join(app, "release");
fs.rmSync(release, { recursive: true, force: true });
fs.mkdirSync(release);

// What Tauri made, by the end of its name: the rest carries the version.
const made = (dir, end) => {
  const name = fs.readdirSync(path.join(bundles, dir)).find((file) => file.endsWith(end));
  if (!name) throw new Error(`Tauri made no ${end} file.`);
  return path.join(bundles, dir, name);
};
const update = mac ? made("macos", ".app.tar.gz") : windows ? made("nsis", "-setup.exe") : made("appimage", ".AppImage");
for (const name of [system.update, system.download]) if (name) fs.copyFileSync(update, path.join(release, name));

if (mac) {
  // The disk image: firefly beside a link to Applications, to drag it onto.
  const image = path.join(app, "target", "image");
  fs.rmSync(image, { recursive: true, force: true });
  fs.mkdirSync(image);
  run("ditto", [made("macos", ".app"), path.join(image, "firefly.app")]);
  fs.symlinkSync("/Applications", path.join(image, "Applications"));
  run("hdiutil", ["create", "-quiet", "-volname", "firefly", "-srcfolder", image, "-format", "ULFO", "-ov", path.join(release, "firefly.dmg")]);
  fs.rmSync(image, { recursive: true, force: true });
}

const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const latest = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    [system.updates]: {
      signature: fs.readFileSync(`${update}.sig`, "utf8"),
      url: `https://github.com/hansenvalueinvesting/firefly/releases/download/v${version}/${system.update}`,
    },
  },
};
fs.writeFileSync(path.join(release, `latest-${system.updates}.json`), `${JSON.stringify(latest, null, 2)}\n`);
console.log(`\nfirefly ${version} is in app/release.`);
