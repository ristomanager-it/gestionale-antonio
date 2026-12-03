// PREORDINI — SALA › 📦 Preordini
// Ordini da ritirare presi al telefono (o arrivati su WhatsApp / al banco): panettoni, Capodanno da asporto, bottiglie.
// Il listino NON si scrive due volte: si legge dalla pagina online (speciale-feste.html), stessi nomi e stessi prezzi.
// In cima "Da preparare": i pezzi da fare giorno per giorno, sommando tutti gli ordini aperti.
const LISTINO_PAGINA = "/speciale-feste.html";
const CAT = { panettoni: "🎄 Panettoni", asporto: "🥂 Capodanno da asporto", enoteca: "🍷 Enoteca", altro: "✏️ Altro" };
const LUOGHI = ["Campo Antico", "Trattoria dell'Aquila"];
const FASCE = ["10:00–12:00", "12:00–14:00", "16:00–18:00", "18:00–19:30"];
const FASCE_31 = ["17:30–18:00", "18:00–18:30", "18:30–19:00"];
const STATI = { da_preparare: "Da preparare", pronto: "Pronto", ritirato: "Ritirato", annullato: "Annullato" };
const CANALI = { telefono: "📞 Telefono", whatsapp: "💬 WhatsApp", banco: "🏪 Banco", sito: "🌐 Sito" };

const sb = () => window.supabaseClient || window.supabase;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const eur = (n) => (Number(n) || 0).toFixed(2).replace(".", ",") + " €";
const oggiISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const etiGiorno = (iso) => iso ? new Date(iso + "T12:00:00").toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" }) : "senza data";
const tel = (t) => { let x = String(t || "").replace(/\D/g, ""); if (x && !x.startsWith("39") && x.length <= 10) x = "39" + x; return x; };

let S = { listino: [], ordini: [], filtro: "aperti", cerca: "", form: null };

export async function render(app) {
  app.innerHTML = '<section class="view po">' + CSS
    + '<div class="po-top"><h2>📦 Preordini</h2><button class="app-button green" id="poNuovo">+ Nuovo ordine</button></div>'
    + '<div id="poForm"></div>'
    + '<div id="poPrep"></div>'
    + '<div class="po-filtri"><button data-f="aperti">Da ritirare</button><button data-f="oggi">Oggi</button><button data-f="ritirati">Ritirati</button><button data-f="tutti">Tutti</button></div>'
    + '<input id="poCerca" class="input-pill" placeholder="🔎 Cerca nome o telefono…">'
    + '<div id="poLista"><p class="po-m">Carico gli ordini…</p></div><div id="poAvvisi"></div></section>';
  document.getElementById("poNuovo").onclick = () => apriForm(null);
  app.querySelectorAll(".po-filtri button").forEach((b) => b.onclick = () => { S.filtro = b.dataset.f; disegna(); });
  document.getElementById("poCerca").oninput = (e) => { S.cerca = e.target.value.trim().toLowerCase(); disegna(); };
  await Promise.all([caricaListino(), carica()]);
  disegnaAvvisi();
  clearInterval(window.__poTimer);
  window.__poTimer = setInterval(() => { if (!document.getElementById("poLista")) return clearInterval(window.__poTimer); if (!S.form) carica(); }, 60000);
}

// ── LISTINO: letto dalla pagina online ──
async function caricaListino() {
  try {
    const r = await fetch(LISTINO_PAGINA + "?nc=" + Date.now(), { cache: "no-store" });
    const doc = new DOMParser().parseFromString(await r.text(), "text/html");
    S.listino = [].map.call(doc.querySelectorAll(".qta[data-nome]"), (q) => ({
      cat: q.dataset.cat, nome: q.dataset.nome, prezzo: Number(q.dataset.prezzo) || 0,
    }));
  } catch (e) { S.listino = []; }
}

async function carica() {
  const aid = window.state && window.state.azienda && window.state.azienda.id;
  if (!aid) { document.getElementById("poLista").innerHTML = '<p class="po-m">Nessuna azienda attiva.</p>'; return; }
  const { data, error } = await sb().from("preordini").select("*").eq("azienda_id", aid)
    .order("ritiro_giorno", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).limit(2000);
  if (error) {
    document.getElementById("poLista").innerHTML = '<div class="po-card po-err">La tabella dei preordini non è ancora attiva sul database (' + esc(error.message) + ').</div>';
    return;
  }
  S.ordini = data || [];
  disegna();
}

