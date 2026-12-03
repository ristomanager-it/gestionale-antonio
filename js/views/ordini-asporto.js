// ASPORTO E DELIVERY — SALA › 🛍 Asporto e Delivery
// Planning del giorno a fasce di 30 minuti: ogni ordine (dal sito, da WhatsApp o preso al telefono) è una scheda.
// Si sposta trascinandola su un'altra fascia (col mouse subito, col dito tenendo premuto un attimo).
// Toccandola si apre il dettaglio: cucina, pronto, consegnato, pagato, annulla, link al cliente per modificare.
// Gli ordini sono in ordini_menu_pubblico; la comanda per la cucina la crea ordine_in_comanda.

const sb = () => window.supabaseClient || window.supabase;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const eur = (n) => (Number(n) || 0).toFixed(2).replace(".", ",") + " €";
const iso = (d) => { const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
const etiGiorno = (s) => new Date(s + "T12:00:00").toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
const hm = (t) => String(t || "").slice(0, 5);
const min = (t) => { const [h, m] = hm(t).split(":").map(Number); return h * 60 + (m || 0); };
const daMin = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const tel = (t) => { let x = String(t || "").replace(/\D/g, ""); if (x && !x.startsWith("39") && x.length <= 10) x = "39" + x; return x; };
const ICONA = { asporto: "🛍", domicilio: "🛵" };
const PASSO = 30, DALLE = 11 * 60, ALLE = 23 * 60;

let S = { giorno: iso(new Date()), ordini: [], righe: {}, comande: {}, annullati: false, aperto: null, timer: null, trascino: null };

export async function render(app) {
  app.innerHTML = '<section class="view oa">' + CSS
    + '<div class="oa-top"><h2>🛍 Asporto e Delivery</h2><button class="app-button green" id="oaNuovo">+ Nuovo ordine</button></div>'
    + '<div class="oa-nav"><button id="oaPrima" aria-label="Giorno prima">◀</button><button id="oaOggi">Oggi</button><input type="date" id="oaData"><button id="oaDopo" aria-label="Giorno dopo">▶</button></div>'
    + '<div id="oaGiorno" class="oa-giorno"></div><div id="oaK" class="oa-k"></div>'
    + '<label class="oa-ch"><input type="checkbox" id="oaAnn"> Mostra anche gli annullati</label>'
    + '<p class="oa-m">Per spostare un ordine trascinalo su un\'altra fascia (col dito: tienilo premuto un attimo).</p>'
    + '<div id="oaPlan"><p class="oa-m">Carico…</p></div></section>';
  const vai = (g) => { S.giorno = g; carica(); };
  document.getElementById("oaPrima").onclick = () => { const d = new Date(S.giorno + "T12:00:00"); d.setDate(d.getDate() - 1); vai(iso(d)); };
  document.getElementById("oaDopo").onclick = () => { const d = new Date(S.giorno + "T12:00:00"); d.setDate(d.getDate() + 1); vai(iso(d)); };
  document.getElementById("oaOggi").onclick = () => vai(iso(new Date()));
  document.getElementById("oaData").onchange = (e) => e.target.value && vai(e.target.value);
  document.getElementById("oaAnn").onchange = (e) => { S.annullati = e.target.checked; disegna(); };
  document.getElementById("oaNuovo").onclick = () => nuovoOrdine();
  await carica();
  clearInterval(S.timer);
  S.timer = setInterval(() => {
    if (!document.getElementById("oaPlan")) return clearInterval(S.timer);
    if (!S.trascino && !document.querySelector(".oa-sheet")) carica();
  }, 30000);
}

async function carica() {
  const aid = window.state?.azienda?.id;
  document.getElementById("oaData").value = S.giorno;
  document.getElementById("oaGiorno").textContent = etiGiorno(S.giorno);
  const { data, error } = await sb().from("ordini_menu_pubblico").select("*")
    .eq("azienda_id", aid).in("tipo_consegna", ["asporto", "domicilio"]).eq("data_consegna", S.giorno)
    .order("slot_inizio", { ascending: true, nullsFirst: true }).limit(500);
  if (error) { document.getElementById("oaPlan").innerHTML = '<p class="oa-m">Errore: ' + esc(error.message) + '</p>'; return; }
  S.ordini = data || [];
  const ids = S.ordini.map((o) => o.id), cids = S.ordini.map((o) => o.comanda_id).filter(Boolean);
  const [r, c] = await Promise.all([
    ids.length ? sb().from("ordini_menu_pubblico_righe").select("id, ordine_id, nome_prodotto, quantita, prezzo_unitario, testo_opzioni, note").in("ordine_id", ids) : { data: [] },
    cids.length ? sb().from("comande").select("id, stato").in("id", cids) : { data: [] },
  ]);
  S.righe = {}; (r.data || []).forEach((x) => (S.righe[x.ordine_id] = S.righe[x.ordine_id] || []).push(x));
  S.comande = {}; (c.data || []).forEach((x) => (S.comande[x.id] = x.stato));
  disegna();
}

function oraDi(o) { return o.slot_inizio ? hm(o.slot_inizio) : (/^\d{1,2}:\d{2}/.test(o.orario_consegna || "") ? hm(o.orario_consegna.padStart(5, "0")) : null); }
function fascia(o) { const t = oraDi(o); if (!t) return "—"; return daMin(Math.floor(min(t) / PASSO) * PASSO); }
function inCucina(o) { const s = S.comande[o.comanda_id]; return s === "in_corso" || s === "pagata" || s === "chiusa"; }

function disegna() {
  const vis = S.ordini.filter((o) => S.annullati || o.stato_ordine !== "annullato");
  const attivi = S.ordini.filter((o) => o.stato_ordine !== "annullato");
  const daPagare = attivi.filter((o) => o.stato_pagamento !== "pagato").reduce((s, o) => s + Number(o.totale || 0) - Number(o.pagato_importo || 0), 0);
  document.getElementById("oaK").innerHTML = '<div><b>' + attivi.length + '</b><span>ordini</span></div>'
    + '<div><b>' + attivi.filter((o) => o.tipo_consegna === "domicilio").length + '</b><span>🛵 consegne</span></div>'
    + '<div><b>' + eur(attivi.reduce((s, o) => s + Number(o.totale || 0), 0)) + '</b><span>totale</span></div>'
    + '<div><b>' + eur(daPagare) + '</b><span>da incassare</span></div>';
  // fasce: dalle 11 alle 23, allargate se c'è un ordine fuori orario
  let da = DALLE, a = ALLE;
  vis.forEach((o) => { const t = oraDi(o); if (t) { da = Math.min(da, Math.floor(min(t) / PASSO) * PASSO); a = Math.max(a, min(t) + PASSO); } });
  const fasce = []; for (let m = da; m < a; m += PASSO) fasce.push(daMin(m));
  const per = {}; vis.forEach((o) => (per[fascia(o)] = per[fascia(o)] || []).push(o));
  const ora = new Date(), oraMin = ora.getHours() * 60 + ora.getMinutes(), oggi = S.giorno === iso(ora);
  let h = per["—"] ? '<div class="oa-slot oa-senza" data-slot=""><div class="oa-ora">senza<br>orario</div><div class="oa-zona">' + per["—"].map(card).join("") + '</div></div>' : "";
  h += fasce.map((f) => {
    const lista = per[f] || [], passata = oggi && min(f) + PASSO <= oraMin, adesso = oggi && min(f) <= oraMin && oraMin < min(f) + PASSO;
    return '<div class="oa-slot' + (lista.length ? " pieno" : "") + (passata ? " passata" : "") + (adesso ? " adesso" : "") + '" data-slot="' + f + '">'
      + '<div class="oa-ora">' + f + (lista.length ? '<small>' + lista.filter((o) => o.stato_ordine !== "annullato").length + '</small>' : "") + '</div>'
      + '<div class="oa-zona">' + lista.map(card).join("") + '</div></div>';
  }).join("");
  const plan = document.getElementById("oaPlan");
  plan.innerHTML = h;
  plan.querySelectorAll(".oa-card").forEach(abilitaTrascina);
  const adesso = plan.querySelector(".adesso");
  if (adesso && !S._scrollato) { S._scrollato = true; adesso.scrollIntoView({ block: "center" }); }
}

function card(o) {
  const r = S.righe[o.id] || [], pezzi = r.reduce((s, x) => s + Number(x.quantita || 0), 0);
  const stati = [];
  if (o.stato_ordine === "annullato") stati.push('<span class="oa-b x">annullato</span>');
  else if (o.stato_ordine === "consegnato") stati.push('<span class="oa-b ok">' + (o.tipo_consegna === "domicilio" ? "consegnato" : "ritirato") + '</span>');
  else if (o.stato_consegna === "pronto") stati.push('<span class="oa-b ok">pronto</span>');
  else if (inCucina(o)) stati.push('<span class="oa-b cu">in cucina</span>');
  stati.push(o.stato_pagamento === "pagato" ? '<span class="oa-b ok">pagato</span>'
    : o.stato_pagamento === "da_integrare" ? '<span class="oa-b no">da integrare ' + eur(Number(o.totale) - Number(o.pagato_importo || 0)) + '</span>'
    : '<span class="oa-b no">da pagare</span>');
  if (o.modificato_cliente_il) stati.push('<span class="oa-b mod">✏️ modificato</span>');
  return '<div class="oa-card ' + o.tipo_consegna + (o.stato_ordine === "annullato" ? " annullato" : "") + '" data-id="' + o.id + '">'
    + '<div class="oa-c1"><span>' + (ICONA[o.tipo_consegna] || "📦") + " " + esc(o.cliente_nome || "Cliente") + '</span><b>' + eur(o.totale) + '</b></div>'
    + '<div class="oa-c2">' + (oraDi(o) || "") + " · " + pezzi + (pezzi === 1 ? " piatto" : " piatti") + (o.tipo_consegna === "domicilio" && o.indirizzo ? " · " + esc(o.indirizzo + (o.civico ? " " + o.civico : "")) : "") + '</div>'
    + '<div class="oa-c3">' + stati.join("") + '</div></div>';
}

// ── TRASCINAMENTO: mouse subito, dito dopo una pressione di 280 ms ──
function abilitaTrascina(el) {
  let t0 = null, x0 = 0, y0 = 0, lp = null, mosso = false;
  el.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    t0 = e; x0 = e.clientX; y0 = e.clientY; mosso = false;
    if (e.pointerType !== "mouse") lp = setTimeout(() => { lp = null; inizia(el, x0, y0); try { navigator.vibrate && navigator.vibrate(30); } catch (x) {} }, 280);
  });
  el.addEventListener("pointermove", (e) => {
    if (!t0) return;
    const d = Math.hypot(e.clientX - x0, e.clientY - y0);
    if (d > 8) mosso = true;
    if (lp && d > 8) { clearTimeout(lp); lp = null; t0 = null; return; } // il dito scorre la pagina
    if (e.pointerType === "mouse" && d > 6 && !S.trascino) inizia(el, e.clientX, e.clientY);
  });
  el.addEventListener("pointerup", () => { if (lp) clearTimeout(lp); lp = null; if (!S.trascino && t0 && !mosso) apri(el.dataset.id); t0 = null; });
  el.addEventListener("pointercancel", () => { if (lp) clearTimeout(lp); lp = null; t0 = null; });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

