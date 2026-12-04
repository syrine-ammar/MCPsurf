// Lancement local (npm run dev / npm start). Sur Vercel, c'est api/index.js qui sert l'application.
import app from "./app.js";

const PORT = Number(process.env.PORT ?? 3000);
app.listen(PORT, () => console.log(`[surf-mcp] http://localhost:${PORT}/mcp`));