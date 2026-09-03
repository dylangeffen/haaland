import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import { scanProject, summarizeInventory } from "../lib/inventory.js";
import { writeProject, encodePNG, uniqueIdFor } from "../lib/scaffold.js";
import { mockAnalysis, mockPort } from "../lib/mock.js";
import { extractErrors } from "../lib/build.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.join(here, "..", "samples", "pong-js");

test("scanner finds the sample game's functions", () => {
  const { inventory, bundle } = scanProject(sample);
  const names = inventory.functions.map((f) => f.name);
  for (const n of ["init", "serve", "resetBall", "handleInput", "playBeep", "update", "draw", "loop"]) assert.ok(names.includes(n), `missing ${n}`);
  assert.equal(inventory.primaryLanguage, "javascript");
  assert.ok(inventory.engines.some((e) => e.name === "html5-canvas"));
  assert.ok(bundle.includes("===== FILE: game.js"));
  const byName = Object.fromEntries(inventory.functions.map((f) => [f.name, f.roleGuess]));
  assert.equal(byName.handleInput, "input");
  assert.equal(byName.draw, "render");
  assert.equal(byName.playBeep, "audio");
  assert.equal(summarizeInventory(inventory).functions, inventory.functions.length);
});

test("scaffold writes a complete devkitPro project", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "g23ds-"));
  const { inventory } = scanProject(sample);
  const analysis = mockAnalysis(inventory, { title: "Pong Test" });
  const port = mockPort(analysis);
  const meta = writeProject(dir, { title: "Pong Test", author: "Tester", description: "x", files: port.files, romfsFrom: sample });
  assert.equal(meta.target, "pong_test");
  const mk = fs.readFileSync(path.join(dir, "Makefile"), "utf8");
  assert.match(mk, /TARGET\s+:= pong_test/);
  assert.match(mk, /-lcitro2d -lcitro3d -lctru -lm/);
  const rsf = fs.readFileSync(path.join(dir, "app.rsf"), "utf8");
  assert.match(rsf, /UniqueId\s+: 0xff[0-9a-f]{3}/);
  assert.ok(fs.existsSync(path.join(dir, "source", "main.c")));
  const png = fs.readFileSync(path.join(dir, "icon.png"));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 48);
  assert.equal(fs.readFileSync(path.join(dir, "audio.wav")).subarray(0, 4).toString(), "RIFF");
  assert.throws(() => writeProject(dir, { title: "x", files: [{ path: "../evil.c", content: "" }] }));
  assert.ok(uniqueIdFor("a") >= 0xff000 && uniqueIdFor("a") < 0x100000);
  assert.equal(encodePNG(2, 2, Buffer.alloc(16, 255)).length > 40, true);
});

test("extractErrors keeps compiler diagnostics", () => {
  const out = "main.c: In function 'main':\nmain.c:12:5: error: 'foo' undeclared\n   12 |     foo();\n      |     ^~~\nmake: *** [x] Error 1";
  const e = extractErrors(out);
  assert.match(e, /undeclared/);
  assert.match(e, /12 \|/);
});

test("end-to-end with the mock provider over HTTP", async () => {
  const port = 3100 + Math.floor(Math.random() * 500);
  const jobsDir = fs.mkdtempSync(path.join(os.tmpdir(), "g23ds-jobs-"));
  const server = spawn(process.execPath, [path.join(here, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), AI_PROVIDER: "mock", JOBS_DIR: jobsDir, DEVKITPRO: "/nonexistent" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on("data", (d) => { if (d.toString().includes("listening")) resolve(); });
      server.on("exit", (c) => reject(new Error("server exited " + c)));
    });
    const base = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.provider, "mock");

    const zip = new AdmZip();
    zip.addLocalFolder(sample, "pong");
    const fd = new FormData();
    fd.append("files", new Blob([zip.toBuffer()], { type: "application/zip" }), "pong.zip");
    fd.append("paths", "pong.zip");
    fd.append("title", "Pong");
    const res = await fetch(`${base}/api/jobs`, { method: "POST", body: fd });
    assert.equal(res.status, 202);
    const { id } = await res.json();

    let job;
    for (let i = 0; i < 100; i++) {
      job = await (await fetch(`${base}/api/jobs/${id}`)).json();
      if (job.status === "done" || job.status === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(job.status, "done", job.error);
    assert.equal(job.stages.compile, "skipped");
    assert.equal(job.result.analysis.title, "Pong");
    assert.ok(job.result.functions.length >= 8);
    const dl = await fetch(`${base}/api/jobs/${id}/download/project`);
    assert.equal(dl.status, 200);
    const entries = new AdmZip(Buffer.from(await dl.arrayBuffer())).getEntries().map((e) => e.entryName);
    assert.ok(entries.some((e) => e.endsWith("source/main.c")));
    assert.ok(entries.some((e) => e.endsWith("app.rsf")));
    assert.ok(entries.some((e) => e.endsWith("PORT_NOTES.md")));
    const report = await (await fetch(`${base}/api/jobs/${id}/download/report`)).text();
    assert.match(report, /Function map/);
    assert.equal((await fetch(`${base}/api/jobs/${id}/download/cia`)).status, 404);
  } finally {
    server.kill();
  }
});