// ── CHI AVVISARE: a ogni nuovo ordine (anche dal sito) parte una notifica in app e sul telefono ──
async function disegnaAvvisi() {
  const el = document.getElementById("poAvvisi"); if (!el) return;
  const st = window.state || {}, aid = st.azienda && st.azienda.id;
  const ruolo = String((window.normalizeRuolo ? window.normalizeRuolo(st.viewAs || st.ruolo) : (st.viewAs || st.ruolo)) || "").toLowerCase();
  if (!["admin", "superadmin"].includes(ruolo)) { el.innerHTML = ""; return; }
  const [{ data: dip }, { data: av }] = await Promise.all([
    sb().from("dipendenti").select("nome, cognome, user_id").eq("azienda_id", aid).eq("attivo", true).not("user_id", "is", null).order("nome"),
    sb().from("preordini_avvisi").select("user_id").eq("azienda_id", aid),
  ]);
  const scelti = new Set((av || []).map((a) => a.user_id));
  const visti = new Set(), lista = (dip || []).filter((d) => !visti.has(d.user_id) && visti.add(d.user_id));
  el.innerHTML = '<details class="po-card"><summary><b>🔔 Chi avvisare dei nuovi ordini</b> · ' + (scelti.size ? lista.filter((d) => scelti.has(d.user_id)).map((d) => esc(d.nome)).join(", ") : "nessuno") + '</summary>'
    + '<p class="po-m">Ricevono la notifica in app e sul telefono (se le notifiche sono attive) per ogni ordine nuovo, anche dal sito.</p>'
    + '<div class="po-canali">' + lista.map((d) => '<button type="button" data-av="' + d.user_id + '" class="' + (scelti.has(d.user_id) ? "on" : "") + '">' + esc(d.nome + " " + (d.cognome || "")) + '</button>').join("") + '</div></details>';
  el.querySelector("details").open = false;
  el.querySelectorAll("[data-av]").forEach((b) => b.onclick = async () => {
    const on = b.classList.contains("on"); b.disabled = true;
    const r = on ? await sb().from("preordini_avvisi").delete().eq("azienda_id", aid).eq("user_id", b.dataset.av)
                 : await sb().from("preordini_avvisi").insert({ azienda_id: aid, user_id: b.dataset.av });
    if (r.error) { alert("Non salvato: " + r.error.message); b.disabled = false; return; }
    await disegnaAvvisi(); document.querySelector("#poAvvisi details").open = true;
  });
}

// ── RIEPILOGO PRODUZIONE: pezzi da preparare per giorno ──
function disegnaPreparare() {
  const aperti = S.ordini.filter((o) => o.stato === "da_preparare" || o.stato === "pronto");
  const perGiorno = {};
  aperti.forEach((o) => (o.righe || []).forEach((r) => {
    if (r.cat === "enoteca") return; // le bottiglie si prendono in cantina, non si producono
    const g = o.ritiro_giorno || "";
    perGiorno[g] = perGiorno[g] || {};
    const k = (r.cat === "panettoni" ? "Panettone " : "") + r.nome + (r.cat === "asporto" ? " (persone)" : "");
    perGiorno[g][k] = (perGiorno[g][k] || 0) + Number(r.n || 0);
  }));
  const tot = {};
  Object.values(perGiorno).forEach((m) => Object.entries(m).forEach(([k, n]) => tot[k] = (tot[k] || 0) + n));
  const giorni = Object.keys(perGiorno).sort();
  const el = document.getElementById("poPrep");
  if (!giorni.length) { el.innerHTML = ""; return; }
  el.innerHTML = '<details class="po-card" open><summary><b>🧁 Da preparare</b> · ' + Object.values(tot).reduce((s, n) => s + n, 0) + ' pezzi negli ordini aperti</summary>'
    + '<div class="po-tot">' + Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, n]) => '<span><b>' + n + '</b> ' + esc(k) + '</span>').join("") + '</div>'
    + giorni.map((g) => '<div class="po-g"><div class="po-gt">' + esc(etiGiorno(g)) + '</div>'
      + Object.entries(perGiorno[g]).map(([k, n]) => '<div class="po-r"><span>' + esc(k) + '</span><b>' + n + '</b></div>').join("") + '</div>').join("")
    + '</details>';
}

