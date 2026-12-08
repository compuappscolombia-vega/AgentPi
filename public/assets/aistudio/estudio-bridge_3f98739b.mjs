// Puente local Estudio <-> agente multirol (MCP + REST + proxy).
// El servicio gratis de imágenes SOLO funciona dentro de una página Perchance real
// (iframe a image-generation.perchance.org + verificación). Este puente NO llama
// a ninguna API directa: abre TU generador en Chromium (Playwright) y lee
// window.__ESTUDIO_RESULT. Así el agente local obtiene imágenes gratis sin API key.
//
// Uso:
//   cd src/tools
//   npm install            # instala playwright (+ sdk MCP)
//   npx playwright install chromium
//   # 1ª vez con ventana visible (para captcha/login, queda guardado en .estudio-profile):
//   node estudio-bridge.mjs --rest --headed
//   # luego en background:
//   node estudio-bridge.mjs --rest --port 8787 --generator https://perchance.org/TU-GENERADOR
//   curl -X POST localhost:8787/estudio -H "Content-Type: application/json" \
//     -d '{"tipo":"imagen","prompt":"un zorro cyberpunk en neón"}'
//   # modo MCP (stdio) para Claude Desktop / tu agente:
//   node estudio-bridge.mjs --mcp --generator https://perchance.org/TU-GENERADOR
//
// MCP tools: estudio_imagen, estudio_sticker, estudio_gif
// REST: POST /estudio {tipo,prompt,frames,resolution,seed} | GET /health | GET / (mini UI)

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dir, "salidas");
const PROFILE_DIR = path.join(__dir, ".estudio-profile");
fs.mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const i = args.findIndex((a) => a === name || a.startsWith(name + "="));
  if (i === -1) return def;
  const a = args[i];
  if (a.includes("=")) return a.split("=").slice(1).join("=");
  return args[i + 1] ?? true;
};
const MODE = args.includes("--mcp") ? "mcp" : "rest";
const GENERATOR = getArg("--generator", process.env.ESTUDIO_GENERATOR || "https://perchance.org/ai-image-generator-free-no-sign-up-unlimited");
const PORT = Number(getArg("--port", process.env.PORT || 8787));
const HEADED = args.includes("--headed");
const TIMEOUT_MS = Number(getArg("--timeout", 180000));

let chromium = null;
let context = null;
let queue = Promise.resolve();

async function browser() {
  if (context) return context;
  const { chromium: pw } = await import("playwright");
  chromium = pw;
  context = await pw.launchPersistentContext(PROFILE_DIR, {
    headless: !HEADED,
    viewport: { width: 1280, height: 900 },
    args: ["--disable-blink-features=AutomationControlled"],
  });
  return context;
}

function buildUrl({ tipo = "imagen", prompt = "", frames = 4, resolution = "512x512", seed = -1 }) {
  const u = new URL(GENERATOR);
  u.searchParams.set("tipo", tipo);
  u.searchParams.set("prompt", prompt);
  u.searchParams.set("frames", String(frames));
  u.searchParams.set("resolution", resolution);
  u.searchParams.set("seed", String(seed));
  u.searchParams.set("headless", "1");
  return u.href;
}

