#!/bin/bash
# Ponte Ristoflow sul Mac del locale: il Mac stesso fa da ponte verso RT e stampanti.
# Uso: in Ristoflow (Configurazione > Cassa > Ponte del locale, oppure Attiva il tuo locale > Cassa)
# premi "Copia il comando per Mac", apri Terminale, incolla e premi Invio. Il comando e':
#   RISTOFLOW_PONTE_TOKEN=rfp_... bash -c "$(curl -fsSL https://raw.githubusercontent.com/ristomanager-it/gestionale-antonio/main/tools/fiscal-agent/install-mac.sh)"
# Per rifare la configurazione: cancella ~/ristoflow-ponte/.env e rilancia.
set -e
BASE="https://raw.githubusercontent.com/ristomanager-it/gestionale-antonio/main/tools/fiscal-agent"
SB_URL="https://cuhcscpvhypoaplcmtjk.supabase.co"
DIR="$HOME/ristoflow-ponte"
PLIST="$HOME/Library/LaunchAgents/com.ristoflow.ponte.plist"
PY_PKG="https://www.python.org/ftp/python/3.12.8/python-3.12.8-macos11.pkg"
mkdir -p "$DIR"
cd "$DIR"

echo "== Ponte Ristoflow: installazione sul Mac del locale =="

# Python 3.8 o piu' recente. /usr/bin/python3 vale solo se gli strumenti Apple sono gia' installati,
# altrimenti e' un finto python che apre la finestra di installazione degli strumenti per sviluppatori.
python_buono() { "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; }
trova_python() {
  for p in /Library/Frameworks/Python.framework/Versions/3.1[0-9]/bin/python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    [ -x "$p" ] && python_buono "$p" && { echo "$p"; return; }
  done
  if xcode-select -p >/dev/null 2>&1 && python_buono /usr/bin/python3; then echo /usr/bin/python3; return; fi
  echo ""
}

echo "-> Controllo Python"
PY="$(trova_python)"
if [ -z "$PY" ]; then
  echo "-> Installo Python (un paio di minuti). Ti chiede la password del Mac: scrivila e premi Invio (non si vede mentre scrivi)."
  curl -fsSL "$PY_PKG" -o /tmp/ristoflow-python.pkg
  sudo installer -pkg /tmp/ristoflow-python.pkg -target / >/dev/null
  rm -f /tmp/ristoflow-python.pkg
  PY="$(trova_python)"
fi
[ -z "$PY" ] && { echo "Python non trovato: installalo da python.org e rilancia il comando."; exit 1; }
echo "   $PY"

echo "-> Librerie"
[ -x "$DIR/venv/bin/python" ] || "$PY" -m venv "$DIR/venv"
VPY="$DIR/venv/bin/python"
"$VPY" -m pip install --quiet --disable-pip-version-check --upgrade pip >/dev/null 2>&1 || true
"$VPY" -m pip install --quiet --disable-pip-version-check websocket-client pillow brother-ql-next certifi
CERT="$("$VPY" -c 'import certifi; print(certifi.where())')"
export SSL_CERT_FILE="$CERT"

echo "-> Scarico il programma"
for f in agent.py realtime.py stampe.py ponte.py avvia.py; do
  curl -fsSL "$BASE/$f" -o "$DIR/$f"
done
rm -f "$DIR/.versione"

# Configurazione: stessa logica dell'installazione Windows (codice ponte, sede, stampanti)
cat > "$DIR/configura.py" <<'PYEOF'
import json, os, socket, sys, urllib.request
SB = os.environ["SB_URL"]
DIR = os.environ["DIR"]

def api(token, corpo):
    req = urllib.request.Request(SB + "/functions/v1/ponte-api", data=json.dumps(corpo).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "x-ponte-token": token})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())

def prova(ip):
    # una connessione per stampante: fa comparire la richiesta "Rete locale" del Mac e dice se si raggiunge
    for porta in (80, 9100):
        try:
            socket.create_connection((ip, porta), timeout=2).close()
            return True
        except Exception:
            pass
    return False

print("\n-> Configurazione (una volta sola)")
token = os.environ.get("RISTOFLOW_PONTE_TOKEN", "").strip()
info = None
if token:
    try:
        info = api(token, {"azione": "avvio"})
    except Exception:
        print("   Il codice nel comando non vale piu': creane uno nuovo in Ristoflow.")
