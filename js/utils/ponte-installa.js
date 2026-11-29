// Installazione del ponte del locale secondo il dispositivo da cui si preme il pulsante.
// - Windows: file .cmd con il codice dentro (doppio clic)
// - Mac: comando da incollare nel Terminale (i file scaricati sul Mac non partono col doppio clic)
// - telefono/tablet: niente codice (sarebbe inutile e resterebbe in giro), solo il link da aprire sul computer
// Usato da Attiva il tuo locale (passo Cassa) e da Configurazione > Cassa > Ponte del locale.

const RAW = "https://raw.githubusercontent.com/ristomanager-it/gestionale-antonio/main/tools/fiscal-agent/";
export const COMANDO_WINDOWS = "irm " + RAW + "install-windows.ps1 | iex";
export const LINK_ATTIVA = "https://app.ristoflow-ai.com/#/attiva-locale";
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function dispositivo() {
  const ua = navigator.userAgent || "";
  const ipad = navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || ipad) return "telefono";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "mac";
  return "altro"; // Linux, ChromeOS: si sceglie a mano
}

export const NOME_DISPOSITIVO = { windows: "Windows", mac: "Mac", telefono: "telefono", altro: "computer" };

export function comandoMac(token) {
  return "RISTOFLOW_PONTE_TOKEN=" + token + ' bash -c "$(curl -fsSL ' + RAW + 'install-mac.sh)"';
}

export function scaricaCmd(token) {
  const cmd = ["@echo off", "title Ristoflow - installazione del ponte",
    "echo ==================================================", "echo   PONTE RISTOFLOW - installazione", "echo ==================================================",
    "echo  1. Lascia aperta questa finestra: ci vogliono 2-3 minuti.", "echo  2. Quando chiede le stampanti premi INVIO per confermare.",
    "echo  3. Alla fine deve comparire: Realtime iscrizione: ok", "echo  Il computer deve restare acceso durante il servizio.", "echo.",
    'set "RISTOFLOW_PONTE_TOKEN=' + token + '"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "' + COMANDO_WINDOWS + '"', "echo.", "pause"].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([cmd], { type: "application/octet-stream" }));
  a.download = "Installa-ponte-Ristoflow.cmd";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const BOX_OK = "background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;color:#166534;line-height:1.55;font-size:13px;";
const BTN = "border:none;padding:8px 12px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;";

export function htmlWindows() {
  return '<div style="' + BOX_OK + '">✅ Scaricato <b>Installa-ponte-Ristoflow.cmd</b><br>'
    + "1. Apri la cartella <b>Download</b> e fai <b>doppio clic</b> sul file.<br>"
    + '2. Se Windows dice "Windows ha protetto il PC": <b>Ulteriori informazioni</b> › <b>Esegui comunque</b>.<br>'
    + "3. Conferma le stampanti con <b>Invio</b>. Alla fine deve comparire <b>Realtime iscrizione: ok</b>.<br>"
    + '<span style="font-size:12px;color:#64748b;">Il file contiene il codice del ponte: non mandarlo ad altri e cancellalo dopo l\'installazione.</span>'
    + '<div style="margin-top:8px;"><button data-pi-riscarica style="' + BTN + 'background:#166534;color:white;">Scarica di nuovo</button></div></div>';
}

export function htmlMac(token) {
  return '<div style="' + BOX_OK + '">✅ Comando pronto per questo Mac<br>'
    + '<code data-pi-cmd style="display:block;background:#0f172a;color:#e2e8f0;padding:8px;border-radius:8px;font-size:11px;word-break:break-all;margin:6px 0;user-select:all;">' + esc(comandoMac(token)) + "</code>"
    + '<button data-pi-copia style="' + BTN + 'background:#166534;color:white;">📋 Copia il comando</button> <span data-pi-copiato style="font-size:12px;"></span><br>'
    + '1. Apri il <b>Terminale</b>: premi <b>⌘ + Spazio</b>, scrivi <b>Terminale</b> e premi Invio.<br>'
    + "2. Incolla con <b>⌘ + V</b> e premi <b>Invio</b>.<br>"
    + "3. Se chiede la <b>password del Mac</b> scrivila e premi Invio (non si vede mentre scrivi): serve solo se manca Python.<br>"
    + "4. Conferma le stampanti con <b>Invio</b>. Se il Mac chiede di <b>trovare dispositivi sulla rete locale</b>, premi <b>Consenti</b>.<br>"
    + "5. Alla fine deve comparire <b>Realtime iscrizione: ok</b>. Puoi chiudere il Terminale.<br>"
    + '<span style="font-size:12px;color:#64748b;">Il Mac deve restare acceso, collegato alla corrente e, se è un portatile, con il coperchio aperto. Il comando contiene il codice del ponte: non mandarlo ad altri.</span></div>';
}