function inizia(el, x, y) {
  const o = S.ordini.find((z) => z.id === el.dataset.id);
  if (!o || o.stato_ordine === "annullato" || o.stato_ordine === "consegnato") return;
  const r = el.getBoundingClientRect(), fantasma = el.cloneNode(true);
  fantasma.className += " oa-fantasma"; fantasma.style.width = r.width + "px";
  document.body.appendChild(fantasma);
  el.classList.add("oa-origine");
  S.trascino = { o, el, fantasma, dx: x - r.left, dy: y - r.top, sopra: null };
  muovi(x, y);
  const mv = (e) => { e.preventDefault(); const p = e.touches ? e.touches[0] : e; muovi(p.clientX, p.clientY); };
  const su = (e) => { document.removeEventListener("pointermove", mv); document.removeEventListener("touchmove", mv); document.removeEventListener("pointerup", su); document.removeEventListener("touchend", su); lascia(); };
  document.addEventListener("pointermove", mv, { passive: false });
  document.addEventListener("touchmove", mv, { passive: false });
  document.addEventListener("pointerup", su); document.addEventListener("touchend", su);
}

function muovi(x, y) {
  const T = S.trascino; if (!T) return;
  T.fantasma.style.left = (x - T.dx) + "px"; T.fantasma.style.top = (y - T.dy) + "px";
  T.fantasma.style.display = "none";
  const sotto = document.elementFromPoint(x, y); T.fantasma.style.display = "";
  const slot = sotto && sotto.closest(".oa-slot[data-slot]");
  if (T.sopra !== slot) { if (T.sopra) T.sopra.classList.remove("sopra"); T.sopra = slot; if (slot) slot.classList.add("sopra"); }
  if (y < 70) window.scrollBy(0, -14); else if (y > innerHeight - 70) window.scrollBy(0, 14);
}

