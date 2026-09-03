// game-to-3ds: upload a game, let the AI map its functions to a 3DS port,
// compile with devkitARM and export a .cia.
import express from "express";
import multer from "multer";
import AdmZip from "adm-zip";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanProject, summarizeInventory } from "./lib/inventory.js";
import { createProvider } from "./lib/ai.js";
import { writeProject } from "./lib/scaffold.js";
import { detectToolchain, compileProject, packageCia } from "./lib/build.js";
import { createJob, getJob, listJobs, publicView, log, setStage, finish, subscribe, STAGES } from "./lib/jobs.js";

// G23DS_ASSETS_DIR is set by the desktop launcher when running as a single
// executable (public/ and templates/ are unpacked there).
const here = process.env.G23DS_ASSETS_DIR || path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 64);
const MAX_REPAIR_ROUNDS = Number(process.env.MAX_REPAIR_ROUNDS || 3);
const DATA_DIR = process.env.DATA_DIR || process.cwd();
const CONFIG_PATH = path.join(DATA_DIR, "config.json");

loadConfig();

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(here, "public")));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 400 },
});

let provider = null;
let providerKey = null;
function getProvider() {
  const key = process.env.ANTHROPIC_API_KEY || "";
  if (!provider || providerKey !== key) { provider = createProvider({ apiKey: key || undefined }); providerKey = key; }
  return provider;
}
let running = 0;
const queue = [];

function healthInfo() {
  const p = getProvider();
  return {
    ok: true, provider: p.name, hasKey: p.name === "mock" || Boolean(process.env.ANTHROPIC_API_KEY),
    toolchain: detectToolchain(), maxUploadMb: MAX_UPLOAD_MB, maxRepairRounds: MAX_REPAIR_ROUNDS, dataDir: DATA_DIR,
  };
}

app.get("/api/health", (_req, res) => res.json(healthInfo()));

// Settings: the API key can be entered in the browser (desktop build) and is
// stored in config.json inside the data folder. Only local use is intended.
app.post("/api/settings", (req, res) => {
  const key = String(req.body?.apiKey || "").trim();
  if (key && !/^sk-ant-[\w-]{20,}$/.test(key)) return res.status(400).json({ error: "That does not look like an Anthropic API key (sk-ant-...)" });
  const cfg = readConfig();
  if (key) { cfg.apiKey = key; process.env.ANTHROPIC_API_KEY = key; } else { delete cfg.apiKey; delete process.env.ANTHROPIC_API_KEY; }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  } catch (e) {
    return res.status(500).json({ error: `Could not save settings: ${e.message}` });
  }
  res.json(healthInfo());
});

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch { return {}; }
}

function loadConfig() {
  const cfg = readConfig();
  if (cfg.apiKey && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = cfg.apiKey;
}

app.get("/api/jobs", (_req, res) => res.json(listJobs()));

app.post("/api/jobs", upload.array("files"), (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: "No files uploaded" });
  const meta = {
    title: String(req.body.title || "").slice(0, 40),
    author: String(req.body.author || "").slice(0, 40),
    hints: String(req.body.hints || "").slice(0, 2000),
  };
  const job = createJob(meta);
  try {
    const paths = req.body.paths ? [].concat(req.body.paths) : [];
    storeUploads(job, req.files, paths);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  res.status(202).json({ id: job.id });
  enqueue(job);
});

app.get("/api/jobs/:id", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Unknown job" });
  res.json(publicView(job));
});

app.get("/api/jobs/:id/events", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Unknown job" });
  subscribe(job, res);
});

app.get("/api/jobs/:id/download/:what", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "Unknown job" });
  const files = job.result.files || {};
  const file = files[req.params.what];
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: "Not available for this job" });
  res.download(file, path.basename(file));
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: `Upload rejected: ${err.message}` });
  console.error(err);
  res.status(500).json({ error: err.message || "Server error" });
});

app.listen(PORT, () => {
  const tc = detectToolchain();
  console.log(`game-to-3ds listening on http://localhost:${PORT}`);
  console.log(`AI provider: ${getProvider().name}${healthInfo().hasKey ? "" : " (no API key yet - enter one in the browser or set ANTHROPIC_API_KEY)"}`);
  console.log(`Toolchain: compile=${tc.canCompile ? "yes" : "NO (devkitARM/libctru/citro2d missing)"} package=${tc.canPackage ? "yes" : "NO (makerom/bannertool missing)"}`);
});

// ---------------------------------------------------------------------------

function storeUploads(job, files, paths) {
  const inputDir = path.join(job.dir, "input");
  files.forEach((f, i) => {
    const rel = sanitizeRel(paths[i] || f.originalname);
    if (!rel) return;
    const isZip = /\.zip$/i.test(rel) || f.mimetype === "application/zip";
    if (isZip) {
      const zip = new AdmZip(f.buffer);
      let total = 0;
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        const erel = sanitizeRel(entry.entryName);
        if (!erel) continue;
        const data = entry.getData();
        total += data.length;
        if (total > MAX_UPLOAD_MB * 4 * 1024 * 1024) throw new Error("Zip expands past the size limit");
        const abs = path.join(inputDir, erel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, data);
      }
    } else {
      const abs = path.join(inputDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.buffer);
    }
  });
  if (!fs.readdirSync(inputDir).length) throw new Error("Upload contained no usable files");
}

