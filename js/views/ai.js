import { supabase } from "../supabaseClient.js";

let conversation = [];
// 29/10/2026: i messaggi automatici ai clienti (WhatsApp, approvazione Meta) hanno un ramo di Tony tutto loro
const RE_MENU_TIPO = /\bmenu\s+tipo\b|\b(componi|componimi|crea|creami|fammi|prepara|preparami)\s+(un|il|uno|nuovo)?\s*menu\b(?!\s+(del\s+giorno|da\s+tavolo|business|digitale))/i;
// sondaggio dopo la visita, IGS, regali delle fasce: allo specialista tony-sondaggi-chat
const RE_SONDAGGI = /\b(sondagg\w*|questionari\w*|igs)\b/i;
// 26/11/2026: gestione del personale (formazione Academy, valori, ore, ferie, candidature) a tony-personale (admin e manager)
const RE_PERSONALE = /\b(dipendent\w*|collaborator\w*|personale|staff|colloqu\w*|candidat\w*|curricul\w*|assum\w*|assunzion\w*|licenzi\w*|richiam\w*|disciplinar\w*|ferie|permess\w*|malatti\w*|presenz\w*|timbratur\w*|incentiv\w*|bonus|motivar\w*|motivazione|pagell\w*|classifica\s+abcd|deleg\w*|riunion\w*|annunci\w*\s+di\s+lavoro|selezione|inseriment\w*|onboarding|valori\s+aziendal\w*|manuale\s+operativo|organigramm\w*|ore\s+(lavorat\w*|ha\s+fatto|hanno\s+fatto|fatte)|turni\s+apert\w*|arriv\w*\s+(sempre\s+)?in\s+ritardo|ritardi)\b/i;
// centralino AI: "montami il centralino", "cambia la voce al telefono"... vanno a tony-centralino (solo admin)
const RE_CENTRALINO = /\b(centralino|segreteria\s+telefonica|telefonista)\b|voce\s+(ai|al\s+telefono|che\s+risponde)|rispond\w*\s+al\s+telefono/i;
const RE_MESSAGGI_CLIENTI = /\b(messaggi?\s+(automatic\w*|ai\s+clienti|di\s+conferma|whatsapp)|messaggio\s+(di\s+)?(conferma|compleanno|automatico|whatsapp|ai\s+clienti)|modell[oi]\s+(whatsapp|di\s+messaggi\w*)|template\s+whatsapp|approv\w+\s+(da\s+|di\s+)?meta|meta\s+(ha\s+|l'ha\s+)?approvat\w*|testo\s+(del|dei)\s+messaggi\w*|auguri\s+di\s+compleanno|conferma\s+(della\s+|di\s+)?prenotazione\s+(su\s+)?whatsapp)\b/i;

// ── Storico chat persistente (tony_chat_storico) ──
function salvaTonyMsg(role, content) {
  try {
    const az = window.state?.azienda?.id;
    if (!az || typeof content !== "string" || !content.trim()) return;
    supabase.from("tony_chat_storico").insert({
      azienda_id: az,
      utente_id: window.state?.user?.id || null,
      role,
      content: content.slice(0, 8000)
    }).then(() => {}, (e) => console.warn("storico tony non salvato", e));
  } catch (e) { /* mai bloccare la chat per lo storico */ }
}

async function caricaStoricoTony() {
  try {
    const az = window.state?.azienda?.id;
    if (!az) return false;
    // Tony riparte pulito ogni mattina: la conversazione di ieri non serve
    // e faceva ricaricare anche undici giorni di messaggi. Inoltre lo
    // storico e' di CHI scrive, non dell'azienda: senza il filtro utente
    // ognuno si ritrovava in testa la chat del collega.
    const inizioGiornata = new Date();
    inizioGiornata.setHours(0, 0, 0, 0);
    const ut = window.state?.user?.id || null;
    if (!ut) return false;
    const { data, error } = await supabase
      .from("tony_chat_storico")
      .select("role,content")
      .eq("azienda_id", az)
      .eq("utente_id", ut)
      .gte("created_at", inizioGiornata.toISOString())
      .order("created_at", { ascending: false })
      .limit(12);
    if (error || !data?.length) return false;
    const storico = data.reverse();
    conversation = storico.map((m) => ({ role: m.role, content: m.content }));
    for (const m of storico) {
      addMessage(m.content, m.role === "user" ? "user" : "ai");
    }
    return true;
  } catch (e) {
    console.warn("storico tony non caricato", e);
    return false;
  }
}

let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;

const TONY_AVATAR =
  "https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/Avatar/Tony.png";
const USER_AVATAR =
  "https://ui-avatars.com/api/?name=U&background=0E5A7A&color=fff";


// ── Lavori in background di Tony ────────────────────────
// Le ricerche vere (cerca aziende, leggi calendari) durano uno o due minuti:
// troppo per una connessione HTTP tenuta aperta. Il server risponde subito
// e continua a lavorare da solo; qui si controlla ogni tanto se ha finito.
let pollingAttivo = null;

function fermaPolling() {
  if (pollingAttivo) { clearInterval(pollingAttivo); pollingAttivo = null; }
}

async function avviaPolling(jobId) {
  fermaPolling();
  const supa = window.supabaseClient || window.supabase;
  let tentativi = 0;

  pollingAttivo = setInterval(async () => {
    tentativi++;
    // Dopo 20 minuti si smette di controllare da soli: il lavoro resta in
    // tony_lavori_background comunque, si vedra' riaprendo la chat.
    if (tentativi > 240) { fermaPolling(); return; }

    try {
      const { data, error } = await supa
        .from("tony_lavori_background")
        .select("stato, risposta, fatto, errore")
        .eq("id", jobId)
        .maybeSingle();
      if (error || !data) return;

      if (data.stato === "completato") {
        fermaPolling();
        const reply = puliscilReply(data.risposta) || "Fatto.";
        addMessage(reply, "ai", { fonte: "campagne" });
        conversation.push({ role: "assistant", content: reply });
        salvaTonyMsg("assistant", reply);
        scrollBottom();
      } else if (data.stato === "errore") {
        fermaPolling();
        addMessage("La ricerca non e' andata a buon fine: " + (data.errore || "errore sconosciuto") + ". Riprova.", "ai");
        scrollBottom();
      }
    } catch (e) { /* riprova al giro dopo */ }
  }, 5000);
}

// Se la chat si riapre con un lavoro ancora in corso da prima (magari sei
// uscito), lo si ritrova qui invece di perderlo.
async function riprendiLavoroAperto() {
  const aziendaId = window.state?.azienda?.id;
  if (!aziendaId) return;
  const supa = window.supabaseClient || window.supabase;
  try {
    const { data } = await supa
      .from("tony_lavori_background")
      .select("id, stato, risposta, errore, creato_at")
      .eq("azienda_id", aziendaId)
      .order("creato_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return;

    if (data.stato === "in_corso") {
      addMessage("Bentornato: sto ancora lavorando sulla ricerca che avevi chiesto. Appena ho finito te lo dico qui.", "ai");
      scrollBottom();
      avviaPolling(data.id);
    } else if (data.stato === "completato" && data.risposta) {
      // Gia' pronto da quando eri fuori: lo mostro ora.
      const reply = puliscilReply(data.risposta);
      addMessage(reply, "ai", { fonte: "campagne" });
      conversation.push({ role: "assistant", content: reply });
      salvaTonyMsg("assistant", reply);
      scrollBottom();
      // Segnato come mostrato, cosi' non ricompare al prossimo giro.
      await supa.from("tony_lavori_background").update({ stato: "mostrato" }).eq("id", data.id);
    }
  } catch (e) { /* niente, la chat funziona comunque */ }
}

export async function render(app) {
  conversation = [];

  const ruolo = window.state?.ruolo || "operatore";

  // Chip in base al ruolo
  const chipsAdmin = `
    <button class="chat-chip" data-prompt="Dammi il briefing operativo di oggi">📊 Briefing</button>
    <button class="chat-chip" data-prompt="Quante prenotazioni ho oggi e quali sono? Analizza i coperti e dimmi se è una buona giornata">📅 Prenotazioni oggi</button>
    <button class="chat-chip" data-prompt="Dimmi gli arrivi e le partenze hotel di oggi. Chi arriva, chi parte, ci sono saldi da riscuotere?">🏨 Hotel oggi</button>
    <button class="chat-chip" data-prompt="Analizza le prenotazioni e il traffico degli ultimi 7 giorni. Da dove arrivano i clienti? Cosa posso migliorare?">📈 Trend settimana</button>
    <button class="chat-chip" data-prompt="Analizza il tasso di conversione e gli abbandoni del form prenotazione. Dammi suggerimenti concreti per migliorarlo">🎯 Conversioni</button>
    <button class="chat-chip" data-prompt="Quali piatti devo produrre oggi?">🍳 Produzione</button>
    <button class="chat-chip" data-prompt="Fammi vedere i messaggi automatici che arrivano ai clienti su WhatsApp e se Meta li ha approvati">💬 Messaggi ai clienti</button>
    <button class="chat-chip" data-prompt="Dammi suggerimenti marketing per oggi basandoti sui dati reali">📢 Marketing</button>
    <button class="chat-chip" data-voice="ricetta">🎤 Nuova ricetta</button>
  `;

  const chipsOperatore = `
    <button class="chat-chip" data-prompt-ruolo="briefing">📋 Il mio giorno</button>
    <button class="chat-chip" data-prompt="Quali piatti devo produrre oggi?">🍳 Produzione</button>
    <button class="chat-chip" data-prompt="Cosa devo spingere in sala oggi?">🍽️ Sala</button>
    <button class="chat-chip" data-prompt-ruolo="obiettivi">🎯 I miei obiettivi</button>
    <button class="chat-chip" data-voice="ricetta">🎤 Nuova ricetta</button>
  `;

  // 11/11/2026: San Valentino per locale. Meccanica uguale per tutti (tre sere, su prenotazione, tavoli limitati),
  // offerta e testi li decide il locale: Tony scrive landing e campagna con l'identita' della sede scelta in alto.
  const chipSanValentino = `<button class="chat-chip" data-prompt="Prepara la promo di San Valentino per questo locale, con la sua voce e il suo cliente. Regole fisse: cena del 12, 13 e 14 febbraio, solo su prenotazione, tavoli limitati: la scarsita' sono le tre sere e i tavoli. Prima chiedimi qual e' l'offerta e il menu, poi fammi vedere la landing e la campagna.">💝 San Valentino</button>`;
  const chipCampagne = puoCampagne() ? `<button class="chat-chip" data-campagne="1">📈 Analizza campagne</button>` + chipSanValentino : "";
  const ruoloR = String(window.state?.ruoloRaw || ruolo).toLowerCase();
  const chipsMarketing = chipCampagne + `<button class="chat-chip" data-prompt="Dammi suggerimenti marketing per oggi basandoti sui dati reali">📢 Marketing</button>`;
  const chips = ruoloR === "addetto_marketing" ? chipsMarketing : (ruolo === "admin" || ruolo === "manager") ? chipCampagne + chipsAdmin : chipsOperatore;

  app.innerHTML = `
<style>
/* Reset page layout per Tony */
.page-header { display: none !important; }
.page { padding: 0 !important; margin: 0 !important; }
#footer-root { display: none !important; }

.chat-shell {
  position: fixed;
  top: 60px;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  background: #e5ddd5;
  overflow: hidden;
  z-index: 50;
}

.chat-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding: 10px 16px;
  background: #0E5A7A;
  color: #fff;
}

.chat-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chat-avatar-img {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  object-fit: cover;
}

.chat-name { font-size: 15px; font-weight: 700; }
.chat-status { font-size: 11px; opacity: 0.85; }

.chat-messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  -webkit-overflow-scrolling: touch;
}

.msg-row {
  display: flex;
  gap: 8px;
  align-items: flex-end;
}

.msg-row.user { flex-direction: row-reverse; }

.msg-avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}

.msg-bubble {
  max-width: 80%;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
  background: white;
  box-shadow: 0 1px 2px rgba(0,0,0,0.1);
}

.msg-row.user .msg-bubble { background: #dcf8c6; }

.msg-meta {
  font-size: 10px;
  color: #6b7280;
  text-align: right;
  margin-top: 4px;
}

.msg-voice-badge {
  font-size: 10px;
  background: rgba(14,90,122,0.1);
  color: #0E5A7A;
  border-radius: 999px;
  padding: 2px 7px;
  margin-right: 5px;
}

.msg-action-card {
  margin-top: 8px;
  background: rgba(14,90,122,0.08);
  border: 1px solid rgba(14,90,122,0.2);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
  color: #0E5A7A;
}

.chat-quick-actions {
  flex-shrink: 0;
  display: flex;
  gap: 7px;
  padding: 7px 10px calc(7px + env(safe-area-inset-bottom, 0px));
  overflow-x: auto;
  background: #f8fafc;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.chat-quick-actions::-webkit-scrollbar { display: none; }

.chat-chip {
  border: none;
  background: white;
  padding: 7px 11px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 1px 3px rgba(0,0,0,0.1);
  flex-shrink: 0;
}

#voice-transcript-bar {
  flex-shrink: 0;
  padding: 7px 14px;
  background: #fff3cd;
  font-size: 12px;
  color: #856404;
  border-top: 1px solid #ffc107;
  display: none;
}

.chat-input-bar {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 10px 8px;
  background: #f0f2f5;
}
.chat-input-tasti {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  align-items: center;
}

#chat-input {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid #ccc;
  font-size: 17px;
  min-height: 84px;
  max-height: 200px;
  overflow-y: auto;
  line-height: 1.4;
}

.chat-send-btn {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  border: none;
  background: #0E5A7A;
  color: white;
  font-size: 17px;
  cursor: pointer;
  flex-shrink: 0;
}

.chat-mic-btn {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  border: none;
  background: white;
  font-size: 18px;
  cursor: pointer;
  flex-shrink: 0;
  box-shadow: 0 1px 3px rgba(0,0,0,0.15);
}

.chat-mic-btn.recording {
  background: #dc2626;
  animation: pulse-mic 1s infinite;
}

@keyframes pulse-mic {
  0%, 100% { box-shadow: 0 0 0 0 rgba(220,38,38,0.4); }
  50% { box-shadow: 0 0 0 8px rgba(220,38,38,0); }
}
</style>

<div class="chat-shell">

  <div class="chat-header">
    <div class="chat-header-left">
      <img src="${TONY_AVATAR}" class="chat-avatar-img"/>
      <div>
        <div class="chat-name">Tony</div>
        <div class="chat-status" id="tony-status">Assistente operativo</div>
      </div>
    </div>
    <div style="margin-left:auto;">
      ${(ruolo === "admin" || ruolo === "superadmin") ? '<button onclick="location.hash=\'#/tony-pagina\'" style="background:rgba(255,255,255,0.15);border:none;color:white;border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer;font-weight:600;margin-right:6px;">📊 Tony</button>' : ""}
      ${(ruolo === "admin" || ruolo === "superadmin") ? '<button id="btn-memoria" style="background:rgba(255,255,255,0.15);border:none;color:white;border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer;font-weight:600;">🧠 Memoria</button>' : ""}
    </div>
  </div>

  <!-- PANNELLO MEMORIA -->
  <div id="memoria-panel" style="display:none;position:absolute;top:60px;left:0;right:0;bottom:0;background:white;z-index:100;overflow-y:auto;flex-direction:column;">
    <div style="background:#0E5A7A;color:white;padding:14px 16px;display:flex;align-items:center;gap:10px;">
      <button id="btn-chiudi-memoria" style="background:rgba(255,255,255,0.2);border:none;color:white;border-radius:6px;padding:4px 10px;cursor:pointer;">← Torna</button>
      <span style="font-weight:700;font-size:15px;">🧠 Cosa sa Tony del tuo locale</span>
    </div>
    <div style="padding:16px;">
      <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;padding:14px;margin-bottom:16px;">
        <div style="font-size:13px;font-weight:700;color:#0E5A7A;margin-bottom:8px;">💡 Dettatura guidata</div>
        <div style="font-size:12px;color:#374151;margin-bottom:12px;">Tony farà domande per conoscere meglio il tuo locale. Rispondi liberamente — salverà tutto automaticamente.</div>
        <button id="btn-avvia-dettatura" style="background:#0E5A7A;color:white;border:none;border-radius:8px;padding:10px 18px;font-size:13px;font-weight:700;cursor:pointer;width:100%;">🎙️ Avvia dettatura guidata</button>
      </div>
      ${(ruolo === "admin" || ruolo === "superadmin") ? `<a href="#/tony-cervello" style="display:block;background:#eef6f3;border:1px solid #1f6f5c;border-radius:10px;padding:12px 14px;margin-bottom:16px;text-decoration:none;color:#1f6f5c;">
        <div style="font-size:13px;font-weight:800;">📘 Regole del locale e formazione</div>
        <div style="font-size:12px;color:#374151;margin-top:4px;">Le regole che la barra Cerca e Tony usano per rispondere, quelle valide per tutti e la formazione. Qui le cambi per il tuo locale.</div>
      </a>` : ""}
      <div style="font-size:13px;font-weight:700;color:#374151;margin-bottom:10px;">📋 Ricordi salvati</div>
      <div id="memoria-lista">
        <div style="color:#9ca3af;font-size:13px;text-align:center;padding:20px;">Caricamento...</div>
      </div>
    </div>
  </div>

  <div id="chat-messages" class="chat-messages"></div>

  <div id="voice-transcript-bar">
    🎤 <span id="voice-transcript-text">Trascrizione in corso...</span>
  </div>

  <!-- la casella per scrivere sta sopra alle domande pronte, ed e' grande -->
  <div class="chat-input-bar">
    <div id="chat-foto-anteprima" style="display:none;align-items:center;gap:8px;font-size:13px;color:#0E5A7A;font-weight:700;"></div>
    <textarea id="chat-input" rows="3" placeholder="Scrivi a Tony..."></textarea>
    <div class="chat-input-tasti">
      <input id="chat-foto-file" type="file" accept="image/*" multiple style="display:none">
      <button id="chat-foto" class="chat-mic-btn" title="Fai vedere una foto a Tony">📷</button>
      <button id="chat-mic" class="chat-mic-btn" title="Parla con Tony">🎤</button>
      <button id="chat-tts" class="chat-mic-btn" title="Attiva voce Tony" style="font-size:18px;opacity:0.4;" aria-pressed="false">🔊</button>
      <button id="chat-send" class="chat-send-btn">➤</button>
    </div>
  </div>

  <div class="chat-quick-actions">${chips}</div>

</div>
`;

  initChat(ruolo);
}

// ── Utilities ──────────────────────────────────────────

function getNowTime() {
  return new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function scrollBottom() {
  const c = document.getElementById("chat-messages");
  if (c) c.scrollTop = c.scrollHeight;
}

function setStatus(text) {
  const el = document.getElementById("tony-status");
  if (el) el.textContent = text;
}

function oggettoRicettaATesto(o) {
  const parts = [];
  if (o.Nome || o.nome) parts.push(String(o.Nome || o.nome));
  const ing = o.Ingredienti || o.ingredienti;
  if (ing && typeof ing === "object" && !Array.isArray(ing)) {
    parts.push("\nIngredienti:");
    for (const k of Object.keys(ing)) parts.push("- " + k + ": " + ing[k]);
  } else if (Array.isArray(ing)) {
    parts.push("\nIngredienti:");
    ing.forEach(i => parts.push("- " + (typeof i === "string" ? i : JSON.stringify(i))));
  }
  const proc = o.Procedimento || o.procedimento;
  if (Array.isArray(proc)) {
    parts.push("\nProcedimento:");
    proc.forEach((p, i) => parts.push((i + 1) + ". " + p));
  } else if (typeof proc === "string" && proc.trim()) {
    parts.push("\nProcedimento:\n" + proc);
  }
  return parts.length ? parts.join("\n") : JSON.stringify(o);
}

function puliscilReply(raw) {
  if (raw == null) return "";
  let val = raw;
  if (typeof val === "string") {
    const s = val.trim();
    if (s.startsWith("{") && s.endsWith("}")) {
      try { val = JSON.parse(s); } catch { return val; }
    } else {
      return val;
    }
  }
  if (val && typeof val === "object") {
    if (typeof val.reply === "string") return val.reply;
    return oggettoRicettaATesto(val);
  }
  return String(val);
}

// Formattazione leggera delle risposte: grassetto, titoli, elenchi.
// Il testo viene prima messo in sicurezza (niente HTML dall'esterno).
function tonyFormatta(testo) {
  const esc = String(testo == null ? "" : testo)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let h = esc;
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, "$1<em>$2</em>");
  h = h.replace(/^#{1,4}\s?(.+)$/gm, '<div style="font-weight:700;margin:10px 0 4px;">$1</div>');
  h = h.replace(/^\s*[-•]\s+(.+)$/gm, '<div style="margin:3px 0 3px 12px;">• $1</div>');
  h = h.replace(/^\s*(\d+)[.)]\s+(.+)$/gm, '<div style="margin:5px 0 5px 6px;"><strong>$1.</strong> $2</div>');
  // le righe di elenco sono gia' blocchi: gli a-capo attaccati a un blocco
  // diventavano <br> in piu' e sul telefono lasciavano buchi enormi tra le voci
  h = h.replace(/\n+(<div)/g, "$1");
  h = h.replace(/(<\/div>)\n{2,}/g, '$1<div style="height:8px;"></div>');
  h = h.replace(/(<\/div>)\n/g, "$1");
  h = h.replace(/\n{3,}/g, "\n\n");
  return h.replace(/\n/g, "<br>");
}

function addMessage(text, type, opts = {}) {
  const container = document.getElementById("chat-messages");
  if (!container) return null;

  const row = document.createElement("div");
  row.className = `msg-row ${type}`;

  const avatar = document.createElement("img");
  avatar.className = "msg-avatar";
  avatar.src = type === "ai" ? TONY_AVATAR : USER_AVATAR;
  row.appendChild(avatar);

  const bubble = document.createElement("div");
  bubble.className = "msg-bubble";

  if (opts.isVoice) {
    const badge = document.createElement("span");
    badge.className = "msg-voice-badge";
    badge.textContent = "🎤 vocale";
    bubble.appendChild(badge);
  }

  const span = document.createElement("span");
  if (type === "ai") span.innerHTML = tonyFormatta(text);
  else span.textContent = text;
  bubble.appendChild(span);

  if (opts.fonte === "cucina") {
    const passa = document.createElement("button");
    passa.textContent = "📋 Porta in Crea Ricetta";
    passa.style.cssText = "margin-top:10px;background:linear-gradient(135deg,#7c3aed,#c026d3);color:#fff;border:none;border-radius:10px;padding:9px 14px;font-size:13px;font-weight:700;cursor:pointer;display:block;";
    passa.onclick = () => {
      window.__tonyRicettaHandoff = (conversation || [])
        .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
        .slice(-20);
      location.hash = "#/crea-ricetta";
    };
    bubble.appendChild(passa);
  }

  // una scheda per ogni azione di Tony (puo' proporne piu' d'una nello stesso messaggio)
  const listaAzioni = (Array.isArray(opts.azioni) && opts.azioni.length) ? opts.azioni : (opts.azione ? [opts.azione] : []);
  const pulsantiConferma = [];
  for (const azX of listaAzioni) {
  // Tony ha gia' fatto l'azione (es. produzione aperta): esito + pulsante per andarci
  if (azX && azX.fatto) {
    const card = document.createElement("div");
    card.style.cssText = "margin-top:10px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:12px;padding:10px;";
    const t = document.createElement("div");
    t.style.cssText = "font-weight:700;color:#047857;";
    t.textContent = azX.riepilogo || "Fatto.";
    card.appendChild(t);
    if (azX.link) {
      const vai = document.createElement("button");
      vai.textContent = azX.link.includes("preparazioni") ? "▶ Apri la lavorazione" : "Apri";
      vai.style.cssText = "margin-top:8px;background:#0E5A7A;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-weight:800;";
      vai.onclick = () => { location.hash = azX.link; };
      card.appendChild(vai);
    }
    if (azX.anteprima) {
      // anteprima di una campagna gia' creata: solo un pulsante, niente da confermare
      const an = document.createElement("button");
      an.textContent = "👁 Anteprima";
      an.style.cssText = "display:block;width:100%;margin-top:8px;background:#7a3b1d;color:#fff;border:0;border-radius:10px;padding:12px 16px;font-weight:800;";
      an.onclick = () => { window.open(azX.anteprima, "_blank"); };
      card.appendChild(an);
    }
    bubble.appendChild(card);
  }

  // Tony propone una modifica: scheda con Conferma / Annulla (si salva solo col tocco)
  if (azX && azX.firma) {
    const card = document.createElement("div");
    card.style.cssText = "margin-top:10px;border:1px solid #bfdbfe;background:#eff6ff;border-radius:12px;padding:10px;";
    const t = document.createElement("div");
    t.style.cssText = "font-weight:700;color:#0E5A7A;margin-bottom:8px;white-space:pre-wrap;";
    t.textContent = azX.riepilogo || "Modifica proposta";
    const ok = document.createElement("button");
    const isPost = azX.tipo === "post";
    const etichettaOk = isPost ? (azX.dati && azX.dati.quando === "ora" ? "📤 Pubblica ora" : "🗓️ Programma") : "✅ Conferma";
    ok.textContent = etichettaOk;
    ok.style.cssText = "background:#0E5A7A;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-weight:800;margin-right:8px;";
    const no = document.createElement("button");
    no.textContent = "Annulla";
    no.style.cssText = "background:#e2e8f0;color:#0f172a;border:0;border-radius:10px;padding:10px 16px;font-weight:700;";
    no.onclick = () => { card.innerHTML = "<span style='color:#64748b'>Annullato.</span>"; };
    ok.onclick = async () => {
      ok.disabled = true; no.disabled = true; ok.textContent = "Salvo…";
      try {
        const supaAuth = window.supabaseClient || window.supabase;
        const ses = await supaAuth?.auth?.getSession();
        const tok = ses?.data?.session?.access_token || "";
        const r = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/" + (azX.tipo === "campagna_pro" ? "tony-campagne-pro" : (azX.tipo === "campagna" || azX.tipo === "stato_campagna" || azX.tipo === "post" || azX.tipo === "parole_google") ? "tony-campagne-chat" : (azX.tipo === "modello_whatsapp" || azX.tipo === "attiva_modello_whatsapp") ? "tony-messaggi" : (azX.tipo === "sondaggio" || azX.tipo === "regali_sondaggio") ? "tony-sondaggi-chat" : "tony"), {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tok}`, "apikey": tok },
          body: JSON.stringify({ azienda_id: window.state?.azienda?.id, sede_id: window.state?.sedeAttiva?.id || null,
            ruolo: window.state?.ruolo || "operatore", conferma: azX }),
        });
        const j = await r.json().catch(() => ({}));
        card.innerHTML = "";
        const esito = document.createElement("div");
        esito.style.cssText = "font-weight:700;color:" + (j.success ? "#047857" : "#b91c1c") + ";";
        esito.textContent = j.reply || j.error || "Non riuscito.";
        card.appendChild(esito);
        if (j.success && j.link) {
          const vai = document.createElement("button");
          vai.textContent = j.link.includes("bo-sito") ? "🌐 Metti online il sito" : j.link.includes("bo-template") ? "📣 Apri le campagne" : j.link.includes("preparazioni") ? "▶ Apri la lavorazione" : "📋 Apri il planning";
          vai.style.cssText = "margin-top:8px;background:#0E5A7A;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-weight:800;";
          vai.onclick = () => { location.hash = j.link; };
          card.appendChild(vai);
        }
        if (j.success && j.landing) {
          const lp = document.createElement("button");
          lp.textContent = isPost ? "👁 Vedi il post" : "👁 Vedi la landing";
          lp.style.cssText = "margin:8px 0 0 8px;background:#7a3b1d;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-weight:800;";
          lp.onclick = () => { window.open(j.landing, "_blank"); };
          card.appendChild(lp);
        }
      } catch (e) {
        ok.disabled = false; no.disabled = false; ok.textContent = etichettaOk;
        alert("Non riesco a contattare Tony: riprova.");
      }
    };
    if (isPost && azX.anteprima) {
      // post della pagina: si vede subito la foto che uscira', sopra il testo
      const img = document.createElement("img");
      img.src = azX.anteprima; img.alt = "Foto del post";
      img.style.cssText = "display:block;width:100%;max-height:320px;object-fit:cover;border-radius:10px;margin-bottom:8px;";
      card.append(img, t, ok, no);
    } else if (azX.anteprima) {
      // anteprima di cio' che Tony ha preparato (post Meta, Google, landing), PRIMA di confermare
      const an = document.createElement("button");
      an.textContent = "👁 Anteprima";
      an.style.cssText = "display:block;width:100%;margin:10px 0 8px;background:#7a3b1d;color:#fff;border:0;border-radius:10px;padding:12px 16px;font-weight:800;";
      an.onclick = () => { window.open(azX.anteprima, "_blank"); };
      card.append(t, an, ok, no);
    } else {
      card.append(t, ok, no);
    }
    pulsantiConferma.push(ok);
    bubble.appendChild(card);
  }

  }
  if (pulsantiConferma.length > 1) {
    const tutte = document.createElement("button");
    tutte.textContent = "✅ Conferma tutte (" + pulsantiConferma.length + ")";
    tutte.style.cssText = "margin-top:10px;width:100%;background:#047857;color:#fff;border:0;border-radius:10px;padding:12px 16px;font-weight:800;";
    tutte.onclick = async () => { tutte.disabled = true; for (const b of pulsantiConferma) { if (!b.disabled) { b.click(); await new Promise((r) => setTimeout(r, 900)); } } tutte.remove(); };
    bubble.appendChild(tutte);
  }

  if (opts.action && opts.actionExecuted) {
    const card = document.createElement("div");
    card.className = "msg-action-card";
    card.textContent = "✅ " + opts.action.type.replace(/_/g, " ");
    bubble.appendChild(card);
  }

  const meta = document.createElement("div");
  meta.className = "msg-meta";
  meta.textContent = getNowTime();
  bubble.appendChild(meta);

  row.appendChild(bubble);
  container.appendChild(row);
  scrollBottom();
  return bubble;
}

// ── Briefing personalizzato per ruolo ──────────────────

function getBriefingPrompt(ruolo) {
  const user = window.state?.user;
  const dipendente = window.state?.dipendente;
  const nome = dipendente?.nome || user?.user_metadata?.nome || "collega";
  const profiloAI = dipendente?.profilo_ai || {};

  if (ruolo === "operatore") {
    const obiettivi = profiloAI.obiettivi_personali || profiloAI.obiettivi_professionali || "";
    const energia = profiloAI.energia || "";
    const ruoloTarget = profiloAI.ruolo_target || "";

    return `Fai un briefing personalizzato per ${nome}, ruolo operatore.
NON mostrare ricavi, margini o dati economici — non sono di sua competenza.
Mostragli: cosa produrre oggi, cosa spingere in sala, eventuali sottoscorte operative.
${obiettivi ? `I suoi obiettivi personali sono: ${obiettivi}.` : ""}
${energia ? `Si sente così al lavoro: ${energia}.` : ""}
${ruoloTarget ? `Vuole diventare: ${ruoloTarget}.` : ""}
Valuta il suo rendimento in base ai dati di produzione e sala disponibili.
Se il rendimento è positivo, complimentati e dai un rinforzo motivazionale caldo e diretto.
Se ci sono aree di miglioramento, incoraggialo con tono positivo e dai suggerimenti pratici.
Sii come un coach, non un capo. Parla in prima persona rivolgendoti a lui/lei.`;
  }

  if (ruolo === "manager") {
    return `Dammi il briefing operativo completo di oggi per il manager.
Includi: vendite, costo lavoro, produzione consigliata, magazzino, eventi imminenti.
Evidenzia le priorità urgenti e le opportunità di oggi.`;
  }

  // admin / default
  return "Dammi il briefing operativo completo di oggi con tutti i KPI.";
}

function getObiettiviPrompt() {
  const dipendente = window.state?.dipendente;
  const profiloAI = dipendente?.profilo_ai || {};
  const nome = dipendente?.nome || "collega";
  const obiettivi = profiloAI.obiettivi_personali || profiloAI.obiettivi_professionali || "";
  const ruoloTarget = profiloAI.ruolo_target || "";
  const crescita = profiloAI.crescita || profiloAI.tipo_crescita || "";

  return `Parla con ${nome} dei suoi obiettivi di crescita professionale.
${obiettivi ? `Obiettivi dichiarati: ${obiettivi}.` : "Non ha ancora dichiarato obiettivi specifici — chiediglieli."}
${ruoloTarget ? `Vuole diventare: ${ruoloTarget}.` : ""}
${crescita ? `Area di crescita: ${crescita}.` : ""}
Dammi consigli pratici su come può migliorare nel suo ruolo attuale e avvicinarsi ai suoi obiettivi.
Sii motivante, diretto e concreto. NON mostrare dati economici.`;
}


function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderChart(chart) {
  const container = document.getElementById("chat-messages");
  if (!container || !chart?.labels || !chart?.data) return;
  const box = document.createElement("div");
  box.className = "chart-box";
  box.style.cssText = "width:100%;max-width:600px;margin-top:8px;";
  const canvas = document.createElement("canvas");
  box.appendChild(canvas);
  container.appendChild(box);
  new Chart(canvas, {
    type: "bar",
    data: {
      labels: chart.labels,
      datasets: [{ label: chart.label || "Vendite", data: chart.data, backgroundColor: "rgba(14,90,122,0.7)", borderRadius: 6 }]
    },
    options: { responsive: true, plugins: { legend: { display: false } } }
  });
  scrollBottom();
}

// ── Context DB — dati reali per Tony ──────────────────────────────────────
async function buildRicettaContext(messages) {
  try {
    const supa = window.supabaseClient || window.supabase;
    const aziendaId = window.state?.azienda?.id;
    if (!aziendaId) return null;
    const lastUser = [...(messages || [])].reverse().find(m => m && m.role === "user");
    const txt = String(lastUser?.content || "").toLowerCase();
    if (!txt) return null;
    const triggers = ["ricetta", "come si prepar", "come si fa", "come preparo", "ingredienti", "procedimento"];
    if (!triggers.some(t => txt.includes(t))) return null;

    const { data: ricette } = await supa.from("ricette").select("id,nome,tipo_ricetta").eq("azienda_id", aziendaId).limit(400);
    const match = (ricette || [])
      .filter(r => r.nome && txt.includes(String(r.nome).toLowerCase()))
      .sort((a, b) => String(b.nome).length - String(a.nome).length);
    if (!match.length) return null;

    // Tra i match con lo stesso nome, preferisci quello con più ingredienti registrati
    let scelta = null, maxIng = -1;
    for (const r of match.slice(0, 6)) {
      const { count } = await supa.from("ricetta_ingredienti").select("id", { count: "exact", head: true }).eq("ricetta_id", r.id);
      if ((count || 0) > maxIng) { maxIng = count || 0; scelta = r; }
    }
    if (!scelta) scelta = match[0];

    const [ingsRes, fasiRes, outRes] = await Promise.all([
      supa.from("ricetta_ingredienti").select("nome_prodotto,quantita,unita_misura").eq("ricetta_id", scelta.id),
      supa.from("ricette_preparazione_fasi").select("ordine,nome_fase,descrizione_operativa,durata_min,temperatura").eq("ricetta_id", scelta.id).order("ordine"),
      supa.from("ricette_output").select("peso_finale,unita_misura").eq("ricetta_id", scelta.id).limit(1),
    ]);
    const ings = ingsRes.data || [], fasi = fasiRes.data || [], out = outRes.data || [];

    const fasiValide = fasi.filter(f => (f.nome_fase && String(f.nome_fase).trim()) || (f.descrizione_operativa && String(f.descrizione_operativa).trim()));

    let t = "RICETTA UFFICIALE DEL NOSTRO LOCALE.\n";
    t += "ISTRUZIONI PER LA RISPOSTA:\n";
    t += "- Rispondi in testo SEMPLICE e discorsivo. NIENTE JSON, niente parentesi graffe, niente virgolette di struttura.\n";
    t += "- Usa SOLO le informazioni qui sotto. NON inventare quantità, ingredienti, tempi, temperature o passaggi non presenti.\n";
    t += "- Se il procedimento non è registrato, dillo chiaramente (\"il procedimento non è ancora stato inserito nella scheda\") e invita ad aggiungerlo. NON inventarlo.\n\n";
    t += "Nome: " + scelta.nome + (scelta.tipo_ricetta ? " (" + scelta.tipo_ricetta + ")" : "") + "\n";
    if (out[0] && out[0].peso_finale != null) t += "Resa: " + out[0].peso_finale + " " + (out[0].unita_misura || "") + "\n";
    t += "Ingredienti:\n" + (ings.length ? ings.map(i => "- " + i.nome_prodotto + ": " + i.quantita + " " + (i.unita_misura || "")).join("\n") : "- (nessun ingrediente registrato)") + "\n";
    if (fasiValide.length) {
      t += "Procedimento:\n" + fasiValide.map((f, i) => (i + 1) + ". " + (f.nome_fase || "Fase") + (f.descrizione_operativa ? ": " + f.descrizione_operativa : "")).join("\n") + "\n";
    } else {
      t += "Procedimento: NON ancora inserito nella scheda — non inventarlo, di' che va aggiunto.\n";
    }
    return t;
  } catch (e) { console.warn("buildRicettaContext:", e); return null; }
}

async function buildContextDB() {  const supa = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const sedeId = window.state?.sedeAttiva?.id || null;
  if (!supa || !aziendaId) return "";

  try {
    const oggi = new Date().toISOString().split("T")[0];
    const ieri = new Date(Date.now() - 86400000).toISOString().split("T")[0];
    const sett = new Date(Date.now() - 7 * 86400000).toISOString().split("T")[0];
    const mese = new Date(Date.now() - 30 * 86400000).toISOString().split("T")[0];

    const [prenOggi, prenSett, prenMese, analyt, prenotazioni, hotelOggi, hotelSett, hotelProssimi] = await Promise.all([
      // Prenotazioni ristorante oggi
      supa.from("prenotazioni_tavoli")
        .select("id,coperti,stato,ora,canale,nome_cliente:cliente_nome")
        .eq("azienda_id", aziendaId)
        .eq("data", oggi)
        .neq("stato", "annullata")
        .order("ora"),

      // Prenotazioni ristorante settimana
      supa.from("prenotazioni_tavoli")
        .select("id,coperti,stato,canale,data")
        .eq("azienda_id", aziendaId)
        .gte("data", sett)
        .neq("stato", "annullata"),

      // Prenotazioni ristorante mese
      supa.from("prenotazioni_tavoli")
        .select("id,coperti")
        .eq("azienda_id", aziendaId)
        .gte("data", mese)
        .neq("stato", "annullata"),

      // Analytics ultimi 7 giorni
      supa.from("page_analytics")
        .select("tipo,elemento,device,utm_source,created_at")
        .eq("azienda_id", aziendaId)
        .gte("created_at", sett + "T00:00:00"),

      // Prossime prenotazioni ristorante
      supa.from("prenotazioni_tavoli")
        .select("data,ora,coperti,stato,nome_cliente:cliente_nome,canale")
        .eq("azienda_id", aziendaId)
        .gte("data", oggi)
        .neq("stato", "annullata")
        .order("data").order("ora")
        .limit(10),

      // Hotel — arrivi/partenze oggi
      supa.from("hotel_prenotazioni")
        .select("id,ospite_nome,ospite_cognome,data_checkin,data_checkout,stato,hotel_camere(nome),notti,adulti,colazione_inclusa,saldo_residuo,note_ospite")
        .eq("azienda_id", aziendaId)
        .or(`data_checkin.eq.${oggi},data_checkout.eq.${oggi}`)
        .neq("stato", "annullata"),

      // Hotel — prenotazioni settimana
      supa.from("hotel_prenotazioni")
        .select("id,stato,notti,prezzo_totale,data_checkin,data_checkout")
        .eq("azienda_id", aziendaId)
        .gte("data_checkin", sett)
        .neq("stato", "annullata"),

      // Hotel — prossimi arrivi (7 giorni)
      supa.from("hotel_prenotazioni")
        .select("ospite_nome,ospite_cognome,data_checkin,data_checkout,hotel_camere(nome),adulti,stato,saldo_residuo,checkin_online_completato")
        .eq("azienda_id", aziendaId)
        .gte("data_checkin", oggi)
        .neq("stato", "annullata")
        .order("data_checkin")
        .limit(7),
    ]);

    // Elabora prenotazioni oggi
    const prenOggiData = prenOggi.data || [];
    const copertiOggi = prenOggiData.reduce((s, p) => s + (p.coperti || 0), 0);
    const prenOggiDettaglio = prenOggiData.map(p =>
      `  - ${p.ora?.slice(0,5) || "?"} · ${p.nome_cliente || "N/D"} · ${p.coperti} cop. · ${p.stato}`
    ).join("\n") || "  Nessuna prenotazione";

    // Elabora settimana
    const prenSettData = prenSett.data || [];
    const copertiSett = prenSettData.reduce((s, p) => s + (p.coperti || 0), 0);
    const canaliSett = {};
    prenSettData.forEach(p => { canaliSett[p.canale || "?"] = (canaliSett[p.canale || "?"] || 0) + 1; });

    // Elabora mese
    const prenMeseData = prenMese.data || [];
    const copertiMese = prenMeseData.reduce((s, p) => s + (p.coperti || 0), 0);

    // Elabora analytics
    const analytData = analyt.data || [];
    const visite = analytData.filter(r => r.tipo === "view").length;
    const abbandoni = analytData.filter(r => r.tipo === "abbandono").length;
    const mobile = analytData.filter(r => r.tipo === "view" && r.device === "mobile").length;
    const fonti = {};
    analytData.filter(r => r.tipo === "view").forEach(r => {
      const src = r.utm_source || "diretto";
      fonti[src] = (fonti[src] || 0) + 1;
    });
    const fontiTop = Object.entries(fonti).sort((a,b) => b[1]-a[1]).slice(0,3).map(([k,v]) => `${k}:${v}`).join(", ");

    // Prossime prenotazioni
    const prossime = (prenotazioni.data || []).slice(0, 5).map(p =>
      `  - ${p.data} ${p.ora?.slice(0,5)||""} · ${p.nome_cliente||"N/D"} · ${p.coperti} cop.`
    ).join("\n") || "  Nessuna";

    const convRate = visite > 0 ? Math.round((prenSettData.length / visite) * 100) : 0;

    // ── HOTEL ──
    const hotelOggiData = hotelOggi.data || [];
    const arriviOggi  = hotelOggiData.filter(p => p.data_checkin === oggi);
    const partenzeOggi = hotelOggiData.filter(p => p.data_checkout === oggi);
    const inCasaOggi  = hotelOggiData.filter(p => p.stato === 'checkin');
    const hotelSettData = hotelSett.data || [];
    const hotelProssimiData = hotelProssimi.data || [];
    const incassoHotelSett = hotelSettData.reduce((s,p) => s + parseFloat(p.prezzo_totale||0), 0);

    const arriviDettaglio = arriviOggi.map(p =>
      `  - ${p.ospite_nome} ${p.ospite_cognome} | Camera: ${p.hotel_camere?.nome||'?'} | ${p.notti}n · ${p.adulti} pers.${p.colazione_inclusa?' · 🍳 colazione':''}${p.saldo_residuo>0?` · 💰 saldo €${parseFloat(p.saldo_residuo).toFixed(2)}`:''}${p.checkin_online_completato===false?' · ⚠️ check-in online NON completato':''}`
    ).join('\n') || '  Nessun arrivo';

    const partenzeDettaglio = partenzeOggi.map(p =>
      `  - ${p.ospite_nome} ${p.ospite_cognome} | Camera: ${p.hotel_camere?.nome||'?'}${p.saldo_residuo>0?` | 💰 saldo da riscuotere €${parseFloat(p.saldo_residuo).toFixed(2)}`:''}`
    ).join('\n') || '  Nessuna partenza';

    const prossimiArrivi = hotelProssimiData.slice(0,5).map(p =>
      `  - ${p.data_checkin} · ${p.ospite_nome} ${p.ospite_cognome} | ${p.hotel_camere?.nome||'?'} | ${p.adulti} pers.${p.saldo_residuo>0?` | saldo €${parseFloat(p.saldo_residuo).toFixed(2)}`:''}`
    ).join('\n') || '  Nessuno';

    const hotelSection = (arriviOggi.length || partenzeOggi.length || hotelProssimiData.length) ? `
🏨 HOTEL — OGGI (${oggi}):
  Arrivi: ${arriviOggi.length} ospiti
${arriviDettaglio}
  Partenze: ${partenzeOggi.length} ospiti
${partenzeDettaglio}
  In struttura: ${inCasaOggi.length} ospiti

🏨 HOTEL — PROSSIMI ARRIVI:
${prossimiArrivi}

🏨 HOTEL — SETTIMANA:
  ${hotelSettData.length} prenotazioni · Incasso: €${incassoHotelSett.toFixed(2)}
` : '';

    return `
--- DATI REALI AGGIORNATI (${new Date().toLocaleString("it-IT")}) ---

📅 PRENOTAZIONI OGGI (${oggi}):
  Totale: ${prenOggiData.length} prenotazioni · ${copertiOggi} coperti
${prenOggiDettaglio}

📊 SETTIMANA (ultimi 7 giorni):
  ${prenSettData.length} prenotazioni · ${copertiSett} coperti
  Canali: ${Object.entries(canaliSett).map(([k,v]) => `${k}:${v}`).join(", ") || "N/D"}

📆 MESE (ultimi 30 giorni):
  ${prenMeseData.length} prenotazioni · ${copertiMese} coperti

🔜 PROSSIME PRENOTAZIONI:
${prossime}

📈 ANALYTICS SITO/FORM (ultimi 7 giorni):
  Visite form: ${visite} · Mobile: ${mobile} (${visite ? Math.round(mobile/visite*100) : 0}%)
  Abbandoni: ${abbandoni} · Conversione: ${convRate}%
  Fonti traffico: ${fontiTop || "N/D"}
${hotelSection}
--- FINE DATI REALI ---`;

  } catch(e) {
    console.warn("buildContextDB error:", e);
    return "";
  }
}

// ── API Tony ───────────────────────────────────────────

// ── Tony analizza e sistema le campagne (solo admin e addetto marketing) ──────────
// Da solo esclude le ricerche sbagliate e aggiunge parole chiave simili a quelle che funzionano;
// budget, tetto per clic e pause arrivano come proposte con Approva / No.
function puoCampagne() {
  const r = String(window.state?.ruoloRaw || window.state?.ruolo || "").toLowerCase();
  return ["admin", "superadmin", "addetto_marketing"].includes(r) || window.state?.ruolo === "admin";
}
function isAnalisiCampagne(t) {
  return /(analizz|sistem|ottimizz|controll|guard|risultat|andament|com[e']? vanno|come va)/i.test(t || "") && /campagn/i.test(t || "");
}
const TIPO_CAMP = { escludi: "🚫 Ricerca esclusa", parola: "➕ Parola chiave aggiunta", budget: "💶 Budget al giorno", cpc: "🎯 Tetto per clic", pausa: "⏸ Metti in pausa" };
async function chiamaTonyCampagne(body) {
  const supa = window.supabaseClient || window.supabase;
  const { data: { session } } = await supa.auth.getSession();
  const r = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/tony-campagne", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (session?.access_token || "") },
    body: JSON.stringify(Object.assign({ azienda_id: window.state?.azienda?.id }, body)),
  });
  return await r.json().catch(() => ({ success: false, error: "risposta non valida" }));
}
async function analizzaCampagne() {
  if (!puoCampagne()) { addMessage("L'analisi delle campagne la può fare solo l'amministratore o chi segue il marketing.", "ai"); return; }
  setStatus("⏳ Tony analizza le campagne...");
  const loading = addMessage("Sto leggendo le campagne degli ultimi 7 giorni: numeri, ricerche vere delle persone e cosa fanno sulla pagina. Ci vuole circa un minuto.", "ai");
  let j;
  try { j = await chiamaTonyCampagne({ azione: "analizza" }); } catch (e) { j = { success: false, error: e?.message }; }
  if (loading) loading.parentElement?.remove();
  setStatus("Assistente operativo");
  if (!j?.success) { addMessage("Non sono riuscito ad analizzare le campagne: " + (j?.error || "errore") + ".", "ai"); scrollBottom(); return; }
  if (j.vuoto) { addMessage("Non ci sono campagne accese da analizzare.", "ai"); scrollBottom(); return; }
  mostraAnalisiCampagne(j);
  const testo = "Analisi campagne " + (j.periodo?.da || "") + " - " + (j.periodo?.a || "") + ": " + (j.riepilogo || "");
  conversation.push({ role: "assistant", content: testo });
  salvaTonyMsg("assistant", testo);
  scrollBottom();
}
function mostraAnalisiCampagne(j) {
  const bolla = addMessage("**Campagne dal " + (j.periodo?.da || "") + " al " + (j.periodo?.a || "") + "**\n" + (j.riepilogo || ""), "ai");
  if (!bolla) return;
  const perCamp = {};
  (j.voci || []).forEach((v) => { (perCamp[v.campagna] = perCamp[v.campagna] || []).push(v); });
  Object.keys(perCamp).forEach((nome) => {
    const voci = perCamp[nome];
    const box = document.createElement("div");
    box.style.cssText = "margin-top:10px;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;background:#fff;";
    const nota = voci.find((v) => v.tipo === "nota");
    let html = '<div style="font-weight:800;font-size:14px;margin-bottom:4px;">' + escapeHtml(nome) + "</div>";
    if (nota) html += '<div style="font-size:13px;color:#475569;margin-bottom:6px;">' + escapeHtml(nota.motivo) + "</div>";
    voci.filter((v) => v.tipo === "escludi" || v.tipo === "parola").forEach((v) => {
      const st = v.stato === "applicato" ? "✅ fatto" : v.stato === "errore" ? "⚠️ non riuscito" : "🔍 prova";
      html += '<div style="font-size:13px;margin:3px 0;">' + TIPO_CAMP[v.tipo] + ": <b>" + escapeHtml(v.valore) + '</b> <span style="color:#64748b;">· ' + escapeHtml(v.motivo) + " · " + st + "</span></div>";
    });
    box.innerHTML = html;
    voci.filter((v) => ["budget", "cpc", "pausa"].includes(v.tipo)).forEach((v) => {
      const riga = document.createElement("div");
      riga.style.cssText = "margin-top:8px;padding:8px;border-radius:10px;background:#fef9c3;font-size:13px;";
      const val = v.tipo === "pausa" ? "" : (" <b>" + escapeHtml(v.valore) + " €</b>");
      riga.innerHTML = "<div>" + TIPO_CAMP[v.tipo] + val + ' <span style="color:#64748b;">· ' + escapeHtml(v.motivo) + "</span></div>";
      if (v.id && v.stato === "proposto") {
        const bt = document.createElement("div");
        bt.style.cssText = "display:flex;gap:8px;margin-top:6px;";
        const si = document.createElement("button"); si.textContent = "✅ Approva";
        si.style.cssText = "flex:1;border:0;border-radius:9px;padding:8px;background:#16a34a;color:#fff;font-weight:700;cursor:pointer;";
        const no = document.createElement("button"); no.textContent = "No";
        no.style.cssText = "flex:1;border:0;border-radius:9px;padding:8px;background:#e2e8f0;font-weight:700;cursor:pointer;";
        const decidi = async (approva) => {
          si.disabled = no.disabled = true; si.textContent = "…";
          const r = await chiamaTonyCampagne({ azione: "decidi", id: v.id, approva });
          bt.innerHTML = '<span style="font-weight:700;">' + (r?.success ? (approva ? "✅ Fatto su Google" : "Lasciato com'era") : ("⚠️ " + escapeHtml(r?.errore || r?.error || "non riuscito"))) + "</span>";
        };
        si.onclick = () => decidi(true); no.onclick = () => decidi(false);
        bt.appendChild(si); bt.appendChild(no); riga.appendChild(bt);
      } else if (v.stato === "simulato") {
        riga.innerHTML += '<div style="color:#64748b;margin-top:4px;">Solo simulazione</div>';
      }
      box.appendChild(riga);
    });
    bolla.appendChild(box);
  });
}

// ── Routing Meta Ads: messaggi su campagne/pubblicita vanno al motore marketing ──
let tonyMetaMode = false;
const META_KEYWORDS = ["campagn", "facebook", "instagram", " meta", "meta ", "sponsorizz", "inserzion", "pubblicit", "pubblica", " ads", "adset", "lookalike", "pixel", "promo", "landing", "2x1", "google ads", "adwords", "visitator", "statistich", "traffico", "chi ha visto", "chi ha guardato", "chi ha toccato", "visite alla pagina", "visite alle pagine", "visite alla landing", "visite alle landing", "visite sul sito"];

// durante una conversazione sulle campagne anche le risposte lunghe a voce (date, giorni, budget, turni...) restano allo specialista
function seguiCampagna(testo) {
  if (!tonyMetaMode) return false;
  const t = (testo || "").trim();
  return t.length <= 60 || (t.length <= 500 && /euro|budget|giorn|settiman|chilomet|\bkm\b|parti|inizi|domani|dopodomani|luned|marted|mercoled|gioved|venerd|sabato|domenica|cena|pranzo|foto|testo|titolo|annunci|\bmeta\b|google|conferm|accend|spegn|pausa|raggio|target|piatto|motivazion/i.test(t));
}

// analisi e campagne avanzate (concorrenti, budget, spesa, pubblici, richiamo, estero) vanno al secondo specialista: tony-campagne-pro
const PRO_RE = /concorrent|dove spend|quanto (ho )?spes|spesa (pubblicit|in pubblicit|su (meta|google|facebook|instagram)|per (le )?(campagn|ads|pubblicit|sponsor))|spendo|costa(no)? (di piu|troppo)|analizz|andament|come (stanno|vanno) andando|rend(e|ono)\b|clic|budget|pubblic[oi] (di|per|google|interess)|interess|segment|richiam|retarget|estero|stranier|lingu|paesi|demand gen|maps/;
const BASE_RE = /landing|piatto|coupon|\bpromo\b|menu business nuov|compleann|crea (una )?campagna (per|di) (il|la|un)/;
let tonyProMode = false;
function isProIntent(text) {
  const t = (text || "").toLowerCase();
  if (BASE_RE.test(t)) return false;
  return PRO_RE.test(t);
}
function isMetaIntent(text) {
  if (/lista (della |per la )?spesa|fare (la )?spesa|spesa (dei|per i) banchett|cosa (devo|c'?è da) (ordinare|comprare)|da ordinare|da comprare/i.test(text || "")) return false; // 03/12: la lista della spesa è del Tony generale, non delle campagne
  if (RE_SONDAGGI.test(text || "")) return false; // il sondaggio ha il suo specialista anche se si parla di promo
  const t = " " + (text || "").toLowerCase() + " ";
  // 11/11/2026: anche "fammi un post" va allo specialista, che ora sa preparare e pubblicare i post della pagina
  return META_KEYWORDS.some(k => t.includes(k)) || /\b(post|sito)\b/.test(t) || isProIntent(text);
}

async function callTonyMeta(messages) {
  const supabaseUrl = "https://cuhcscpvhypoaplcmtjk.supabase.co";
  const supaAuth = window.supabaseClient || window.supabase;
  const session = await supaAuth?.auth?.getSession();
  const token = session?.data?.session?.access_token || "";
  const msgs = (messages || []).filter(m => (m.role === "user" || m.role === "assistant") && typeof m.content === "string").slice(-12);
  // Tony specialista delle campagne (Meta + Google): propone con la scheda Conferma, la campagna nasce in pausa e si crea solo al tocco
  // Se lo specialista non risponde NON si cade piu' sul vecchio motore (parlava di "promo 2x1" e confondeva): si dice cosa e' successo.
  let causaSpec = "";
  try {
    const ctrlSpec = new AbortController();
    const tSpec = setTimeout(() => ctrlSpec.abort(), 110000);
    const ultimo = [...msgs].reverse().find(m => m.role === "user");
    const testoU = ultimo ? String(ultimo.content || "") : "";
    if (isProIntent(testoU)) tonyProMode = true;
    else if (BASE_RE.test(testoU.toLowerCase()) || testoU.length > 60) tonyProMode = false;
    const specialista = tonyProMode ? "tony-campagne-pro" : "tony-campagne-chat";
    // le foto allegate in chat (per esempio quella del post) partono con questo messaggio e poi si svuotano
    const fotoSpec = (window.__tonyFoti || []).slice(0, 6);
    if (fotoSpec.length) {
      window.__tonyFoti = []; window.__tonyFoto = null;
      const antS = document.getElementById("chat-foto-anteprima");
      if (antS) { antS.style.display = "none"; antS.innerHTML = ""; }
    }
    const rc = await fetch(`${supabaseUrl}/functions/v1/${specialista}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}`, "apikey": token },
      body: JSON.stringify({ azienda_id: window.state?.azienda?.id, sede_id: window.state?.sedeAttiva?.id || null, messages: msgs, immagini: fotoSpec }),
      signal: ctrlSpec.signal,
    });
    clearTimeout(tSpec);
    let jc = null;
    try { jc = await rc.json(); } catch (_) {}
    if (jc && jc.success !== false && jc.reply) return jc;
    causaSpec = "risposta " + rc.status + (jc ? " - " + String(jc.error || jc.message || jc.msg || "").slice(0, 140) : "");
  } catch (e) { causaSpec = e && e.name === "AbortError" ? "ha impiegato troppo tempo" : "connessione: " + (e && e.message ? e.message : e); }
  return { success: true, reply: "Non sono riuscito a far rispondere lo specialista delle campagne (" + causaSpec + "). Riprova tra un attimo: se succede ancora, mandami questa schermata.", fonte: "campagne", action: null };
  const res = await fetch(`${supabaseUrl}/functions/v1/meta-ads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}`, "apikey": token },
    body: JSON.stringify({ azienda_id: window.state?.azienda?.id, sede_id: window.state?.sedeAttiva?.id || null, sede_lat: window.state?.sedeAttiva?.latitudine || null, sede_lng: window.state?.sedeAttiva?.longitudine || null, azione: "tony_chat", messaggi: msgs })
  });
  const j = await res.json();
  if (!j.ok) {
    if (j.errore === "NESSUNA_CONNESSIONE" || j.errore === "TOKEN_MANCANTE") {
      return { success: true, reply: "Per gestire le campagne Meta devo prima essere collegato: vai in Marketing \u2192 \ud83d\udd17 Connessioni e collega la pagina e l'account pubblicitario del locale. Poi chiedimi pure!", action: null };
    }
    throw new Error(j.errore || "Errore motore marketing");
  }
  return { success: true, reply: j.risultato?.risposta || "...", action: null };
}

