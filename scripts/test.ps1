# Tests de bout en bout du serveur MCP (PowerShell 5.1 ou 7).
# Usage :  .\scripts\test.ps1 -Key "ma-cle"                       (local)
#          .\scripts\test.ps1 -Key "ma-cle" -Url "https://xxx.vercel.app"
# Attention : crée 1 session et 1 signalement de test dans votre base.
param(
  [Parameter(Mandatory = $true)][string]$Key,
  [string]$Url = "http://localhost:3000"
)
$Url = $Url.TrimEnd("/")
$script:fails = 0

function Check([string]$label, [bool]$ok, $detail = "") {
  if ($ok) { Write-Host "[OK]    $label" -ForegroundColor Green }
  else { Write-Host "[ECHEC] $label  $detail" -ForegroundColor Red; $script:fails++ }
}

function Mcp($method, $params = @{}) {
  $body = @{ jsonrpc = "2.0"; id = 1; method = $method; params = $params } | ConvertTo-Json -Depth 10 -Compress
  $r = Invoke-WebRequest -Uri "$Url/mcp" -Method POST -UseBasicParsing `
    -Headers @{ "x-api-key" = $Key; "Accept" = "application/json, text/event-stream" } `
    -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))
  $text = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
  if ($text -match "(?m)^data: (.+)$") { $text = $Matches[1] }
  $text | ConvertFrom-Json
}

function Call($name, $arguments) {
  $res = Mcp "tools/call" @{ name = $name; arguments = $arguments }
  if ($res.error) { return [pscustomobject]@{ isError = $true; text = $res.error.message } }
  [pscustomobject]@{ isError = [bool]$res.result.isError; text = (($res.result.content | ForEach-Object { $_.text }) -join "`n") }
}

$yesterday = (Get-Date).AddDays(-1).ToString("yyyy-MM-dd")
$future = (Get-Date).AddDays(30).ToString("yyyy-MM-dd")
$base = @{ pollutionObserved = $false; boatsFishing = 0; boatsLeisure = 1; boatsSailing = 0 }

Write-Host "`n=== Sécurité ===" -ForegroundColor Cyan
try { $h = Invoke-RestMethod "$Url/health"; Check "GET /health" ($h.status -eq "ok") } catch { Check "GET /health" $false $_.Exception.Message }

try {
  Invoke-WebRequest -Uri "$Url/mcp" -Method POST -UseBasicParsing -ContentType "application/json" -Body "{}" | Out-Null
  Check "Sans clé -> 401" $false "pas d'erreur HTTP"
} catch { $code = $_.Exception.Response.StatusCode.value__; Check "Sans clé -> 401 (reçu $code)" ($code -eq 401) "Si c'est une page HTML Vercel : désactivez Deployment Protection" }

Write-Host "`n=== Tools ===" -ForegroundColor Cyan
$names = @((Mcp "tools/list").result.tools | ForEach-Object { $_.name })
Check "tools/list : 4 tools" (($names -contains "log_surf_session") -and ($names -contains "search_sessions") -and ($names -contains "get_spot_conditions") -and ($names -contains "report_pollution")) ($names -join ", ")

$r = Call "search_sessions" @{}
Check "search_sessions (toutes)" (-not $r.isError) $r.text
Write-Host ($r.text -split "`n" | Select-Object -First 4 | Out-String)

$r = Call "search_sessions" @{ spot = "Biarritz"; pollutionOnly = $true }
Check "search_sessions (Biarritz + pollution)" (-not $r.isError) $r.text

$r = Call "get_spot_conditions" @{ spot = "Cote des Basques" }
Check "get_spot_conditions" ((-not $r.isError) -and ($r.text -match "Houle")) $r.text
Write-Host $r.text

Write-Host "`n=== Confirmation et validation ===" -ForegroundColor Cyan
$a = $base + @{ spot = "La Graviere"; date = $yesterday; startTime = "08:00"; endTime = "10:00"; confirm = $false }
$r = Call "log_surf_session" $a
Check "Sans confirm -> refus" ($r.isError -and $r.text -match "confirmer") $r.text

$r = Call "log_surf_session" ($base + @{ spot = "La Graviere"; date = $future; startTime = "08:00"; endTime = "10:00"; confirm = $true })
Check "Date future -> refus" $r.isError $r.text

$r = Call "log_surf_session" ($base + @{ spot = "La Graviere"; date = $yesterday; startTime = "10:00"; endTime = "08:00"; confirm = $true })
Check "Fin avant début -> refus" $r.isError $r.text

$r = Call "log_surf_session" ($base + @{ spot = "x'; DROP TABLE sessions;--"; date = $yesterday; startTime = "08:00"; endTime = "10:00"; confirm = $true })
Check "Injection dans le spot -> refus" $r.isError $r.text

$r = Call "log_surf_session" ($base + @{ spot = "Biarritz"; date = $yesterday; startTime = "08:00"; endTime = "10:00"; confirm = $true })
Check "Spot ambigu (Biarritz) -> demande de précision" ($r.isError -and $r.text -match "Plusieurs") $r.text

$r = Call "log_surf_session" ($base + @{ spot = "Spot inexistant"; date = $yesterday; startTime = "08:00"; endTime = "10:00"; confirm = $true })
Check "Spot inconnu -> refus" $r.isError $r.text

Write-Host "`n=== Écritures (créent des lignes dans la base) ===" -ForegroundColor Cyan
$w = @{ spot = "La Graviere"; date = $yesterday; startTime = "08:00"; endTime = "10:00"
    pollutionObserved = $true; boatsFishing = 0; boatsLeisure = 1; boatsSailing = 0
    pollution = @(@{ type = "dechets"; severity = 2 }); confirm = $true }
$r = Call "log_surf_session" $w
Check "log_surf_session avec confirm" ((-not $r.isError) -and ($r.text -match "enregistr")) $r.text
Write-Host $r.text

$r = Call "report_pollution" @{ spot = "Lafitenia"; type = "dechets"; severity = 3; description = "Test MCP : plastiques sur la plage"; confirm = $true }
Check "report_pollution avec confirm" ((-not $r.isError) -and ($r.text -match "enregistr")) $r.text
Write-Host $r.text

Write-Host ""
if ($script:fails -eq 0) { Write-Host "TOUS LES TESTS PASSENT" -ForegroundColor Green } else { Write-Host "$($script:fails) test(s) en échec" -ForegroundColor Red }