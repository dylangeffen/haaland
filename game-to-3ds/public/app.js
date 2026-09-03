const STAGES = [
  ["upload", "Upload"], ["extract", "Extract"], ["inventory", "Scan functions"], ["analyze", "AI analysis"],
  ["generate", "AI port"], ["scaffold", "3DS project"], ["compile", "Compile"], ["package", "Make .cia"], ["done", "Done"],
];
const $ = (s) => document.querySelector(s);
let picked = []; // {file, path}
let health = null;

init();

function renderHealth(h) {
  health = h;
  const tc = h.toolchain;
  const el = $("#health");
  const parts = [`AI: ${h.hasKey ? h.provider : "API key missing"}`, `compile: ${tc.canCompile ? "ready" : "missing"}`, `.cia: ${tc.canPackage ? "ready" : "missing"}`];
  el.textContent = parts.join(" · ");
  el.className = "health " + (h.hasKey && tc.canCompile && tc.canPackage ? "ok" : "warn");
  el.title = tc.canCompile && tc.canPackage ? "Full pipeline available" : "Toolchain incomplete: compile/.cia stages will be skipped; you can still download the generated 3DS project.";
  $("#setup-card").classList.toggle("hidden", h.hasKey);
}

async function init() {
  try {
    renderHealth(await (await fetch("/api/health")).json());
  } catch {
    $("#health").textContent = "server unreachable";
  }
  $("#savekey").addEventListener("click", async () => {
    $("#setup-status").textContent = "saving...";
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: $("#apikey").value }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { $("#setup-status").textContent = body.error || "failed"; return; }
    $("#apikey").value = "";
    $("#setup-status").textContent = "saved";
    renderHealth(body);
  });

  const drop = $("#drop");
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", async (e) => { addFiles(await filesFromDrop(e.dataTransfer)); });
  $("#files").addEventListener("change", (e) => addFiles([...e.target.files].map((f) => ({ file: f, path: f.name }))));
  $("#folder").addEventListener("change", (e) => addFiles([...e.target.files].map((f) => ({ file: f, path: f.webkitRelativePath || f.name }))));
  $("#zip").addEventListener("change", (e) => addFiles([...e.target.files].map((f) => ({ file: f, path: f.name }))));
  $("#go").addEventListener("click", startJob);
}

async function filesFromDrop(dt) {
  const out = [];
  const items = [...(dt.items || [])];
  const entries = items.map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  if (entries.some(Boolean)) {
    for (const entry of entries) if (entry) await walkEntry(entry, "", out);
  } else {
    for (const f of dt.files) out.push({ file: f, path: f.name });
  }
  return out;
}

function walkEntry(entry, prefix, out) {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((f) => { out.push({ file: f, path: prefix + f.name }); resolve(); }, resolve);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readAll = () => reader.readEntries(async (batch) => {
        if (!batch.length) return resolve();
        for (const e of batch) await walkEntry(e, prefix + entry.name + "/", out);
        readAll();
      }, resolve);
      readAll();
    } else resolve();
  });
}

const SKIP = /(^|\/)(node_modules|\.git|dist|build|__pycache__)\//;
function addFiles(list) {
  for (const item of list) {
    if (SKIP.test(item.path)) continue;
    if (!picked.some((p) => p.path === item.path)) picked.push(item);
  }
  renderFiles();
}

function renderFiles() {
  const ul = $("#filelist");
  ul.innerHTML = "";
  let total = 0;
  for (const p of picked.slice(0, 200)) {
    total += p.file.size;
    const li = document.createElement("li");
    li.innerHTML = `<span>${esc(p.path)}</span><span>${kb(p.file.size)}</span>`;
    ul.appendChild(li);
  }
  if (picked.length > 200) ul.insertAdjacentHTML("beforeend", `<li><span>... and ${picked.length - 200} more</span></li>`);
  $("#go").disabled = picked.length === 0;
  $("#upload-status").textContent = picked.length ? `${picked.length} file(s), ${kb(picked.reduce((a, p) => a + p.file.size, 0))}` : "";
  if (!$("#title").value && picked.length) {
    const top = picked[0].path.split("/");
    if (top.length > 1) $("#title").value = top[0].replace(/[-_]+/g, " ").slice(0, 40);
  }
}