async function callTony(messages, audioBase64 = null, tipoMessaggio = null) {
  // Routing marketing: se si parla di campagne Meta, usa il motore dedicato (con fallback)
  if (!tipoMessaggio) {
    const lastUser = [...(messages || [])].reverse().find(m => m.role === "user");
    const testoMsg = typeof lastUser?.content === "string" ? lastUser.content : "";
    if (!audioBase64 && testoMsg && (isMetaIntent(testoMsg) || seguiCampagna(testoMsg))) {
      try {
        const rMeta = await callTonyMeta(messages);
        tonyMetaMode = true;
        return rMeta;
      } catch (e) {
        console.warn("Routing meta fallito, uso Tony standard:", e);
      }
    } else if (testoMsg) {
      tonyMetaMode = false;
    }
  }


  // Inietta dati reali DB nel sistema (solo se non è messaggio iniziale)
  let messagesConCtx = messages;
  if (tipoMessaggio !== "messaggio_iniziale") {
    const ctx = await buildContextDB();
    if (ctx) {
      // Inserisci il context come primo messaggio di sistema
      messagesConCtx = [
        { role: "user", content: ctx },
        { role: "assistant", content: "Perfetto, ho i dati aggiornati. Sono pronto a rispondere." },
        ...messages
      ];
    }
    // Se l'utente chiede una ricetta esistente, inietta quella REALE del locale
    const ricettaCtx = await buildRicettaContext(messages);
    if (ricettaCtx) {
      messagesConCtx = [
        { role: "user", content: ricettaCtx },
        { role: "assistant", content: "Ok, userò la ricetta ufficiale del vostro locale." },
        ...messagesConCtx
      ];
    }
  }

  const _linguaDip = window.state?.lingua || "it";
  const body = {
    messages: messagesConCtx,
    azienda_id: window.state?.azienda?.id,
    azienda: window.state?.azienda?.nome,
    sede_id: window.state?.sedeAttiva?.id || null,
    lat: window.state?.sedeAttiva?.latitudine,
    lon: window.state?.sedeAttiva?.longitudine,
    ruolo: window.state?.ruolo || "operatore",
    lingua: _linguaDip,
  };
  if (audioBase64) body.audio_base64 = audioBase64;
  if (tipoMessaggio) body.tipo_messaggio = tipoMessaggio;
  if (window.__tonySaluto) { body.saluto = true; window.__tonySaluto = false; }
  // foto allegata (etichetta, foglio, ricetta, piatto): parte con questa domanda e poi si svuota
  // 16/10/2026: piu' foto nello stesso messaggio (window.__tonyFoti); immagine_base64 resta la prima
  if ((window.__tonyFoti || []).length && !tipoMessaggio) {
    body.immagini = window.__tonyFoti.map((b) => ({ base64: b, tipo: "image/jpeg" }));
    body.immagine_base64 = window.__tonyFoti[0];
    body.immagine_tipo = "image/jpeg";
    window.__tonyFoti = []; window.__tonyFoto = null;
    const ant = document.getElementById("chat-foto-anteprima");
    if (ant) { ant.style.display = "none"; ant.innerHTML = ""; }
  }

  // Fetch diretto con timeout 60s invece di supabase.functions.invoke
  const supabaseUrl = "https://cuhcscpvhypoaplcmtjk.supabase.co";
  const supaAuth = window.supabaseClient || window.supabase;
  const session = await supaAuth?.auth?.getSession();
  const token = session?.data?.session?.access_token || "";

  // Crediti Tony: la chat si paga a costo reale (1 credito ogni 0,10 EUR, scalato dal database dopo la risposta).
  // Qui si guarda solo se c'e' ancora credito: a saldo zero Tony non parte e dice come ricaricare.
  // Se il controllo non risponde, Tony parte lo stesso: meglio un messaggio in piu' che un locale bloccato per un errore.
  if (tipoMessaggio !== "messaggio_iniziale" && window.state?.azienda?.id) {
    try {
      const { data: cr } = await supaAuth.rpc("ai_credito_disponibile", { p_azienda: window.state.azienda.id, p_funzione: "tony-chat" });
      const riga = Array.isArray(cr) ? cr[0] : cr;
      if (riga && riga.ok === false) {
        const admin = ["admin", "superadmin"].includes(window.state?.ruolo || "");
        return { success: true, fonte: "crediti",
          reply: riga.motivo === "Servizio sospeso"
            ? "Tony è sospeso per questo locale. Scrivi all'assistenza dal pulsante Aiuto."
            : (admin ? "Ho finito i crediti di questo mese. Ricaricali dal menu, alla voce ⚡ Crediti Tony, e riparto subito."
                     : "Ho finito i crediti di questo mese. Chiedi al tuo responsabile di ricaricarli.") };
      }
    } catch (_e) { /* controllo crediti non raggiungibile: si prosegue */ }
  }

  const controller = new AbortController();
  // Ora che le ricerche lunghe vanno in background, questa richiesta deve
  // solo aspettare il PRIMO giro (decidere cosa fare + eventuali strumenti
  // veloci): di solito pochi secondi, ma con Claude sotto carico puo'
  // arrivare a un minuto abbondante. 90s da' margine senza tenere la
  // connessione aperta per una ricerca vera, che ormai non aspetta piu' qui.
  const timeoutId = setTimeout(() => controller.abort(), 90000);
  // Se il telefono va in background (altra app, chiamata) la connessione cade,
  // ma Tony finisce il lavoro e salva la risposta in tony_risposte con questo id.
  const richiestaId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : null;
  if (richiestaId) body.richiesta_id = richiestaId;
  window.__tonyInCorso = { id: richiestaId, controller: controller };

  try {
    // le domande normali (scritte o a voce) vanno al Tony nuovo, che legge planning, ricette,
    // prenotazioni, eventi e lotti; i messaggi speciali (benvenuto, ecc.) restano al vecchio
    // i discorsi sui messaggi ai clienti vanno al ramo messaggi (solo responsabili); i messaggi di seguito ("si", "attivalo") restano li'
    const ultimoUtente = String([...(body.messages || [])].reverse().find((m) => m && m.role === "user")?.content || "");
    const parlaDiMessaggi = !tipoMessaggio && !body.immagini && ["admin", "manager", "superadmin"].includes(window.state?.ruolo || "") &&
      (RE_MESSAGGI_CLIENTI.test(ultimoUtente) || (window.__tonyRamoMessaggi === true && ultimoUtente.length <= 80));
    // menu tipo: "crea un menu tipo per una comunione..." va al ramo dei menu (tony-menu-chat); se Tony sta aspettando il menu, anche il messaggio dopo (pure a voce)
    const parlaDiMenuTipo = !tipoMessaggio && !body.immagini && ["admin", "manager", "superadmin"].includes(window.state?.ruolo || "") &&
      (RE_MENU_TIPO.test(ultimoUtente) || window.__tonyRamoMenu === true);
    const parlaDiSondaggi = !tipoMessaggio && !body.immagini && ["admin", "manager", "superadmin"].includes(window.state?.ruolo || "") &&
      (RE_SONDAGGI.test(ultimoUtente) || (window.__tonyRamoSondaggi === true && ultimoUtente.length <= 120));
    // centralino: chi lo nomina, o sta ancora rispondendo alle domande di Tony sul centralino
    const parlaDiCentralino = !tipoMessaggio && !body.immagini && ["admin", "superadmin"].includes(window.state?.ruolo || "") &&
      (RE_CENTRALINO.test(ultimoUtente) || window.__tonyRamoCentralino === true);
    const ruoloTony = String(window.state?.ruolo || "");
    const parlaDiPersonale = !tipoMessaggio && !body.immagini && (["admin", "superadmin"].includes(ruoloTony) || ruoloTony.indexOf("manager") === 0) &&
      (RE_PERSONALE.test(ultimoUtente) || (window.__tonyRamoPersonale === true && ultimoUtente.length <= 120));
    let funzioneTony = tipoMessaggio ? "tony-router" : parlaDiCentralino ? "tony-centralino" : parlaDiPersonale ? "tony-personale" : parlaDiSondaggi ? "tony-sondaggi-chat" : parlaDiMenuTipo ? "tony-menu-chat" : parlaDiMessaggi ? "tony-messaggi" : "tony";
    let res = await fetch(`${supabaseUrl}/functions/v1/${funzioneTony}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
        "apikey": token,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let esitoTony = await res.json();
    // il centralino ha capito che la domanda parla d'altro: la stessa domanda va al Tony generale
    if (esitoTony && esitoTony.rimanda === true && (funzioneTony === "tony-centralino" || funzioneTony === "tony-personale")) {
      window.__tonyRamoCentralino = false;
      window.__tonyRamoPersonale = false;
      funzioneTony = "tony";
      res = await fetch(`${supabaseUrl}/functions/v1/tony`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}`, "apikey": token },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      esitoTony = await res.json();
    }
    window.__tonyRamoCentralino = !!esitoTony && esitoTony.fonte === "centralino" && esitoTony.attesa !== false;
    window.__tonyRamoMessaggi = !!esitoTony && esitoTony.fonte === "messaggi";
    window.__tonyRamoMenu = !!esitoTony && esitoTony.fonte === "menu_tipo" && esitoTony.attesa === true;
    window.__tonyRamoSondaggi = !!esitoTony && esitoTony.fonte === "sondaggi" && esitoTony.attesa === true;
    window.__tonyRamoPersonale = !!esitoTony && esitoTony.fonte === "personale" && esitoTony.attesa === true;
    window.__tonyInCorso = null;
    return esitoTony;
  } catch (err) {
    clearTimeout(timeoutId);
    window.__tonyInCorso = null;
    if (richiestaId && funzioneTony === "tony") {
      setStatus("⏳ Riprendo la risposta di Tony...");
      const recuperata = await recuperaRispostaTony(richiestaId);
      if (recuperata) return recuperata;
    }
    throw err;
  }
}

