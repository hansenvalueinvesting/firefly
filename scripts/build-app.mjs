#!/usr/bin/env node
// `npm run app`: build firefly as a Mac app, ready to release, in app/release:
//   firefly.dmg          what people download
//   firefly.app.tar.gz   what an installed firefly downloads to update itself
//   latest.json          tells an installed firefly which version is the newest
//
// The app carries everything firefly needs: Node (the one running this
// script), firefly's server with the packages it uses, and the map. They are
// gathered into app/server and app/binaries, then Tauri builds the app.
// Needs Rust, and firefly's update key in TAURI_SIGNING_PRIVATE_KEY: an
// installed firefly takes only updates signed with it.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TAURI = "@tauri-apps/cli@2.13.1";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "app");
const server = path.join(app, "server");

if (process.platform !== "darwin" || process.arch !== "arm64") {
  console.error("The app is built on a Mac with Apple silicon.");
  process.exit(1);
}

if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error("Set TAURI_SIGNING_PRIVATE_KEY to firefly's update key first.");
  process.exit(1);
}

const cargo = path.join(process.env.HOME ?? "", ".cargo", "bin");
const env = { ...process.env, PATH: [path.dirname(process.execPath), cargo, process.env.PATH].join(path.delimiter) };
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, env, stdio: "inherit" });

run("npm", ["run", "build"]);

// firefly's server, laid out as it is in the repository.
fs.rmSync(server, { recursive: true, force: true });
fs.mkdirSync(server, { recursive: true });
for (const part of ["dist", "ui/dist", "templates", "src/skill", "package.json", "package-lock.json", "LICENSE"]) {
  fs.cpSync(path.join(root, part), path.join(server, part), { recursive: true });
}
run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], server);

// Packages carry files for every system. Keep the ones for this Mac.
const modules = path.join(server, "node_modules");
const drop = (...parts) => fs.rmSync(path.join(modules, ...parts), { recursive: true, force: true });
const runtime = path.join(modules, "onnxruntime-node", "bin", "napi-v6");
for (const system of fs.readdirSync(runtime)) if (system !== "darwin") drop("onnxruntime-node", "bin", "napi-v6", system);
for (const arch of fs.readdirSync(path.join(runtime, "darwin"))) {
  if (arch !== "arm64") drop("onnxruntime-node", "bin", "napi-v6", "darwin", arch);
}
drop("onnxruntime-web"); // The search library's version for browsers.
drop(".bin");
const trim = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) trim(at);
    else if (/\.(map|d\.ts|d\.mts|d\.cts)$/.test(entry.name)) fs.rmSync(at);
    // Sign the libraries here: Tauri signs the app and Node, not what is among its resources.
    else if (/\.(node|dylib)$/.test(entry.name)) {
      const identity = process.env.APPLE_SIGNING_IDENTITY || "-";
      const stamp = identity === "-" ? [] : ["--timestamp"];
      run("codesign", ["--force", "--options", "runtime", ...stamp, "--sign", identity, at]);
    }
  }
};
trim(modules);

fs.mkdirSync(path.join(app, "binaries"), { recursive: true });
const node = path.join(app, "binaries", "node-aarch64-apple-darwin");
fs.rmSync(node, { force: true });
fs.copyFileSync(fs.realpathSync(process.execPath), node);
fs.chmodSync(node, 0o755);

const built = path.join(app, "target", "release", "bundle", "macos");
fs.rmSync(path.dirname(built), { recursive: true, force: true });
run("npx", ["--yes", TAURI, "build", ...process.argv.slice(2)], app);

const release = path.join(app, "release");
fs.rmSync(release, { recursive: true, force: true });
fs.mkdirSync(release);
fs.copyFileSync(path.join(built, "firefly.app.tar.gz"), path.join(release, "firefly.app.tar.gz"));

// The disk image: firefly beside a link to Applications, to drag it onto.
const image = path.join(app, "target", "image");
fs.rmSync(image, { recursive: true, force: true });
fs.mkdirSync(image);
run("ditto", [path.join(built, "firefly.app"), path.join(image, "firefly.app")]);
fs.symlinkSync("/Applications", path.join(image, "Applications"));
run("hdiutil", ["create", "-quiet", "-volname", "firefly", "-srcfolder", image, "-format", "ULFO", "-ov", path.join(release, "firefly.dmg")]);
fs.rmSync(image, { recursive: true, force: true });

// Read from the app itself, so it is always what was built.
const plist = path.join(built, "firefly.app", "Contents", "Info.plist");
const version = execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", plist], { encoding: "utf8" }).trim();
const latest = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    "darwin-aarch64": {
      signature: fs.readFileSync(path.join(built, "firefly.app.tar.gz.sig"), "utf8"),
      url: `https://github.com/hansenvalueinvesting/firefly/releases/download/v${version}/firefly.app.tar.gz`,
    },
  },
};
fs.writeFileSync(path.join(release, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
console.log(`\nfirefly ${version} is in app/release.`);