async function lascia() {
  const T = S.trascino; S.trascino = null; if (!T) return;
  T.fantasma.remove(); T.el.classList.remove("oa-origine");
  if (T.sopra) T.sopra.classList.remove("sopra");
  const nuova = T.sopra && T.sopra.dataset.slot;
  if (!nuova || nuova === fascia(T.o)) return;
  const prima = T.o.slot_inizio;
  T.o.slot_inizio = nuova + ":00"; T.o.orario_consegna = nuova; disegna();
  const { error } = await sb().rpc("ordine_sposta", { p_ordine: T.o.id, p_data: S.giorno, p_slot: nuova });
  if (error) { T.o.slot_inizio = prima; disegna(); alert("Non spostato: " + error.message); return; }
  toast("Spostato alle " + nuova + (T.o.cliente_telefono ? ' · <a target="_blank" rel="noopener" href="https://wa.me/' + tel(T.o.cliente_telefono) + '?text=' + encodeURIComponent("Buongiorno " + (T.o.cliente_nome || "") + ", il suo ordine " + (T.o.tipo_consegna === "domicilio" ? "arriverà" : "sarà pronto") + " alle " + nuova + ". Grazie!") + '">💬 avvisa il cliente</a>' : ""));
}

function toast(html) {
  document.querySelector(".oa-toast")?.remove();
  const t = document.createElement("div"); t.className = "oa-toast"; t.innerHTML = html; document.body.appendChild(t);
  setTimeout(() => t.remove(), 7000);
}

