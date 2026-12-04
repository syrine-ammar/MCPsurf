# surf-mcp (Serveur MCP pour le suivi de sessions de surf)

Serveur MCP (transport **StreamableHTTP**) branché sur l'application de suivi de sessions de surf de Surfrider Foundation Europe. Une IA (Antigravity, Claude, Cursor…) peut enregistrer des sessions, les rechercher, consulter les conditions d'un spot et signaler une pollution, en langage naturel.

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

Pour utiliser votre vrai backend, changez `API_BASE_URL` dans `.env` (le mock n'est alors plus nécessaire). Il doit exposer `POST /api/sessions`, `GET /api/sessions`, `GET /api/spots/:id/conditions` et `POST /api/pollution-reports`. Le serveur envoie l'identifiant du spot sous forme de slug (`la-torche`, `hossegor`…).

## Exemples de prompts

- « Enregistre ma session d'aujourd'hui à Hossegor de 8h à 10h, pas de pollution, un bateau de loisir. » (l'IA demandera confirmation avant d'écrire)
- « Montre-moi les sessions à La Torche en novembre où de la pollution a été observée. »
- « Quelles sont les conditions actuelles à Biarritz ? La qualité de l'eau est-elle bonne ? »
- « Signale une pollution plastique à Crozon : des granulés industriels sur la plage. »

## 🧪 Tests & Validation

Les tests suivants ont été exécutés avec succès pour valider la sécurité et le bon fonctionnement des outils.

**Prérequis** : les deux terminaux tournent (`npm run mock` et `npm run dev`). Ouvrez ensuite un **3ᵉ terminal** dans le dossier du projet. Deux options :

- **PowerShell (Windows)** : section A ci-dessous (testée, captures à l'appui).
- **Git Bash / WSL** : section B (commandes `curl`).

---

## A. Tests avec PowerShell (Windows)

### Étape 1 : coller le helper une seule fois dans le terminal 3

Il envoie une requête MCP et affiche la réponse JSON. La clé doit être identique à `API_KEY` dans votre `.env`.

```powershell
$KEY = "surf-demo-2026"

function Mcp($method, $params = @{}, $id = 1) {
  $body = @{ jsonrpc = "2.0"; id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 10
  $r = Invoke-WebRequest -Uri "http://localhost:3000/mcp" -Method POST -UseBasicParsing `
    -Headers @{ "x-api-key" = $KEY; "Accept" = "application/json, text/event-stream" } `
    -ContentType "application/json" -Body $body
  $text = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
  if ($text -match "(?m)^data: (.+)$") { $text = $Matches[1] }
  $text | ConvertFrom-Json | ConvertTo-Json -Depth 10
}
```

Les backticks en fin de ligne sont la continuation de ligne de PowerShell : collez le bloc entier d'un coup.

### 1. Tests de sécurité

**Test 1.1 : sans clé API (doit échouer en 401)**

```powershell
try {
  Invoke-WebRequest -Uri "http://localhost:3000/mcp" -Method POST -UseBasicParsing `
    -ContentType "application/json" -Body "{}" | Out-Null
} catch { "Code HTTP : " + $_.Exception.Response.StatusCode.value__ }
```

Attendu : `Code HTTP : 401`

**Test 1.2 : bonne clé, liste des outils**

```powershell
Mcp "tools/list"
```

Attendu : JSON avec `result.tools` contenant les 4 outils (`log_surf_session`, `search_sessions`, `get_spot_conditions`, `report_pollution`).

**Test 1.3 : rate limiting (blocage après 60 requêtes/minute)**

```powershell
1..65 | ForEach-Object { try { Mcp "tools/list" | Out-Null } catch { "Requête $_ : " + $_.Exception.Response.StatusCode.value__; break } }
```

Attendu : une ligne se terminant par `: 429`, avec le message `Trop de requêtes (60/min).` (code JSON-RPC `-32002`).

> Attendez 1 minute avant de relancer les autres tests, le temps que la limite se réinitialise.

### 2. Tests des outils

**Test 2.1 : lecture, conditions d'un spot**

```powershell
Mcp "tools/call" @{ name = "get_spot_conditions"; arguments = @{ spot = "Hossegor" } }
```

Attendu : « Conditions à Hossegor : Houle : 1.8 m, période 11 s, Vent : 12 km/h, Est (offshore), Météo : Ensoleillé, 14°C, Eau : 14 °C, qualité bonne (Aucune alerte) ».

**Test 2.2 : lecture, recherche de sessions avec pollution**

```powershell
Mcp "tools/call" @{ name = "search_sessions"; arguments = @{ pollutionOnly = $true } }
```

Attendu : « 5 session(s) trouvée(s) » (#2 Hossegor, #4 Biarritz, #6 La Torche, #8 Lacanau, #9 Crozon).

**Test 2.3 : écriture, refus sans confirmation**

```powershell
Mcp "tools/call" @{ name = "log_surf_session"; arguments = @{
  spot = "Hossegor"; date = "2026-12-01"; startTime = "08:00"; endTime = "10:00"
  pollutionObserved = $false; boatsFishing = 0; boatsLeisure = 1; boatsSailing = 0
  confirm = $false } }
```

Attendu : `isError: true` avec « Merci de confirmer l'action en repassant confirm: true. »

**Test 2.4 : écriture, succès avec confirmation**

```powershell
Mcp "tools/call" @{ name = "log_surf_session"; arguments = @{
  spot = "Hossegor"; date = "2026-12-01"; startTime = "08:00"; endTime = "10:00"
  pollutionObserved = $false; boatsFishing = 0; boatsLeisure = 1; boatsSailing = 0
  confirm = $true } }
```

Attendu : « Session #11 enregistrée : Hossegor, le 2026-12-01 de 08:00 à 10:00. » Vérifiable sur http://localhost:3001/api/sessions.

**Test 2.5 : validation, date future (doit échouer)**

```powershell
# Date in the future
Mcp "tools/call" @{ name = "log_surf_session"; arguments = @{
  spot = "Hossegor"; date = "2027-01-01"; startTime = "08:00"; endTime = "10:00"
  pollutionObserved = $false; boatsFishing = 0; boatsLeisure = 0; boatsSailing = 0; confirm = $true } }
```

Attendu : erreur `-32602` (Invalid arguments) avec « La date ne peut pas être dans le futur ».

**Test 2.6 : validation, heure de fin avant l'heure de début (doit échouer)**

```powershell
Mcp "tools/call" @{ name = "log_surf_session"; arguments = @{
  spot = "Hossegor"; date = "2026-12-01"; startTime = "10:00"; endTime = "08:00"
  pollutionObserved = $false; boatsFishing = 0; boatsLeisure = 0; boatsSailing = 0; confirm = $true } }
```

Attendu : `isError: true` avec « L'heure de fin doit être postérieure à l'heure de début. »

**Test 2.7 : validation, injection SQL (doit échouer)**

```powershell
Mcp "tools/call" @{ name = "get_spot_conditions"; arguments = @{ spot = "x'; DROP TABLE sessions;--" } }
```

Attendu : erreur `-32602` avec « Le spot contient des caractères non autorisés ».

**Test 2.8 : écriture, signalement de pollution**

```powershell
Mcp "tools/call" @{ name = "report_pollution"; arguments = @{
  spot = "Crozon"; type = "plastique"; description = "Granulés industriels sur la plage"; confirm = $true } }
```

Attendu : « Signalement #1 enregistré : pollution plastique à Crozon. »

> Note : PowerShell affiche `l\u0027action` à la place de `l'action`. C'est uniquement l'échappement JSON de `ConvertTo-Json`, le serveur renvoie bien l'apostrophe.

---

## B. Tests avec Git Bash / WSL (curl)

Chargez d'abord votre clé API dans le terminal :

```bash
API_KEY=$(grep '^API_KEY=' .env | cut -d= -f2)
```

### 1. Tests de sécurité (authentification & rate limiting)

**Test 1.1 : sans clé API (doit échouer en 401)**

```bash
curl -i -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Attendu : `401 Unauthorized` avec le message « x-api-key absente ou invalide ».

**Test 1.2 : mauvaise clé (doit échouer en 401)**

```bash
curl -i -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: wrong-key" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Attendu : `401 Unauthorized`.

**Test 1.3 : bonne clé (doit réussir en 200)**

```bash
curl -i -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Attendu : `200 OK` + liste des 4 outils.

**Test 1.4 : rate limiting (doit bloquer après 60 requêtes)**

```bash
for i in $(seq 1 65); do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/mcp \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -H "x-api-key: $API_KEY" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
done | sort | uniq -c
```

Attendu : principalement des `200`, puis des `429` à partir de la 61ᵉ requête.

### 2. Tests des outils (fonctionnel)

**Test 2.1 : lecture, conditions d'un spot**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_spot_conditions","arguments":{"spot":"Hossegor"}}}'
```

**Test 2.2 : lecture, recherche de sessions (filtre pollution)**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_sessions","arguments":{"pollutionOnly":true}}}'
```

**Test 2.3 : écriture, refus sans confirmation**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"log_surf_session","arguments":{"spot":"Hossegor","date":"2026-12-01","startTime":"08:00","endTime":"10:00","pollutionObserved":false,"boatsFishing":0,"boatsLeisure":1,"boatsSailing":0,"confirm":false}}}'
```

**Test 2.4 : écriture, succès avec confirmation**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"log_surf_session","arguments":{"spot":"Hossegor","date":"2026-12-01","startTime":"08:00","endTime":"10:00","pollutionObserved":false,"boatsFishing":0,"boatsLeisure":1,"boatsSailing":0,"confirm":true}}}'
```

**Test 2.5 : validation, date future (doit échouer)**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"log_surf_session","arguments":{"spot":"Hossegor","date":"2027-01-01","startTime":"08:00","endTime":"10:00","pollutionObserved":false,"boatsFishing":0,"boatsLeisure":0,"boatsSailing":0,"confirm":true}}}'
```

