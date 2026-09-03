// Builds a single-file executable of the app with Node's Single Executable
// Application support: bundle with esbuild, embed public/ and templates/ as
// assets, then inject the blob into a Node binary with postject.
//
//   node scripts/build-exe.mjs            # executable for this OS
//   node scripts/build-exe.mjs --win      # GameTo3DS.exe (downloads node.exe for Windows)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { inject } from "postject";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const wantWin = process.argv.includes("--win") || process.platform === "win32";
const nodeVersion = process.version; // keep the target binary on the same Node version
fs.mkdirSync(dist, { recursive: true });

// 1. Bundle ------------------------------------------------------------------
const bundle = path.join(dist, "bundle.cjs");
await build({
  entryPoints: [path.join(root, "desktop", "launcher.cjs")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: bundle,
  logLevel: "warning",
  define: { "import.meta.url": "undefined" },
  banner: { js: "// GameTo3DS single executable bundle" },
});
console.log("bundled", path.relative(root, bundle), `${(fs.statSync(bundle).size / 1024).toFixed(0)} KB`);

// 2. Assets ------------------------------------------------------------------
const assets = {};
for (const dir of ["public", "templates"]) {
  for (const rel of walk(path.join(root, dir))) assets[`${dir}/${rel}`] = path.join(root, dir, rel);
}
const manifestPath = path.join(dist, "manifest.json");
fs.writeFileSync(manifestPath, JSON.stringify({ assets: Object.keys(assets) }));
assets["manifest.json"] = manifestPath;

const blob = path.join(dist, "sea-prep.blob");
const seaConfig = path.join(dist, "sea-config.json");
fs.writeFileSync(seaConfig, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, assets }, null, 2));
execFileSync(process.execPath, ["--experimental-sea-config", seaConfig], { stdio: "inherit" });

// 3. Node binary -------------------------------------------------------------
let exe;
if (wantWin) {
  exe = path.join(dist, "GameTo3DS.exe");
  const cache = path.join(dist, `node-${nodeVersion}-win-x64.exe`);
  if (!fs.existsSync(cache)) {
    const url = `https://nodejs.org/dist/${nodeVersion}/win-x64/node.exe`;
    console.log("downloading", url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    fs.writeFileSync(cache, Buffer.from(await res.arrayBuffer()));
  }
  fs.copyFileSync(cache, exe);
} else {
  exe = path.join(dist, process.platform === "darwin" ? "GameTo3DS-macos" : "GameTo3DS-linux");
  fs.copyFileSync(process.execPath, exe);
  fs.chmodSync(exe, 0o755);
}

// 4. Inject ------------------------------------------------------------------
await inject(exe, "NODE_SEA_BLOB", fs.readFileSync(blob), {
  sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  ...(process.platform === "darwin" && !wantWin ? { machoSegmentName: "NODE_SEA" } : {}),
});
console.log("built", path.relative(root, exe), `${(fs.statSync(exe).size / 1048576).toFixed(1)} MB`);

function walk(dir, prefix = "") {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}
