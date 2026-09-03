// The AI layer: analyses the uploaded game's functions, writes the 3DS port
// (libctru + citro2d C code) and repairs compile errors reported by devkitARM.
//
// Provider selection (AI_PROVIDER env):
//   claude (default) - Anthropic SDK, model from CLAUDE_MODEL (default claude-opus-5)
//   mock             - offline canned port, used for local testing of the pipeline
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { mockAnalysis, mockPort } from "./mock.js";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5";
const EFFORT = process.env.CLAUDE_EFFORT || "high";
const USE_FALLBACKS = (process.env.CLAUDE_FALLBACKS || "on") !== "off";
const MAX_TOKENS = Number(process.env.CLAUDE_MAX_TOKENS || 64000);

export const AnalysisSchema = z.object({
  title: z.string().describe("Short game title suitable for the 3DS home menu (max 40 chars)"),
  summary: z.string().describe("2-4 sentences: what the game is and how it plays"),
  genre: z.string(),
  engine: z.string().describe("Engine or framework the original uses, or 'custom'"),
  feasibility: z.enum(["full", "partial", "minimal"]).describe("full = whole game can be ported, partial = core loop ports but some features are dropped, minimal = only a playable slice"),
  feasibility_notes: z.string(),
  functions: z.array(z.object({
    name: z.string(),
    file: z.string(),
    role: z.enum(["input", "update", "render", "audio", "state", "helper", "unused"]),
    summary: z.string().describe("One sentence: what this function does in the game"),
    port_strategy: z.string().describe("How it is realised on 3DS: which libctru/citro2d calls, or why it is dropped"),
  })),
  controls: z.array(z.object({ original: z.string(), three_ds: z.string() })),
  screens: z.object({ top: z.string(), bottom: z.string() }),
  unsupported: z.array(z.string()).describe("Features that cannot be ported and why"),
  assets_plan: z.string().describe("How graphics/audio are handled (primitives, colours, text, romfs)"),
});

export const PortSchema = z.object({
  files: z.array(z.object({
    path: z.string().describe("Relative path inside the project: source/*.c, source/*.h or include/*.h"),
    content: z.string(),
  })),
  notes: z.string().describe("Short notes for the player: controls, what changed vs the original"),
});

export const RepairSchema = z.object({
  explanation: z.string(),
  files: z.array(z.object({ path: z.string(), content: z.string() })).describe("Only the files that changed, complete contents"),
});

const PORT_RULES = `
You are porting a game to a Nintendo 3DS homebrew application. Hard constraints:
- Language: C (gnu11). Build system: devkitARM with libctru and citro2d/citro3d. No C++, no external libraries, no dynamic loading, no networking, no threads unless essential.
- Output only files under source/ (C sources and headers) or include/ (headers). The Makefile, icon, banner and makerom config are supplied by the build system; do NOT emit them.
- Entry point: int main(int argc, char* argv[]) in source/main.c. Initialise with gfxInitDefault(); C3D_Init(C3D_DEFAULT_CMDBUF_SIZE); C2D_Init(C2D_DEFAULT_MAX_OBJECTS); C2D_Prepare(); create targets with C2D_CreateScreenTarget(GFX_TOP, GFX_LEFT) (400x240) and C2D_CreateScreenTarget(GFX_BOTTOM, GFX_LEFT) (320x240). Main loop: while (aptMainLoop()) { hidScanInput(); ... C3D_FrameBegin(C3D_FRAME_SYNCDRAW); C2D_TargetClear(...); C2D_SceneBegin(...); draw; C3D_FrameEnd(0); }. Shut down with C2D_Fini(); C3D_Fini(); gfxExit();. START must always exit the app.
- Input: hidKeysDown()/hidKeysHeld()/hidKeysUp() with KEY_A, KEY_B, KEY_X, KEY_Y, KEY_L, KEY_R, KEY_DUP/DDOWN/DLEFT/DRIGHT, KEY_START, KEY_SELECT, KEY_CPAD_* ; circle pad via hidCircleRead(&circlePosition); touch via hidTouchRead(&touchPosition) (only when hidKeysHeld() & KEY_TOUCH).
- Rendering: use citro2d primitives only - C2D_DrawRectSolid(x,y,z,w,h,color), C2D_DrawCircleSolid(x,y,z,r,color), C2D_DrawTriangle(...), C2D_DrawLine(...), C2D_Color32(r,g,b,a). Text: C2D_TextBufNew, C2D_TextParse, C2D_TextOptimize, C2D_DrawText(&text, C2D_WithColor, x, y, z, scaleX, scaleY, color) using the system font; recreate text buffers with C2D_TextBufClear each frame for dynamic strings (snprintf into a char buffer first). Do not load PNG/texture files unless a .t3s/.t3x pipeline is emitted; prefer recreating sprites as coloured shapes.
- Audio: it is acceptable to omit audio; if used, keep it simple (ndspInit + PCM16 buffers generated procedurally). Never depend on OGG/MP3 decoding.
- Timing: the loop runs at 60 Hz (VSync). Convert any delta-time logic to a fixed 1/60 s step. Use float math from <math.h> (the Makefile links -lm).
- Keep all state in static globals or a struct; implement the ORIGINAL game's logic faithfully (rules, scoring, levels, AI, collisions), do not replace it with a generic demo.
- Code must compile cleanly under: -Wall -O2 -mword-relocations -ffunction-sections -march=armv6k -mtune=mpcore -mfloat-abi=hard -mtp=soft -D__3DS__. Avoid VLAs larger than a few KB, huge stack arrays, and undeclared identifiers. Include <3ds.h>, <citro2d.h>, <stdio.h>, <stdlib.h>, <string.h>, <math.h>, <stdbool.h> as needed.
`;