export function htmlTelefono() {
  return '<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:12px;color:#92400e;line-height:1.55;font-size:13px;">'
    + "📱 Sei sul telefono: il ponte si installa sul <b>computer del locale</b> (Windows o Mac), quello collegato alla rete delle stampanti.<br>"
    + "Mandati il link, aprilo sul computer, entra in Ristoflow e premi di nuovo questo pulsante.<br>"
    + '<span style="font-size:12px;">Le stampanti invece puoi collegarle anche da qui, con la foto dell\'etichetta.</span>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">'
    + (navigator.share ? '<button data-pi-condividi style="' + BTN + 'background:#92400e;color:white;">📤 Manda il link</button>' : "")
    + '<a href="mailto:?subject=' + encodeURIComponent("Ristoflow: installa il ponte sul computer del locale")
    + "&body=" + encodeURIComponent("Apri questo link dal computer del locale:\n" + LINK_ATTIVA) + '" style="' + BTN + 'background:#fef3c7;color:#92400e;text-decoration:none;">📧 Per email</a>'
    + '<button data-pi-copialink style="' + BTN + 'background:#fef3c7;color:#92400e;">🔗 Copia link</button> <span data-pi-copiato style="font-size:12px;"></span>'
    + "</div></div>";
}

async function copia(testo, el) {
  try { await navigator.clipboard.writeText(testo); if (el) el.textContent = "✓ Copiato"; }
  catch (e) { if (el) el.textContent = "Selezionalo e copialo a mano"; }
}

// Collega i pulsanti dell'html appena inserito in box
export function collega(box, token) {
  const q = (s) => box.querySelector(s);
  if (q("[data-pi-riscarica]")) q("[data-pi-riscarica]").onclick = () => scaricaCmd(token);
  if (q("[data-pi-copia]")) q("[data-pi-copia]").onclick = () => copia(comandoMac(token), q("[data-pi-copiato]"));
  if (q("[data-pi-copialink]")) q("[data-pi-copialink]").onclick = () => copia(LINK_ATTIVA, q("[data-pi-copiato]"));
  if (q("[data-pi-condividi]")) q("[data-pi-condividi]").onclick = () => navigator.share({ title: "Ristoflow: installa il ponte", text: "Apri dal computer del locale", url: LINK_ATTIVA }).catch(() => {});
}

// Scelta per Linux/ChromeOS o per chi vuole cambiare: due pulsanti
export function htmlScelta() {
  return '<div style="font-size:13px;color:#334155;margin-bottom:6px;">Che computer è quello del locale?</div>'
    + '<button data-pi-scegli="windows" style="' + BTN + 'background:#0E5A7A;color:white;">🪟 Windows</button> '
    + '<button data-pi-scegli="mac" style="' + BTN + 'background:#0E5A7A;color:white;">🍎 Mac</button>';
}

/* Flusso completo: crea il codice (solo da computer) e mostra le istruzioni giuste.
   creaToken: async () => ({ token } | { errore }). tipo: forza "windows"/"mac". */
export async function installaPonte(box, creaToken, tipo) {
  const d = tipo || dispositivo();
  if (d === "telefono") { box.innerHTML = htmlTelefono(); collega(box, null); return null; }
  if (d === "altro") {
    box.innerHTML = htmlScelta();
    box.querySelectorAll("[data-pi-scegli]").forEach((b) => { b.onclick = () => installaPonte(box, creaToken, b.dataset.piScegli); });
    return null;
  }
  box.innerHTML = '<span style="color:#64748b;font-size:13px;">Creo il codice del ponte…</span>';
  const r = await creaToken();
  if (!r || !r.token) { box.innerHTML = '<span style="color:#dc2626;font-size:13px;">❌ ' + esc(r?.errore || "Non riuscito: solo l'admin può creare il ponte") + "</span>"; return null; }
  if (d === "mac") box.innerHTML = htmlMac(r.token);
  else { scaricaCmd(r.token); box.innerHTML = htmlWindows(); }
  box.insertAdjacentHTML("beforeend", '<div style="margin-top:6px;font-size:12px;"><a href="#" data-pi-altro style="color:#0E5A7A;">Il computer del locale è un ' + (d === "mac" ? "Windows" : "Mac") + "?</a></div>");
  collega(box, r.token);
  box.querySelector("[data-pi-altro]").onclick = (ev) => {
    ev.preventDefault();
    const altro = d === "mac" ? "windows" : "mac";
    if (altro === "mac") box.innerHTML = htmlMac(r.token); else { scaricaCmd(r.token); box.innerHTML = htmlWindows(); }
    collega(box, r.token);
  };
  return r.token;
}