function sanitizeRel(p) {
  const parts = String(p || "").replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..");
  if (!parts.length) return null;
  // Drop a single top-level wrapper folder ("mygame/") so paths stay short.
  return parts.join("/");
}

function enqueue(job) {
  queue.push(job);
  pump();
}

function pump() {
  const MAX_PARALLEL = Number(process.env.MAX_PARALLEL_JOBS || 1);
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift();
    running++;
    runJob(job).catch((e) => { log(job, `Unexpected failure: ${e.stack || e}`, "error"); }).finally(() => { running--; pump(); });
  }
}

async function runJob(job) {
  job.status = "running";
  const inputDir = path.join(job.dir, "input");
  const projectDir = path.join(job.dir, "project");
  const files = {};
  const provider = getProvider();
  try {
    if (!healthInfo().hasKey) throw new Error("No Anthropic API key is set. Enter one in the setup box at the top of the page (or set ANTHROPIC_API_KEY) and try again.");
    setStage(job, "upload", "done");
    setStage(job, "extract", "running");
    log(job, "Files stored, scanning project...");
    setStage(job, "extract", "done");

    // 1. Inventory ------------------------------------------------------------
    setStage(job, "inventory", "running");
    const { inventory, bundle, bundleBytes } = scanProject(inputDir);
    const summary = summarizeInventory(inventory);
    job.result.inventory = summary;
    job.result.functions = inventory.functions;
    log(job, `Found ${summary.files} files, ${summary.lines} lines of ${summary.primaryLanguage}, ${summary.functions} functions; engines: ${summary.engines.join(", ") || "none detected"}`);
    for (const w of inventory.warnings) log(job, w, "warn");
    if (!inventory.functions.length && !bundle) throw new Error("No readable source code found. Upload the game's source files (js/ts/py/lua/c/cs/gd...), not a compiled binary or ROM.");
    log(job, `AI bundle: ${(bundleBytes / 1024).toFixed(0)} KB of source`);
    setStage(job, "inventory", "done");

    // 2. AI analysis ---------------------------------------------------------
    setStage(job, "analyze", "running");
    log(job, `Asking ${provider.name} to search every function and plan the port...`);
    const analysis = await provider.analyze({ inventory, bundle, meta: job.meta, log: (m) => log(job, m) });
    job.result.analysis = analysis;
    log(job, `Plan: "${analysis.title}" (${analysis.genre}, engine ${analysis.engine}) - feasibility ${analysis.feasibility}. ${analysis.functions.length} functions mapped.`);
    for (const u of analysis.unsupported) log(job, `Will not port: ${u}`, "warn");
    setStage(job, "analyze", "done");

    // 3. AI port generation --------------------------------------------------
    setStage(job, "generate", "running");
    log(job, "Generating libctru/citro2d C sources...");
    const port = await provider.port({ inventory, bundle, analysis, meta: job.meta, log: (m) => log(job, m) });
    let sources = dedupe(port.files);
    log(job, `Port has ${sources.length} file(s): ${sources.map((f) => f.path).join(", ")}`);
    setStage(job, "generate", "done");

    // 4. Scaffold ------------------------------------------------------------
    setStage(job, "scaffold", "running");
    const meta = writeProject(projectDir, {
      title: job.meta.title || analysis.title,
      author: job.meta.author || "Homebrew",
      description: analysis.summary,
      files: sources,
      notes: buildNotes(analysis, port.notes),
      romfsFrom: inputDir,
    });
    job.result.title = meta.title;
    fs.writeFileSync(path.join(job.dir, "analysis.json"), JSON.stringify(analysis, null, 2));
    files.project = zipDir(projectDir, path.join(job.dir, `${meta.target}-3ds-project.zip`));
    files.report = path.join(job.dir, "PORT_REPORT.md");
    fs.writeFileSync(files.report, buildReport(analysis, summary, port.notes));
    job.result.files = files;
    log(job, `devkitPro project written (${meta.written.length} source files + Makefile, app.rsf, icon, banner)`);
    setStage(job, "scaffold", "done");

    // 5. Compile (with AI repair loop) -----------------------------------------
    const tc = detectToolchain();
    setStage(job, "compile", "running");
    let compiled = null;
    if (!tc.canCompile) {
      log(job, "devkitARM/libctru/citro2d not found on this server - skipping compile. Download the project zip and run `make` with devkitPro, or run this app through the provided Dockerfile.", "warn");
      setStage(job, "compile", "skipped");
    } else {
      for (let round = 0; round <= MAX_REPAIR_ROUNDS; round++) {
        log(job, round === 0 ? "Running make (devkitARM)..." : `Compiling again after repair ${round}...`);
        const result = await compileProject(projectDir, meta.target, { log: (m) => log(job, m, "build") });
        if (result.ok) { compiled = result.artifacts; break; }
        if (round === MAX_REPAIR_ROUNDS) throw new Error(`Build still failing after ${MAX_REPAIR_ROUNDS} repair rounds:\n${result.errors}`);
        log(job, `Build failed - asking the AI to repair (round ${round + 1}/${MAX_REPAIR_ROUNDS})`, "warn");
        const fix = await provider.repair({ files: sources, errors: result.errors, analysis, round: round + 1, log: (m) => log(job, m) });
        log(job, `Repair: ${fix.explanation}`);
        sources = applyFixes(sources, fix.files);
        writeProject(projectDir, { title: meta.title, author: meta.author, description: meta.description, files: sources, notes: buildNotes(analysis, port.notes), romfsFrom: inputDir });
        files.project = zipDir(projectDir, files.project);
      }
      files.threedsx = compiled.threedsx;
      files.elf = compiled.elf;
      job.result.files = files;
      log(job, `Compiled ${path.basename(compiled.threedsx)} (${(fs.statSync(compiled.threedsx).size / 1024).toFixed(0)} KB)`);
      setStage(job, "compile", "done");
    }

    // 6. Package .cia ----------------------------------------------------------
    setStage(job, "package", "running");
    if (!compiled) {
      log(job, "No ELF to package - .cia step skipped.", "warn");
      setStage(job, "package", "skipped");
    } else if (!tc.canPackage) {
      log(job, "makerom/bannertool not found - .cia step skipped. The .3dsx can still be run from the Homebrew Launcher.", "warn");
      setStage(job, "package", "skipped");
    } else {
      log(job, "Building banner, icon and .cia with bannertool + makerom...");
      const pkg = await packageCia(projectDir, meta, { log: (m) => log(job, m, "build") });
      if (!pkg.ok) throw new Error(`${pkg.step} failed:\n${pkg.output.slice(-3000)}`);
      files.cia = pkg.cia;
      job.result.files = files;
      log(job, `Created ${path.basename(pkg.cia)} (${(fs.statSync(pkg.cia).size / 1024).toFixed(0)} KB)`);
      setStage(job, "package", "done");
    }

    setStage(job, "done", "done");
    log(job, files.cia ? "Done! Download the .cia and install it with FBI on your 3DS." : "Done - the port source is ready; a .cia needs the full toolchain (see README).");
    finish(job, { result: { files } });
  } catch (e) {
    log(job, e.message, "error");
    job.stages[job.stage] = "failed";
    for (const s of STAGES) if (job.stages[s] === "pending") job.stages[s] = "skipped";
    finish(job, { error: e.message, result: { files } });
  }
}

