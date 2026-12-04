import "dotenv/config";
import express from "express";

const app = express();
app.use(express.json({ limit: "50kb" }));

interface Spot { id: string; name: string; region: string }
interface Session {
  id: number; spot: string; date: string; startTime: string; endTime: string;
  pollutionObserved: boolean; pollutionDescription: string | null;
  boatsFishing: number; boatsLeisure: number; boatsSailing: number; notes: string | null;
}

const spots: Spot[] = [
  { id: "hossegor", name: "Hossegor", region: "Landes" },
  { id: "biarritz", name: "Biarritz", region: "Pays basque" },
  { id: "la-torche", name: "La Torche", region: "Bretagne" },
  { id: "lacanau", name: "Lacanau", region: "Gironde" },
  { id: "crozon", name: "Crozon", region: "Bretagne" },
];

const conditions: Record<string, object> = {
  hossegor: { swellHeightM: 1.8, swellPeriodS: 11, windSpeedKmh: 12, windDirection: "Est (offshore)", weather: "Ensoleillé, 14°C", waterTemperatureC: 14, waterQuality: { status: "bonne", note: "Aucune alerte" } },
  biarritz: { swellHeightM: 1.2, swellPeriodS: 9, windSpeedKmh: 18, windDirection: "Nord-Ouest", weather: "Nuageux, 13°C", waterTemperatureC: 15, waterQuality: { status: "moyenne", note: "Ruissellement après pluie" } },
  "la-torche": { swellHeightM: 2.4, swellPeriodS: 13, windSpeedKmh: 25, windDirection: "Ouest (onshore)", weather: "Averses, 10°C", waterTemperatureC: 12, waterQuality: { status: "bonne", note: "Aucune alerte" } },
  lacanau: { swellHeightM: 1.5, swellPeriodS: 10, windSpeedKmh: 8, windDirection: "Sud-Est", weather: "Dégagé, 12°C", waterTemperatureC: 13, waterQuality: { status: "bonne", note: "Aucune alerte" } },
  crozon: { swellHeightM: 2.0, swellPeriodS: 12, windSpeedKmh: 20, windDirection: "Nord", weather: "Couvert, 9°C", waterTemperatureC: 12, waterQuality: { status: "à surveiller", note: "Déchets plastiques signalés" } },
};

let nextId = 1;
const mk = (spot: string, date: string, s: string, e: string, pol: boolean, desc: string | null, bf: number, bl: number, bs: number, notes: string | null): Session =>
  ({ id: nextId++, spot, date, startTime: s, endTime: e, pollutionObserved: pol, pollutionDescription: desc, boatsFishing: bf, boatsLeisure: bl, boatsSailing: bs, notes });

const sessions: Session[] = [
  mk("hossegor", "2026-11-02", "08:00", "10:00", false, null, 0, 1, 0, "Belle session, vagues propres"),
  mk("hossegor", "2026-11-09", "16:30", "18:00", true, "Mégots et bouteilles sur la plage", 0, 0, 0, null),
  mk("biarritz", "2026-11-12", "07:30", "09:30", false, null, 1, 2, 1, "Beaucoup de monde à l'eau"),
  mk("biarritz", "2026-11-15", "17:00", "18:30", true, "Eau trouble après la pluie", 0, 1, 0, "Éviter 48h après orage"),
  mk("la-torche", "2026-11-18", "09:00", "11:30", false, null, 0, 0, 2, null),
  mk("la-torche", "2026-11-21", "14:00", "16:00", true, "Filets de pêche et cordages échoués", 2, 0, 0, "Signalé aux bénévoles"),
  mk("lacanau", "2026-11-24", "10:00", "12:00", false, null, 0, 0, 0, "Houle régulière"),
  mk("lacanau", "2026-11-27", "08:30", "10:00", true, "Film huileux en surface", 0, 1, 0, null),
  mk("crozon", "2026-11-29", "11:00", "13:00", true, "Plastiques industriels (granulés)", 1, 0, 1, "Granulés par centaines"),
  mk("crozon", "2026-12-01", "09:00", "10:30", false, null, 3, 0, 0, "Chalutiers au large"),
];

const pollutionReports: object[] = [];

app.get("/api/sessions", (req, res) => {
  const { spot, from, to, pollutionOnly } = req.query as Record<string, string | undefined>;
  let out = sessions;
  if (spot) out = out.filter((s) => s.spot === spot);
  if (from) out = out.filter((s) => s.date >= from);
  if (to) out = out.filter((s) => s.date <= to);
  if (pollutionOnly === "true") out = out.filter((s) => s.pollutionObserved);
  res.json(out);
});

app.post("/api/sessions", (req, res) => {
  const b = req.body ?? {};
  if (!spots.some((s) => s.id === b.spot)) return res.status(400).json({ error: "Spot inconnu" });
  if (typeof b.date !== "string" || typeof b.startTime !== "string" || typeof b.endTime !== "string")
    return res.status(400).json({ error: "Champs date/startTime/endTime requis" });
  const s: Session = {
    id: nextId++, spot: b.spot, date: b.date, startTime: b.startTime, endTime: b.endTime,
    pollutionObserved: !!b.pollutionObserved, pollutionDescription: b.pollutionDescription ?? null,
    boatsFishing: Number(b.boatsFishing) || 0, boatsLeisure: Number(b.boatsLeisure) || 0,
    boatsSailing: Number(b.boatsSailing) || 0, notes: b.notes ?? null,
  };
  sessions.push(s);
  res.status(201).json(s);
});

app.get("/api/spots", (_req, res) => res.json(spots));

app.get("/api/spots/:id/conditions", (req, res) => {
  const spot = spots.find((s) => s.id === req.params.id);
  if (!spot) return res.status(404).json({ error: "Spot inconnu" });
  res.json({ spot: spot.name, region: spot.region, updatedAt: new Date().toISOString(), ...conditions[spot.id] });
});

// Endpoint additionnel pour le tool report_pollution
app.post("/api/pollution-reports", (req, res) => {
  const b = req.body ?? {};
  if (!spots.some((s) => s.id === b.spot)) return res.status(400).json({ error: "Spot inconnu" });
  const r = { id: pollutionReports.length + 1, createdAt: new Date().toISOString(), ...b };
  pollutionReports.push(r);
  res.status(201).json(r);
});

const port = Number(process.env.MOCK_PORT ?? 3001);
app.listen(port, () => console.log(`[mock-api] http://localhost:${port} (${spots.length} spots, ${sessions.length} sessions)`));