// Cerca la risposta salvata da Tony per una richiesta interrotta (fino a 2 minuti).
async function recuperaRispostaTony(id) {
  const supa = window.supabaseClient || window.supabase;
  for (let i = 0; i < 40; i++) {
    try {
      const { data } = await supa.from("tony_risposte").select("risposta").eq("id", id).maybeSingle();
      if (data && data.risposta) return data.risposta;
    } catch (_) { /* rete ancora giu': riprovo */ }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}

// Al ritorno sull'app: se c'era una richiesta in volo la si recupera dal salvataggio,
// se una registrazione era stata interrotta la si manda adesso.
if (!window.__tonyRipresaAttiva) {
  window.__tonyRipresaAttiva = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (isRecording) salvaRegistrazioneInterrotta();
      return;
    }
    const inCorso = window.__tonyInCorso;
    if (inCorso && inCorso.controller) { try { inCorso.controller.abort(); } catch (_) {} }
    if (window.__tonyAudioSospeso && document.getElementById("chat-messages")) {
      const audio = window.__tonyAudioSospeso;
      window.__tonyAudioSospeso = null;
      sendVoiceMessage(audio);
    }
  });
}

// Registrazione interrotta (app in background, chiamata in arrivo): si tiene quello
// che e' stato detto fino a quel momento, invece di perderlo.
function salvaRegistrazioneInterrotta() {
  if (!isRecording) return;
  stopRecording().then((b64) => {
    if (!b64) return;
    if (document.visibilityState === "visible" && document.getElementById("chat-messages")) sendVoiceMessage(b64);
    else window.__tonyAudioSospeso = b64;
  });
}

