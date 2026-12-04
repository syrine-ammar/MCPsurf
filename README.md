# surf-mcp — Serveur MCP pour le suivi de sessions de surf

Serveur MCP (transport **StreamableHTTP**) branché sur l'application de suivi de sessions de surf de Surfrider Foundation Europe. Une IA (Claude, Cursor…) peut enregistrer des sessions, les rechercher, consulter les conditions d'un spot et signaler une pollution, en langage naturel.

## Tools

| Tool | Type | Description |
|---|---|---|
| `log_surf_session` | écrit | Enregistre une session (`confirm: true` requis) |
| `search_sessions` | lecture | Recherche par spot, période, pollution |
| `get_spot_conditions` | lecture | Houle, vent, météo, qualité d'eau |
| `report_pollution` | écrit | Signale une pollution (`confirm: true` requis) |

## Installation

```bash
npm install
cp .env.example .env     # puis éditez API_KEY
```

## Lancement (deux terminaux)

```bash
# Terminal 1 : API mock (port 3001, 5 spots, 10 sessions)
npm run mock

# Terminal 2 : serveur MCP (port 3000)
npm run dev
```

Test rapide :

```bash
curl -s http://localhost:3000/mcp \
  -H "x-api-key: VOTRE_CLE" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Pour utiliser votre vrai backend, changez `API_BASE_URL` dans `.env` (le mock n'est alors plus nécessaire). Il doit exposer `POST /api/sessions`, `GET /api/sessions`, `GET /api/spots/:id/conditions` et `POST /api/pollution-reports`. Le serveur envoie l'identifiant du spot sous forme de slug (`la-torche`, `hossegor`…).

## Configuration des clients

**Claude Desktop** : `claude_desktop_config.json` ne gère nativement que les serveurs stdio. Pour un serveur HTTP avec header, passez par le pont `mcp-remote` :

```json
{
  "mcpServers": {
    "surf": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "x-api-key:${SURF_API_KEY}"],
      "env": { "SURF_API_KEY": "VOTRE_CLE" }
    }
  }
}
```

**Cursor** (`~/.cursor/mcp.json`) ou **Claude Code** (accès direct HTTP) :

```json
{
  "mcpServers": {
    "surf": {
      "url": "http://localhost:3000/mcp",
      "headers": { "x-api-key": "VOTRE_CLE" }
    }
  }
}
```

Claude Code : `claude mcp add --transport http surf http://localhost:3000/mcp --header "x-api-key: VOTRE_CLE"`

## Exemples de prompts

1. « Enregistre ma session d'aujourd'hui à Hossegor de 8h à 10h, pas de pollution, un bateau de loisir. » (l'IA demandera confirmation avant d'écrire)
2. « Montre-moi les sessions à La Torche en novembre où de la pollution a été observée. »
3. « Quelles sont les conditions actuelles à Biarritz ? La qualité de l'eau est-elle bonne ? »
4. « Signale une pollution plastique à Crozon : des granulés industriels sur la plage. »

## Déploiement (Railway / Render)

1. Poussez le dépôt sur GitHub.
2. **Render** : New → Web Service. Build : `npm install && npm run build`. Start : `npm start`. Health check : `/health`.
   **Railway** : New Project → Deploy from GitHub (même build/start).
3. Variables d'environnement : `API_KEY` (clé longue et aléatoire, ex. `openssl rand -hex 32`), `API_BASE_URL` (URL de votre vrai backend, ou d'un second service déployé avec `npm run start:mock`). `PORT` est fourni par l'hébergeur.
4. URL MCP finale : `https://votre-service.onrender.com/mcp`. Utilisez-la dans les configs ci-dessus, en HTTPS.

Note : sur l'offre gratuite de Render, le service se met en veille ; la première requête peut être lente.

## Sécurité

- **Authentification** : header `x-api-key` vérifié à chaque requête `/mcp` (comparaison en temps constant), clé lue dans `process.env.API_KEY`. Réponse 401 sinon. Le serveur refuse de démarrer sans clé.
- **Validation Zod** : date au format valide et non future, `endTime > startTime`, spot non vide, 50 caractères max, jeu de caractères restreint ; textes libres limités en longueur avec rejet des caractères d'injection (`< > { } \` $ \ ; | &`, `--`, commentaires SQL).
- **Confirmation obligatoire** : `log_surf_session` et `report_pollution` refusent d'agir sans `confirm: true` (« Merci de confirmer l'action en repassant confirm: true. »).
- **Descriptions de tools** : courtes, factuelles, en français, sans instruction cachée.
- **Rate limiting** : 60 requêtes/minute par clé API (429 + `Retry-After`).
- **Autres** : mode stateless (pas de session à détourner), corps JSON limité à 100 Ko, timeout de 8 s vers l'API, `x-powered-by` désactivé, erreurs internes non détaillées au client.
- **Pour aller plus loin** : HTTPS obligatoire en production (fourni par Railway/Render), rotation de la clé, une clé par utilisateur, authentification entre le serveur MCP et le backend, rate limiting persistant (Redis) si plusieurs instances.
