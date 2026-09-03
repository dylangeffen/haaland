// Offline provider used to exercise the pipeline without an API key
// (AI_PROVIDER=mock). It produces a real, compilable citro2d Pong so the
// devkitARM + makerom stages can be verified end to end.

export function mockAnalysis(inventory, meta) {
  const functions = inventory.functions.slice(0, 60).map((f) => ({
    name: f.name,
    file: f.file,
    role: f.roleGuess === "helper" ? "helper" : f.roleGuess,
    summary: `Scanner saw ${f.signature}`,
    port_strategy: portStrategy(f.roleGuess),
  }));
  return {
    title: (meta.title || "Mock Pong").slice(0, 40),
    summary: "Mock analysis: the pipeline ran without an AI key, so this is a canned two-player Pong port. Set ANTHROPIC_API_KEY (and AI_PROVIDER=claude) for a real analysis.",
    genre: "arcade",
    engine: inventory.engines[0]?.name || "custom",
    feasibility: "minimal",
    feasibility_notes: "Offline mock provider - no source understanding was performed.",
    functions,
    controls: [
      { original: "W / S", three_ds: "D-pad up / down (player 1)" },
      { original: "Up / Down arrows", three_ds: "X / B (player 2)" },
      { original: "Space", three_ds: "A (serve / restart)" },
      { original: "Escape", three_ds: "START (quit)" },
    ],
    screens: { top: "Playfield 400x240", bottom: "Score and controls" },
    unsupported: ["Audio", "Original sprites (replaced by coloured shapes)"],
    assets_plan: "citro2d primitives and system font text",
  };
}

function portStrategy(role) {
  switch (role) {
    case "input": return "hidScanInput + hidKeysHeld";
    case "update": return "fixed 1/60 s step in the main loop";
    case "render": return "C2D_DrawRectSolid / C2D_DrawCircleSolid on the top screen";
    case "audio": return "dropped";
    case "state": return "static game state struct";
    default: return "inlined helper";
  }
}

