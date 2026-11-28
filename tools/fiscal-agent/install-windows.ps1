# Ponte Ristoflow sul computer del locale (Windows): il PC stesso fa da ponte verso RT e stampanti.
# Uso, da PowerShell sul PC del locale (stessa rete di RT e stampanti):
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

function Leggi-Db($key, $percorso) {
  Invoke-RestMethod -Uri "$sbUrl/rest/v1/$percorso" -Headers @{ apikey = $key; Authorization = "Bearer $key" }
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

if (-not (Test-Path "$dir\.env")) {
  Write-Host ''
  Write-Host '-> Configurazione (una volta sola)'
  $sec = Read-Host 'Incolla la chiave service_role di Supabase (non si vede mentre incolli)' -AsSecureString
  $key = ([Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))).Trim()

  # Azienda: da ID, oppure cercando per nome o partita IVA
  $az = $null
  while (-not $az) {
    $q = (Read-Host 'Azienda: ID, oppure parte del nome o la partita IVA').Trim()
    if ($q -match '^[0-9a-fA-F-]{36}$') { $ris = @(Leggi-Db $key "aziende?id=eq.$q&select=id,nome") }
    elseif ($q -match '^\d{11}$') { $ris = @(Leggi-Db $key "aziende?partita_iva=eq.$q&select=id,nome") }
    else { $ris = @(Leggi-Db $key ("aziende?nome=ilike.*" + [uri]::EscapeDataString($q) + "*&select=id,nome&limit=10")) }
    if ($ris.Count -eq 0) { Write-Host '   Nessuna azienda trovata, riprova.'; continue }
    if ($ris.Count -eq 1) { $az = $ris[0] } else {
      for ($i = 0; $i -lt $ris.Count; $i++) { Write-Host ("   [{0}] {1}" -f ($i + 1), $ris[$i].nome) }
      $n = [int](Read-Host 'Numero')
      if ($n -ge 1 -and $n -le $ris.Count) { $az = $ris[$n - 1] }
    }
  }
  Write-Host "   Azienda: $($az.nome)"

  # Sede del locale in cui si trova questo computer
  $sedi = @(Leggi-Db $key "sedi?azienda_id=eq.$($az.id)&attiva=not.is.false&select=id,nome&order=nome")
  $sede = $null
  if ($sedi.Count -eq 1) { $sede = $sedi[0] }
  elseif ($sedi.Count -gt 1) {
    for ($i = 0; $i -lt $sedi.Count; $i++) { Write-Host ("   [{0}] {1}" -f ($i + 1), $sedi[$i].nome) }
    $n = [int](Read-Host 'In quale sede si trova questo computer? Numero')
    if ($n -ge 1 -and $n -le $sedi.Count) { $sede = $sedi[$n - 1] }
  }
  $sedeId = if ($sede) { $sede.id } else { '' }
  Write-Host "   Sede: $(if ($sede) { $sede.nome } else { 'tutte' })"

  # Stampanti: proposte dalle configurazioni della sede (RT + comande)
  $ip = @()
  $filtro = if ($sedeId) { "&or=(sede_id.eq.$sedeId,sede_id.is.null)" } else { '' }
  $ip += @(Leggi-Db $key "stampanti_fiscali?azienda_id=eq.$($az.id)&attiva=eq.true&select=ip$filtro") | ForEach-Object { $_.ip }
  $ip += @(Leggi-Db $key "stampanti_comande?azienda_id=eq.$($az.id)&attiva=eq.true&select=ip$filtro") | ForEach-Object { $_.ip }
  $ip = @($ip | Where-Object { $_ } | Select-Object -Unique)
  $proposta = $ip -join ','
  if ($proposta) { Write-Host "   Stampanti configurate per questa sede: $proposta" }
  else { Write-Host '   Nessuna stampante ancora configurata in Ristoflow per questa sede.' }
  $st = (Read-Host 'IP delle stampanti di questo locale separati da virgola (invio = quelle proposte)').Trim()
  if (-not $st) { $st = $proposta }

  $nome = (Read-Host "Nome del ponte (invio = pc-$($env:COMPUTERNAME.ToLower()))").Trim()
  if (-not $nome) { $nome = "pc-$($env:COMPUTERNAME.ToLower())" }

  @(
    "SUPABASE_URL=$sbUrl"
    "SUPABASE_SERVICE_ROLE_KEY=$key"
    "RISTOFLOW_AZIENDA_ID=$($az.id)"
    "RISTOFLOW_SEDE_ID=$sedeId"
    "RISTOFLOW_STAMPANTI=$st"
    "RISTOFLOW_PONTE_NOME=$nome"
  ) | Set-Content -Encoding ASCII "$dir\.env"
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