// ── Registrazione audio ────────────────────────────────

async function startRecording() {
  try {
    // Verifica HTTPS
    if (location.protocol !== "https:" && location.hostname !== "localhost") {
      alert("Il microfono richiede una connessione sicura (HTTPS). Assicurati di aprire l'app su https://app.ristoflow-ai.com");
      return;
    }

    // Verifica supporto API
    if (!navigator.mediaDevices?.getUserMedia) {
      alert("Il tuo browser non supporta il microfono. Prova con Chrome o Safari aggiornati.");
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];

    // Rileva il miglior formato supportato dal browser
    let mimeType = "audio/webm";
    if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
      mimeType = "audio/webm;codecs=opus";
    } else if (MediaRecorder.isTypeSupported("audio/webm")) {
      mimeType = "audio/webm";
    } else if (MediaRecorder.isTypeSupported("audio/mp4")) {
      mimeType = "audio/mp4";
    } else if (MediaRecorder.isTypeSupported("audio/ogg")) {
      mimeType = "audio/ogg";
    }

    console.log("TONY MIC: formato selezionato", mimeType);

    mediaRecorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder._mimeType = mimeType;
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.start(100);
    isRecording = true;
    stream.getAudioTracks().forEach((t) => { t.onended = () => salvaRegistrazioneInterrotta(); });

    const mic = document.getElementById("chat-mic");
    if (mic) { mic.classList.add("recording"); mic.textContent = "⏹"; }
    setStatus("🔴 Registrazione in corso...");
  } catch(err) {
    console.error("TONY MIC ERROR:", err);
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      alert("Accesso al microfono negato.\n\nVai nelle impostazioni del browser e consenti l'accesso al microfono per app.ristoflow-ai.com");
    } else if (err.name === "NotFoundError") {
      alert("Nessun microfono trovato. Controlla che il dispositivo abbia un microfono funzionante.");
    } else {
      alert("Impossibile accedere al microfono: " + err.message);
    }
  }
}

