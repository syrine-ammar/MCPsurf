# surf-mcp : Serveur MCP pour SurfTrack (Écume)

Serveur MCP (transport **Streamable HTTP**) connecté à la base Supabase de l'application SurfTrack. Il permet à Antigravity  ainsi qu'à Claude et Cursor  de rechercher des sessions, consulter les conditions d'un spot, enregistrer une session et signaler une pollution en langage naturel.

SurfTrack n'a pas de backend REST maison : elle parle directement à Supabase. Ce serveur MCP appelle donc l'API REST de Supabase (`/rest/v1/spots`, `/rest/v1/sessions`, `/rest/v1/users`, `/rest/v1/pollution_reports`) avec la même clé `anon` que l'application. Il utilise les vraies données du projet Supabase configuré ; il ne démarre pas de serveur de données mock.


## Tools

| Tool | Type | Description |
|---|---|---|
| `log_surf_session` | écrit | Enregistre une session (`confirm: true` requis) |
| `search_sessions` | lecture | Recherche par spot, période, pollution (uniquement les surfeurs ayant accepté le partage) |
| `get_spot_conditions` | lecture | Houle, vent, météo (Open-Meteo) + qualité d'eau estimée depuis les observations des 7 derniers jours |
| `report_pollution` | écrit | Signale une pollution (`confirm: true` requis) |

## Installation

1. **Prérequis** : Node.js 22.x et npm.
2. **Supabase** : le projet SurfTrack doit déjà avoir exécuté son `supabase/schema.sql`. Exécutez ensuite `supabase/mcp_extra.sql` (ce dépôt) dans le SQL Editor Supabase : il crée la table `pollution_reports`. Sans elle, seul `report_pollution` échoue. Pour ajouter des sessions de démonstration, exécutez facultativement `supabase/demo_seed.sql`.
3. **Configurer et lancer le serveur** (PowerShell) :

   ```powershell
   npm ci
   Copy-Item .env.example .env
   # Éditez .env et renseignez API_KEY, SUPABASE_URL et SUPABASE_ANON_KEY.
   npm run dev
   ```

   Le serveur écoute par défaut sur `http://localhost:3000`. Gardez ce terminal ouvert pendant qu'Antigravity l'utilise. `PORT` peut être défini dans `.env` pour changer le port.

   Valeurs requises :
   - `API_KEY` : une clé longue et aléatoire créée pour protéger le serveur MCP.
   - `SUPABASE_URL` et `SUPABASE_ANON_KEY` : les valeurs `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` du projet SurfTrack.
   - `MCP_USER_ID` : facultatif ; UUID du compte « Assistant MCP » si vous souhaitez en choisir un. Sinon, le serveur utilise sa valeur par défaut.

   Ne partagez et ne commitez jamais `.env`. N'utilisez pas la clé Supabase `service_role` : le serveur doit utiliser la clé publique `anon` et les politiques RLS du projet.

Test rapide :

```bash
curl -s http://localhost:3000/mcp \
  -H "x-api-key: VOTRE_CLE" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Ou visuellement : `npx @modelcontextprotocol/inspector` (transport Streamable HTTP, header `x-api-key`).

## Connexion à Antigravity

Antigravity se connecte au serveur par HTTP. La configuration ci-dessous utilise l'instance locale démarrée avec `npm run dev`.

1. Démarrez le serveur et vérifiez qu'il fonctionne à `http://localhost:3000/health` (la réponse attendue est `{"status":"ok"}`).
2. Dans Antigravity, ouvrez **MCP Servers** → **Manage MCP Servers** → **View raw config**. Dans l'application Antigravity, vous pouvez aussi passer par **Customizations** → **Installed** → **MCP Servers**. Utilisez **Copy Config File Path** si vous avez besoin de retrouver le fichier de configuration de votre installation.
3. Ajoutez l'entrée suivante sous `mcpServers`. Remplacez la valeur de `x-api-key` par la même valeur que `API_KEY` dans `.env`. Si le fichier contient déjà d'autres serveurs, conservez-les et ajoutez uniquement l'entrée `surftrack`.

   ```json
   {
     "mcpServers": {
       "surftrack": {
         "serverUrl": "http://localhost:3000/mcp",
         "headers": {
           "x-api-key": "REMPLACER_PAR_LA_VALEUR_DE_API_KEY"
         }
       }
     }
   }
   ```

4. Enregistrez la configuration, puis redémarrez ou reconnectez le serveur depuis la page MCP Servers d'Antigravity. Antigravity devrait alors lister `log_surf_session`, `search_sessions`, `get_spot_conditions` et `report_pollution`.
5. Essayez un prompt de lecture, par exemple : « Quelles sont les conditions actuelles à la Côte des Basques ? » Pour enregistrer une session ou signaler une pollution, Antigravity doit envoyer `confirm: true` après vous avoir demandé confirmation.