async function startJob() {
  const fd = new FormData();
  for (const p of picked) { fd.append("files", p.file, p.file.name); fd.append("paths", p.path); }
  fd.append("title", $("#title").value);
  fd.append("author", $("#author").value);
  fd.append("hints", $("#hints").value);
  $("#go").disabled = true;
  $("#upload-status").textContent = "uploading...";
  let res;
  try {
    res = await fetch("/api/jobs", { method: "POST", body: fd });
  } catch (e) {
    $("#upload-status").textContent = "upload failed: " + e.message; $("#go").disabled = false; return;
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { $("#upload-status").textContent = body.error || `upload failed (${res.status})`; $("#go").disabled = false; return; }
  $("#upload-status").textContent = "queued";
  watch(body.id);
}

function watch(id) {
  $("#pipeline-card").classList.remove("hidden");
  $("#result-card").classList.add("hidden");
  $("#log").textContent = "";
  renderStages({});
  const es = new EventSource(`/api/jobs/${id}/events`);
  es.addEventListener("snapshot", (e) => { const j = JSON.parse(e.data); renderStages(j.stages); j.log.forEach(appendLog); if (j.status === "done" || j.status === "failed") { es.close(); showResult(j); } });
  es.addEventListener("log", (e) => appendLog(JSON.parse(e.data)));
  es.addEventListener("stage", (e) => renderStages(JSON.parse(e.data).stages));
  es.addEventListener("finished", (e) => { es.close(); showResult(JSON.parse(e.data)); });
  es.onerror = () => { /* the browser reconnects; snapshot replays state */ };
}

function renderStages(stages) {
  const ol = $("#stages");
  ol.innerHTML = "";
  for (const [key, label] of STAGES) {
    const li = document.createElement("li");
    li.className = stages[key] || "pending";
    li.textContent = label;
    ol.appendChild(li);
  }
}

function appendLog(entry) {
  const log = $("#log");
  const line = document.createElement("div");
  line.className = entry.level;
  const t = new Date(entry.t).toLocaleTimeString([], { hour12: false });
  line.innerHTML = `<span class="t">${t}</span> ${esc(entry.message)}`;
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

function showResult(job) {
  $("#go").disabled = false;
  $("#upload-status").textContent = job.status === "done" ? "finished" : "failed";
  $("#result-card").classList.remove("hidden");
  const files = job.result.files || {};
  const dl = $("#downloads");
  dl.innerHTML = "";
  const links = [
    ["cia", "Download .cia", "cia"], ["threedsx", "Download .3dsx", ""], ["project", "Download 3DS project (zip)", ""], ["report", "Port report (.md)", ""],
  ];
  for (const [key, label, cls] of links) {
    if (!files[key]) continue;
    const a = document.createElement("a");
    a.href = `/api/jobs/${job.id}/download/${key}`; a.textContent = label; a.className = cls;
    dl.appendChild(a);
  }
  if (!Object.keys(files).length) dl.innerHTML = `<p class="muted">Nothing to download. ${esc(job.error || "")}</p>`;
  else if (job.error) dl.insertAdjacentHTML("beforeend", `<p class="error" style="color:var(--err);width:100%">${esc(job.error)}</p>`);
  $("#install").classList.toggle("hidden", !files.cia && !files.threedsx);
  renderAnalysis(job.result.analysis, job.result.functions);
}

function renderAnalysis(a, scanned) {
  const box = $("#analysis");
  box.className = "analysis";
  if (!a) {
    box.innerHTML = scanned?.length ? `<h3>Functions found by the scanner (${scanned.length})</h3>` + table(["Function", "File", "Guessed role"], scanned.map((f) => [f.name, `${f.file}:${f.line}`, f.roleGuess])) : "";
    return;
  }
  const fns = a.functions || [];
  box.innerHTML = `
    <h3>${esc(a.title)} <span class="badge ${a.feasibility}">${a.feasibility} port</span></h3>
    <p>${esc(a.summary)}</p>
    <p class="muted">${esc(a.feasibility_notes)}</p>
    <h3>Controls</h3>
    ${table(["Original", "3DS"], a.controls.map((c) => [c.original, c.three_ds]))}
    <h3>Screens</h3>
    <p><strong>Top:</strong> ${esc(a.screens.top)}<br><strong>Bottom:</strong> ${esc(a.screens.bottom)}</p>
    <h3>Function map (${fns.length})</h3>
    <input class="filter" id="fnfilter" placeholder="filter functions..." />
    <div id="fntable"></div>
    ${a.unsupported?.length ? `<h3>Not ported</h3><ul>${a.unsupported.map((u) => `<li>${esc(u)}</li>`).join("")}</ul>` : ""}
    <h3>Assets</h3><p>${esc(a.assets_plan)}</p>`;
  const draw = (q) => {
    const rows = fns.filter((f) => !q || `${f.name} ${f.file} ${f.role} ${f.summary} ${f.port_strategy}`.toLowerCase().includes(q));
    $("#fntable").innerHTML = table(["Function", "File", "Role", "What it does", "3DS strategy"], rows.map((f) => [f.name, f.file, f.role, f.summary, f.port_strategy]), [2]);
  };
  draw("");
  $("#fnfilter").addEventListener("input", (e) => draw(e.target.value.trim().toLowerCase()));
}

function table(headers, rows, roleCols = []) {
  return `<div class="tablewrap"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${roleCols.includes(i) ? "role" : ""}">${esc(String(c ?? ""))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function kb(n) { return n > 1024 * 1024 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