function makeClient(apiKey) {
  // apiKey undefined -> the SDK resolves ANTHROPIC_API_KEY / an `ant auth login` profile.
  return new Anthropic({ apiKey, timeout: 20 * 60 * 1000, maxRetries: 2 });
}

async function structured({ client, system, user, schema, log, label }) {
  const params = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT, format: zodOutputFormat(schema) },
  };
  if (USE_FALLBACKS) {
    // Server-side refusal fallback: if the primary model declines, the API
    // re-runs the same request on a fallback model inside the same call.
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  const stream = USE_FALLBACKS ? client.beta.messages.stream(params) : client.messages.stream(params);
  let chars = 0, lastReport = 0;
  stream.on("text", (t) => {
    chars += t.length;
    if (chars - lastReport > 4000) { lastReport = chars; log?.(`${label}: ${Math.round(chars / 1000)}k chars generated...`); }
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    const why = msg.stop_details?.explanation || msg.stop_details?.category || "no details";
    throw new Error(`The model declined this request (${why}).`);
  }
  if (msg.stop_reason === "max_tokens") throw new Error(`${label}: output hit the ${MAX_TOKENS} token limit; try a smaller game.`);
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const usage = msg.usage || {};
  log?.(`${label}: done (model ${msg.model}, ${usage.input_tokens ?? "?"} in / ${usage.output_tokens ?? "?"} out tokens, cache read ${usage.cache_read_input_tokens ?? 0})`);
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw new Error(`${label}: model returned invalid JSON (${e.message})`); }
  return schema.parse(parsed);
}

function describeInventory(inventory) {
  const fnLines = inventory.functions.slice(0, 400).map((f) => `- ${f.file}:${f.line} ${f.name} [${f.language}] guess=${f.roleGuess} :: ${f.signature}`);
  return [
    `Files: ${inventory.fileCount}, lines: ${inventory.totalLines}, primary language: ${inventory.primaryLanguage}`,
    `Engines detected: ${inventory.engines.map((e) => e.name).join(", ") || "none"}`,
    `Entry points: ${inventory.entryPoints.join(", ") || "unknown"}`,
    `Images: ${inventory.assets.images.map((a) => a.path).slice(0, 50).join(", ") || "none"}`,
    `Audio: ${inventory.assets.audio.map((a) => a.path).slice(0, 50).join(", ") || "none"}`,
    `Functions found by the scanner (${inventory.functions.length}):`,
    ...fnLines,
  ].join("\n");
}

export function createProvider({ apiKey } = {}) {
  const provider = (process.env.AI_PROVIDER || "claude").toLowerCase();
  if (provider === "mock") {
    return {
      name: "mock",
      async analyze({ inventory, meta }) { return mockAnalysis(inventory, meta); },
      async port({ analysis }) { return mockPort(analysis); },
      async repair() { throw new Error("mock provider cannot repair compile errors"); },
    };
  }
  const client = makeClient(apiKey);
  return {
    name: `claude (${MODEL})`,

    async analyze({ inventory, bundle, meta, log }) {
      const system = `You are an expert game programmer and Nintendo 3DS homebrew developer. You will receive the complete source of a game plus a scanner's function inventory. Search through ALL functions and explain how each maps onto a 3DS port.${PORT_RULES}`;
      const user = [
        `Game name given by the uploader: ${meta.title || "(none)"}`,
        meta.hints ? `Uploader notes: ${meta.hints}` : "",
        "", "=== SCANNER INVENTORY ===", describeInventory(inventory),
        "", "=== SOURCE BUNDLE ===", bundle || "(no readable source files)",
        "", "Analyse this game for a 3DS port. List every meaningful function (merge trivial getters). Decide feasibility honestly.",
      ].join("\n");
      return structured({ client, system, user, schema: AnalysisSchema, log, label: "analysis" });
    },

    async port({ inventory, bundle, analysis, meta, log }) {
      const system = `You are an expert Nintendo 3DS homebrew developer writing a faithful port of the game described below.${PORT_RULES}\nReturn the complete port as files. source/main.c is mandatory. Keep the total under ~2500 lines.`;
      const user = [
        "=== ANALYSIS (agreed port plan) ===", JSON.stringify(analysis, null, 2),
        "", "=== ORIGINAL SOURCE ===", bundle || "(no readable source files)",
        "", `Write the full 3DS port now. Title text on screen: "${analysis.title}". Follow the port plan for each function.`,
      ].join("\n");
      return structured({ client, system, user, schema: PortSchema, log, label: "port" });
    },

    async repair({ files, errors, analysis, log, round }) {
      const system = `You fix compile errors in a Nintendo 3DS homebrew C project (devkitARM, libctru, citro2d).${PORT_RULES}\nReturn only the files that must change, with their complete new contents. Do not remove features to make it compile unless the API truly does not exist.`;
      const user = [
        `Repair round ${round}. Game: ${analysis.title}`,
        "", "=== COMPILER OUTPUT ===", errors,
        "", "=== CURRENT FILES ===",
        ...files.map((f) => `\n----- ${f.path} -----\n${f.content}`),
      ].join("\n");
      return structured({ client, system, user, schema: RepairSchema, log, label: `repair ${round}` });
    },
  };
}