while not info:
    token = input("Incolla il codice del ponte (inizia con rfp_): ").strip()
    try:
        info = api(token, {"azione": "avvio"})
    except Exception:
        print("   Codice non valido o revocato, riprova.")
print("   Azienda:", info.get("azienda"))

sede = info.get("sede_id") or ""
sedi = info.get("sedi") or []
if not sede and len(sedi) == 1:
    sede = sedi[0]["id"]
elif not sede and len(sedi) > 1:
    for i, s in enumerate(sedi):
        print("   [%d] %s" % (i + 1, s["nome"]))
    try:
        n = int(input("In quale sede si trova questo Mac? Numero: ").strip())
        if 1 <= n <= len(sedi):
            sede = sedi[n - 1]["id"]
    except ValueError:
        pass
print("   Sede:", next((s["nome"] for s in sedi if s["id"] == sede), "tutte"))

proposta = ""
try:
    proposta = ",".join(api(token, {"azione": "stampanti", "sede_id": sede}).get("ip") or [])
except Exception:
    pass
if proposta:
    print("   Stampanti configurate per questa sede:", proposta)
else:
    print("   Nessuna stampante ancora configurata in Ristoflow per questa sede.")
st = input("IP delle stampanti di questo locale separati da virgola (Invio = quelle proposte): ").strip() or proposta

lista = [x.strip() for x in st.split(",") if x.strip()]
if lista:
    print("   Provo a raggiungere le stampanti. Se il Mac chiede di trovare dispositivi sulla rete locale, premi CONSENTI.")
    for ip in lista:
        print("   ", ip, "ok" if prova(ip) else "NON raggiungibile (accesa? stessa rete del Mac?)")

with open(os.path.join(DIR, ".env"), "w") as f:
    f.write("SUPABASE_URL=%s\nRISTOFLOW_PONTE_TOKEN=%s\nRISTOFLOW_SEDE_ID=%s\nRISTOFLOW_STAMPANTI=%s\nSSL_CERT_FILE=%s\n"
            % (SB, token, sede, st, os.environ.get("SSL_CERT_FILE", "")))
os.chmod(os.path.join(DIR, ".env"), 0o600)
print("   Nome del ponte:", info.get("nome"))
PYEOF

if [ -n "$RISTOFLOW_PONTE_TOKEN" ] || [ ! -f "$DIR/.env" ]; then
  SB_URL="$SB_URL" DIR="$DIR" "$VPY" "$DIR/configura.py" < /dev/tty
else
  echo "-> .env già presente: lo tengo (per rifarlo cancella ~/ristoflow-ponte/.env e rilancia)"
fi
rm -f "$DIR/configura.py"

echo "-> Avvio automatico all'accensione e niente stop mentre il ponte lavora"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.ristoflow.ponte</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/caffeinate</string><string>-is</string>
    <string>$VPY</string><string>$DIR/avvia.py</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key><dict><key>SSL_CERT_FILE</key><string>$CERT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/launchd.log</string>
  <key>StandardErrorPath</key><string>$DIR/launchd.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || true
pkill -f "$DIR/" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "-> Avvio il ponte"
sleep 20
[ -f "$DIR/agent.log" ] && tail -n 8 "$DIR/agent.log"
if [ -f "$DIR/agent.log" ] && grep -qiE "no route to host|host is down|errno 65" "$DIR/agent.log"; then
  echo ""
  echo "!! Il Mac blocca la rete locale al ponte. Apri Impostazioni di Sistema > Privacy e sicurezza > Rete locale"
  echo "   e attiva Python (o python3). Il ponte riprova da solo."
fi
if pmset -g batt 2>/dev/null | grep -q InternalBattery; then
  echo ""
  echo "!! Questo è un portatile: tienilo collegato alla corrente e con il coperchio APERTO durante il servizio."
  echo "   Con il coperchio chiuso il Mac va in stop e cassa e comande smettono di stampare."
fi
echo ""
echo "== Fatto. Se vedi 'Realtime iscrizione: ok' il ponte è attivo. =="
echo "   Il Mac deve restare acceso e collegato alla rete del locale durante il servizio."
