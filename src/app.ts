import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

// ---------- Configuration ----------
const API_KEY = process.env.API_KEY ?? "";
const SUPABASE_URL = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? "";
const CONFIG_OK = Boolean(API_KEY && SUPABASE_URL && SUPABASE_KEY);
if (!CONFIG_OK) console.error("Variables manquantes : API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY (voir .env.example).");
const MCP_USER_ID = process.env.MCP_USER_ID ?? "00000000-0000-4000-8000-0000000000aa";
const DEVICE_ID = "mcp-server";
const RATE_LIMIT = 60;
const CONFIRM_MSG = "Merci de confirmer l'action en repassant confirm: true.";

// Mêmes valeurs que src/db/types.ts de SurfTrack
const POLLUTION_TYPES = ["dechets", "mousse", "couleur_eau", "odeur", "film_huileux", "animaux_morts"] as const;
const PRODUCTS = ["creme_solaire", "parfum_deodorant", "creme_hydratante", "maquillage", "essence", "cigarette", "engrais_pesticides", "peintures", "autre"] as const;

// ---------- Validation (Zod) ----------
const FORBIDDEN = /[<>{}`$\\;|&]|--|\/\*|\*\//;
const safeText = (max: number) =>
  z.string().trim().max(max, `Maximum ${max} caractères`).refine((v) => !FORBIDDEN.test(v), "Caractères interdits détectés");
const spotSchema = z.string().trim().min(1, "Le spot ne peut pas être vide").max(50, "Spot : 50 caractères maximum")
  .regex(/^[\p{L}0-9 '’\-.–]+$/u, "Le spot contient des caractères non autorisés");

const parisToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date()); // YYYY-MM-DD
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format attendu : YYYY-MM-DD")
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, "Date invalide");
const pastDateSchema = dateSchema.refine((d) => d <= parisToday(), "La date ne peut pas être dans le futur");
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format attendu : HH:MM");
const countSchema = z.number().int().min(0).max(500);
const severitySchema = z.number().int().min(1).max(3);

/** Convertit une date + heure locales (Europe/Paris) en ISO UTC. */
function parisToIso(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wanted = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wanted;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  for (let i = 0; i < 2; i++) {
    const p = fmt.formatToParts(new Date(guess));
    const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
    guess += wanted - Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  }
  return new Date(guess).toISOString();
}
const parisDisplay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

// ---------- Accès Supabase (API REST PostgREST) ----------
async function sb<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = "";
    try { detail = (JSON.parse(text) as { message?: string }).message ?? ""; } catch { /* ignore */ }
    throw new Error(`Supabase ${res.status}${detail ? ` : ${detail}` : ""}`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

interface SpotRow { id: string; name: string; city: string | null; lat: number; lng: number }
let spotCache: { at: number; rows: SpotRow[] } | null = null;
async function getSpots(): Promise<SpotRow[]> {
  if (spotCache && Date.now() - spotCache.at < 5 * 60_000) return spotCache.rows;
  const rows = await sb<SpotRow[]>("/rest/v1/spots?select=id,name,city,lat,lng&order=name");
  spotCache = { at: Date.now(), rows };
  return rows;
}
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
async function findSpots(query: string): Promise<SpotRow[]> {
  const n = norm(query);
  const spots = await getSpots();
  const exact = spots.filter((s) => norm(s.name) === n);
  if (exact.length) return exact;
  return spots.filter((s) => norm(s.name).includes(n) || norm(s.city ?? "").includes(n) || n.includes(norm(s.name)));
}
const spotLabel = (s: SpotRow) => `${s.name}${s.city ? ` (${s.city})` : ""}`;

async function resolveOneSpot(query: string): Promise<{ spot?: SpotRow; error?: string }> {
  const found = await findSpots(query);
  if (found.length === 0) {
    const all = (await getSpots()).map((s) => s.name).join(", ");
    return { error: `Spot « ${query} » introuvable. Spots disponibles : ${all}.` };
  }
  if (found.length > 1) return { error: `Plusieurs spots correspondent à « ${query} » : ${found.map(spotLabel).join(" ; ")}. Merci de préciser.` };
  return { spot: found[0] };
}

let mcpUserReady = false;
async function ensureMcpUser() {
  if (mcpUserReady) return;
  await sb("/rest/v1/users?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id: MCP_USER_ID, nickname: "Assistant MCP", activity: "surf", consent_share: true, usual_duration_min: 90 }),
  });
  mcpUserReady = true;
}

interface PollutionObs { type: string; severity: number }
interface SessionRow {
  id: string; spot_id: string; start_at: string; end_at: string; duration_min: number;
  crowd_swimmers: number; crowd_watersports: number; crowd_boats_fishing: number; crowd_boats_leisure: number; crowd_boats_sailing: number;
  products: string[]; pollution: PollutionObs[]; flags: string[];
}
const SESSION_COLS = "id,spot_id,start_at,end_at,duration_min,crowd_swimmers,crowd_watersports,crowd_boats_fishing,crowd_boats_leisure,crowd_boats_sailing,products,pollution,flags";

/** Sessions des surfeurs ayant accepté le partage (consent_share = true). */
async function fetchSessions(filters: URLSearchParams, limit: number): Promise<SessionRow[]> {
  const q = new URLSearchParams(filters);
  q.set("select", `${SESSION_COLS},users!inner(consent_share)`);
  q.set("users.consent_share", "eq.true");
  q.set("order", "start_at.desc");
  q.set("limit", String(limit));
  const rows = await sb<(SessionRow & { users?: unknown })[]>(`/rest/v1/sessions?${q.toString()}`);
  return rows.map(({ users: _u, ...s }) => s);
}

// ---------- Outils : formatage ----------
type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const guard = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
  try { return await fn(); } catch (e) { return fail(`Erreur : ${e instanceof Error ? e.message : "inconnue"}`); }
};

const WMO = (c: number) => c === 0 ? "dégagé" : c <= 3 ? "nuageux" : c <= 48 ? "brouillard" : c <= 67 ? "pluie" : c <= 77 ? "neige" : c <= 82 ? "averses" : "orage";
const compass = (deg: number) => ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round(deg / 45) % 8];

// ---------- Serveur MCP ----------
function buildServer(): McpServer {
  const server = new McpServer({ name: "surf-mcp", version: "1.1.0" });

  server.registerTool("log_surf_session", {
    title: "Enregistrer une session",
    description: "Enregistre une session de surf avec spot, durée, fréquentation et pollution observée. Nécessite confirm: true.",
    inputSchema: {
      spot: spotSchema,
      date: pastDateSchema,
      startTime: timeSchema.describe("Heure locale (France) HH:MM"),
      endTime: timeSchema,
      pollutionObserved: z.boolean(),
      pollution: z.array(z.object({ type: z.enum(POLLUTION_TYPES), severity: severitySchema })).max(6).optional()
        .describe("Obligatoire si pollutionObserved = true ; gravité de 1 à 3"),
      boatsFishing: countSchema.default(0),
      boatsLeisure: countSchema.default(0),
      boatsSailing: countSchema.default(0),
      swimmers: countSchema.default(0),
      watersports: countSchema.default(0),
      products: z.array(z.enum(PRODUCTS)).max(9).optional(),
      confirm: z.boolean().describe("Doit valoir true pour valider l'enregistrement"),
    },
  }, (a) => guard(async () => {
    if (a.confirm !== true) return fail(CONFIRM_MSG);
    if (a.startTime >= a.endTime) return fail("L'heure de fin doit être postérieure à l'heure de début.");
    if (a.pollutionObserved && !(a.pollution && a.pollution.length)) return fail("Merci de préciser la pollution observée (type et gravité 1 à 3).");
    const startIso = parisToIso(a.date, a.startTime);
    const endIso = parisToIso(a.date, a.endTime);
    if (new Date(startIso) > new Date()) return fail("Le début de la session ne peut pas être dans le futur.");
    const { spot, error } = await resolveOneSpot(a.spot);
    if (!spot) return fail(error!);
    await ensureMcpUser();
    const id = randomUUID();
    await sb("/rest/v1/sessions", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id, user_id: MCP_USER_ID, spot_id: spot.id, start_at: startIso, end_at: endIso,
        duration_min: Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000), mode: "manual",
        crowd_swimmers: a.swimmers, crowd_watersports: a.watersports,
        crowd_boats_fishing: a.boatsFishing, crowd_boats_leisure: a.boatsLeisure, crowd_boats_sailing: a.boatsSailing,
        products: a.products ?? [], pollution: a.pollutionObserved ? a.pollution : [], flags: [],
        device_id: DEVICE_ID, synced_at: new Date().toISOString(),
      }),
    });
    return ok(`Session enregistrée à ${spotLabel(spot)} le ${a.date} de ${a.startTime} à ${a.endTime} (identifiant ${id.slice(0, 8)}).`);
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
    const f = new URLSearchParams();
    let spots = await getSpots();
    if (a.spot) {
      const found = await findSpots(a.spot);
      if (!found.length) return ok(`Aucun spot ne correspond à « ${a.spot} ».`);
      f.set("spot_id", `in.(${found.map((s) => s.id).join(",")})`);
    }
    if (a.dateFrom) f.append("start_at", `gte.${parisToIso(a.dateFrom, "00:00")}`);
    if (a.dateTo) f.append("start_at", `lte.${parisToIso(a.dateTo, "23:59")}`);
    let rows = await fetchSessions(f, a.pollutionOnly ? 500 : 100);
    if (a.pollutionOnly) rows = rows.filter((s) => Array.isArray(s.pollution) && s.pollution.length > 0);
    if (!rows.length) return ok("Aucune session trouvée pour ces critères.");
    const byId = new Map(spots.map((s) => [s.id, s]));
    const lines = rows.slice(0, 50).map((s) => {
      const sp = byId.get(s.spot_id);
      const pol = s.pollution?.length ? s.pollution.map((p) => `${p.type} (gravité ${p.severity})`).join(", ") : "aucune";
      return `${parisDisplay(s.start_at)} | ${sp ? spotLabel(sp) : s.spot_id} | ${s.duration_min} min | pollution : ${pol} | bateaux pêche/loisir/voile : ${s.crowd_boats_fishing}/${s.crowd_boats_leisure}/${s.crowd_boats_sailing}`;
    });
    return ok(`${rows.length} session(s) trouvée(s)${rows.length > 50 ? " (50 plus récentes affichées)" : ""} :\n${lines.join("\n")}`);
  }));

  server.registerTool("get_spot_conditions", {
    title: "Conditions d'un spot",
    description: "Récupère les conditions actuelles d'un spot : houle, vent, météo et qualité d'eau estimée.",
    inputSchema: { spot: spotSchema },
  }, ({ spot: query }) => guard(async () => {
    const found = await findSpots(query);
    if (!found.length) return fail(`Spot « ${query} » introuvable.`);
    const sp = found[0];
    const ll = `latitude=${sp.lat}&longitude=${sp.lng}`;
    const [marine, weather] = await Promise.all([
      fetch(`https://marine-api.open-meteo.com/v1/marine?${ll}&current=wave_height,wave_period,wave_direction,sea_surface_temperature&timezone=Europe%2FParis`, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<any>,
      fetch(`https://api.open-meteo.com/v1/forecast?${ll}&current=temperature_2m,wind_speed_10m,wind_direction_10m,weather_code&timezone=Europe%2FParis`, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<any>,
    ]);
    // Qualité d'eau estimée : observations des 7 derniers jours (sessions + signalements)
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const ids = found.map((s) => s.id).join(",");
    const f = new URLSearchParams({ spot_id: `in.(${ids})` });
    f.append("start_at", `gte.${since}`);
    const recent = (await fetchSessions(f, 200)).flatMap((s) => s.pollution ?? []);
    let reports: PollutionObs[] = [];
    try {
      reports = await sb<PollutionObs[]>(`/rest/v1/pollution_reports?select=type,severity&spot_id=in.(${ids})&created_at=gte.${since}`);
    } catch { /* table facultative (supabase/mcp_extra.sql) */ }
    const obs = [...recent, ...reports];
    const maxSev = obs.reduce((m, o) => Math.max(m, o.severity), 0);
    const quality = obs.length === 0 ? "bonne (aucune pollution signalée ces 7 derniers jours)"
      : maxSev >= 3 || obs.length >= 3 ? `dégradée (${obs.length} observation(s), gravité max ${maxSev}/3)`
      : `à surveiller (${obs.length} observation(s), gravité max ${maxSev}/3)`;
    const m = marine?.current, w = weather?.current;
    return ok([
      `Conditions à ${spotLabel(sp)}${found.length > 1 ? ` (${found.length} spots proches, données du premier)` : ""} :`,
      m ? `- Houle : ${m.wave_height} m, période ${m.wave_period} s, direction ${compass(m.wave_direction)}` : "- Houle : indisponible",
      w ? `- Vent : ${w.wind_speed_10m} km/h, direction ${compass(w.wind_direction_10m)}` : "- Vent : indisponible",
      w ? `- Météo : ${WMO(w.weather_code)}, ${w.temperature_2m} °C` : "- Météo : indisponible",
      m?.sea_surface_temperature != null ? `- Température de l'eau : ${m.sea_surface_temperature} °C` : "- Température de l'eau : indisponible",
      `- Qualité d'eau estimée (observations des surfeurs, indicatif) : ${quality}`,
      "Sources : Open-Meteo (houle, vent, météo) et données SurfTrack.",
    ].join("\n"));
  }));

  server.registerTool("report_pollution", {
    title: "Signaler une pollution",
    description: "Signale une pollution observée sur un spot. Nécessite confirm: true.",
    inputSchema: {
      spot: spotSchema,
      type: z.enum(POLLUTION_TYPES),
      severity: severitySchema.default(2),
      description: safeText(1000).pipe(z.string().min(5, "Description trop courte")),
      confirm: z.boolean().describe("Doit valoir true pour valider le signalement"),
    },
  }, (a) => guard(async () => {
    if (a.confirm !== true) return fail(CONFIRM_MSG);
    const { spot, error } = await resolveOneSpot(a.spot);
    if (!spot) return fail(error!);
    await sb("/rest/v1/pollution_reports", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ id: randomUUID(), spot_id: spot.id, type: a.type, severity: a.severity, description: a.description, device_id: DEVICE_ID }),
    });
    return ok(`Signalement enregistré : ${a.type} (gravité ${a.severity}/3) à ${spotLabel(spot)}.`);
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
app.get("/health", (_req, res) => res.json({ status: "ok" }));

const needConfig = (_req: Request, res: Response, next: NextFunction) => {
  if (CONFIG_OK) return next();
  res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Configuration serveur incomplète (variables d'environnement)." }, id: null });
};

app.post("/mcp", needConfig, auth, rateLimit, async (req, res) => {
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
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
app.get("/mcp", needConfig, auth, notAllowed);
app.delete("/mcp", needConfig, auth, notAllowed);

// Exporté pour Vercel (api/index.js) et pour le lancement local (src/server.ts)
export default app;