export function mockPort(analysis) {
  const title = analysis.title.replace(/["\\]/g, "");
  return {
    notes: "Mock port: two-player Pong. D-pad moves the left paddle, X/B the right paddle, A serves, START quits.",
    files: [{ path: "source/main.c", content: MAIN_C.replace("@@TITLE@@", title) }],
  };
}

const MAIN_C = String.raw`#include <3ds.h>
#include <citro2d.h>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <stdbool.h>

#define TOP_W 400.0f
#define TOP_H 240.0f
#define BOT_W 320.0f
#define BOT_H 240.0f
#define PAD_W 8.0f
#define PAD_H 48.0f
#define BALL_R 5.0f
#define PAD_SPEED 4.0f

typedef struct {
    float p1y, p2y;
    float bx, by, bvx, bvy;
    int s1, s2;
    bool serving;
    int frame;
} Game;

static Game g;
static C2D_TextBuf textBuf;
static C2D_Text txtTitle;

static void serve(int dir) {
    g.bx = TOP_W / 2; g.by = TOP_H / 2;
    g.bvx = 2.5f * (dir == 0 ? ((rand() & 1) ? 1 : -1) : dir);
    g.bvy = ((rand() % 200) - 100) / 60.0f;
    g.serving = true;
}

static void resetGame(void) {
    g.p1y = g.p2y = TOP_H / 2 - PAD_H / 2;
    g.s1 = g.s2 = 0;
    g.frame = 0;
    serve(0);
}

static float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

static void update(u32 kHeld, u32 kDown) {
    if (kHeld & KEY_DUP)   g.p1y -= PAD_SPEED;
    if (kHeld & KEY_DDOWN) g.p1y += PAD_SPEED;
    if (kHeld & KEY_X)     g.p2y -= PAD_SPEED;
    if (kHeld & KEY_B)     g.p2y += PAD_SPEED;
    g.p1y = clampf(g.p1y, 0, TOP_H - PAD_H);
    g.p2y = clampf(g.p2y, 0, TOP_H - PAD_H);

    if (g.serving) { if (kDown & KEY_A) g.serving = false; return; }

    g.bx += g.bvx; g.by += g.bvy;
    if (g.by < BALL_R) { g.by = BALL_R; g.bvy = -g.bvy; }
    if (g.by > TOP_H - BALL_R) { g.by = TOP_H - BALL_R; g.bvy = -g.bvy; }

    float p1x = 16.0f, p2x = TOP_W - 16.0f - PAD_W;
    if (g.bvx < 0 && g.bx - BALL_R < p1x + PAD_W && g.bx > p1x && g.by > g.p1y && g.by < g.p1y + PAD_H) {
        g.bvx = -g.bvx * 1.05f; g.bvy += ((g.by - (g.p1y + PAD_H / 2)) / PAD_H) * 3.0f;
    }
    if (g.bvx > 0 && g.bx + BALL_R > p2x && g.bx < p2x + PAD_W && g.by > g.p2y && g.by < g.p2y + PAD_H) {
        g.bvx = -g.bvx * 1.05f; g.bvy += ((g.by - (g.p2y + PAD_H / 2)) / PAD_H) * 3.0f;
    }
    if (g.bx < -BALL_R) { g.s2++; serve(1); }
    if (g.bx > TOP_W + BALL_R) { g.s1++; serve(-1); }
    g.frame++;
}

static void drawText(const char *s, float x, float y, float scale, u32 color) {
    C2D_Text t;
    C2D_TextParse(&t, textBuf, s);
    C2D_TextOptimize(&t);
    C2D_DrawText(&t, C2D_WithColor, x, y, 0.5f, scale, scale, color);
}

int main(int argc, char *argv[]) {
    gfxInitDefault();
    C3D_Init(C3D_DEFAULT_CMDBUF_SIZE);
    C2D_Init(C2D_DEFAULT_MAX_OBJECTS);
    C2D_Prepare();
    C3D_RenderTarget *top = C2D_CreateScreenTarget(GFX_TOP, GFX_LEFT);
    C3D_RenderTarget *bot = C2D_CreateScreenTarget(GFX_BOTTOM, GFX_LEFT);
    textBuf = C2D_TextBufNew(4096);
    C2D_TextParse(&txtTitle, textBuf, "@@TITLE@@");
    C2D_TextOptimize(&txtTitle);

    const u32 bg = C2D_Color32(0x10, 0x12, 0x20, 0xFF);
    const u32 fg = C2D_Color32(0xF0, 0xF0, 0xF0, 0xFF);
    const u32 accent = C2D_Color32(0x4C, 0xC9, 0xF0, 0xFF);
    char buf[64];
    resetGame();

    while (aptMainLoop()) {
        hidScanInput();
        u32 kDown = hidKeysDown();
        u32 kHeld = hidKeysHeld();
        if (kDown & KEY_START) break;
        if (kDown & KEY_SELECT) resetGame();
        update(kHeld, kDown);

        C3D_FrameBegin(C3D_FRAME_SYNCDRAW);

        C2D_TargetClear(top, bg);
        C2D_SceneBegin(top);
        for (float y = 0; y < TOP_H; y += 16) C2D_DrawRectSolid(TOP_W / 2 - 1, y, 0.5f, 2, 8, C2D_Color32(0x40, 0x44, 0x60, 0xFF));
        C2D_DrawRectSolid(16.0f, g.p1y, 0.5f, PAD_W, PAD_H, fg);
        C2D_DrawRectSolid(TOP_W - 16.0f - PAD_W, g.p2y, 0.5f, PAD_W, PAD_H, fg);
        C2D_DrawCircleSolid(g.bx, g.by, 0.5f, BALL_R, accent);
        if (g.serving) drawText("Press A to serve", 140.0f, 200.0f, 0.6f, fg);

        C2D_TargetClear(bot, bg);
        C2D_SceneBegin(bot);
        C2D_DrawText(&txtTitle, C2D_WithColor, 16.0f, 16.0f, 0.5f, 0.8f, 0.8f, accent);
        snprintf(buf, sizeof buf, "%d  -  %d", g.s1, g.s2);
        drawText(buf, 120.0f, 80.0f, 1.2f, fg);
        drawText("D-pad: left paddle   X/B: right paddle", 16.0f, 160.0f, 0.5f, fg);
        drawText("A: serve   SELECT: reset   START: quit", 16.0f, 180.0f, 0.5f, fg);

        C3D_FrameEnd(0);
        C2D_TextBufClear(textBuf);
        C2D_TextParse(&txtTitle, textBuf, "@@TITLE@@");
        C2D_TextOptimize(&txtTitle);
    }

    C2D_TextBufDelete(textBuf);
    C2D_Fini();
    C3D_Fini();
    gfxExit();
    return 0;
}
`;