function disegna() {
  document.querySelectorAll(".po-filtri button").forEach((b) => b.classList.toggle("on", b.dataset.f === S.filtro));
  disegnaPreparare();
  const oggi = oggiISO();
  let L = S.ordini.filter((o) => S.filtro === "tutti" ? true
    : S.filtro === "ritirati" ? o.stato === "ritirato"
    : S.filtro === "oggi" ? o.ritiro_giorno === oggi && o.stato !== "annullato"
    : o.stato === "da_preparare" || o.stato === "pronto");
  if (S.filtro === "ritirati") L = L.slice().reverse();
  if (S.cerca) L = L.filter((o) => (o.cliente_nome || "").toLowerCase().includes(S.cerca) || String(o.telefono || "").includes(S.cerca.replace(/\s/g, "")));
  const el = document.getElementById("poLista");
  if (!L.length) { el.innerHTML = '<p class="po-m">Nessun ordine qui.</p>'; return; }
  let ultimo = null, h = "";
  L.forEach((o) => {
    if (S.filtro !== "ritirati" && o.ritiro_giorno !== ultimo) { ultimo = o.ritiro_giorno; h += '<div class="po-sep">' + esc(etiGiorno(o.ritiro_giorno)) + '</div>'; }
    h += cardOrdine(o);
  });
  el.innerHTML = h;
  el.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => aggiorna(b.dataset.id, { stato: b.dataset.st }));
  el.querySelectorAll("[data-pag]").forEach((b) => b.onclick = () => aggiorna(b.dataset.pag, { pagato: b.dataset.v === "1" }));
  el.querySelectorAll("[data-mod]").forEach((b) => b.onclick = () => apriForm(S.ordini.find((o) => String(o.id) === b.dataset.mod)));
  el.querySelectorAll("[data-ann]").forEach((b) => b.onclick = () => { if (confirm("Annullare questo ordine?")) aggiorna(b.dataset.ann, { stato: "annullato" }); });
}