Le nom du champ Antigravity pour un serveur HTTP est `serverUrl` (et non `url` dans certaines anciennes versions ou configurations d'autres clients). La clé d'accès est transmise dans l'en-tête HTTP `x-api-key`. Consultez la [documentation MCP officielle d'Antigravity](https://antigravity.google/docs/mcp) pour les détails de configuration propres à votre version.

### Connecter Antigravity à un déploiement

Vous pouvez aussi connecter Antigravity à une instance HTTPS déployée sur Vercel, au lieu de laisser tourner le serveur localement. Déployez et configurez d'abord le service comme indiqué dans la section [Déploiement sur Vercel](#déploiement-sur-vercel), puis utilisez son URL HTTPS dans la configuration Antigravity :

```json
{
  "mcpServers": {
    "surftrack": {
      "serverUrl": "https://mc-psurf-lpvn.vercel.app/mcp",
      "headers": {
        "x-api-key": "VOTRE_API_KEY"
      }
    }
  }
}
```

La valeur `VOTRE_API_KEY` doit correspondre à la variable `API_KEY` configurée sur Vercel. Ne placez pas la clé dans un dépôt partagé. Si Antigravity reçoit une page HTML au lieu d'une réponse MCP, vérifiez l'URL et désactivez la protection Vercel Authentication pour ce déploiement ; l'accès au MCP reste protégé par `x-api-key`.

### Dépannage Antigravity

- **Le serveur n'apparaît pas ou ne se connecte pas** : vérifiez que `npm run dev` tourne, que l'URL finit par `/mcp`, et que le JSON est valide. En local, le serveur et Antigravity doivent être sur la même machine.
- **Erreur 401 / non autorisé** : la valeur `headers.x-api-key` doit être identique à `API_KEY` dans `.env` (ou dans les variables Vercel pour un déploiement).
- **Erreur de configuration serveur** : vérifiez `API_KEY`, `SUPABASE_URL` et `SUPABASE_ANON_KEY` dans `.env`, puis redémarrez `npm run dev`.
- **Un outil d'écriture échoue** : vérifiez que `supabase/mcp_extra.sql` a été exécuté pour `report_pollution`, ainsi que les politiques RLS et le schéma SurfTrack pour les autres opérations.

## Configuration des clients

**Claude Desktop** (pont `mcp-remote`, car le fichier ne gère nativement que stdio) :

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

**Cursor** (`~/.cursor/mcp.json`) :

```json
{ "mcpServers": { "surf": { "url": "http://localhost:3000/mcp", "headers": { "x-api-key": "VOTRE_CLE" } } } }
```

**Claude Code** : `claude mcp add --transport http surf http://localhost:3000/mcp --header "x-api-key: VOTRE_CLE"`

## Exemples de prompts

1. « Enregistre ma session d'aujourd'hui à La Gravière de 8h à 10h, sans pollution, deux bateaux de loisir. »
2. « Montre-moi les sessions à Biarritz en novembre où de la pollution a été observée. »
3. « Quelles sont les conditions actuelles à la Côte des Basques ? »
4. « Signale des déchets de gravité 3 à Lafitenia : beaucoup de plastiques sur la plage. »

Les spots sont ceux de SurfTrack (22 spots du Pays basque et des Landes). Un nom de ville qui couvre plusieurs spots (« Biarritz ») est accepté pour la recherche ; pour l'écriture, l'IA doit préciser le spot.

## Données écrites

- Les sessions créées par l'IA sont signées par un utilisateur « Assistant MCP » (UUID `MCP_USER_ID`, créé automatiquement), mode `manual`, `device_id = mcp-server`.
- Les heures sont interprétées en heure de Paris et stockées en UTC.
- Types de pollution : `dechets`, `mousse`, `couleur_eau`, `odeur`, `film_huileux`, `animaux_morts` (gravité 1 à 3), comme dans l'application.

## Déploiement sur Vercel

Le serveur est **stateless** (un serveur MCP + un transport par requête, réponses JSON) : il tourne tel quel en fonction serverless.

- **Déploiement en production** : [https://mc-psurf-lpvn.vercel.app](https://mc-psurf-lpvn.vercel.app). Endpoint MCP pour Antigravity : `https://mc-psurf-lpvn.vercel.app/mcp`. Le endpoint de santé est `https://mc-psurf-lpvn.vercel.app/health`.
- `api/index.js` expose l'application compilée (`dist/app.js`), `vercel.json` redirige les routes vers elle et lance `npm run build`.
- Variables d'environnement à créer sur Vercel : `API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
- **Dépôt privé** : importez-le depuis votre compte GitHub personnel (offre Hobby), ou déployez sans GitHub avec la CLI : `npm i -g vercel`, `vercel`, puis `vercel --prod`. Configurez les variables d'environnement sur Vercel avant le déploiement en production.
- Si les requêtes reçoivent une page HTML Vercel au lieu de JSON : Settings → Deployment Protection → désactiver « Vercel Authentication » (l'accès reste protégé par `x-api-key`).
- Le rate limiting est en mémoire, donc par instance serverless (approximatif). Pour un quota strict : Redis (Upstash).

## Tests automatiques (PowerShell)

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\test.ps1 -Key "VOTRE_CLE"                              # local
.\scripts\test.ps1 -Key "VOTRE_CLE" -Url "https://mc-psurf-lpvn.vercel.app" # Vercel
```

Données de démo : exécutez `supabase/demo_seed.sql` dans Supabase.

## Sécurité

- **Authentification** : `x-api-key` vérifiée à chaque requête `/mcp` (comparaison en temps constant), clé dans `process.env.API_KEY`, 401 sinon.
- **Validation Zod** : date valide et non future, fin > début, spot non vide (≤ 50 caractères, jeu de caractères restreint), énumérations strictes, textes libres limités avec rejet des caractères d'injection.
- **Confirmation obligatoire** : `log_surf_session` et `report_pollution` refusent sans `confirm: true`.
- **Descriptions de tools** : courtes, factuelles, en français, sans instruction cachée.
- **Rate limiting** : 60 requêtes/minute par clé.
- **Vie privée** : la recherche n'expose que les sessions dont l'utilisateur a accepté le partage (`consent_share`) et jamais d'identifiant utilisateur.
- **Limite connue** : le serveur utilise la clé publique `anon`, comme l'application (cf. README de SurfTrack, section Sécurité). En production : authentifier les appareils et restreindre les politiques RLS.