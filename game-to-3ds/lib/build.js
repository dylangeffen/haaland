// Runs the devkitARM build and packages the result as a .cia with
// bannertool + makerom. Every tool is optional at runtime: detectToolchain()
// reports what is missing so the UI can explain why a stage was skipped.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const WIN = process.platform === "win32";
const DEVKITPRO = process.env.DEVKITPRO || (WIN ? "C:\\devkitPro" : "/opt/devkitpro");
const DEVKITARM = process.env.DEVKITARM || path.join(DEVKITPRO, "devkitARM");
// Extra tool folders: devkitPro's Windows installer ships make in its msys2.
const TOOL_DIRS = [
  path.join(DEVKITARM, "bin"),
  path.join(DEVKITPRO, "tools", "bin"),
  ...(WIN ? [path.join(DEVKITPRO, "msys2", "usr", "bin")] : ["/usr/local/bin"]),
];

function which(bin) {
  const names = WIN ? [`${bin}.exe`, bin] : [bin];
  const dirs = [...(process.env.PATH || "").split(path.delimiter), ...TOOL_DIRS];
  for (const d of dirs) for (const n of names) {
    const p = path.join(d, n);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
  }
  return null;
}

export function detectToolchain() {
  const gcc = which("arm-none-eabi-gcc");
  const rules = fs.existsSync(path.join(DEVKITARM, "3ds_rules"));
  const libctru = fs.existsSync(path.join(DEVKITPRO, "libctru", "include", "3ds.h"));
  const citro2d = fs.existsSync(path.join(DEVKITPRO, "libctru", "include", "citro2d.h"));
  return {
    devkitpro: DEVKITPRO,
    devkitarm: DEVKITARM,
    make: which("make"),
    gcc,
    rules,
    libctru,
    citro2d,
    makerom: which("makerom"),
    bannertool: which("bannertool"),
    canCompile: Boolean(gcc && rules && libctru && citro2d && which("make")),
    canPackage: Boolean(which("makerom") && which("bannertool")),
  };
}

function run(cmd, args, { cwd, log, timeoutMs = 10 * 60 * 1000 }) {
  return new Promise((resolve) => {
    const env = {
      ...process.env,
      DEVKITPRO,
      DEVKITARM,
      PATH: [...TOOL_DIRS, process.env.PATH || ""].join(path.delimiter),
    };
    let out = "";
    const child = spawn(cmd, args, { cwd, env });
    const timer = setTimeout(() => { child.kill("SIGKILL"); out += "\n[timeout]"; }, timeoutMs);
    const onData = (d) => {
      const s = d.toString();
      out += s;
      for (const line of s.split(/\r?\n/)) if (line.trim()) log?.(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, code: -1, output: out + "\n" + e.message }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, output: out }); });
  });
}

/** Compile the project. Returns {ok, output, errors, artifacts}. */
export async function compileProject(projectDir, target, { log } = {}) {
  await run("make", ["clean"], { cwd: projectDir, log: () => {} });
  const res = await run("make", ["-j2"], { cwd: projectDir, log });
  const errors = extractErrors(res.output);
  const elf = path.join(projectDir, `${target}.elf`);
  const threedsx = path.join(projectDir, `${target}.3dsx`);
  const ok = res.ok && fs.existsSync(elf) && fs.existsSync(threedsx);
  return { ok, output: res.output, errors, artifacts: ok ? { elf, threedsx } : null };
}

export function extractErrors(output) {
  const lines = output.split(/\r?\n/);
  const picked = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/\b(error|Error|undefined reference|fatal error|multiple definition)\b/.test(l) || /^\s*\d+\s*\|/.test(l) || /\^~*$/.test(l.trim()) || /note:/.test(l)) {
      picked.push(l);
    }
  }
  const text = picked.length ? picked.join("\n") : lines.slice(-80).join("\n");
  return text.slice(-12000);
}

/** Build banner + icon and wrap the ELF into a .cia. */
export async function packageCia(projectDir, meta, { log } = {}) {
  const { target, title, author, description } = meta;
  const bnr = path.join(projectDir, "banner.bnr");
  const icn = path.join(projectDir, "icon.icn");
  const cia = path.join(projectDir, `${target}.cia`);

  let r = await run("bannertool", ["makebanner", "-i", "banner.png", "-a", "audio.wav", "-o", bnr], { cwd: projectDir, log });
  if (!r.ok) return { ok: false, step: "bannertool makebanner", output: r.output };

  r = await run("bannertool", ["makesmdh", "-s", title, "-l", description || title, "-p", author, "-i", "icon.png", "-o", icn], { cwd: projectDir, log });
  if (!r.ok) return { ok: false, step: "bannertool makesmdh", output: r.output };

  r = await run("makerom", [
    "-f", "cia", "-o", cia, "-elf", `${target}.elf`, "-rsf", "app.rsf",
    "-icon", icn, "-banner", bnr, "-exefslogo", "-target", "t", "-ver", "0",
  ], { cwd: projectDir, log });
  if (!r.ok || !fs.existsSync(cia)) return { ok: false, step: "makerom", output: r.output };
  return { ok: true, cia, output: r.output };
}
