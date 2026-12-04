import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

// ---------- Configuration ----------
const API_KEY = process.env.API_KEY;
if (!API_KEY) {
  console.error("API_KEY manquante : copiez .env.example vers .env et renseignez-la.");
  process.exit(1);
}
const PORT = Number(process.env.PORT ?? 3000);
const API_BASE_URL = (process.env.API_BASE_URL ?? "http://localhost:3001").replace(/\/+$/, "");
const RATE_LIMIT = 60; // requêtes / minute / clé
const CONFIRM_MSG = "Merci de confirmer l'action en repassant confirm: true.";

// ---------- Validation (Zod) ----------
const FORBIDDEN = /[<>{}`$\\;|&]|--|\/\*|\*\//; // caractères d'injection (HTML, shell, SQL, template)
const safeText = (max: number) =>
  z.string().trim().max(max, `Maximum ${max} caractères`).refine((v) => !FORBIDDEN.test(v), "Caractères interdits détectés");

const spotSchema = z.string().trim().min(1, "Le spot ne peut pas être vide").max(50, "Spot : 50 caractères maximum")
  .regex(/^[\p{L}0-9 '’\-.]+$/u, "Le spot contient des caractères non autorisés");

const todayStr = () => new Date().toISOString().slice(0, 10);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format attendu : YYYY-MM-DD")
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, "Date invalide");
const pastDateSchema = dateSchema.refine((d) => d <= todayStr(), "La date ne peut pas être dans le futur");
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format attendu : HH:MM");
const boatsSchema = z.number().int().min(0).max(1000);

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------- Appels API ----------
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    let detail = "";
    try { detail = ((await res.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    throw new Error(`API ${res.status}${detail ? ` : ${detail}` : ""}`);
  }
  return (await res.json()) as T;
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const guard = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
  try { return await fn(); } catch (e) { return fail(`Erreur : ${e instanceof Error ? e.message : "inconnue"}`); }
};

interface Session {
  id: number; spot: string; date: string; startTime: string; endTime: string;
  pollutionObserved: boolean; pollutionDescription: string | null;
  boatsFishing: number; boatsLeisure: number; boatsSailing: number; notes: string | null;
}

// ---------- Serveur MCP ----------
function buildServer(): McpServer {
  const server = new McpServer({ name: "surf-mcp", version: "1.0.0" });

  server.registerTool("log_surf_session", {
    title: "Enregistrer une session",
    description: "Enregistre une session de surf avec spot, durée et observations de pollution. Nécessite confirm: true.",
    inputSchema: {
      spot: spotSchema,
      date: pastDateSchema,
      startTime: timeSchema,
      endTime: timeSchema,
      pollutionObserved: z.boolean(),
      pollutionDescription: safeText(500).nullable().optional(),
      boatsFishing: boatsSchema,
      boatsLeisure: boatsSchema,
      boatsSailing: boatsSchema,
      notes: safeText(1000).nullable().optional(),
      confirm: z.boolean().describe("Doit valoir true pour valider l'enregistrement"),
    },
  }, (a) => guard(async () => {
    if (a.confirm !== true) return fail(CONFIRM_MSG);
    if (toMin(a.endTime) <= toMin(a.startTime)) return fail("L'heure de fin doit être postérieure à l'heure de début.");
    if (a.pollutionObserved && !a.pollutionDescription) return fail("Merci de décrire la pollution observée.");
    const created = await api<Session>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({
        spot: slug(a.spot), date: a.date, startTime: a.startTime, endTime: a.endTime,
        pollutionObserved: a.pollutionObserved, pollutionDescription: a.pollutionDescription ?? null,
        boatsFishing: a.boatsFishing, boatsLeisure: a.boatsLeisure, boatsSailing: a.boatsSailing,
        notes: a.notes ?? null,
      }),
    });
    return ok(`Session #${created.id} enregistrée : ${a.spot}, le ${a.date} de ${a.startTime} à ${a.endTime}.`);
  }));

  server.registerTool("search_sessions", {
    title: "Rechercher des sessions",
    description: "Recherche des sessions de surf par spot, période et présence de pollution.",
    inputSchema: {
      spot: spotSchema.optional(),
      dateFrom: dateSchema.optional(),
      dateTo: dateSchema.optional(),
      pollutionOnly: z.boolean().optional(),
    },
  }, (a) => guard(async () => {
    if (a.dateFrom && a.dateTo && a.dateFrom > a.dateTo) return fail("dateFrom doit être antérieure ou égale à dateTo.");
    const q = new URLSearchParams();
    if (a.spot) q.set("spot", slug(a.spot));
    if (a.dateFrom) q.set("from", a.dateFrom);
    if (a.dateTo) q.set("to", a.dateTo);
    if (a.pollutionOnly) q.set("pollutionOnly", "true");
    let list = await api<Session[]>(`/api/sessions?${q.toString()}`);
    if (a.pollutionOnly) list = list.filter((s) => s.pollutionObserved);
    if (list.length === 0) return ok("Aucune session trouvée pour ces critères.");
    const lines = list.slice(0, 50).map((s) =>
      `#${s.id} | ${s.spot} | ${s.date} ${s.startTime}-${s.endTime} | pollution : ${s.pollutionObserved ? `oui (${s.pollutionDescription ?? "sans détail"})` : "non"} | bateaux pêche/loisir/voile : ${s.boatsFishing}/${s.boatsLeisure}/${s.boatsSailing}${s.notes ? ` | ${s.notes}` : ""}`);
    return ok(`${list.length} session(s) trouvée(s)${list.length > 50 ? " (50 premières affichées)" : ""} :\n${lines.join("\n")}`);
  }));

  server.registerTool("get_spot_conditions", {
    title: "Conditions d'un spot",
    description: "Récupère les conditions actuelles d'un spot : houle, vent, météo et qualité d'eau estimée.",
    inputSchema: { spot: spotSchema },
  }, ({ spot }) => guard(async () => {
    const c = await api<Record<string, any>>(`/api/spots/${encodeURIComponent(slug(spot))}/conditions`);
    return ok([
      `Conditions à ${c.spot ?? spot} :`,
      `- Houle : ${c.swellHeightM} m, période ${c.swellPeriodS} s`,
      `- Vent : ${c.windSpeedKmh} km/h, ${c.windDirection}`,
      `- Météo : ${c.weather}`,
      `- Eau : ${c.waterTemperatureC} °C, qualité ${c.waterQuality?.status} (${c.waterQuality?.note})`,
    ].join("\n"));
  }));

  server.registerTool("report_pollution", {
    title: "Signaler une pollution",
    description: "Signale une pollution observée sur un spot. Nécessite confirm: true.",
    inputSchema: {
      spot: spotSchema,
      type: z.enum(["plastique", "chimique", "bactériologique", "autre"]),
      description: safeText(1000).pipe(z.string().min(5, "Description trop courte")),
      confirm: z.boolean().describe("Doit valoir true pour valider le signalement"),
    },
  }, (a) => guard(async () => {
    if (a.confirm !== true) return fail(CONFIRM_MSG);
    const r = await api<{ id: number }>("/api/pollution-reports", {
      method: "POST",
      body: JSON.stringify({ spot: slug(a.spot), type: a.type, description: a.description }),
    });
    return ok(`Signalement #${r.id} enregistré : pollution ${a.type} à ${a.spot}.`);
  }));

  return server;
}