**Test 2.6 : validation, injection SQL (doit échouer)**

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "x-api-key: $API_KEY" \
  -d '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_spot_conditions","arguments":{"spot":"x'\''; DROP TABLE sessions;--"}}}'
```

## 🤖 Intégration client IA : Antigravity

L'IDE Antigravity supporte nativement le protocole MCP via HTTP. Pour le connecter :

1. Lancez les serveurs dans deux terminaux :

   ```bash
   npm run mock   # Terminal 1
   npm run dev    # Terminal 2
   ```

2. Dans Antigravity, ouvrez le panneau **Agent** (à droite) → cliquez sur `...` → **MCP Servers** → **Manage MCP Servers**.
3. Cliquez sur **View raw config** pour ouvrir `mcp_config.json`.
4. Ajoutez la configuration suivante :

   ```json
   {
     "mcpServers": {
       "surf": {
         "serverUrl": "http://localhost:3000/mcp",
         "headers": {
           "x-api-key": "votre-cle-api-ici"
         }
       }
     }
   }
   ```

5. Sauvegardez, redémarrez Antigravity.
6. Dans le panneau Agent, les 4 outils (`get_spot_conditions`, `log_surf_session`, `search_sessions`, `report_pollution`) apparaissent.

**Test d'intégration** : dans le chat Antigravity, tapez :

> « Quelles sont les conditions actuelles à Biarritz ? »

L'agent appellera automatiquement l'outil `get_spot_conditions` et affichera la réponse.

## Configuration des autres clients

### Claude Desktop

`claude_desktop_config.json` ne gère nativement que les serveurs stdio. Pour un serveur HTTP avec header, passez par le pont `mcp-remote` :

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

### Cursor (`~/.cursor/mcp.json`)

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

### Claude Code

```bash
claude mcp add --transport http surf http://localhost:3000/mcp --header "x-api-key: VOTRE_CLE"
```

## Déploiement (Railway / Render)

1. Poussez le dépôt sur GitHub.
2. **Render** : New → Web Service. Build : `npm install && npm run build`. Start : `npm start`. Health check : `/health`.
   **Railway** : New Project → Deploy from GitHub (mêmes commandes build/start).
3. Variables d'environnement :
   - `API_KEY` : clé longue et aléatoire (ex. `openssl rand -hex 32`)
   - `API_BASE_URL` : URL de votre vrai backend, ou d'un second service déployé avec `npm run start:mock`
   - `PORT` est fourni par l'hébergeur.
4. URL MCP finale : `https://votre-service.onrender.com/mcp`. Utilisez-la dans les configs ci-dessus, en HTTPS.

