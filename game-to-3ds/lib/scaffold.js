// Writes a complete devkitPro 3DS project (Makefile, makerom RSF, icon,
// banner, audio) around the C sources produced by the AI.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// The desktop build unpacks templates/ into G23DS_ASSETS_DIR.
const TEMPLATES = process.env.G23DS_ASSETS_DIR
  ? path.join(process.env.G23DS_ASSETS_DIR, "templates")
  : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");

export function sanitizeName(name, fallback = "Homebrew Game") {
  const s = String(name || "").replace(/[^\w .'!?-]/g, "").trim().slice(0, 40);
  return s || fallback;
}

export function targetName(name) {
  const t = String(name || "game").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
  return t || "game";
}

// Unique ID inside the range commonly used by homebrew CIAs (0xFF000-0xFFFFF).
export function uniqueIdFor(name) {
  const h = crypto.createHash("sha1").update(String(name)).digest();
  return 0xff000 + (h.readUInt16BE(0) % 0x1000);
}

export function productCodeFor(name) {
  const h = crypto.createHash("sha1").update(String(name)).digest("hex").toUpperCase();
  return `CTR-H-${h.slice(0, 4)}`;
}

/**
 * Lay out the project on disk.
 * @param {string} dir  destination directory (created if missing)
 * @param {{title:string, author:string, description:string, files:{path:string,content:string}[], romfsFrom?:string}} opts
 */
export function writeProject(dir, opts) {
  const title = sanitizeName(opts.title);
  const author = sanitizeName(opts.author, "Unknown");
  const description = sanitizeName(opts.description, "Ported with game-to-3ds").slice(0, 60);
  const target = targetName(title);
  fs.mkdirSync(dir, { recursive: true });
  for (const sub of ["source", "include", "gfx", "romfs", "data"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });

  const written = [];
  for (const f of opts.files) {
    const rel = safeRel(f.path);
    if (!rel) continue;
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content.endsWith("\n") ? f.content : f.content + "\n");
    written.push(rel);
  }
  if (!written.some((p) => p.startsWith("source/") && /\.(c|cpp|cc)$/.test(p))) {
    throw new Error("The port has no C/C++ file under source/");
  }

  // Optional: copy original assets into romfs so the port can read them later.
  if (opts.romfsFrom && fs.existsSync(opts.romfsFrom)) {
    copyAssets(opts.romfsFrom, path.join(dir, "romfs", "assets"));
  }
  const hasRomfs = fs.readdirSync(path.join(dir, "romfs")).length > 0;

  const makefile = fs.readFileSync(path.join(TEMPLATES, "Makefile"), "utf8")
    .replace("@@TARGET@@", target)
    .replace("@@APP_TITLE@@", title)
    .replace("@@APP_DESCRIPTION@@", description)
    .replace("@@APP_AUTHOR@@", author)
    .replace("@@ROMFS@@", hasRomfs ? "romfs" : "");
  fs.writeFileSync(path.join(dir, "Makefile"), makefile);

  const rsf = fs.readFileSync(path.join(TEMPLATES, "app.rsf"), "utf8")
    .replace("@@APP_TITLE@@", title)
    .replace("@@PRODUCT_CODE@@", productCodeFor(title))
    .replace("@@UNIQUE_ID@@", "0x" + uniqueIdFor(title).toString(16))
    .replace("@@ROMFS@@", hasRomfs ? "RomFs:\n  RootPath                : romfs\n" : "");
  fs.writeFileSync(path.join(dir, "app.rsf"), rsf);

  const seed = crypto.createHash("md5").update(title).digest();
  fs.writeFileSync(path.join(dir, "icon.png"), encodePNG(48, 48, artwork(48, 48, seed)));
  fs.writeFileSync(path.join(dir, "banner.png"), encodePNG(256, 128, artwork(256, 128, seed)));
  fs.writeFileSync(path.join(dir, "audio.wav"), silentWav(1.0));
  fs.writeFileSync(path.join(dir, "PORT_NOTES.md"), opts.notes || "");

  return { target, title, author, description, written, hasRomfs };
}

function safeRel(p) {
  const rel = String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!rel || rel.includes("..") || !/^(source|include|gfx|romfs|data)\//.test(rel)) return null;
  return rel;
}

function copyAssets(src, dst) {
  const allowed = new Set([".png", ".jpg", ".jpeg", ".bmp", ".wav", ".ogg", ".json", ".txt", ".csv"]);
  let total = 0;
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) { walk(abs, path.join(rel, e.name)); continue; }
      if (!allowed.has(path.extname(e.name).toLowerCase())) continue;
      const size = fs.statSync(abs).size;
      if (size > 4 * 1024 * 1024 || total + size > 32 * 1024 * 1024) continue;
      total += size;
      fs.mkdirSync(path.join(dst, rel), { recursive: true });
      fs.copyFileSync(abs, path.join(dst, rel, e.name));
    }
  };
  walk(src, "");
}

// --- tiny asset generators (no native deps) -------------------------------

function artwork(w, h, seed) {
  const px = Buffer.alloc(w * h * 4);
  const c1 = [seed[0], seed[1], seed[2]];
  const c2 = [255 - seed[3], 255 - seed[4], 255 - seed[5]];
  const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.32;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      let rr = c1[0] * (1 - t) + c2[0] * t;
      let gg = c1[1] * (1 - t) + c2[1] * t;
      let bb = c1[2] * (1 - t) + c2[2] * t;
      const d = Math.abs(x - cx) + Math.abs(y - cy); // diamond
      if (d < r) { rr = 255 - rr * 0.3; gg = 255 - gg * 0.3; bb = 255 - bb * 0.3; }
      if (d < r * 0.55) { rr = c2[0]; gg = c2[1]; bb = c2[2]; }
      const i = (y * w + x) * 4;
      px[i] = rr; px[i + 1] = gg; px[i + 2] = bb; px[i + 3] = 255;
    }
  }
  return px;
}

export function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

export function silentWav(seconds, rate = 44100, channels = 2) {
  const samples = Math.floor(seconds * rate);
  const dataLen = samples * channels * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * channels * 2, 28); buf.writeUInt16LE(channels * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(dataLen, 40);
  return buf;
}