function cardOrdine(o) {
  const righe = (o.righe || []).map((r) => '<div class="po-r"><span>' + r.n + " × " + (r.cat === "panettoni" ? "Panettone " : "") + esc(r.nome) + (r.cat === "asporto" ? " (persone)" : "") + '</span><span>' + eur(r.n * r.prezzo) + '</span></div>').join("");
  const resto = Math.max(0, Number(o.totale) - Number(o.acconto || 0));
  const wa = tel(o.telefono);
  const msg = "Buongiorno " + (o.cliente_nome || "") + ", confermiamo il suo ordine:\n" + (o.righe || []).map((r) => "• " + r.n + " × " + (r.cat === "panettoni" ? "Panettone " : "") + r.nome).join("\n")
    + "\nTotale: " + eur(o.totale) + "\nRitiro: " + (o.ritiro_luogo || "") + ", " + etiGiorno(o.ritiro_giorno) + (o.ritiro_fascia ? ", " + o.ritiro_fascia : "") + "\nGrazie!";
  const id = o.id;
  const nuovo = o.canale === "sito" && o.stato === "da_preparare" && Date.now() - new Date(o.created_at).getTime() < 864e5;
  return '<div class="po-card po-' + o.stato + (nuovo ? " po-nuovo" : "") + '">' + (nuovo ? '<div class="po-m" style="color:#2b6cb0;font-weight:700">🌐 Nuovo dal sito</div>' : "")
    + '<div class="po-h"><div><b>' + esc(o.cliente_nome) + '</b>' + (o.telefono ? ' · <a href="tel:' + esc(o.telefono) + '">' + esc(o.telefono) + '</a>' : "") + '<div class="po-m">'
    + esc(o.ritiro_luogo || "") + (o.ritiro_fascia ? " · " + esc(o.ritiro_fascia) : "") + " · " + (CANALI[o.canale] || "") + '</div></div>'
    + '<span class="po-st">' + STATI[o.stato] + '</span></div>'
    + righe
    + (Number(o.sconto) ? '<div class="po-r"><span>Sconto' + (o.sconto_perc ? " " + Number(o.sconto_perc) + "%" : "") + '</span><span>− ' + eur(o.sconto) + '</span></div>' : "")
    + '<div class="po-r po-totr"><span>Totale' + (o.pagato ? ' · <span class="po-ok">pagato</span>' : Number(o.acconto) ? ' · acconto ' + eur(o.acconto) + ', resta ' + eur(resto) : ' · <span class="po-no">da pagare</span>') + '</span><b>' + eur(o.totale) + '</b></div>'
    + (o.note ? '<div class="po-note">📝 ' + esc(o.note) + '</div>' : "")
    + '<div class="po-az">'
    + (o.stato === "da_preparare" ? '<button class="app-button small" data-st="pronto" data-id="' + id + '">✓ Pronto</button>' : "")
    + (o.stato === "da_preparare" || o.stato === "pronto" ? '<button class="app-button small green" data-st="ritirato" data-id="' + id + '">📦 Ritirato</button>' : "")
    + (o.stato === "ritirato" || o.stato === "annullato" ? '<button class="app-button small gray" data-st="da_preparare" data-id="' + id + '">↩ Riapri</button>' : "")
    + '<button class="app-button small ' + (o.pagato ? "gray" : "") + '" data-pag="' + id + '" data-v="' + (o.pagato ? 0 : 1) + '">' + (o.pagato ? "Non pagato" : "€ Pagato") + '</button>'
    + '<button class="app-button small gray" data-mod="' + id + '">✏️ Modifica</button>'
    + (wa ? '<a class="app-button small gray" target="_blank" rel="noopener" href="https://wa.me/' + wa + '?text=' + encodeURIComponent(msg) + '">💬 Conferma</a>' : "")
    + (o.stato !== "annullato" && o.stato !== "ritirato" ? '<button class="app-button small gray" data-ann="' + id + '">✕</button>' : "")
    + '</div></div>';
}

async function aggiorna(id, campi) {
  const { error } = await sb().from("preordini").update(campi).eq("id", id);
  if (error) { alert("Non salvato: " + error.message); return; }
  const o = S.ordini.find((x) => String(x.id) === String(id)); if (o) Object.assign(o, campi);
  disegna();
}