function stopRecording() {
  return new Promise((resolve) => {
    if (!mediaRecorder || mediaRecorder.state === "inactive") {
      isRecording = false;
      const mic0 = document.getElementById("chat-mic");
      if (mic0) { mic0.classList.remove("recording"); mic0.textContent = "🎤"; }
      if (!audioChunks.length) { resolve(null); return; }
      const blob0 = new Blob(audioChunks, { type: (mediaRecorder && mediaRecorder._mimeType) || "audio/webm" });
      audioChunks = [];
      try { mediaRecorder && mediaRecorder.stream && mediaRecorder.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      const rd0 = new FileReader();
      rd0.onload = () => resolve(rd0.result);
      rd0.onerror = () => resolve(null);
      rd0.readAsDataURL(blob0);
      return;
    }
    mediaRecorder.onstop = async () => {
      const actualMime = mediaRecorder._mimeType || mediaRecorder.mimeType || "audio/webm";
      const blob = new Blob(audioChunks, { type: actualMime });
      mediaRecorder.stream?.getTracks().forEach(t => t.stop());
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    };
    mediaRecorder.stop();
    isRecording = false;

    const mic = document.getElementById("chat-mic");
    if (mic) { mic.classList.remove("recording"); mic.textContent = "🎤"; }
    setStatus("⏳ Trascrizione...");
  });
}

async function sendVoiceMessage(audioGiaRegistrato) {
  const audioBase64 = (typeof audioGiaRegistrato === "string" && audioGiaRegistrato) ? audioGiaRegistrato : await stopRecording();
  if (!audioBase64) { setStatus("Assistente operativo"); return; }

  const bar = document.getElementById("voice-transcript-bar");
  const barText = document.getElementById("voice-transcript-text");
  if (bar) bar.style.display = "block";
  if (barText) barText.textContent = "Trascrizione in corso...";

  const loading = addMessage("Tony sta ascoltando...", "ai");

  try {
    // il vocale si trascrive con una funzione che riconosce il formato (iPhone o Chrome); poi la frase va a Tony come testo
    let testoVoce = null;
    try {
      const supaAuth = window.supabaseClient || window.supabase;
      const sessVoce = await supaAuth?.auth?.getSession();
      const tkVoce = sessVoce?.data?.session?.access_token || "";
      const rv = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/tony-trascrivi", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${tkVoce}`, "apikey": tkVoce },
        body: JSON.stringify({ audio_base64: audioBase64 }),
      });
      const jv = await rv.json().catch(() => ({}));
      if (jv && jv.success) testoVoce = String(jv.text || "").trim();
    } catch (eVoce) { console.warn("Trascrizione vocale non riuscita, uso il vecchio percorso:", eVoce); }
    if (testoVoce === "") {
      if (loading) loading.parentElement?.remove();
      if (bar) bar.style.display = "none";
      addMessage("Non ho sentito niente 🙈 Riprova a parlare più vicino al telefono, oppure scrivimi la richiesta.", "ai");
      setStatus("Assistente operativo");
      return;
    }
    if (testoVoce && puoCampagne() && isAnalisiCampagne(testoVoce)) {
      if (loading) loading.parentElement?.remove();
      if (barText) barText.textContent = `"${testoVoce}"`;
      addMessage(testoVoce, "user", { isVoice: true });
      conversation.push({ role: "user", content: testoVoce });
      salvaTonyMsg("user", testoVoce);
      await analizzaCampagne();
      return;
    }
    let data = testoVoce ? await callTony([...conversation, { role: "user", content: testoVoce }]) : await callTony(conversation, audioBase64);
    if (testoVoce && data) data.voice_input = testoVoce;
    if (loading) loading.parentElement?.remove();

    const voiceInput = data?.voice_input;
    // il vocale viene trascritto dal server: se si parla di campagne/pubblicita' (o e' la risposta breve a una domanda di Tony sulle campagne)
    // la richiesta passa allo specialista delle campagne, che prepara la scheda
    if (voiceInput && data?.fonte !== "campagne" && (isMetaIntent(voiceInput) || seguiCampagna(voiceInput))) {
      try {
        data = await callTonyMeta([...conversation, { role: "user", content: voiceInput }]);
        tonyMetaMode = true;
        data.voice_input = voiceInput;
      } catch (e) { console.warn("Routing campagne da vocale fallito, resta la risposta di Tony:", e); }
    }
    if (voiceInput) {
      if (barText) barText.textContent = `"${voiceInput}"`;
      addMessage(voiceInput, "user", { isVoice: true });
      conversation.push({ role: "user", content: voiceInput });
      salvaTonyMsg("user", voiceInput);
    } else {
      if (bar) bar.style.display = "none";
    }

    const reply = puliscilReply(data?.reply) || "Non ho capito, puoi ripetere?";
    addMessage(reply, "ai", { action: data?.action, actionExecuted: data?.action_executed, fonte: data?.fonte, azione: data?.azione, azioni: data?.azioni });
    conversation.push({ role: "assistant", content: reply });
    salvaTonyMsg("assistant", reply);
    ttsParla(reply);

    // Conversazione continua gestita dentro ttsParla via audio.onended

    if (data?.action?.type === "crea_ricetta" && data?.action_executed) {
      setTimeout(() => {
        if (confirm("Ricetta creata! Vuoi aprirla per completarla?")) {
          const id = data?.action_result?.id;
          if (id) window.location.hash = `#/crea-ricetta?id=${id}`;
        }
      }, 500);
    }
  } catch {
    if (loading) loading.textContent = "Errore risposta vocale";
    if (bar) bar.style.display = "none";
  }
  setStatus("Assistente operativo");
}