> Note : sur l'offre gratuite de Render, le service se met en veille ; la première requête peut être lente.

## Sécurité

- **Authentification** : header `x-api-key` vérifié à chaque requête `/mcp` (comparaison en temps constant), clé lue dans `process.env.API_KEY`. Réponse 401 sinon. Le serveur refuse de démarrer sans clé.
- **Validation Zod** : date au format valide et non future, `endTime` > `startTime`, `spot` non vide, 50 caractères max, jeu de caractères restreint ; textes libres limités en longueur avec rejet des caractères d'injection (`< > { } \ $ ` ; | &`, `--`, commentaires SQL).
- **Confirmation obligatoire** : `log_surf_session` et `report_pollution` refusent d'agir sans `confirm: true` (« Merci de confirmer l'action en repassant confirm: true. »).
- **Descriptions de tools** : courtes, factuelles, en français, sans instruction cachée.
- **Rate limiting** : 60 requêtes/minute par clé API (429 + `Retry-After`).
- **Autres** : mode stateless (pas de session à détourner), corps JSON limité à 100 Ko, timeout de 8 s vers l'API, `x-powered-by` désactivé, erreurs internes non détaillées au client.

**Pour aller plus loin** : HTTPS obligatoire en production (fourni par Railway/Render), rotation de la clé, une clé par utilisateur, authentification entre le serveur MCP et le backend, rate limiting persistant (Redis) si plusieurs instances.