// ── DETTAGLIO ORDINE ──
function apri(id) {
  const o = S.ordini.find((z) => z.id === id); if (!o) return;
  const r = S.righe[o.id] || [], link = location.origin + "/ordine.html?t=" + o.token_ordine;
  const cs = S.comande[o.comanda_id], chiuso = o.stato_ordine === "annullato" || o.stato_ordine === "consegnato";
  const ind = [o.indirizzo, o.civico, o.cap, o.citta].filter(Boolean).join(" ");
  const msg = "Buongiorno " + (o.cliente_nome || "") + ", ecco il suo ordine: " + link + "\nDa questa pagina può cambiare orario e quantità fino a un'ora prima.";
  const b = (az, testo, cl) => '<button class="app-button small ' + (cl || "") + '" data-az="' + az + '">' + testo + '</button>';
  foglio('<div class="oa-h"><b>' + (ICONA[o.tipo_consegna] || "") + " " + esc(o.cliente_nome) + '</b><span>' + (oraDi(o) || "senza orario") + '</span></div>'
    + (o.cliente_telefono ? '<div class="oa-m"><a href="tel:' + esc(o.cliente_telefono) + '">📞 ' + esc(o.cliente_telefono) + '</a></div>' : "")
    + (o.tipo_consegna === "domicilio" && ind ? '<div class="oa-m"><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(ind) + '">📍 ' + esc(ind) + '</a>' + (o.campanello ? " · campanello " + esc(o.campanello) : "") + (o.piano ? " · piano " + esc(o.piano) : "") + '</div>' : "")
    + r.map((x) => '<div class="oa-r"><span>' + x.quantita + " × " + esc(x.nome_prodotto) + (x.testo_opzioni ? ' <small>(' + esc(x.testo_opzioni) + ')</small>' : "") + (x.note ? ' <small class="oa-nota">' + esc(x.note) + '</small>' : "") + '</span><span>' + eur(x.quantita * x.prezzo_unitario) + '</span></div>').join("")
    + (Number(o.costo_consegna) ? '<div class="oa-r"><span>Consegna</span><span>' + eur(o.costo_consegna) + '</span></div>' : "")
    + '<div class="oa-r oa-tot"><span>Totale · ' + (o.stato_pagamento === "pagato" ? "pagato" : o.stato_pagamento === "da_integrare" ? "pagati " + eur(o.pagato_importo) + ", da integrare " + eur(Number(o.totale) - Number(o.pagato_importo || 0)) : "da pagare") + '</span><b>' + eur(o.totale) + '</b></div>'
    + (o.allergie_note ? '<div class="oa-nota-box">⚠️ ' + esc(o.allergie_note) + '</div>' : "")
    + (o.note_consegna ? '<div class="oa-nota-box">📝 ' + esc(o.note_consegna) + '</div>' : "")
    + (o.modificato_cliente_il ? '<div class="oa-m">✏️ Modificato dal cliente il ' + new Date(o.modificato_cliente_il).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + '</div>' : "")
    + '<div class="oa-az">'
    + (!chiuso && cs === "aperta" ? b("cucina", "🔥 Manda in cucina", "green") : "")
    + (!chiuso && o.stato_consegna !== "pronto" ? b("pronto", "✓ Pronto") : "")
    + (!chiuso ? b("consegnato", o.tipo_consegna === "domicilio" ? "🛵 Consegnato" : "📦 Ritirato", "green") : "")
    + (o.stato_pagamento !== "pagato" && o.stato_ordine !== "annullato" ? b("pagato", o.stato_pagamento === "da_integrare" ? "€ Differenza incassata" : "€ Pagato") : "")
    + (o.cliente_telefono ? '<a class="app-button small gray" target="_blank" rel="noopener" href="https://wa.me/' + tel(o.cliente_telefono) + '?text=' + encodeURIComponent(msg) + '">💬 Link al cliente</a>' : "")
    + '<a class="app-button small gray" target="_blank" rel="noopener" href="' + esc(link) + '">🔗 Pagina ordine</a>'
    + (o.stato_ordine === "annullato" ? b("riapri", "↩ Riapri", "gray") : !chiuso ? b("annulla", "✕ Annulla", "gray") : "")
    + '</div>'
    + (cs && cs !== "aperta" ? '<p class="oa-m">La comanda è già in cucina: la stampa si rifà da Comande.</p>' : ""));
  document.querySelectorAll(".oa-sheet [data-az]").forEach((x) => x.onclick = () => azione(o, x.dataset.az, x));
}

async function azione(o, az, btn) {
  if (az === "annulla" && !confirm("Annullare l'ordine di " + (o.cliente_nome || "") + "?")) return;
  btn.disabled = true;
  let error;
  if (az === "cucina") {
    const e1 = await sb().from("comanda_righe").update({ stato: "in_preparazione" }).eq("comanda_id", o.comanda_id).eq("stato", "in_attesa");
    const e2 = await sb().from("comande").update({ stato: "in_corso" }).eq("id", o.comanda_id);
    error = e1.error || e2.error;
  } else {
    ({ error } = await sb().rpc("ordine_staff_stato", { p_ordine: o.id, p_azione: az }));
  }
  if (error) { btn.disabled = false; alert("Non fatto: " + error.message); return; }
  chiudiFoglio(); await carica();
}

function foglio(html) {
  chiudiFoglio();
  const f = document.createElement("div"); f.className = "oa-sheet";
  f.innerHTML = '<div class="oa-sheet-in"><button class="oa-x" aria-label="Chiudi">✕</button>' + html + '</div>';
  f.onclick = (e) => { if (e.target === f) chiudiFoglio(); };
  f.querySelector(".oa-x").onclick = chiudiFoglio;
  document.body.appendChild(f);
  return f;
}
function chiudiFoglio() { document.querySelectorAll(".oa-sheet").forEach((x) => x.remove()); }

// ── NUOVO ORDINE AL TELEFONO ──
async function nuovoOrdine() {
  const aid = window.state?.azienda?.id, sede = window.state?.sedeAttiva?.id || null;
  const { data: menus } = await sb().from("menu").select("id, nome, sede_id, ritiro_attivo, consegna_attiva").eq("azienda_id", aid).eq("ordinabile", true).order("nome");
  if (!(menus || []).length) { alert("Nessun menu ordinabile: attivalo nel Menu Builder."); return; }
  const pref = menus.find((m) => /asporto|delivery/i.test(m.nome)) || menus.find((m) => m.ritiro_attivo || m.consegna_attiva) || menus[0];
  const F = { menu: pref.id, tipo: "asporto", q: {}, voci: [], cat: {}, cerca: "", nome: "", telefono: "", indirizzo: "", costo: 0, giorno: S.giorno, ora: "", note: "", prezzi: {} };
  async function caricaVoci() {
    const [v, c] = await Promise.all([
      sb().from("menu_voci").select("id, nome, nome_snapshot, prezzo, prezzo_override, categoria_id, ordine, no_domicilio, attivo, visibile, disponibile").eq("menu_id", F.menu).order("ordine"),
      sb().from("menu_categorie").select("id, nome, ordine").eq("menu_id", F.menu).order("ordine"),
    ]);
    F.voci = (v.data || []).filter((x) => x.attivo !== false && x.disponibile !== false);
    F.cat = {}; (c.data || []).forEach((x, i) => (F.cat[x.id] = { nome: x.nome, ord: x.ordine ?? i }));
  }
  await caricaVoci();
  const listino = (v) => Number(v.prezzo_override ?? v.prezzo) || 0;
  const prezzo = (v) => F.prezzi[v.id] ?? listino(v);
  const leggi = () => { const g = (id) => (document.getElementById(id)?.value || "").trim();
    F.nome = g("onNome"); F.telefono = g("onTel"); F.indirizzo = g("onInd"); F.costo = Number(g("onCosto").replace(",", ".")) || 0; F.giorno = g("onGiorno") || F.giorno; F.ora = g("onOra"); F.note = g("onNote"); };
  function disegnaForm() {
    const voci = F.voci.filter((v) => !(F.tipo === "domicilio" && v.no_domicilio));
    const cerca = F.cerca.toLowerCase();
    const gruppi = {};
    voci.filter((v) => !cerca || (v.nome_snapshot || v.nome || "").toLowerCase().includes(cerca)).forEach((v) => (gruppi[v.categoria_id || ""] = gruppi[v.categoria_id || ""] || []).push(v));
    const ordCat = Object.keys(gruppi).sort((a, b) => ((F.cat[a] || {}).ord ?? 999) - ((F.cat[b] || {}).ord ?? 999));
    const sub = voci.reduce((s, v) => s + (F.q[v.id] || 0) * prezzo(v), 0), pezzi = Object.values(F.q).reduce((s, n) => s + n, 0);
    const ore = []; for (let m = DALLE; m < ALLE; m += PASSO) ore.push(daMin(m));
    foglio('<div class="oa-h"><b>📞 Nuovo ordine</b></div>'
      + '<div class="oa-tog">' + ["asporto", "domicilio"].map((t) => '<button data-tipo="' + t + '" class="' + (F.tipo === t ? "on" : "") + '">' + ICONA[t] + " " + (t === "asporto" ? "Asporto" : "Domicilio") + '</button>').join("") + '</div>'
      + (menus.length > 1 ? '<select id="onMenu" class="oa-in">' + menus.map((m) => '<option value="' + m.id + '"' + (m.id === F.menu ? " selected" : "") + '>' + esc(m.nome) + '</option>').join("") + '</select>' : "")
      + '<input id="onNome" class="oa-in" placeholder="Nome cliente *" value="' + esc(F.nome) + '">'
      + '<input id="onTel" class="oa-in" type="tel" placeholder="Telefono" value="' + esc(F.telefono) + '">'
      + (F.tipo === "domicilio" ? '<input id="onInd" class="oa-in" placeholder="Indirizzo e civico, paese" value="' + esc(F.indirizzo) + '"><label class="oa-m">Costo consegna € <input id="onCosto" class="oa-in oa-corto" type="number" step="0.5" min="0" value="' + (F.costo || "") + '"></label>' : '<input id="onInd" type="hidden"><input id="onCosto" type="hidden">')
      + '<div class="oa-due"><input id="onGiorno" class="oa-in" type="date" value="' + F.giorno + '"><select id="onOra" class="oa-in"><option value="">Orario *</option>' + ore.map((h) => '<option' + (h === F.ora ? " selected" : "") + '>' + h + '</option>').join("") + '</select></div>'
      + '<input id="onCerca" class="oa-in" placeholder="🔎 Cerca piatto…" value="' + esc(F.cerca) + '">'
      + '<div class="oa-voci">' + (ordCat.map((c) => '<div class="oa-cat">' + esc((F.cat[c] || {}).nome || "Altro") + '</div>' + gruppi[c].map((v) => { const n = F.q[v.id] || 0;
          return '<div class="oa-v' + (n ? " on" : "") + '"><div><div>' + esc(v.nome_snapshot || v.nome) + '</div>' + (F.prezzi[v.id] != null ? '<small class="oa-pz mod" data-pz="' + v.id + '">✏️ ' + eur(prezzo(v)) + ' <s>' + eur(listino(v)) + '</s></small>' : '<small class="oa-pz" data-pz="' + v.id + '">' + eur(listino(v)) + ' ✏️</small>') + '</div><div class="oa-q"><button type="button" data-v="' + v.id + '" data-d="-1">−</button><input type="number" inputmode="numeric" min="0" data-vn="' + v.id + '" value="' + (n || "") + '" placeholder="0"><button type="button" data-v="' + v.id + '" data-d="1">+</button></div></div>'; }).join("")).join("") || '<p class="oa-m">Nessun piatto.</p>') + '</div>'
      + '<textarea id="onNote" class="oa-in" rows="2" placeholder="Allergie o note">' + esc(F.note) + '</textarea>'
      + '<div class="oa-r oa-tot"><span>' + pezzi + ' piatti</span><b>' + eur(sub + (F.tipo === "domicilio" ? F.costo : 0)) + '</b></div>'
      + '<p class="oa-err" id="onErr" hidden></p><button class="app-button green" id="onSalva" style="width:100%">💾 Salva ordine</button>');
    const f = document.querySelector(".oa-sheet");
    f.querySelectorAll("[data-tipo]").forEach((x) => x.onclick = () => { leggi(); F.tipo = x.dataset.tipo; disegnaForm(); });
    const sm = document.getElementById("onMenu"); if (sm) sm.onchange = async () => { leggi(); F.menu = sm.value; F.q = {}; await caricaVoci(); disegnaForm(); };
    f.querySelectorAll("[data-v]").forEach((x) => x.onclick = () => { leggi(); F.q[x.dataset.v] = Math.max(0, (F.q[x.dataset.v] || 0) + Number(x.dataset.d)); disegnaForm(); });
    f.querySelectorAll("[data-pz]").forEach((x) => x.onclick = () => { leggi();
      const v0 = F.voci.find((v) => v.id === x.dataset.pz);
      const r = prompt("Prezzo per questo ordine (vuoto = prezzo del menu " + eur(listino(v0)) + ")", F.prezzi[v0.id] != null ? String(F.prezzi[v0.id]).replace(".", ",") : "");
      if (r === null) return;
      const n = Number(String(r).replace(",", ".").trim());
      if (String(r).trim() === "" || !isFinite(n) || n < 0) delete F.prezzi[v0.id]; else F.prezzi[v0.id] = Math.round(n * 100) / 100;
      disegnaForm(); });
    f.querySelectorAll("[data-vn]").forEach((x) => { x.onfocus = () => x.select(); x.onchange = () => { leggi(); F.q[x.dataset.vn] = Math.max(0, Math.floor(Number(x.value) || 0)); disegnaForm(); }; });
    const c = document.getElementById("onCerca");
    c.oninput = () => { leggi(); F.cerca = c.value; const sc = f.querySelector(".oa-sheet-in").scrollTop; disegnaForm(); const n = document.getElementById("onCerca"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); document.querySelector(".oa-sheet-in").scrollTop = sc; };
    document.getElementById("onCosto").onchange = () => { leggi(); disegnaForm(); };
    document.getElementById("onSalva").onclick = async () => {
      leggi();
      const err = document.getElementById("onErr"), no = (t) => { err.textContent = t; err.hidden = false; };
      if (!F.nome) return no("Scrivi il nome del cliente.");
      if (!F.ora) return no("Scegli l'orario.");
      if (F.tipo === "domicilio" && !F.indirizzo) return no("Scrivi l'indirizzo di consegna.");
      const righe = Object.entries(F.q).filter(([, n]) => n > 0).map(([voce_id, n]) => (F.prezzi[voce_id] != null ? { voce_id, n, prezzo: F.prezzi[voce_id] } : { voce_id, n }));
      if (!righe.length) return no("Aggiungi almeno un piatto.");
      const bt = document.getElementById("onSalva"); bt.disabled = true; bt.textContent = "Salvo…";
      const { data, error } = await sb().rpc("ordine_crea_staff", { p_azienda: aid, p_sede: sede || menus.find((m) => m.id === F.menu)?.sede_id || null, p_menu: F.menu, p_tipo: F.tipo,
        p_nome: F.nome, p_telefono: F.telefono, p_data: F.giorno, p_slot: F.ora, p_indirizzo: F.tipo === "domicilio" ? F.indirizzo : null, p_note: F.note, p_righe: righe, p_costo_consegna: F.tipo === "domicilio" ? F.costo : 0 });
      if (error) { bt.disabled = false; bt.textContent = "💾 Salva ordine"; return no("Non salvato: " + error.message); }
      S.giorno = F.giorno; await carica();
      const link = location.origin + "/ordine.html?t=" + data.token;
      foglio('<div class="oa-h"><b>✅ Ordine salvato</b></div><p class="oa-m">' + esc(F.nome) + " · " + F.ora + ' · la comanda è pronta in cucina.</p>'
        + (F.telefono ? '<a class="app-button green" style="display:block;text-align:center" target="_blank" rel="noopener" href="https://wa.me/' + tel(F.telefono) + '?text=' + encodeURIComponent("Buongiorno " + F.nome + ", abbiamo ricevuto il suo ordine per le " + F.ora + ". Qui lo vede e può cambiare orario o quantità fino a un'ora prima: " + link) + '">💬 Manda la conferma su WhatsApp</a>' : "")
        + '<button class="app-button gray" style="width:100%;margin-top:8px" id="onOk">Chiudi</button>');
      document.getElementById("onOk").onclick = chiudiFoglio;
    };
  }
  disegnaForm();
}

const CSS = `<style>
.oa{max-width:900px;margin:0 auto}
.oa-top{display:flex;justify-content:space-between;align-items:center;gap:10px}.oa-top h2{margin:0}
.oa-nav{display:flex;gap:6px;margin:12px 0 4px;align-items:center}
.oa-nav button,.oa-nav input{border:1px solid #d8d3c8;background:#fff;border-radius:10px;padding:8px 12px;font-size:15px}
.oa-nav input{flex:1;min-width:0}
.oa-giorno{font-weight:800;font-size:17px;text-transform:capitalize;margin:6px 0}
.oa-k{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:8px 0}
.oa-k div{background:#fff;border:1px solid #e5e1d8;border-radius:10px;padding:8px;text-align:center}.oa-k b{display:block;font-size:16px}.oa-k span{font-size:11px;color:#777}
.oa-ch{display:flex;gap:6px;align-items:center;font-size:13px;color:#555}
.oa-m{color:#666;font-size:13px;margin:4px 0}.oa-m a{color:inherit}
.oa-slot{display:flex;gap:8px;border-top:1px solid #eee;min-height:36px;padding:4px 0;transition:background .1s}
.oa-slot.passata{opacity:.55}.oa-slot.adesso .oa-ora{color:#c2410c}
.oa-slot.sopra{background:#e0f2fe;border-radius:8px}
.oa-senza{background:#fff7ed;border-radius:8px}
.oa-ora{width:52px;flex-shrink:0;font-weight:700;font-size:13px;color:#8a6a3a;padding-top:6px;text-align:right}
.oa-ora small{display:block;font-size:11px;color:#999;font-weight:600}
.oa-zona{flex:1;display:flex;flex-wrap:wrap;gap:6px;min-height:28px}
.oa-card{background:#fff;border:1px solid #e5e1d8;border-left:5px solid #f59e0b;border-radius:10px;padding:7px 9px;min-width:200px;flex:1 1 220px;max-width:340px;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:pan-y}
.oa-card.domicilio{border-left-color:#0ea5e9}.oa-card.annullato{opacity:.45;text-decoration:line-through}
.oa-c1{display:flex;justify-content:space-between;gap:6px;font-weight:700;font-size:14px}
.oa-c2{font-size:12px;color:#666;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-c3{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.oa-b{font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:20px;background:#eee}
.oa-b.ok{background:#dcfce7;color:#166534}.oa-b.no{background:#fee2e2;color:#991b1b}.oa-b.cu{background:#fef3c7;color:#92400e}.oa-b.x{background:#e5e7eb}.oa-b.mod{background:#ede9fe;color:#5b21b6}
.oa-origine{opacity:.3}
.oa-fantasma{position:fixed;z-index:9999;pointer-events:none;box-shadow:0 10px 30px rgba(0,0,0,.25);transform:rotate(2deg)}
.oa-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1f2937;color:#fff;padding:10px 16px;border-radius:12px;z-index:9999;font-size:14px;max-width:92vw}
.oa-toast a{color:#86efac;font-weight:700}
.oa-sheet{position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:9998;display:flex;align-items:flex-end;justify-content:center}
.oa-sheet-in{background:#fff;width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:18px 18px 0 0;padding:16px 16px calc(20px + env(safe-area-inset-bottom));position:relative}
.oa-x{position:absolute;right:10px;top:10px;border:none;background:#f1f5f9;border-radius:50%;width:34px;height:34px;font-size:16px;cursor:pointer}
.oa-h{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 40px 8px 0;font-size:17px}
.oa-r{display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-size:14px}
.oa-tot{border-top:1px solid #eee;margin-top:6px;padding-top:8px;font-size:15px}
.oa-nota{color:#b45309}.oa-nota-box{background:#fff7ed;border-radius:8px;padding:6px 8px;margin-top:6px;font-size:13px}
.oa-az{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.oa-tog{display:flex;gap:6px;margin-bottom:8px}.oa-tog button{flex:1;padding:10px;border:1px solid #d8d3c8;border-radius:10px;background:#fff;font-size:15px;font-weight:700}
.oa-tog button.on{background:#2b1d0e;color:#fff;border-color:#2b1d0e}
.oa-in{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d8d3c8;border-radius:10px;font-size:15px;margin:4px 0;font-family:inherit}
.oa-corto{width:100px;display:inline-block}
.oa-due{display:flex;gap:6px}
.oa-cat{font-weight:800;margin:10px 0 4px;font-size:13px;color:#8a6a3a;text-transform:uppercase}
.oa-v{display:flex;justify-content:space-between;align-items:center;gap:8px;border:1px solid #eee;border-radius:10px;padding:6px 8px;margin:4px 0;font-size:14px}
.oa-v.on{border-color:#2b1d0e;background:#fbf7ef}.oa-v small{color:#777}
.oa-pz{cursor:pointer;text-decoration:underline dotted}.oa-pz.mod{color:#c2410c;font-weight:700}.oa-pz s{color:#999;font-weight:400}
.oa-q{display:flex;align-items:center;gap:5px}
.oa-q button{width:38px;height:38px;border-radius:50%;border:1px solid #cfc8b8;background:#fff;font-size:20px;cursor:pointer}
.oa-q input{width:50px;height:36px;text-align:center;font-size:16px;font-weight:700;border:1px solid #cfc8b8;border-radius:8px;-moz-appearance:textfield}
.oa-q input::-webkit-outer-spin-button,.oa-q input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.oa-err{color:#b91c1c;font-size:13px}
@media (max-width:560px){.oa-k{grid-template-columns:repeat(2,1fr)}.oa-card{min-width:0;max-width:none}}
</style>`;
