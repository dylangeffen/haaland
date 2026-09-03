// Desktop entry point. When compiled into a single executable (see
// scripts/build-exe.mjs) this file is the program: it unpacks the embedded
// web assets, picks a data folder, loads saved settings, starts the server
// and opens the browser.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");

let sea = null;
try { sea = require("node:sea"); if (!sea.isSea()) sea = null; } catch { sea = null; }

const APP_NAME = "GameTo3DS";
const dataDir = process.env.DATA_DIR || defaultDataDir();
const assetsDir = path.join(dataDir, "app");
fs.mkdirSync(assetsDir, { recursive: true });

if (sea) {
  const manifest = JSON.parse(Buffer.from(sea.getAsset("manifest.json")).toString("utf8"));
  for (const name of manifest.assets) {
    const dest = path.join(assetsDir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(sea.getAsset(name)));
  }
  process.env.G23DS_ASSETS_DIR = assetsDir;
}

process.env.DATA_DIR = dataDir;
process.env.JOBS_DIR = process.env.JOBS_DIR || path.join(dataDir, "jobs");
process.env.PORT = process.env.PORT || "3000";
if (process.platform === "win32" && !process.env.DEVKITPRO) {
  for (const c of ["C:\\devkitPro", "D:\\devkitPro"]) if (fs.existsSync(c)) { process.env.DEVKITPRO = c; break; }
}

console.log(`${APP_NAME} - data folder: ${dataDir}`);
const url = `http://localhost:${process.env.PORT}`;

// The bundler inlines server.js here; in the plain repo this resolves to ../server.js.
import("../server.js").catch((e) => { console.error("Failed to start server:", e); process.exit(1); });

waitFor(url + "/api/health", 40).then((ok) => {
  if (!ok) return console.log(`Server did not answer at ${url}`);
  console.log(`Open ${url} in your browser (opening it now)...`);
  openBrowser(url);
});

function defaultDataDir() {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), APP_NAME);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", APP_NAME);
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), APP_NAME);
}

function waitFor(target, attempts) {
  return new Promise((resolve) => {
    const tryOnce = (n) => {
      const req = http.get(target, (res) => { res.resume(); resolve(true); });
      req.on("error", () => (n <= 0 ? resolve(false) : setTimeout(() => tryOnce(n - 1), 250)));
    };
    tryOnce(attempts);
  });
}

function openBrowser(target) {
  if (process.env.NO_BROWSER) return;
  const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", target]]
    : process.platform === "darwin" ? ["open", [target]] : ["xdg-open", [target]];
  try { spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" }).unref(); } catch { /* ignore */ }
}