// ── Init ───────────────────────────────────────────────

// ── Messaggio iniziale dinamico ────────────────────────
function getSaluto() {
  const ora = new Date().getHours();
  if (ora < 12) return "Buongiorno";
  if (ora < 18) return "Buon pomeriggio";
  return "Buonasera";
}

function getSeedDelGiorno() {
  // Seed basato sul giorno — cambia ogni giorno, non ogni apertura
  const oggi = new Date();
  return `${oggi.getFullYear()}-${oggi.getMonth()}-${oggi.getDate()}`;
}

async function loadMessaggioIniziale(ruolo) {
  const nome = window.state?.dipendente?.nome || window.state?.user?.email?.split("@")[0] || "";
  const saluto = getSaluto();
  const seed = getSeedDelGiorno();

  try {
    setStatus("⏳ Tony si sveglia...");

    const prompt = `Genera il messaggio di benvenuto di Tony per oggi (${seed}).

REGOLE PRECISE:
- Inizia con "${saluto}${nome ? " " + nome : ""}!" — poi va a capo
- Una frase motivazionale breve e carica di energia (max 2 righe) — deve sembrare scritta oggi, non generica
- Usa UNA citazione dalle CITAZIONI & ANCORE EMOTIVE della knowledge base — integrata in modo naturale, senza citare la fonte, senza virgolette esplicite
- Chiudi con una frase che invita all'azione: cosa può fare Tony oggi per lui/lei
- Tono: caldo, diretto, energico — "vibrazioni emozione carica"
- Max 5 righe totali
- NON includere dati operativi, numeri o briefing — quello viene dopo a richiesta
- Il messaggio deve essere DIVERSO ogni giorno grazie al seed: ${seed}
- Ruolo utente: ${ruolo}`;

    // saluto del mattino del Tony nuovo: cosa c'e' oggi per te (planning, produzioni aperte, eventi)
    void prompt;
    window.__tonySaluto = true;
    const data = await callTony([{ role: "user", content: "Saluto del mattino" }], null, null);
    const reply = puliscilReply(data?.reply) || `${saluto}! Sono Tony, il tuo assistente operativo. Cosa possiamo fare di grande oggi?`;

    const bollaSaluto = addMessage(reply, "ai");
    // detto a voce una volta al giorno; se il telefono blocca l'audio automatico resta il pulsante
    try {
      const chiave = "tony_saluto_" + seed;
      if (bollaSaluto) {
        const ascolta = document.createElement("button");
        ascolta.textContent = "🔊 Ascolta";
        ascolta.style.cssText = "margin-top:8px;background:#0E5A7A;color:#fff;border:0;border-radius:10px;padding:8px 14px;font-weight:800;";
        ascolta.onclick = () => { try { ttsParla(reply); } catch (_) {} };
        bollaSaluto.appendChild(ascolta);
      }
      if (!localStorage.getItem(chiave)) { localStorage.setItem(chiave, "1"); try { ttsParla(reply); } catch (_) {} }
    } catch (_) {}
    conversation.push({ role: "assistant", content: reply });
    salvaTonyMsg("assistant", reply);
    setStatus("Assistente operativo");
  } catch {
    const fallback = `${saluto}${nome ? " " + nome : ""}!\n\nSono Tony, pronto a darti una mano oggi. Scrivi "briefing" per il riepilogo completo, oppure dimmi direttamente cosa ti serve. 🚀`;
    addMessage(fallback, "ai");
    conversation.push({ role: "assistant", content: fallback });
    salvaTonyMsg("assistant", fallback);
    setStatus("Assistente operativo");
  }
}