// Cola simple: el servicio encola por usuario, en paralelo solo se estorba.
function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function generarEstudio({ tipo = "imagen", prompt, frames = 4, resolution = "512x512", seed = -1 }) {
  if (!prompt || !String(prompt).trim()) throw new Error("falta prompt");
  tipo = String(tipo).toLowerCase();
  if (!["imagen", "sticker", "gif"].includes(tipo)) {
    if (tipo === "video") throw new Error("video no disponible gratis; usa gif o configura endpoint externo (ver src/estudio.js generarVideo)");
    throw new Error(`tipo desconocido: ${tipo}`);
  }
  return enqueue(async () => {
    const ctx = await browser();
    const page = await ctx.newPage();
    try {
      await page.goto(buildUrl({ tipo, prompt, frames, resolution, seed }), { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.__ESTUDIO_RESULT && window.__ESTUDIO_RESULT.pending === false, null, { timeout: TIMEOUT_MS, polling: 1000 });
      const r = await page.evaluate(() => window.__ESTUDIO_RESULT);
      if (!r?.ok || !r.dataUrl) throw new Error(r?.error || "generación falló sin dataUrl");
      const ext = tipo === "gif" ? "gif" : tipo === "sticker" ? "png" : "jpg";
      const fname = `estudio-${tipo}-${Date.now()}.${ext}`;
      const fpath = path.join(OUT_DIR, fname);
      const b64 = r.dataUrl.split(",")[1];
      fs.writeFileSync(fpath, Buffer.from(b64, "base64"));
      return { ok: true, tipo: r.tipo, seed: r.seed ?? null, frames: r.frames ?? null, file: fpath, dataUrl: r.dataUrl };
    } finally {
      await page.close().catch(() => {});
    }
  });
}

// ---------- REST ----------
function startRest() {
  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.method === "GET" && (req.url === "/" || req.url === "/health")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, mode: "estudio-bridge", generator: GENERATOR }));
      return;
    }
    if (req.method === "POST" && req.url === "/estudio") {
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 200000) req.destroy(); });
      req.on("end", async () => {
        try {
          const job = JSON.parse(body || "{}");
          const r = await generarEstudio(job);
          // OJO: dataUrl pesa ~0.5–1MB. Si tu agente no lo necesita inline, usa r.file.
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(r));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
        }
      });
      return;
    }
    res.writeHead(404); res.end("not found");
  });
  server.listen(PORT, () => console.log(`[estudio-bridge] REST en http://localhost:${PORT}/estudio (generator=${GENERATOR})`));
}

// ---------- MCP (stdio, JSON-RPC newline-delimited) ----------
const MCP_TOOLS = [
  { name: "estudio_imagen", description: "Genera imagen gratis vía generador Perchance", inputSchema: { type: "object", properties: { prompt: { type: "string" }, resolution: { type: "string", enum: ["512x512", "512x768", "768x512", "768x768"] }, seed: { type: "number" } }, required: ["prompt"] } },
  { name: "estudio_sticker", description: "Genera sticker con fondo transparente", inputSchema: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] } },
  { name: "estudio_gif", description: "Genera GIF corto (4 frames por defecto)", inputSchema: { type: "object", properties: { prompt: { type: "string" }, frames: { type: "number" } }, required: ["prompt"] } },
];

function startMcp() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
  process.stdin.on("data", async (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      const { id, method, params } = msg;
      const reply = (result) => send({ jsonrpc: "2.0", id, result });
      const fail = (code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
      try {
        if (method === "initialize") reply({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "estudio-bridge", version: "1.0.0" } });
        else if (method === "notifications/initialized") { /* noop */ }
        else if (method === "tools/list") reply({ tools: MCP_TOOLS });
        else if (method === "tools/call") {
          const { name, arguments: a = {} } = params || {};
          const map = { estudio_imagen: { tipo: "imagen", ...a }, estudio_sticker: { tipo: "sticker", ...a }, estudio_gif: { tipo: "gif", ...a } };
          if (!map[name]) return fail(-32602, `tool desconocida: ${name}`);
          const r = await generarEstudio(map[name]);
          const b64 = r.dataUrl.split(",")[1];
          const mime = r.tipo === "gif" ? "image/gif" : "image/jpeg";
          reply({ content: [{ type: "text", text: JSON.stringify({ ok: true, tipo: r.tipo, file: r.file, seed: r.seed }) }, { type: "image", data: b64, mimeType: mime }] });
        } else fail(-32601, `method no soportado: ${method}`);
      } catch (e) { fail(-32603, String(e?.message || e)); }
    }
  });
  console.error(`[estudio-bridge] MCP stdio listo (generator=${GENERATOR})`);
}

if (MODE === "mcp") startMcp();
else startRest();