// ── FORM: nuovo ordine o modifica ──
function apriForm(o) {
  const q = {}, prezzi = {};
  const libere = [];
  (o && o.righe || []).forEach((r) => {
    const l0 = S.listino.find((l) => l.cat === r.cat && l.nome === r.nome);
    if (l0) { q[r.cat + "|" + r.nome] = r.n; if (Number(r.prezzo) !== l0.prezzo) prezzi[r.cat + "|" + r.nome] = Number(r.prezzo); }
    else libere.push({ nome: r.nome, prezzo: r.prezzo, n: r.n });
  });
  S.form = {
    id: o ? o.id : null, q, libere,
    nome: o ? o.cliente_nome : "", telefono: o ? o.telefono || "" : "",
    luogo: o ? String(o.ritiro_luogo || LUOGHI[0]).replace("’", "'") : LUOGHI[0],
    giorno: o ? o.ritiro_giorno || "" : "", fascia: o ? o.ritiro_fascia || "" : "",
    note: o ? o.note || "" : "", canale: o ? o.canale : "telefono",
    pagato: o ? o.pagato : false, acconto: o ? Number(o.acconto) || 0 : 0,
    scontoTipo: o && o.sconto_perc ? "%" : "€",
    scontoVal: o ? (o.sconto_perc ? Number(o.sconto_perc) : Number(o.sconto) || 0) : 0,
    cercaVino: "", prezzi,
  };
  disegnaForm();
  document.getElementById("poForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

function righeForm() {
  const F = S.form, R = [];
  S.listino.forEach((l) => { const n = F.q[l.cat + "|" + l.nome] || 0; const k = l.cat + "|" + l.nome; if (n > 0) R.push({ cat: l.cat, nome: l.nome, prezzo: F.prezzi[k] ?? l.prezzo, n }); });
  F.libere.forEach((l) => { if (l.nome && l.n > 0) R.push({ cat: "altro", nome: l.nome, prezzo: Number(l.prezzo) || 0, n: l.n }); });
  return R;
}

function disegnaForm() {
  const F = S.form, el = document.getElementById("poForm");
  if (!F) { el.innerHTML = ""; return; }
  const gruppi = {};
  S.listino.forEach((l) => (gruppi[l.cat] = gruppi[l.cat] || []).push(l));
  const voce = (l) => { const k = l.cat + "|" + l.nome, n = F.q[k] || 0;
    return '<div class="po-v' + (n ? " on" : "") + '"><div><div>' + esc(l.nome) + '</div>' + (F.prezzi[k] != null ? '<small class="po-pz mod" data-pz="' + esc(k) + '">✏️ ' + eur(F.prezzi[k]) + ' <s>' + eur(l.prezzo) + '</s></small>' : '<small class="po-pz" data-pz="' + esc(k) + '">' + eur(l.prezzo) + ' ✏️</small>') + '</div>'
      + '<div class="po-q"><button type="button" data-k="' + esc(k) + '" data-d="-1">−</button><input type="number" inputmode="numeric" min="0" class="po-n" data-kn="' + esc(k) + '" value="' + (n || "") + '" placeholder="0"><button type="button" data-k="' + esc(k) + '" data-d="1">+</button></div></div>'; };
  let cat = "";
  ["panettoni", "asporto"].forEach((c) => { if (gruppi[c]) cat += '<div class="po-cat">' + CAT[c] + '</div><div class="po-griglia">' + gruppi[c].map(voce).join("") + '</div>'; });
  if (gruppi.enoteca) {
    const scelti = gruppi.enoteca.filter((l) => F.q["enoteca|" + l.nome]);
    const trovati = F.cercaVino.length >= 2 ? gruppi.enoteca.filter((l) => l.nome.toLowerCase().includes(F.cercaVino) && !F.q["enoteca|" + l.nome]).slice(0, 8) : [];
    cat += '<div class="po-cat">' + CAT.enoteca + '</div><input id="poVino" class="input-pill" placeholder="Cerca bottiglia (es. Ferrari, Brunello)…" value="' + esc(F.cercaVino) + '">'
      + '<div class="po-griglia">' + scelti.concat(trovati).map(voce).join("") + '</div>';
  }
  if (!S.listino.length) cat += '<p class="po-m">Listino online non raggiungibile: usa le righe libere qui sotto.</p>';
  cat += '<div class="po-cat">' + CAT.altro + '</div>' + F.libere.map((l, i) =>
    '<div class="po-lib"><input data-li="' + i + '" data-f="nome" placeholder="Cosa" value="' + esc(l.nome) + '"><input data-li="' + i + '" data-f="prezzo" type="number" step="0.01" placeholder="€" value="' + (l.prezzo || "") + '"><input data-li="' + i + '" data-f="n" type="number" min="0" value="' + l.n + '"></div>').join("")
    + '<button type="button" class="app-button tiny gray" id="poLibera">+ Riga libera</button>';

  const R = righeForm(), { sub, sconto, tot } = conti(R);
  const asporto = R.some((r) => r.cat === "asporto");
  const fasce = asporto ? FASCE_31 : FASCE;
  el.innerHTML = '<div class="po-card po-form"><div class="po-h"><b>' + (F.id ? "✏️ Modifica ordine" : "📞 Nuovo ordine") + '</b><button class="app-button tiny gray" id="poChiudi">Chiudi</button></div>'
    + '<div class="po-canali">' + Object.entries(CANALI).filter(([k]) => k !== "sito" || F.canale === "sito").map(([k, v]) => '<button type="button" data-c="' + k + '" class="' + (F.canale === k ? "on" : "") + '">' + v + '</button>').join("") + '</div>'
    + '<input id="poNome" class="input-pill" placeholder="Nome e cognome *" value="' + esc(F.nome) + '">'
    + '<input id="poTel" class="input-pill" type="tel" placeholder="Telefono" value="' + esc(F.telefono) + '">'
    + cat
    + '<div class="po-cat">📍 Ritiro</div><div class="po-canali">' + LUOGHI.map((l) => '<button type="button" data-l="' + esc(l) + '" class="' + (F.luogo === l ? "on" : "") + '">' + esc(l) + '</button>').join("") + '</div>'
    + '<input id="poGiorno" class="input-pill" type="date" value="' + esc(F.giorno) + '">'
    + (asporto && F.giorno && F.giorno.slice(5) !== "12-31" ? '<p class="po-avv">⚠️ Il Capodanno da asporto si ritira il 31 dicembre.</p>' : "")
    + (F.giorno && F.giorno.slice(5) === "12-25" ? '<p class="po-avv">⚠️ Il 25 dicembre siamo chiusi.</p>' : "")
    + '<div class="po-canali">' + fasce.map((f) => '<button type="button" data-fa="' + f + '" class="' + (F.fascia === f ? "on" : "") + '">' + f + '</button>').join("") + '</div>'
    + '<textarea id="poNote" class="input-pill" rows="2" placeholder="Note (biglietto, confezione regalo, …)">' + esc(F.note) + '</textarea>'
    + '<div class="po-pag"><label><input type="checkbox" id="poPagato"' + (F.pagato ? " checked" : "") + '> Già pagato</label>'
    + '<label>Acconto € <input id="poAcc" type="number" step="0.01" min="0" value="' + (F.acconto || "") + '"></label></div>'
    + '<div class="po-cat">🏷️ Sconto</div><div class="po-sconto"><div class="po-canali" style="margin:0">' + ["€", "%"].map((t) => '<button type="button" data-sc="' + t + '" class="' + (F.scontoTipo === t ? "on" : "") + '">' + t + '</button>').join("") + '</div>'
    + '<input id="poSconto" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0" value="' + (F.scontoVal || "") + '"></div>'
    + '<div class="po-r"><span>' + R.reduce((s, r) => s + r.n, 0) + ' pezzi · subtotale</span><span>' + eur(sub) + '</span></div>'
    + (sconto ? '<div class="po-r"><span>Sconto' + (F.scontoTipo === "%" ? " " + F.scontoVal + "%" : "") + '</span><span>− ' + eur(sconto) + '</span></div>' : "")
    + '<div class="po-r po-totr"><span>Totale</span><b>' + eur(tot) + '</b></div>'
    + '<p class="po-avv" id="poErr" hidden></p>'
    + '<button class="app-button green" id="poSalva" style="width:100%">💾 Salva ordine</button></div>';

  const leggi = () => { F.nome = val("poNome"); F.telefono = val("poTel"); F.giorno = val("poGiorno"); F.note = val("poNote"); F.pagato = document.getElementById("poPagato").checked; F.acconto = Number(val("poAcc")) || 0; F.scontoVal = Math.max(0, Number(val("poSconto").replace(",", ".")) || 0); };
  el.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => { leggi();
    const k = b.dataset.k; let n = (F.q[k] || 0) + Number(b.dataset.d);
    if (k.startsWith("asporto|")) { if (n === 1 && b.dataset.d === "1") n = 2; if (n === 1) n = 0; } // minimo 2 persone
    F.q[k] = Math.max(0, n); disegnaForm(); });
  // prezzo a mano solo per questo ordine (forniture con prezzi particolari): si tocca il prezzo
  el.querySelectorAll("[data-pz]").forEach((x) => x.onclick = () => { leggi();
    const k = x.dataset.pz, base = (S.listino.find((l) => l.cat + "|" + l.nome === k) || {}).prezzo;
    const v = prompt("Prezzo per questo ordine (vuoto = prezzo di listino " + eur(base) + ")", F.prezzi[k] != null ? String(F.prezzi[k]).replace(".", ",") : "");
    if (v === null) return;
    const n = Number(String(v).replace(",", ".").trim());
    if (String(v).trim() === "" || !isFinite(n) || n < 0) delete F.prezzi[k]; else F.prezzi[k] = Math.round(n * 100) / 100;
    disegnaForm(); });
  el.querySelectorAll("[data-kn]").forEach((i) => {
    i.onfocus = () => i.select();
    i.onchange = () => { leggi(); let n = Math.max(0, Math.floor(Number(i.value) || 0)); if (i.dataset.kn.startsWith("asporto|") && n === 1) n = 2; F.q[i.dataset.kn] = n; disegnaForm(); };
    i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); i.blur(); } };
  });
  el.querySelectorAll("[data-sc]").forEach((b) => b.onclick = () => { leggi(); F.scontoTipo = b.dataset.sc; disegnaForm(); });
  el.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { leggi(); F.canale = b.dataset.c; disegnaForm(); });
  el.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => { leggi(); F.luogo = b.dataset.l; disegnaForm(); });
  el.querySelectorAll("[data-fa]").forEach((b) => b.onclick = () => { leggi(); F.fascia = F.fascia === b.dataset.fa ? "" : b.dataset.fa; disegnaForm(); });
  el.querySelectorAll("[data-li]").forEach((i) => i.onchange = () => { leggi(); const l = F.libere[i.dataset.li]; l[i.dataset.f] = i.dataset.f === "nome" ? i.value : Number(i.value) || 0; disegnaForm(); });
  document.getElementById("poGiorno").onchange = () => { leggi(); disegnaForm(); };
  document.getElementById("poSconto").onchange = () => { leggi(); disegnaForm(); };
  document.getElementById("poLibera").onclick = () => { leggi(); F.libere.push({ nome: "", prezzo: 0, n: 1 }); disegnaForm(); };
  const vino = document.getElementById("poVino");
  if (vino) vino.oninput = () => { leggi(); F.cercaVino = vino.value.trim().toLowerCase(); disegnaForm(); const v = document.getElementById("poVino"); v.focus(); v.setSelectionRange(v.value.length, v.value.length); };
  document.getElementById("poChiudi").onclick = () => { S.form = null; disegnaForm(); };
  document.getElementById("poSalva").onclick = () => { leggi(); salva(); };
}