// Fix altezza mobile
function setVh() {
  const vh = window.innerHeight * 0.01;
  document.documentElement.style.setProperty("--vh", `${vh}px`);
}
setVh();
window.addEventListener("resize", setVh);

// ── MEMORIA TONY ──────────────────────────────────────────────────────────
async function loadMemoria() {
  const aziendaId = window.state?.azienda?.id;
  const lista = document.getElementById("memoria-lista");
  if (!lista) return;

  const supabase = window.supabaseClient || window.supabase;
  const { data } = await supabase
    .from("tony_memoria")
    .select("id, tipo, titolo, contenuto, created_at")
    .eq("azienda_id", aziendaId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (!data?.length) {
    lista.innerHTML = `<div style="color:#9ca3af;font-size:13px;text-align:center;padding:20px;">Nessun ricordo salvato ancora.<br>Avvia la dettatura guidata per iniziare!</div>`;
    return;
  }

  lista.innerHTML = data.map(m => `
    <div style="background:white;border:1px solid #e5e7eb;border-radius:10px;padding:12px;margin-bottom:8px;display:flex;gap:10px;align-items:flex-start;">
      <div style="flex:1;">
        <div style="font-size:11px;color:#0E5A7A;font-weight:700;text-transform:uppercase;margin-bottom:2px;">${m.tipo || "nota"}</div>
        ${m.titolo ? `<div style="font-size:13px;font-weight:600;color:#111827;margin-bottom:2px;">${m.titolo}</div>` : ""}
        <div style="font-size:13px;color:#374151;line-height:1.4;">${m.contenuto}</div>
        <div style="font-size:10px;color:#9ca3af;margin-top:4px;">${new Date(m.created_at).toLocaleDateString("it-IT")}</div>
      </div>
      <button onclick="eliminaRicordo('${m.id}')" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:16px;padding:0;flex-shrink:0;">🗑</button>
    </div>
  `).join("");
}

window.eliminaRicordo = async (id) => {
  if (!confirm("Eliminare questo ricordo?")) return;
  const supabase = window.supabaseClient || window.supabase;
  await supabase.from("tony_memoria").delete().eq("id", id);
  loadMemoria();
};

const DETTATURA_DOMANDE = [
  "Come si chiama il tuo locale e di che tipo si tratta? (ristorante, pizzeria, trattoria, catering...)",
  "Qual è la tua filosofia in cucina? Cosa ti distingue dagli altri?",
  "Chi è il tuo cliente ideale? Chi vuoi che venga da te?",
  "Quali sono i tuoi 3 piatti simbolo — quelli che ti rappresentano di più?",
  "Quali sono i tuoi obiettivi per i prossimi 6 mesi?",
  "C'è qualcosa che Tony deve sapere sul tuo team o sulla gestione del personale?",
  "Hai già usato campagne marketing? Cosa ha funzionato e cosa no?",
  "C'è qualcosa di importante che vuoi che Tony ricordi sempre quando ti risponde?",
];

let dettaturaStep = 0;
let dettaturaRisposte = [];

async function avviaDettatura() {
  const panel = document.getElementById("memoria-panel");
  if (panel) panel.style.display = "none";

  dettaturaStep = 0;
  dettaturaRisposte = [];

  // Torna alla chat e avvia il flusso
  addMessage("🧠 Perfetto! Avvio la dettatura guidata. Ti farò alcune domande per conoscere meglio il tuo locale — rispondi liberamente, salvo tutto automaticamente.\n\nPuoi rispondere con testo o con la voce 🎤", "ai");

  setTimeout(() => {
    addMessage(DETTATURA_DOMANDE[0], "ai");
    window._inDettatura = true;
    window._dettaturaStep = 0;
  }, 800);
}

async function gestisciRispostaDettatura(risposta) {
  const step = window._dettaturaStep || 0;
  const domanda = DETTATURA_DOMANDE[step];

  // Salva in tony_memoria
  const aziendaId = window.state?.azienda?.id;
  const supabase = window.supabaseClient || window.supabase;
  const tipi = ["identita", "filosofia", "cliente_ideale", "menu", "obiettivi", "personale", "marketing", "istruzione"];
  await supabase.from("tony_memoria").insert({
    azienda_id: aziendaId,
    tipo: tipi[step] || "nota",
    titolo: domanda.split("?")[0].replace(/^[^a-zA-Z]+/, ""),
    contenuto: risposta,
  });

  const prossimoStep = step + 1;
  window._dettaturaStep = prossimoStep;

  if (prossimoStep < DETTATURA_DOMANDE.length) {
    addMessage(`✅ Salvato! Prossima domanda:

${DETTATURA_DOMANDE[prossimoStep]}`, "ai");
  } else {
    window._inDettatura = false;
    window._dettaturaStep = 0;
    addMessage("🎉 Dettatura completata! Tony ora conosce il tuo locale molto meglio e userà queste informazioni in ogni risposta.\n\nPuoi aggiornare o cancellare i ricordi in qualsiasi momento dal pannello 🧠 Memoria.", "ai");
  }
}

// Manda prompt a Tony senza mostrare nulla in chat — Tony risponde direttamente
async function sendMessageSilent(hiddenPrompt) {
  const send = document.getElementById("chat-send");
  if (send) send.disabled = true;

  conversation.push({ role: "user", content: hiddenPrompt });

  setStatus("⏳ Tony sta scrivendo...");
  const loading = addMessage("Tony sta scrivendo...", "ai");

  try {
    const data = await callTony(conversation);
    if (loading) loading.parentElement?.remove();
    const reply = data?.reply || "Nessuna risposta.";
    addMessage(reply, "ai", { action: data?.action, actionExecuted: data?.action_executed, fonte: data?.fonte, azione: data?.azione, azioni: data?.azioni });
    conversation.push({ role: "assistant", content: reply });
    salvaTonyMsg("assistant", reply);
    ttsParla(reply);
  } catch (err) {
    console.error("Tony errore (sendMessageSilent):", err);
    if (loading) loading.textContent = "Errore Tony: " + (err?.message || "sconosciuto");
  }

  if (send) send.disabled = false;
  setStatus("Assistente operativo");
  scrollBottom();
}


/* ============================================================
   🔊 TEXT-TO-SPEECH — Tony parla in italiano
   Usa Web Speech API SpeechSynthesis (nativa nel browser).
   Nessuna libreria, nessuna chiamata esterna.
============================================================ */

/* ============================================================
   🔊 TTS con OpenAI — Tony parla con voce naturale
   Chiama la Edge Function assistente-ai con tipo_messaggio="tts"
   che usa openai.audio.speech.create() e restituisce audio base64.
   Fallback su SpeechSynthesis se la EF non risponde.
============================================================ */

let _ttsAttivo = false;
let _ttsAudio = null;  // HTMLAudioElement corrente

// Voce OpenAI assegnata al dipendente (default: nova — la più naturale)
const OPENAI_VOCI = {
  nova:    { label: "Nova — voce femminile calda", emoji: "🎙️" },
  alloy:   { label: "Alloy — voce neutra bilanciata", emoji: "🎙️" },
  echo:    { label: "Echo — voce maschile profonda", emoji: "🎙️" },
  fable:   { label: "Fable — voce espressiva", emoji: "🎙️" },
  onyx:    { label: "Onyx — voce maschile autorevole", emoji: "🎙️" },
  shimmer: { label: "Shimmer — voce femminile vivace", emoji: "🎙️" },
};

function getTtsVoice() {
  return window.state?.dipendente?.voce_tony
    || window.state?.user?.user_metadata?.voce_tony
    || "nova";
}

async function ttsParla(testo) {
  if (!_ttsAttivo || !testo) return;

  // Ferma audio precedente
  if (_ttsAudio) {
    _ttsAudio.pause();
    _ttsAudio = null;
  }
  if (window.speechSynthesis) window.speechSynthesis.cancel();

  // Pulizia testo
  const pulito = testo
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/^[-\u2022]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/#{1,6}\s+/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\u20ac/g, "euro")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!pulito) return;
  const testoBreve = pulito.length > 1500 ? pulito.substring(0, 1497) + "..." : pulito;

  // Prova prima con OpenAI via Edge Function
  try {
    const supa = window.supabaseClient || window.supabase;
    const s = await supa.auth.getSession();
    const token = s?.data?.session?.access_token || "";

    const resp = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/assistente-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json",
        "Authorization": "Bearer " + token, "apikey": token },
      body: JSON.stringify({
        azienda_id: window.state?.azienda?.id,
        tipo_messaggio: "tts",
        tts_testo: testoBreve,
        tts_voce: getTtsVoice(),
        messages: []
      })
    });

    if (resp.ok) {
      const data = await resp.json();
      if (data.audio_base64) {
        // Riproduce l'audio base64 ricevuto
        const audio = new Audio("data:audio/mp3;base64," + data.audio_base64);
        _ttsAudio = audio;
        audio.play();
        // Dopo la riproduzione riavvia mic se in modalità conversazione continua
        audio.onended = () => {
          _ttsAudio = null;
          if (_ttsAttivo && _ttsConversazioneContinua) {
            setTimeout(() => { if (_ttsAttivo) startRecording(); }, 400);
          }
        };
        return;
      }
    }
  } catch(e) {
    console.warn("TTS OpenAI fallito, uso SpeechSynthesis:", e.message);
  }

  // Fallback: SpeechSynthesis browser
  if (!window.speechSynthesis) return;
  const utt = new SpeechSynthesisUtterance(testoBreve);
  utt.lang = "it-IT";
  utt.rate = 1.0;
  utt.pitch = 1.0;
  window.speechSynthesis.speak(utt);
  utt.onend = () => {
    if (_ttsAttivo && _ttsConversazioneContinua) {
      setTimeout(() => { if (_ttsAttivo) startRecording(); }, 400);
    }
  };
}

