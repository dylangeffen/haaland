// Tiny two-player Pong used as the sample upload.
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width, H = canvas.height;
const PAD_W = 12, PAD_H = 80, BALL = 10, PAD_SPEED = 6;

const state = { p1: H / 2 - PAD_H / 2, p2: H / 2 - PAD_H / 2, bx: W / 2, by: H / 2, vx: 4, vy: 2, s1: 0, s2: 0, serving: true };
const keys = {};
let audio;

function init() {
  window.addEventListener("keydown", (e) => { keys[e.key] = true; if (e.key === " ") serve(); });
  window.addEventListener("keyup", (e) => { keys[e.key] = false; });
  resetBall(1);
  requestAnimationFrame(loop);
}

function serve() {
  if (state.serving) state.serving = false;
}

function resetBall(dir) {
  state.bx = W / 2; state.by = H / 2;
  state.vx = 4 * dir; state.vy = (Math.random() - 0.5) * 6;
  state.serving = true;
}

function handleInput() {
  if (keys["w"]) state.p1 -= PAD_SPEED;
  if (keys["s"]) state.p1 += PAD_SPEED;
  if (keys["ArrowUp"]) state.p2 -= PAD_SPEED;
  if (keys["ArrowDown"]) state.p2 += PAD_SPEED;
  state.p1 = Math.max(0, Math.min(H - PAD_H, state.p1));
  state.p2 = Math.max(0, Math.min(H - PAD_H, state.p2));
}

function playBeep(freq) {
  audio = audio || new AudioContext();
  const o = audio.createOscillator(); const g = audio.createGain();
  o.frequency.value = freq; o.connect(g); g.connect(audio.destination);
  g.gain.setValueAtTime(0.2, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.1);
  o.start(); o.stop(audio.currentTime + 0.1);
}

function update() {
  handleInput();
  if (state.serving) return;
  state.bx += state.vx; state.by += state.vy;
  if (state.by < 0 || state.by > H - BALL) { state.vy *= -1; playBeep(220); }
  const hitLeft = state.vx < 0 && state.bx < 20 + PAD_W && state.bx > 20 && state.by + BALL > state.p1 && state.by < state.p1 + PAD_H;
  const hitRight = state.vx > 0 && state.bx + BALL > W - 20 - PAD_W && state.bx < W - 20 && state.by + BALL > state.p2 && state.by < state.p2 + PAD_H;
  if (hitLeft || hitRight) {
    state.vx *= -1.05;
    const pad = hitLeft ? state.p1 : state.p2;
    state.vy += ((state.by + BALL / 2) - (pad + PAD_H / 2)) / 10;
    playBeep(440);
  }
  if (state.bx < -BALL) { state.s2++; resetBall(1); }
  if (state.bx > W) { state.s1++; resetBall(-1); }
}

function draw() {
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#444";
  for (let y = 0; y < H; y += 24) ctx.fillRect(W / 2 - 2, y, 4, 12);
  ctx.fillStyle = "#fff";
  ctx.fillRect(20, state.p1, PAD_W, PAD_H);
  ctx.fillRect(W - 20 - PAD_W, state.p2, PAD_W, PAD_H);
  ctx.fillRect(state.bx, state.by, BALL, BALL);
  ctx.font = "32px monospace"; ctx.textAlign = "center";
  ctx.fillText(`${state.s1}   ${state.s2}`, W / 2, 48);
  if (state.serving) { ctx.font = "16px monospace"; ctx.fillText("press SPACE to serve", W / 2, H - 30); }
}

function loop() {
  update();
  draw();
  requestAnimationFrame(loop);
}

init();