// ---------- Express : auth, rate limit, /mcp ----------
const sha = (s: string) => createHash("sha256").update(s).digest();
const expected = sha(API_KEY);

function auth(req: Request, res: Response, next: NextFunction) {
  const key = req.header("x-api-key");
  if (!key || !timingSafeEqual(sha(key), expected)) {
    res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Non autorisé : x-api-key absente ou invalide." }, id: null });
    return;
  }
  next();
}

const hits = new Map<string, { count: number; reset: number }>();
function rateLimit(req: Request, res: Response, next: NextFunction) {
  const k = req.header("x-api-key")!;
  const now = Date.now();
  let h = hits.get(k);
  if (!h || now > h.reset) { h = { count: 0, reset: now + 60_000 }; hits.set(k, h); }
  if (++h.count > RATE_LIMIT) {
    res.setHeader("Retry-After", Math.ceil((h.reset - now) / 1000));
    res.status(429).json({ jsonrpc: "2.0", error: { code: -32002, message: "Trop de requêtes (60/min)." }, id: null });
    return;
  }
  next();
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (n > v.reset) hits.delete(k); }, 60_000).unref();

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => res.json({ status: "ok" })); // sans auth, pour l'hébergeur

app.post("/mcp", auth, rateLimit, async (req, res) => {
  try {
    // Mode stateless : un serveur + un transport par requête
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("Erreur MCP :", e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erreur interne" }, id: null });
  }
});

const notAllowed = (_req: Request, res: Response) =>
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Méthode non autorisée (mode stateless : POST uniquement)." }, id: null });
app.get("/mcp", auth, notAllowed);
app.delete("/mcp", auth, notAllowed);

app.listen(PORT, () => console.log(`[surf-mcp] http://localhost:${PORT}/mcp  →  API : ${API_BASE_URL}`));