let _ttsConversazioneContinua = false;

function ttsToggle() {
  _ttsAttivo = !_ttsAttivo;
  const btn = document.getElementById("chat-tts");
  if (!btn) return;
  btn.style.opacity = _ttsAttivo ? "1" : "0.4";
  btn.title = _ttsAttivo ? "Voce Tony attiva — clicca per disattivare" : "Attiva voce Tony";
  btn.setAttribute("aria-pressed", _ttsAttivo ? "true" : "false");
  btn.textContent = _ttsAttivo ? "🔊" : "🔇";
  setTimeout(() => { btn.textContent = "🔊"; }, 1000);
  if (!_ttsAttivo) {
    if (_ttsAudio) { _ttsAudio.pause(); _ttsAudio = null; }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  } else {
    ttsParla("Voce attivata. Sono pronto.");
  }
}

function ttsInit() {
  // Non serve più inizializzare voci browser — usiamo OpenAI
  // Manteniamo la funzione per compatibilità
}

function initChat(ruolo) {
  const input = document.getElementById("chat-input");
  const send = document.getElementById("chat-send");
  const mic = document.getElementById("chat-mic");

  ttsInit();
  document.getElementById("chat-tts")?.addEventListener("click", ttsToggle);

  // 📷 foto per Tony: si rimpicciolisce sul telefono (max 1400 px) prima di partire
  const fotoBtn = document.getElementById("chat-foto");
  const fotoFile = document.getElementById("chat-foto-file");
  fotoBtn?.addEventListener("click", () => fotoFile?.click());
  // piu' foto insieme (fino a 6): si scelgono in una volta sola o si aggiungono premendo di nuovo 📷
  window.__tonyFoti = window.__tonyFoti || [];
  const MAX_FOTO = 6;
  const mostraAnteprime = () => {
    const ant = document.getElementById("chat-foto-anteprima");
    if (!ant) return;
    const n = window.__tonyFoti.length;
    if (!n) { ant.style.display = "none"; ant.innerHTML = ""; window.__tonyFoto = null; return; }
    window.__tonyFoto = window.__tonyFoti[0];
    ant.style.display = "flex";
    ant.innerHTML = `<div style="display:flex;gap:6px;overflow-x:auto;max-width:60%;">${window.__tonyFoti.map((b) => `<img src="data:image/jpeg;base64,${b}" style="height:54px;border-radius:8px;flex:none;">`).join("")}</div>
      <span style="font-size:13px;">${n === 1 ? "Foto pronta" : n + " foto pronte"}: scrivi cosa vuoi (o premi ➤)${n < MAX_FOTO ? " · 📷 per aggiungerne" : ""}</span>
      <button type="button" id="chat-foto-togli" style="margin-left:auto;border:0;background:#e2e8f0;border-radius:8px;padding:6px 10px;font-weight:700;">✕</button>`;
    document.getElementById("chat-foto-togli").onclick = () => { window.__tonyFoti = []; mostraAnteprime(); };
  };
  fotoFile?.addEventListener("change", async () => {
    const files = [...(fotoFile.files || [])];
    fotoFile.value = "";
    if (!files.length) return;
    const posto = MAX_FOTO - window.__tonyFoti.length;
    if (files.length > posto) alert(`Al massimo ${MAX_FOTO} foto per messaggio: prendo le prime ${Math.max(0, posto)}.`);
    for (const f of files.slice(0, Math.max(0, posto))) {
      try {
        const url = URL.createObjectURL(f);
        const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
        const max = 1400, k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        window.__tonyFoti.push(cv.toDataURL("image/jpeg", 0.82).split(",")[1]);
      } catch (e) {
        alert("Non riesco a leggere una delle foto: riprova.");
      }
    }
    mostraAnteprime();
    document.getElementById("chat-input")?.focus();
  });

  // Storico: se ci sono conversazioni passate, riprendi da lì; altrimenti benvenuto
  caricaStoricoTony().then((haStorico) => {
    if (!haStorico) loadMessaggioIniziale(ruolo);
    else {
      const c = document.getElementById("chat-messages");
      if (c) c.scrollTop = c.scrollHeight;
    }
    // C'era un lavoro lasciato a meta' (o gia' pronto) da prima? Lo si
    // ritrova qui, invece di perderlo quando si torna nella chat.
    riprendiLavoroAperto();
  });

  // Memoria panel
  const btnMemoria = document.getElementById("btn-memoria");
  const memoriaPanel = document.getElementById("memoria-panel");
  const btnChiudiMemoria = document.getElementById("btn-chiudi-memoria");
  const btnAvviaDettatura = document.getElementById("btn-avvia-dettatura");

  if (btnMemoria) btnMemoria.onclick = () => {
    memoriaPanel.style.display = "flex";
    memoriaPanel.style.flexDirection = "column";
    loadMemoria();
  };
  if (btnChiudiMemoria) btnChiudiMemoria.onclick = () => {
    memoriaPanel.style.display = "none";
  };
  if (btnAvviaDettatura) btnAvviaDettatura.onclick = avviaDettatura;

  async function sendMessage(prompt) {
    prompt = (prompt || input?.value || "").trim();
    const fotiInvio = window.__tonyFoti || [];
    if (!prompt && fotiInvio.length) prompt = fotiInvio.length > 1 ? "Guarda queste foto" : "Guarda questa foto";
    if (!prompt) return;

    const bollaUtente = addMessage(prompt, "user");
    if (fotiInvio.length && bollaUtente) {
      const riga = document.createElement("div");
      riga.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;";
      fotiInvio.forEach((b) => {
        const im = document.createElement("img");
        im.src = "data:image/jpeg;base64," + b;
        im.style.cssText = `display:block;max-width:${fotiInvio.length > 1 ? 110 : 180}px;border-radius:10px;`;
        riga.appendChild(im);
      });
      bollaUtente.insertBefore(riga, bollaUtente.firstChild);
    }
    conversation.push({ role: "user", content: prompt });
    salvaTonyMsg("user", prompt);
    if (input) input.value = "";
    if (send) send.disabled = true;

    // Intercetta dettatura guidata
    if (window._inDettatura) {
      await gestisciRispostaDettatura(prompt);
      if (send) send.disabled = false;
      scrollBottom();
      return;
    }

    if (puoCampagne() && isAnalisiCampagne(prompt)) {
      await analizzaCampagne();
      if (send) send.disabled = false;
      return;
    }

    setStatus("⏳ Tony sta scrivendo...");
    const loading = addMessage("Tony sta scrivendo...", "ai");

    try {
      const data = await callTony(conversation);
      if (loading) loading.parentElement?.remove();

      const reply = data?.reply || "Nessuna risposta.";
      addMessage(reply, "ai", { action: data?.action, actionExecuted: data?.action_executed, fonte: data?.fonte, azione: data?.azione, azioni: data?.azioni });
      conversation.push({ role: "assistant", content: reply });
    salvaTonyMsg("assistant", reply);

      if (data?.in_corso && data?.job_id) {
        avviaPolling(data.job_id);
      }

      if (data?.action?.type === "crea_ricetta" && data?.action_executed) {
        setTimeout(() => {
          if (confirm("Ricetta creata! Vuoi aprirla per completarla?")) {
            const id = data?.action_result?.id;
            if (id) window.location.hash = `#/crea-ricetta?id=${id}`;
          }
        }, 500);
      }
    } catch (err) {
      console.error("Tony errore (sendMessage):", err);
      if (loading) loading.textContent = "Errore Tony: " + (err?.message || "sconosciuto");
    }

    if (send) send.disabled = false;
    setStatus("Assistente operativo");
    scrollBottom();
  }

  if (send) send.onclick = () => sendMessage();

  if (input) {
    input.addEventListener("keydown", (e) => {
      // sul telefono "Invio" va a capo: si manda solo con ➤ (prima partiva il messaggio a meta')
      const touch = window.matchMedia?.("(pointer: coarse)").matches || "ontouchstart" in window;
      if (e.key === "Enter" && !e.shiftKey && !touch && !e.isComposing) { e.preventDefault(); sendMessage(); }
    });
    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = Math.max(84, Math.min(input.scrollHeight, 200)) + "px";
    });
  }

  if (mic) {
    mic.onclick = async () => {
      if (!isRecording) { _ttsConversazioneContinua = true; await startRecording(); }
      else await sendVoiceMessage();
    };
  }

  // Chip
  document.querySelectorAll(".chat-chip").forEach(chip => {
    chip.onclick = () => {
      if (chip.dataset.campagne) { analizzaCampagne(); return; }
      if (chip.dataset.voice === "ricetta") {
        addMessage("🎤 Parla ora: descrivi la ricetta (nome, ingredienti, dosi, conservazione...)", "ai");
        startRecording();
        return;
      }
      if (chip.dataset.promptRuolo === "briefing") {
        // Manda il prompt internamente senza mostrarlo in chat
        sendMessageSilent(getBriefingPrompt(ruolo));
        return;
      }
      if (chip.dataset.promptRuolo === "obiettivi") {
        sendMessageSilent(getObiettiviPrompt());
        return;
      }
      if (chip.dataset.prompt) sendMessage(chip.dataset.prompt);
    };
  });
}