const val = (id) => (document.getElementById(id).value || "").trim();
const r2 = (n) => Math.round(n * 100) / 100;
function conti(R) {
  const F = S.form, sub = r2(R.reduce((s, r) => s + r.n * r.prezzo, 0));
  const sconto = Math.min(sub, r2(F.scontoTipo === "%" ? sub * Math.min(100, F.scontoVal) / 100 : F.scontoVal));
  return { sub, sconto, tot: r2(sub - sconto) };
}

async function salva() {
  const F = S.form, R = righeForm(), err = document.getElementById("poErr");
  const no = (t) => { err.textContent = t; err.hidden = false; };
  if (!F.nome) return no("Scrivi il nome del cliente.");
  if (!R.length) return no("Aggiungi almeno un prodotto.");
  if (!F.giorno) return no("Scegli il giorno di ritiro.");
  const st = window.state || {};
  const rec = {
    azienda_id: st.azienda.id, sede_id: (st.sedeAttiva && st.sedeAttiva.id) || null,
    cliente_nome: F.nome, telefono: F.telefono || null, righe: R,
    subtotale: conti(R).sub, sconto: conti(R).sconto, sconto_perc: F.scontoTipo === "%" && F.scontoVal ? Math.min(100, F.scontoVal) : null,
    totale: conti(R).tot,
    ritiro_luogo: F.luogo, ritiro_giorno: F.giorno, ritiro_fascia: F.fascia || null,
    note: F.note || null, canale: F.canale, pagato: F.pagato, acconto: F.acconto || 0,
  };
  const btn = document.getElementById("poSalva"); btn.disabled = true; btn.textContent = "Salvo…";
  const q = F.id ? sb().from("preordini").update(rec).eq("id", F.id).select().single() : sb().from("preordini").insert(rec).select().single();
  const { data, error } = await q;
  if (error) { btn.disabled = false; btn.textContent = "💾 Salva ordine"; return no("Non salvato: " + error.message); }
  if (F.id) { const i = S.ordini.findIndex((o) => o.id === F.id); if (i >= 0) S.ordini[i] = data; }
  else S.ordini.push(data);
  S.ordini.sort((a, b) => String(a.ritiro_giorno || "9").localeCompare(String(b.ritiro_giorno || "9")) || String(a.created_at).localeCompare(String(b.created_at)));
  S.form = null; disegnaForm(); disegna();
}

