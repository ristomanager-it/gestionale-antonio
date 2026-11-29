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

/* Come far stampare il "foglio di rete" (lo scontrino con l'IP) e cosa fotografare, con un esempio.
   Tony legge marca e modello dall'etichetta, ma l'IP sta quasi sempre solo su quel foglio. */
export function htmlComeFoglio(aperto) {
  const riga = (t, evid) => '<div style="' + (evid ? "background:#fde68a;font-weight:700;margin:0 -6px;padding:0 6px;" : "") + '">' + t + "</div>";
  const esempio = '<div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.45;background:#fff;color:#111;'
    + 'border:1px dashed #cbd5e1;border-radius:4px;padding:10px 12px;width:230px;box-shadow:0 2px 6px rgba(0,0,0,.08);">'
    + riga("&lt;Network Status Sheet&gt;") + riga("Model : TM-m30") + riga("MAC Address : 00:26:AB:12:34:56")
    + riga("IP Address Acquisition : DHCP") + riga("IP Address : 192.168.1.50", true) + riga("Subnet Mask : 255.255.255.0")
    + riga("Default Gateway : 192.168.1.1") + "</div>";
  const li = 'style="margin:4px 0;"';
  return '<details' + (aperto ? " open" : "") + ' style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin:0 0 10px;font-size:13px;color:#334155;">'
    + '<summary style="cursor:pointer;font-weight:700;color:#0E5A7A;">🧾 Come far stampare il foglio con l\'indirizzo IP</summary>'
    + '<div style="margin-top:8px;line-height:1.5;">Per collegare una stampante serve il suo <b>indirizzo IP</b>. Di solito non è sull\'etichetta: la stampante lo scrive su un foglio che stampa da sola. Accendila collegata al cavo di rete (o al Wi-Fi del locale), poi:'
    + '<ul style="margin:6px 0 8px;padding-left:18px;">'
    + "<li " + li + "><b>Epson TM</b> (TM-m30, TM-T20, TM-T88, comande e preconti): spegnila, tieni premuto <b>FEED</b> (avanzamento carta), riaccendila e lascia il tasto quando inizia a stampare. Sui modelli con un <b>tastino sul retro</b> vicino al cavo di rete basta premere quello.</li>"
    + "<li " + li + "><b>Star, Bixolon, Custom</b>: come Epson, tieni premuto <b>FEED</b> mentre la accendi.</li>"
    + "<li " + li + "><b>Brother QL</b> (etichette): tieni premuto il tasto di <b>taglio</b> (forbici) finché esce il foglio delle impostazioni.</li>"
    + "<li " + li + "><b>Registratore fiscale</b> (Epson FP-81, FP-90…): fotografa l'<b>etichetta sotto</b> (c'è la matricola). Per l'IP stampa le impostazioni di rete dal menu del registratore, oppure chiedilo al tecnico che l'ha installato.</li>"
    + "</ul>"
    + '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start;">' + esempio
    + '<div style="flex:1;min-width:180px;"><b>Esempio di foglio.</b> La riga che conta è <b>IP Address</b> (evidenziata). Non serve altro: subnet e gateway li ignora.<br><br>'
    + "<b>Per una foto che Tony legge al primo colpo</b>: foglio steso sul banco, tutto dentro l'inquadratura, con luce e senza riflessi. Puoi mandare più foto insieme: <b>etichetta + foglio</b>.<br><br>"
    + "Se il foglio dice <b>0.0.0.0</b> o <b>169.254…</b>, la stampante non è in rete: controlla il cavo e riprova.</div>"
    + "</div></div></details>";
}
