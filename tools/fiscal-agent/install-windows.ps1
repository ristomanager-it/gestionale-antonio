# Ponte Ristoflow sul computer del locale (Windows): il PC stesso fa da ponte verso RT e stampanti.
# Uso: doppio clic sul file scaricato da Ristoflow (Configurazione > Cassa > Ponte del locale), oppure da PowerShell:
#   irm https://raw.githubusercontent.com/ristomanager-it/gestionale-antonio/main/tools/fiscal-agent/install-windows.ps1 | iex
# Per rifare la configurazione: cancella %USERPROFILE%\ristoflow-ponte\.env e rilancia.
$ErrorActionPreference = 'Stop'
$base = 'https://raw.githubusercontent.com/ristomanager-it/gestionale-antonio/main/tools/fiscal-agent'
$sbUrl = 'https://cuhcscpvhypoaplcmtjk.supabase.co'
$dir  = Join-Path $env:USERPROFILE 'ristoflow-ponte'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Location $dir

function Trova-Python {
  $c = @("$env:LOCALAPPDATA\Programs\Python\Python312\python.exe", "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe",
         "$env:ProgramFiles\Python312\python.exe", "$env:ProgramFiles\Python313\python.exe")
  foreach ($p in $c) { if (Test-Path $p) { return $p } }
  $cmd = Get-Command python.exe -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*WindowsApps*' } | Select-Object -First 1
  if ($cmd) { return $cmd.Source }
  return $null
}

function Ponte-Api($token, $corpo) {
  Invoke-RestMethod -Method Post -Uri "$sbUrl/functions/v1/ponte-api" -ContentType 'application/json' `
    -Headers @{ 'x-ponte-token' = $token } -Body ($corpo | ConvertTo-Json -Compress)
}

Write-Host '== Ponte Ristoflow: installazione sul computer del locale =='
Write-Host '-> Controllo Python'
$py = Trova-Python
if (-not $py) {
  Write-Host '-> Installo Python (un paio di minuti)'
  winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements | Out-Null
  $py = Trova-Python
}
if (-not $py) { throw 'Python non trovato: installalo da python.org e rilancia questo comando.' }
$pyw = Join-Path (Split-Path $py) 'pythonw.exe'
Write-Host "   $py"

Write-Host '-> Librerie'
& $py -m pip install --quiet --disable-pip-version-check websocket-client pillow brother-ql-next

Write-Host '-> Scarico il programma'
foreach ($f in 'agent.py','realtime.py','stampe.py','ponte.py','avvia.py') {
  Invoke-WebRequest -UseBasicParsing -Uri "$base/$f" -OutFile "$dir\$f"
}
Remove-Item -Force -ErrorAction SilentlyContinue "$dir\.versione"

# Dal file scaricato dall'app il codice arriva gia' pronto: si rifa' sempre la configurazione
$codiceDato = "$env:RISTOFLOW_PONTE_TOKEN".Trim()
if ($codiceDato -or -not (Test-Path "$dir\.env")) {
  Write-Host ''
  Write-Host '-> Configurazione (una volta sola)'
  Write-Host '   Il codice del ponte si crea in Ristoflow: Configurazione > Cassa > Ponte del locale.'
  $info = $null
  if ($codiceDato) {
    $token = $codiceDato
    try { $info = Ponte-Api $token @{ azione = 'avvio' } } catch { Write-Host '   Il codice nel file non vale più: creane uno nuovo in Ristoflow.' }
  }
  while (-not $info) {
    $token = (Read-Host 'Incolla il codice del ponte (inizia con rfp_)').Trim()
    try { $info = Ponte-Api $token @{ azione = 'avvio' } } catch { Write-Host '   Codice non valido o revocato, riprova.' }
  }
  Write-Host "   Azienda: $($info.azienda)"

  # Sede: la decide il codice; se il codice vale per tutte le sedi si sceglie qui
  $sedeId = if ($info.sede_id) { $info.sede_id } else { '' }
  $sedi = @($info.sedi)
  if (-not $sedeId -and $sedi.Count -eq 1) { $sedeId = $sedi[0].id }
  elseif (-not $sedeId -and $sedi.Count -gt 1) {
    for ($i = 0; $i -lt $sedi.Count; $i++) { Write-Host ("   [{0}] {1}" -f ($i + 1), $sedi[$i].nome) }
    $n = [int](Read-Host 'In quale sede si trova questo computer? Numero')
    if ($n -ge 1 -and $n -le $sedi.Count) { $sedeId = $sedi[$n - 1].id }
  }
  $nomeSede = ($sedi | Where-Object { $_.id -eq $sedeId } | Select-Object -First 1).nome
  Write-Host "   Sede: $(if ($nomeSede) { $nomeSede } else { 'tutte' })"

  # Stampanti: proposte dalle configurazioni della sede (RT + comande)
  $proposta = ''
  try { $proposta = (@((Ponte-Api $token @{ azione = 'stampanti'; sede_id = $sedeId }).ip) -join ',') } catch { }
  if ($proposta) { Write-Host "   Stampanti configurate per questa sede: $proposta" }
  else { Write-Host '   Nessuna stampante ancora configurata in Ristoflow per questa sede.' }
  $st = (Read-Host 'IP delle stampanti di questo locale separati da virgola (invio = quelle proposte)').Trim()
  if (-not $st) { $st = $proposta }

  @(
    "SUPABASE_URL=$sbUrl"
    "RISTOFLOW_PONTE_TOKEN=$token"
    "RISTOFLOW_SEDE_ID=$sedeId"
    "RISTOFLOW_STAMPANTI=$st"
  ) | Set-Content -Encoding ASCII "$dir\.env"
  Write-Host "   Nome del ponte: $($info.nome)"
} else { Write-Host '-> .env già presente: lo tengo (per rifarlo cancella il file .env e rilancia)' }

Write-Host '-> Il PC non va in sospensione quando è attaccato alla corrente'
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null

Write-Host "-> Avvio automatico all'accensione"
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Ristoflow ponte stampa.lnk'
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk); $s.TargetPath = $pyw; $s.Arguments = "`"$dir\avvia.py`""; $s.WorkingDirectory = $dir; $s.Save()

Write-Host '-> Avvio il ponte'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*ristoflow-ponte*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Process -FilePath $pyw -ArgumentList "`"$dir\avvia.py`"" -WorkingDirectory $dir
Start-Sleep -Seconds 15
if (Test-Path "$dir\agent.log") { Get-Content "$dir\agent.log" -Tail 8 }
Write-Host ''
Write-Host "== Fatto. Se vedi 'Realtime iscrizione: ok' il ponte è attivo. =="
Write-Host "   Il computer deve restare acceso e collegato alla rete del locale durante il servizio."