function dedupe(files) {
  const map = new Map();
  for (const f of files) map.set(f.path.replace(/^\/+/, ""), { path: f.path.replace(/^\/+/, ""), content: f.content });
  return [...map.values()];
}

function applyFixes(sources, fixes) {
  const map = new Map(sources.map((f) => [f.path, f]));
  for (const f of fixes) map.set(f.path.replace(/^\/+/, ""), { path: f.path.replace(/^\/+/, ""), content: f.content });
  return [...map.values()];
}

function zipDir(dir, out) {
  const zip = new AdmZip();
  zip.addLocalFolder(dir, path.basename(dir), (p) => !/^build[\\/]/.test(p));
  zip.writeZip(out);
  return out;
}

function buildNotes(analysis, notes) {
  return `# ${analysis.title}\n\n${analysis.summary}\n\n## Controls\n${analysis.controls.map((c) => `- ${c.original} -> ${c.three_ds}`).join("\n")}\n\n${notes || ""}\n`;
}

function buildReport(analysis, summary, notes) {
  const rows = analysis.functions.map((f) => `| ${f.name} | ${f.file} | ${f.role} | ${f.summary.replace(/\|/g, "/")} | ${f.port_strategy.replace(/\|/g, "/")} |`);
  return [
    `# 3DS port report: ${analysis.title}`, "",
    analysis.summary, "",
    `- Genre: ${analysis.genre}`, `- Original engine: ${analysis.engine}`, `- Source: ${summary.files} files, ${summary.lines} lines of ${summary.primaryLanguage}`,
    `- Feasibility: **${analysis.feasibility}** - ${analysis.feasibility_notes}`, "",
    "## Screens", `- Top: ${analysis.screens.top}`, `- Bottom: ${analysis.screens.bottom}`, "",
    "## Controls", ...analysis.controls.map((c) => `- ${c.original} -> ${c.three_ds}`), "",
    "## Function map", "| Function | File | Role | What it does | 3DS strategy |", "|---|---|---|---|---|", ...rows, "",
    "## Not ported", ...(analysis.unsupported.length ? analysis.unsupported.map((u) => `- ${u}`) : ["- nothing"]), "",
    "## Assets", analysis.assets_plan, "",
    "## Notes", notes || "", "",
  ].join("\n");
}