const CSS = `<style>
.po{max-width:760px;margin:0 auto}
.po-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}.po-top h2{margin:0}
.po-card{background:#fff;border:1px solid #e5e1d8;border-radius:14px;padding:12px 14px;margin:10px 0;box-shadow:0 1px 3px rgba(0,0,0,.04)}
.po-card summary{cursor:pointer}
.po-err{background:#fff4f2;border-color:#f3c2b8}
.po-m{color:#777;font-size:13px}
.po-h{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px}
.po-h a{color:inherit}
.po-r{display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:14px}
.po-totr{border-top:1px solid #eee;margin-top:6px;padding-top:8px;font-size:15px}
.po-ok{color:#1d8a4b;font-weight:600}.po-no{color:#c0392b;font-weight:600}
.po-note{background:#fbf7ef;border-radius:8px;padding:6px 8px;margin-top:6px;font-size:13px}
.po-az{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.po-st{font-size:12px;font-weight:700;padding:3px 8px;border-radius:20px;background:#eee;white-space:nowrap}
.po-da_preparare .po-st{background:#fff1d6;color:#9a6400}.po-pronto .po-st{background:#dff3ff;color:#0b6aa2}
.po-ritirato{opacity:.7}.po-ritirato .po-st{background:#def5e6;color:#1d8a4b}
.po-annullato{opacity:.5}.po-annullato .po-st{background:#f6dcdc;color:#a33}
.po-filtri,.po-canali{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.po-filtri button,.po-canali button{border:1px solid #d8d3c8;background:#fff;border-radius:20px;padding:7px 12px;font-size:14px;cursor:pointer}
.po-filtri button.on,.po-canali button.on{background:#2b1d0e;color:#fff;border-color:#2b1d0e}
.po-sep{font-weight:700;margin:16px 0 4px;text-transform:capitalize;color:#8a6a3a}
.po-tot{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.po-tot span{background:#fbf7ef;border-radius:8px;padding:5px 9px;font-size:13px}
.po-g{margin-top:8px}.po-gt{font-weight:700;text-transform:capitalize;font-size:13px;color:#8a6a3a}
.po-form .input-pill{width:100%;margin:5px 0;box-sizing:border-box}
.po-cat{font-weight:700;margin:14px 0 6px}
.po-griglia{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px}
.po-v{display:flex;justify-content:space-between;align-items:center;gap:8px;border:1px solid #e5e1d8;border-radius:10px;padding:7px 9px;font-size:14px}
.po-v.on{border-color:#2b1d0e;background:#fbf7ef}
.po-v small{color:#777}
.po-pz{cursor:pointer;text-decoration:underline dotted}.po-pz.mod{color:#c2410c;font-weight:700}.po-pz s{color:#999;font-weight:400}
.po-q{display:flex;align-items:center;gap:6px}
.po-q button{width:38px;height:38px;border-radius:50%;border:1px solid #cfc8b8;background:#fff;font-size:20px;line-height:1;cursor:pointer}
.po-n{width:54px;height:38px;text-align:center;font-size:17px;font-weight:700;border:1px solid #cfc8b8;border-radius:8px;-moz-appearance:textfield}
.po-n::-webkit-outer-spin-button,.po-n::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.po-sconto{display:flex;gap:8px;align-items:center}.po-sconto input{width:110px;padding:9px;border:1px solid #d8d3c8;border-radius:8px;font-size:15px}
.po-nuovo{border-color:#2b6cb0;box-shadow:0 0 0 2px rgba(43,108,176,.15)}
.po-lib{display:grid;grid-template-columns:1fr 80px 60px;gap:6px;margin:4px 0}
.po-lib input,.po-pag input[type=number]{padding:8px;border:1px solid #d8d3c8;border-radius:8px;font-size:14px;width:100%;box-sizing:border-box}
.po-pag{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin:8px 0}.po-pag label{display:flex;align-items:center;gap:6px}
.po-pag input[type=number]{width:90px}
.po-avv{color:#a35a00;font-size:13px;margin:4px 0}
</style>`;
