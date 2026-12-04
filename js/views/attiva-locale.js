import { supabase } from "../supabaseClient.js";
import { installaPonte, dispositivo, NOME_DISPOSITIVO, htmlComeFoglio } from "../utils/ponte-installa.js";

/* Attiva il tuo locale — attivazione guidata in 6 passi, ognuno con un gesto.
   1. Il locale: dati dalla partita IVA (anagrafica-piva)
   2. Orari: un preset e un tocco per giorno (salvati sulla sede, come in RistoflowBook)
   3. Staff: chi attiva diventa da solo il primo dipendente (crea_dipendente_titolare)
   4. Listino: foto del menu, Tony crea categorie, prodotti, prezzi, IVA e reparto di stampa
      (listino-foto) e compila il profilo RistoflowBook nei campi vuoti
   5. Sala e tavoli: tipologie di tavolo (quanti, posti, forma)
   6. Cassa e stampanti: il ponte giusto per il dispositivo (Windows .cmd, Mac comando, telefono: link al computer)
   Nata dall'attivazione di Mibio' (28/11): sei pagine diverse, voci che si bloccavano a vicenda. */

const GIORNI = [["lun", "Lun"], ["mar", "Mar"], ["mer", "Mer"], ["gio", "Gio"], ["ven", "Ven"], ["sab", "Sab"], ["dom", "Dom"]];
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function chiama(nome, body) {
  try {
    const { data, error } = await supabase.functions.invoke(nome, { body });
    if (!error) return data || {};
    try { const j = await error.context.json(); return Object.assign({ ok: false }, j); } catch (e) { return { ok: false, errore: error.message }; }
  } catch (e) { return { ok: false, errore: String(e?.message || e) }; }
}

async function fotoInDataUrl(file) {
  let f = file;
  try { const m = await import("../utils/immagini.js"); f = await m.comprimiImmagine(file, { latoMax: 2000, pesoObiettivo: 1200 * 1024 }); } catch (e) { /* originale */ }
  return await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(f); });
}

export async function render(container) {
  document.querySelector(".app-header")?.style.removeProperty("display");
  const azienda = window.state?.azienda;
  const aziendaId = azienda?.id;
  if (!aziendaId) { container.innerHTML = '<div style="padding:24px;color:#b45309;">Nessuna azienda attiva.</div>'; return; }

  container.innerHTML = `
    <style>
      .al-wrap{max-width:760px;margin:18px auto 60px;padding:0 14px;font-family:inherit}
      .al-step{background:#fff;border:1px solid #e5e7eb;border-radius:16px;margin-bottom:12px;overflow:hidden}
      .al-head{display:flex;align-items:center;gap:12px;padding:14px 16px;cursor:pointer}
      .al-num{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;flex-shrink:0;background:#f1f5f9;color:#475569}
      .al-step.fatto .al-num{background:#dcfce7;color:#166534}
      .al-tit{font-weight:700;font-size:15px;color:#0f172a}
      .al-sub{font-size:12px;color:#64748b;margin-top:1px}
      .al-body{padding:0 16px 16px;display:none}
      .al-step.aperto .al-body{display:block}
      .al-btn{border:none;border-radius:10px;padding:10px 16px;font-weight:700;font-size:14px;cursor:pointer;background:#0E5A7A;color:#fff}
      .al-btn.sec{background:#f1f5f9;color:#0f172a}
      .al-btn:disabled{opacity:.6;cursor:default}
      .al-in{width:100%;box-sizing:border-box;border:1px solid #d1d5db;border-radius:10px;padding:9px 11px;font-size:14px}
      .al-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      .al-lab{font-size:12px;font-weight:600;color:#64748b;margin:8px 0 3px}
      .al-chip{border:1px solid #d1d5db;border-radius:999px;padding:8px 12px;font-weight:700;font-size:13px;cursor:pointer;background:#fff;color:#334155}
      .al-chip.on{background:#0E5A7A;border-color:#0E5A7A;color:#fff}
      .al-esito{font-size:13px;margin-top:8px;min-height:16px}
      @media(max-width:520px){.al-grid{grid-template-columns:1fr}}
    </style>
    <div class="al-wrap">
      <div id="al-titolo" style="font-size:22px;font-weight:800;color:#0f172a;">🚀 Attiva il tuo locale</div>
      <div id="al-sotto" style="font-size:13px;color:#64748b;margin:2px 0 10px;">${esc(azienda.nome || "")} · sei passi, ognuno con un gesto. Puoi farli in qualsiasi ordine.</div>
      <div style="height:8px;background:#e5e7eb;border-radius:999px;overflow:hidden;margin-bottom:16px;"><div id="al-barra" style="height:100%;width:0;background:#16a34a;transition:width .4s;"></div></div>
      <div id="al-passi"></div>
      <div style="margin-top:18px;"><a href="#/home" style="font-size:13px;color:#0E5A7A;text-decoration:none;font-weight:700;">← Torna alla home</a></div>
    </div>`;

  const passiEl = container.querySelector("#al-passi");
  const stato = {};
  let sede = window.state?.sedeAttiva || null;
  if (!sede?.id) {
    const { data: sedi } = await supabase.from("sedi").select("id, nome, indirizzo, citta, orari_apertura").eq("azienda_id", aziendaId).order("created_at").limit(1);
    sede = (sedi || [])[0] || null;
  }

  // 04/12: la sede attiva in memoria non porta gli orari: senza rileggerli il passo "Orari" tornava da fare a ogni rientro
  if (sede?.id && sede.orari_apertura === undefined) {
    const { data: so } = await supabase.from("sedi").select("orari_apertura").eq("id", sede.id).maybeSingle();
    if (so) sede = Object.assign({}, sede, { orari_apertura: so.orari_apertura });
  }

  function passo(n, id, titolo, sottotitolo, fatto, corpo) {
    const el = document.createElement("div");
    el.className = "al-step" + (fatto ? " fatto" : "");
    el.dataset.passo = id;
    el.innerHTML = `<div class="al-head"><div class="al-num">${fatto ? "✓" : n}</div>
      <div style="flex:1;"><div class="al-tit">${titolo}</div><div class="al-sub">${sottotitolo}</div></div>
      <div style="color:#94a3b8;">▾</div></div><div class="al-body"></div>`;
    el.querySelector(".al-head").onclick = () => el.classList.toggle("aperto");
    corpo(el.querySelector(".al-body"), (ok, sub) => {
      el.classList.toggle("fatto", ok);
      el.querySelector(".al-num").textContent = ok ? "✓" : n;
      if (sub) el.querySelector(".al-sub").textContent = sub;
      stato[id] = ok;
      aggiornaBarra();
    });
    stato[id] = fatto;
    passiEl.appendChild(el);
    return el;
  }
  function aggiornaBarra() {
    const v = Object.values(stato);
    container.querySelector("#al-barra").style.width = Math.round(100 * v.filter(Boolean).length / Math.max(v.length, 1)) + "%";
  }

  // dati di partenza
  const [{ data: az }, { count: nDip }, { count: nProd }, { count: nTav }, { data: ponti }, { count: nStF }, { count: nStC }] = await Promise.all([
    supabase.from("aziende").select("ragione_sociale, partita_iva, codice_fiscale, indirizzo, cap, citta, provincia, pec, codice_sdi").eq("id", aziendaId).single(),
    supabase.from("dipendenti").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId).eq("attivo", true),
    sede ? supabase.from("prodotti_vendita").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId).or("sede_id.eq." + sede.id + ",sede_id.is.null")
         : supabase.from("prodotti_vendita").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId),
    supabase.from("tavoli").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId).eq("attivo", true),
    supabase.from("agenti_ponte").select("id, ultimo_contatto").eq("azienda_id", aziendaId),
    supabase.from("stampanti_fiscali").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId).eq("attiva", true),
    supabase.from("stampanti_comande").select("id", { count: "exact", head: true }).eq("azienda_id", aziendaId).eq("attiva", true),
  ]);
  const a = az || {};
  const datiOk = !!(a.ragione_sociale && a.partita_iva && a.indirizzo && a.citta && a.cap && a.provincia);
  const orariOk = !!(sede?.orari_apertura && Object.keys(sede.orari_apertura).length);

  /* ---------- 1. Il locale ---------- */
  passo(1, "dati", "🏢 Il locale", datiOk ? (a.ragione_sociale + " · P.IVA " + a.partita_iva) : "Scrivi la partita IVA: il resto si compila da solo", datiOk, (b, segna) => {
    b.innerHTML = `
      <div style="display:flex;gap:8px;"><input id="al-piva" class="al-in" inputmode="numeric" placeholder="Partita IVA (11 cifre)" value="${esc(a.partita_iva || "")}">
      <button id="al-piva-btn" class="al-btn" style="white-space:nowrap;">Compila</button></div>
      <div class="al-grid">
        <div><div class="al-lab">Ragione sociale</div><input id="al-rs" class="al-in" value="${esc(a.ragione_sociale || "")}"></div>
        <div><div class="al-lab">Codice fiscale</div><input id="al-cf" class="al-in" value="${esc(a.codice_fiscale || "")}"></div>
        <div><div class="al-lab">Indirizzo</div><input id="al-ind" class="al-in" value="${esc(a.indirizzo || "")}"></div>
        <div><div class="al-lab">Città</div><input id="al-citta" class="al-in" value="${esc(a.citta || "")}"></div>
        <div><div class="al-lab">CAP</div><input id="al-cap" class="al-in" inputmode="numeric" value="${esc(a.cap || "")}"></div>
        <div><div class="al-lab">Provincia</div><input id="al-prov" class="al-in" maxlength="2" value="${esc(a.provincia || "")}"></div>
        <div><div class="al-lab">PEC</div><input id="al-pec" class="al-in" value="${esc(a.pec || "")}"></div>
      </div>
      <div style="margin-top:12px;"><button id="al-dati-salva" class="al-btn">Salva</button></div>
      <div id="al-dati-esito" class="al-esito"></div>`;
    const $ = (s) => b.querySelector(s);
    $("#al-piva-btn").onclick = async () => {
      const piva = $("#al-piva").value.replace(/\D/g, "");
      if (piva.length !== 11) { $("#al-dati-esito").textContent = "La partita IVA ha 11 cifre."; return; }
      $("#al-dati-esito").textContent = "Cerco nel registro…";
      const r = await chiama("anagrafica-piva", { piva });
      if (!r.ok || !r.anagrafica) { $("#al-dati-esito").textContent = "Non trovata: " + (r.errore || "compila a mano"); return; }
      const x = r.anagrafica;
      const metti = (id, v) => { if (v) $(id).value = v; };
      metti("#al-rs", x.ragione_sociale); metti("#al-cf", x.codice_fiscale || piva); metti("#al-pec", x.pec);
      metti("#al-ind", x.indirizzo); metti("#al-cap", x.cap); metti("#al-citta", x.citta); metti("#al-prov", x.provincia);
      $("#al-dati-esito").textContent = "Dati compilati dal registro: controlla e premi Salva.";
    };
    $("#al-dati-salva").onclick = async () => {
      const v = (s) => $(s).value.trim();
      const dati = { partita_iva: v("#al-piva").replace(/\D/g, ""), ragione_sociale: v("#al-rs"), codice_fiscale: v("#al-cf") || null,
        indirizzo: v("#al-ind"), citta: v("#al-citta"), cap: v("#al-cap"), provincia: v("#al-prov").toUpperCase(), pec: v("#al-pec") || null };
      if (dati.partita_iva.length !== 11 || !dati.ragione_sociale || !dati.indirizzo || !dati.citta || !/^\d{5}$/.test(dati.cap) || dati.provincia.length !== 2) {
        $("#al-dati-esito").innerHTML = '<span style="color:#dc2626;">Servono P.IVA, ragione sociale, indirizzo, città, CAP (5 cifre) e provincia (2 lettere).</span>'; return;
      }
      const { error } = await supabase.from("aziende").update(dati).eq("id", aziendaId);
      if (error) { $("#al-dati-esito").innerHTML = '<span style="color:#dc2626;">❌ ' + esc(error.message) + "</span>"; return; }
      if (sede && !sede.indirizzo) await supabase.from("sedi").update({ indirizzo: dati.indirizzo, citta: dati.citta }).eq("id", sede.id);
      $("#al-dati-esito").innerHTML = '<span style="color:#16a34a;">✅ Salvato</span>';
      segna(true, dati.ragione_sociale + " · P.IVA " + dati.partita_iva);
    };
  });

  /* ---------- 2. Orari ---------- */
  passo(2, "orari", "🕐 Orari di apertura", orariOk ? "Impostati" : "Un tocco sui giorni di apertura", orariOk, (b, segna) => {
    const o = sede?.orari_apertura || {};
    const primo = Object.values(o).find((x) => x && x.aperto) || {};
    let modo = primo.solo_cena ? "cena" : (o && Object.keys(o).length ? "entrambi" : "entrambi");
    const aperti = new Set(GIORNI.map((g) => g[0]).filter((g) => o[g] ? o[g].aperto : g !== "lun"));
    b.innerHTML = `
      <div class="al-lab">Quando lavorate</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="al-chip" data-modo="entrambi">Pranzo e cena</button>
        <button class="al-chip" data-modo="cena">Solo cena</button>
        <button class="al-chip" data-modo="pranzo">Solo pranzo</button>
      </div>
      <div class="al-lab">Giorni aperti (tocca per chiudere)</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">${GIORNI.map((g) => `<button class="al-chip" data-giorno="${g[0]}">${g[1]}</button>`).join("")}</div>
      <div class="al-grid" style="margin-top:6px;">
        <div data-fascia="pranzo"><div class="al-lab">Pranzo</div><div style="display:flex;gap:6px;align-items:center;"><input type="time" id="al-p1" class="al-in" value="${esc(primo.pranzo_inizio || "12:00")}"> – <input type="time" id="al-p2" class="al-in" value="${esc(primo.pranzo_fine || "14:30")}"></div></div>
        <div data-fascia="cena"><div class="al-lab">Cena</div><div style="display:flex;gap:6px;align-items:center;"><input type="time" id="al-c1" class="al-in" value="${esc(primo.cena_inizio || "19:30")}"> – <input type="time" id="al-c2" class="al-in" value="${esc(primo.cena_fine || "22:30")}"></div></div>
      </div>
      <div style="margin-top:12px;"><button id="al-orari-salva" class="al-btn">Salva orari</button></div>
      <div id="al-orari-esito" class="al-esito"></div>`;
    const disegna = () => {
      b.querySelectorAll("[data-modo]").forEach((x) => x.classList.toggle("on", x.dataset.modo === modo));
      b.querySelectorAll("[data-giorno]").forEach((x) => x.classList.toggle("on", aperti.has(x.dataset.giorno)));
      b.querySelector('[data-fascia="pranzo"]').style.opacity = modo === "cena" ? ".35" : "1";
      b.querySelector('[data-fascia="cena"]').style.opacity = modo === "pranzo" ? ".35" : "1";
    };
    b.querySelectorAll("[data-modo]").forEach((x) => x.onclick = () => { modo = x.dataset.modo; disegna(); });
    b.querySelectorAll("[data-giorno]").forEach((x) => x.onclick = () => { aperti.has(x.dataset.giorno) ? aperti.delete(x.dataset.giorno) : aperti.add(x.dataset.giorno); disegna(); });
    disegna();
    b.querySelector("#al-orari-salva").onclick = async () => {
      if (!sede?.id) { b.querySelector("#al-orari-esito").textContent = "Crea prima una sede."; return; }
      if (!aperti.size) { b.querySelector("#al-orari-esito").textContent = "Scegli almeno un giorno."; return; }
      const v = (s) => b.querySelector(s).value;
      const orari = {};
      GIORNI.forEach(([g]) => {
        orari[g] = { aperto: aperti.has(g), solo_cena: modo === "cena",
          pranzo_inizio: modo === "cena" ? "" : v("#al-p1"), pranzo_fine: modo === "cena" ? "" : v("#al-p2"),
          cena_inizio: modo === "pranzo" ? "" : v("#al-c1"), cena_fine: modo === "pranzo" ? "" : v("#al-c2") };
      });
      const { error } = await supabase.from("sedi").update({ orari_apertura: orari }).eq("id", sede.id);
      if (error) { b.querySelector("#al-orari-esito").innerHTML = '<span style="color:#dc2626;">❌ ' + esc(error.message) + "</span>"; return; }
      sede.orari_apertura = orari;
      b.querySelector("#al-orari-esito").innerHTML = '<span style="color:#16a34a;">✅ Orari salvati (valgono anche per prenotazioni e RistoflowBook)</span>';
      segna(true, "Impostati");
    };
  });

  /* ---------- 3. Staff ---------- */
  passo(3, "staff", "👥 Il tuo staff", nDip ? (nDip + (nDip === 1 ? " persona" : " persone")) : "Ci metto te come primo, poi aggiungi i collaboratori", !!nDip, async (b, segna) => {
    b.innerHTML = '<div style="font-size:13px;color:#64748b;">Un momento…</div>';
    let n = nDip || 0;
    if (!n) {
      const { error } = await supabase.rpc("crea_dipendente_titolare", { p_azienda: aziendaId });
      if (!error) n = 1;
    }
    b.innerHTML = (n ? '<div style="font-size:14px;color:#166534;">✅ Ci sei tu come titolare.' + (n > 1 ? " Con te ci sono altre " + (n - 1) + " persone." : "") + "</div>"
                     : '<div style="font-size:14px;color:#b45309;">Non sono riuscito ad aggiungerti: aggiungi il primo collaboratore a mano.</div>')
      + '<div style="margin-top:10px;"><button class="al-btn sec" onclick="location.hash=\'#/crea-dipendente\'">➕ Aggiungi un collaboratore</button></div>'
      + '<div style="font-size:12px;color:#64748b;margin-top:6px;">Il reparto si scrive: se non c\'è, si crea da solo.</div>';
    segna(!!n, n ? n + (n === 1 ? " persona" : " persone") : null);
  });

  /* ---------- 4. Listino ---------- */
  passo(4, "listino", "📋 Il listino", nProd ? (nProd + " prodotti in cassa") : "Fotografa il menu: Tony crea piatti, prezzi, IVA e reparti", !!nProd, (b, segna) => {
    let proposta = null;
    b.innerHTML = `
      <div style="font-size:13px;color:#475569;margin-bottom:8px;">Fotografa tutte le pagine del menu, una dopo l'altra (fino a 6), poi falle leggere insieme. Tony crea le categorie, i piatti con i prezzi, l'IVA e dove esce la comanda (cucina, bar, pizzeria, pasticceria). Completa anche il profilo RistoflowBook.</div>
      <input type="file" id="al-menu" accept="image/*" multiple style="display:none;">
      <button id="al-menu-btn" class="al-btn" style="background:#7c3aed;">📷 Fotografa il menu</button>
      <div id="al-menu-out" style="margin-top:10px;"></div>`;
    const input = b.querySelector("#al-menu");
    const out = b.querySelector("#al-menu-out");
    b.querySelector("#al-menu-btn").onclick = () => input.click();
    // 04/12: dal telefono la fotocamera da' una foto per volta, e ogni foto partiva subito in lettura: il menu
    // entrava una pagina (una categoria) alla volta. Ora le foto si mettono in fila e si leggono tutte insieme.
    const coda = [];
    input.onchange = () => {
      Array.from(input.files || []).forEach((f) => { if (coda.length < 6) coda.push(f); });
      input.value = "";
      if (!coda.length) return;
      out.innerHTML = '<div style="background:#f5f3ff;border:1px solid #ddd6fe;border-radius:10px;padding:12px;">'
        + '<div style="font-weight:700;color:#5b21b6;">📄 ' + coda.length + (coda.length === 1 ? " pagina pronta" : " pagine pronte") + "</div>"
        + '<div style="font-size:13px;color:#475569;margin-top:2px;">' + (coda.length < 6 ? "Il menu ha altre pagine? Fotografale tutte, poi fai leggere a Tony." : "Sei al massimo di 6 pagine: fai leggere a Tony.") + "</div>"
        + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
        + (coda.length < 6 ? '<button id="al-menu-altra" class="al-btn sec">📷 Aggiungi un\'altra pagina</button>' : "")
        + '<button id="al-menu-leggi" class="al-btn" style="background:#7c3aed;">🤖 Leggi il menu (' + coda.length + " foto)</button>"
        + '<button id="al-menu-svuota" class="al-btn sec">Ricomincia</button></div></div>';
      out.querySelector("#al-menu-altra")?.addEventListener("click", () => input.click());
      out.querySelector("#al-menu-leggi").addEventListener("click", leggiCoda);
      out.querySelector("#al-menu-svuota").addEventListener("click", () => { coda.length = 0; out.innerHTML = ""; });
    };
    const leggiCoda = async () => {
      const files = coda.splice(0, coda.length);
      if (!files.length) return;
      out.innerHTML = '<div style="color:#7c3aed;">🤖 Tony sta leggendo il menu (' + files.length + ' foto)… può volerci un minuto.</div>';
      const immagini = [];
      for (const f of files) immagini.push(await fotoInDataUrl(f));
      const r = await chiama("listino-foto", { azione: "leggi", azienda_id: aziendaId, immagini });
      if (!r.ok) { out.innerHTML = '<div style="color:#dc2626;">❌ ' + esc(r.errore || "Non riuscito") + "</div>"; return; }
      proposta = r;
      mostra();
    };
    const REP = { cibo: "🍳 cucina", pizza: "🍕 pizzeria", dolce: "🍰 pasticceria", bevanda: "🍸 bar", vino: "🍷 bar", caffetteria: "☕ bar" };
    function mostra() {
      const tot = proposta.categorie.reduce((s, c) => s + c.prodotti.length, 0);
      out.innerHTML = `<div style="font-size:13px;color:#334155;margin-bottom:6px;">Tony ha letto <b>${tot} prodotti</b> in <b>${proposta.categorie.length} categorie</b>. Correggi nomi e prezzi se serve, ✕ per togliere.</div>`
        + proposta.categorie.map((c, ci) => `
          <div style="border:1px solid #e5e7eb;border-radius:12px;padding:10px;margin-bottom:8px;">
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
              <input class="al-in" data-cat="${ci}" value="${esc(c.nome)}" style="font-weight:700;">
              <span style="font-size:12px;color:#64748b;white-space:nowrap;">${REP[c.tipo] || "🍳 cucina"}</span>
            </div>
            ${c.prodotti.map((p, pi) => `
              <div style="display:flex;gap:6px;align-items:center;margin-top:4px;">
                <input class="al-in" data-nome="${ci}.${pi}" value="${esc(p.nome)}" style="flex:1;">
                <input class="al-in" data-prezzo="${ci}.${pi}" value="${p.prezzo ? String(p.prezzo).replace(".", ",") : ""}" placeholder="€" inputmode="decimal" style="width:78px;text-align:right;${p.prezzo ? "" : "border-color:#f59e0b;"}">
                <button data-togli="${ci}.${pi}" class="al-btn sec" style="padding:8px 10px;">✕</button>
              </div>`).join("")}
          </div>`).join("")
        + `<button id="al-menu-salva" class="al-btn" style="margin-top:4px;">✅ Crea il listino</button><div id="al-menu-esito" class="al-esito"></div>`;
      out.querySelectorAll("[data-cat]").forEach((x) => x.oninput = () => { proposta.categorie[+x.dataset.cat].nome = x.value; });
      out.querySelectorAll("[data-nome]").forEach((x) => x.oninput = () => { const [c, p] = x.dataset.nome.split("."); proposta.categorie[c].prodotti[p].nome = x.value; });
      out.querySelectorAll("[data-prezzo]").forEach((x) => x.oninput = () => { const [c, p] = x.dataset.prezzo.split("."); proposta.categorie[c].prodotti[p].prezzo = Number(String(x.value).replace(",", ".")) || 0; });
      out.querySelectorAll("[data-togli]").forEach((x) => x.onclick = () => {
        const [c, p] = x.dataset.togli.split(".").map(Number);
        proposta.categorie[c].prodotti.splice(p, 1);
        if (!proposta.categorie[c].prodotti.length) proposta.categorie.splice(c, 1);
        mostra();
      });
      out.querySelector("#al-menu-salva").onclick = async (ev) => {
        ev.target.disabled = true;
        const r = await chiama("listino-foto", { azione: "salva", azienda_id: aziendaId, sede_id: sede?.id || null, categorie: proposta.categorie, profilo: proposta.profilo });
        ev.target.disabled = false;
        if (!r.ok) { out.querySelector("#al-menu-esito").innerHTML = '<span style="color:#dc2626;">❌ ' + esc(r.errore || "Non salvato") + "</span>"; return; }
        // 04/12: il listino diventa anche il menu pubblico della sede (quello che legge il sito)
        let nel_sito = 0;
        if (sede?.id) { try { const m = await supabase.rpc("menu_da_listino", { p_sede: sede.id }); if (m.data?.ok && !m.data.saltato) nel_sito = m.data.voci || 0; } catch (e) { /* il listino resta salvato */ } }
        out.innerHTML = '<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;color:#166534;">✅ Listino creato: ' + r.prodotti_creati + " prodotti in " + (r.categorie_create || 0) + " categorie nuove."
          + (nel_sito ? " Menu del sito pronto (" + nel_sito + " piatti)." : "")
          + (r.campi_profilo ? " Profilo RistoflowBook completato (" + r.campi_profilo + " voci)." : "")
          + '<div style="font-size:12px;margin-top:6px;">Prezzi, IVA e reparti si cambiano poi in Categorie e Prodotti.</div></div>';
        segna(true, r.prodotti_creati + " prodotti in cassa");
      };
    }
  });

  /* ---------- 5. Sala e tavoli ---------- */
  passo(5, "sala", "🪑 Sala e tavoli", nTav ? (nTav + " tavoli") : "Quanti tavoli, da quanti posti", !!nTav, (b, segna) => {
    const righe = [{ n: 6, posti: 2, forma: "quadrato" }, { n: 4, posti: 4, forma: "rettangolo" }];
    b.innerHTML = `
      <div class="al-lab">Nome della sala</div><input id="al-sala" class="al-in" value="Sala" style="max-width:260px;">
      <div class="al-lab" style="margin-top:12px;">Tipi di tavolo</div>
      <div id="al-tipi"></div>
      <button id="al-tipo-add" class="al-btn sec" style="margin-top:6px;">➕ Altro tipo di tavolo</button>
      <div id="al-tot" style="font-size:13px;color:#334155;margin-top:10px;"></div>
      <div style="margin-top:10px;"><button id="al-sala-salva" class="al-btn">Crea i tavoli</button></div>
      <div id="al-sala-esito" class="al-esito"></div>`;
    const box = b.querySelector("#al-tipi");
    const FORME = [["quadrato", "◼ quadrato"], ["rettangolo", "▬ rettangolare"], ["tondo", "● tondo"]];
    function disegna() {
      box.innerHTML = righe.map((r, i) => `
        <div style="display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap;">
          <input type="number" min="1" class="al-in" data-n="${i}" value="${r.n}" style="width:70px;">
          <span style="font-size:13px;">tavoli da</span>
          <input type="number" min="1" class="al-in" data-posti="${i}" value="${r.posti}" style="width:70px;">
          <span style="font-size:13px;">posti</span>
          <select class="al-in" data-forma="${i}" style="width:auto;">${FORME.map((f) => `<option value="${f[0]}" ${f[0] === r.forma ? "selected" : ""}>${f[1]}</option>`).join("")}</select>
          ${righe.length > 1 ? `<button class="al-btn sec" data-via="${i}" style="padding:8px 10px;">✕</button>` : ""}
        </div>`).join("");
      box.querySelectorAll("[data-n]").forEach((x) => x.oninput = () => { righe[+x.dataset.n].n = Math.max(0, parseInt(x.value) || 0); totale(); });
      box.querySelectorAll("[data-posti]").forEach((x) => x.oninput = () => { righe[+x.dataset.posti].posti = Math.max(1, parseInt(x.value) || 1); totale(); });
      box.querySelectorAll("[data-forma]").forEach((x) => x.onchange = () => { righe[+x.dataset.forma].forma = x.value; });
      box.querySelectorAll("[data-via]").forEach((x) => x.onclick = () => { righe.splice(+x.dataset.via, 1); disegna(); });
      totale();
    }
    function totale() {
      const t = righe.reduce((s, r) => s + r.n, 0), c = righe.reduce((s, r) => s + r.n * r.posti, 0);
      b.querySelector("#al-tot").innerHTML = "In tutto: <b>" + t + " tavoli</b>, <b>" + c + " coperti</b>.";
    }
    b.querySelector("#al-tipo-add").onclick = () => { righe.push({ n: 2, posti: 6, forma: "rettangolo" }); disegna(); };
    disegna();
    b.querySelector("#al-sala-salva").onclick = async (ev) => {
      const esito = b.querySelector("#al-sala-esito");
      const totT = righe.reduce((s, r) => s + r.n, 0);
      if (!totT) { esito.textContent = "Metti almeno un tavolo."; return; }
      if (totT > 200) { esito.textContent = "Massimo 200 tavoli in una volta."; return; }
      ev.target.disabled = true;
      const nomeSala = (b.querySelector("#al-sala").value || "Sala").trim();
      let salaId = null;
      const { data: esiste } = await supabase.from("sale").select("id").eq("azienda_id", aziendaId).ilike("nome", nomeSala).maybeSingle();
      if (esiste) salaId = esiste.id;
      else {
        const coperti = righe.reduce((s, r) => s + r.n * r.posti, 0);
        const { data: s, error } = await supabase.from("sale").insert({ azienda_id: aziendaId, sede_id: sede?.id || null, nome: nomeSala, attiva: true, capienza_max: coperti }).select("id").single();
        if (error) { ev.target.disabled = false; esito.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(error.message) + "</span>"; return; }
        salaId = s.id;
      }
      const { data: ult } = await supabase.from("tavoli").select("numero").eq("azienda_id", aziendaId).order("numero", { ascending: false, nullsFirst: false }).limit(1);
      let num = Number(ult?.[0]?.numero) || 0;
      const nuovi = [];
      righe.forEach((r) => {
        for (let i = 0; i < r.n; i++) {
          num++;
          nuovi.push({ azienda_id: aziendaId, sede_id: sede?.id || null, sala_id: salaId, numero: num, nome: String(num),
            coperti_min: 1, coperti_max: r.posti, sedie: r.posti, forma: r.forma, unibile: true, attivo: true, prenotabile_online: true });
        }
      });
      const { error } = await supabase.from("tavoli").insert(nuovi);
      ev.target.disabled = false;
      if (error) { esito.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(error.message) + "</span>"; return; }
      esito.innerHTML = '<span style="color:#16a34a;">✅ Creati ' + nuovi.length + ' tavoli nella sala "' + esc(nomeSala) + '". La disposizione si sistema in Sala.</span>';
      segna(true, ((nTav || 0) + nuovi.length) + " tavoli");
    };
  });

  /* ---------- 6. Cassa e stampanti ---------- */
  const pontiVivi = (ponti || []).filter((p) => p.ultimo_contatto && Date.now() - new Date(p.ultimo_contatto).getTime() < 5 * 60000).length;
  const cassaOk = pontiVivi > 0 && (nStF || 0) > 0;
  passo(6, "cassa", "🖨️ Cassa e stampanti", cassaOk ? "Ponte collegato · " + (nStF + nStC) + " stampanti" : "Scarica il ponte sul computer del locale e fotografa le stampanti", cassaOk, (b) => {
    b.innerHTML = `
      <div style="font-size:14px;line-height:1.7;">
        ${pontiVivi ? "✅" : "⬜"} Ponte sul computer del locale ${pontiVivi ? "collegato" : "da installare"}<br>
        ${nStF ? "✅" : "⬜"} Registratore fiscale ${nStF ? "collegato" : "da collegare"}<br>
        ${nStC ? "✅" : "⬜"} Stampanti comande: ${nStC || 0}
      </div>
      <div style="font-size:12px;color:#64748b;margin:6px 0 10px;">Premi il pulsante <b>dal computer del locale</b> (Windows o Mac, nella stessa rete delle stampanti): ti dà il ponte giusto per quel computer, con il codice dentro.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="al-ponte" class="al-btn">⬇️ ${dispositivo() === "telefono" ? "Installa il ponte sul computer del locale" : "Installa il ponte su questo " + NOME_DISPOSITIVO[dispositivo()]}</button>
        <button class="al-btn sec" onclick="location.hash='#/bo-configurazione?tab=cassa'">📷 Collega le stampanti</button>
      </div>
      <div id="al-ponte-esito" class="al-esito"></div>
      <div style="margin-top:12px;">${htmlComeFoglio(false)}</div>`;
    b.querySelector("#al-ponte").onclick = async (ev) => {
      ev.target.disabled = true;
      await installaPonte(b.querySelector("#al-ponte-esito"), async () => {
        const { data, error } = await supabase.rpc("crea_token_ponte", { p_azienda: aziendaId, p_sede: sede?.id || null, p_nome: "PC cassa" });
        return error ? { errore: error.message } : data;
      });
      ev.target.disabled = false;
    };
  });

  /* ---------- 7. Il racconto a voce (04/12: per ora solo nella versione serata) ----------
     Tre domande, il titolare risponde parlando: locale-racconto trascrive e mette in ordine con le sue parole.
     Si salva in azienda_identita (gc_why / gc_how / gc_what), da cui Tony scrive il sito e le campagne. */
  const { data: ident } = await supabase.from("azienda_identita").select("gc_why, gc_how, gc_what").eq("azienda_id", aziendaId).maybeSingle();
  const raccOk = !!(ident?.gc_why && ident?.gc_how && ident?.gc_what);
  passo(7, "racconto", "🎙️ Racconta il tuo locale", raccOk ? "Raccontato" : "Tre domande, rispondi a voce: Tony scrive", raccOk, (b, segna) => {
    b.innerHTML = `
      <div style="font-size:14px;color:#334155;line-height:1.6;margin-bottom:10px;">
        Premi il microfono e racconta, come lo diresti a un cliente:<br>
        <b>1.</b> Perché hai aperto questo locale?<br>
        <b>2.</b> Cosa fai in modo diverso dagli altri?<br>
        <b>3.</b> Per cosa torna la gente da te?
      </div>
      <button id="al-racc-mic" class="al-btn" style="background:#7c3aed;">🎙️ Inizia a raccontare</button>
      <div id="al-racc-stato" class="al-esito"></div>
      <div class="al-lab">Perché hai aperto</div><textarea id="al-racc-why" class="al-in" rows="3">${esc(ident?.gc_why || "")}</textarea>
      <div class="al-lab">Cosa fai di diverso</div><textarea id="al-racc-how" class="al-in" rows="3">${esc(ident?.gc_how || "")}</textarea>
      <div class="al-lab">Per cosa torna la gente</div><textarea id="al-racc-what" class="al-in" rows="3">${esc(ident?.gc_what || "")}</textarea>
      <div style="font-size:12px;color:#64748b;margin-top:6px;">Rileggi e correggi: sono le tue parole, finiranno sul tuo sito.</div>
      <div style="margin-top:10px;"><button id="al-racc-salva" class="al-btn">Salva il racconto</button></div>
      <div id="al-racc-esito" class="al-esito"></div>`;
    const mic = b.querySelector("#al-racc-mic"), st = b.querySelector("#al-racc-stato");
    let rec = null, pezzi = [], fermo = null;
    const ferma = () => { if (rec && rec.state !== "inactive") rec.stop(); };
    mic.onclick = async () => {
      if (rec && rec.state !== "inactive") { ferma(); return; }
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { st.innerHTML = '<span style="color:#b45309;">Su questo telefono il microfono non parte: scrivi le tre risposte qui sotto.</span>'; return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) { st.innerHTML = '<span style="color:#b45309;">Microfono non autorizzato: consentilo, oppure scrivi le tre risposte qui sotto.</span>'; return; }
      let mime = "audio/webm;codecs=opus";
      if (!MediaRecorder.isTypeSupported(mime)) mime = "audio/webm";
      if (!MediaRecorder.isTypeSupported(mime)) mime = "audio/mp4";
      pezzi = [];
      rec = new MediaRecorder(stream, { mimeType: mime });
      rec.ondataavailable = (e) => { if (e.data.size > 0) pezzi.push(e.data); };
      rec.onstop = async () => {
        clearTimeout(fermo);
        stream.getTracks().forEach((t) => t.stop());
        mic.textContent = "🎙️ Racconta di nuovo"; mic.style.background = "#7c3aed"; mic.disabled = true;
        st.innerHTML = '<span style="color:#7c3aed;">🤖 Tony sta ascoltando e mette in ordine…</span>';
        const audio = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r.readAsDataURL(new Blob(pezzi, { type: mime.split(";")[0] })); });
        const r = audio ? await chiama("locale-racconto", { azienda_id: aziendaId, audio }) : { ok: false, errore: "Registrazione non riuscita" };
        mic.disabled = false;
        if (!r.ok) { st.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(r.errore || "Non riuscito") + "</span>"; return; }
        if (r.perche) b.querySelector("#al-racc-why").value = r.perche;
        if (r.come) b.querySelector("#al-racc-how").value = r.come;
        if (r.cosa) b.querySelector("#al-racc-what").value = r.cosa;
        const manca = [!r.perche && "perché hai aperto", !r.come && "cosa fai di diverso", !r.cosa && "per cosa torna la gente"].filter(Boolean);
        st.innerHTML = '<span style="color:#16a34a;">✅ Fatto: rileggi qui sotto e salva.</span>'
          + (manca.length ? ' <span style="color:#b45309;">Non ho sentito: ' + manca.join(", ") + ". Scrivilo o racconta di nuovo.</span>" : "");
      };
      rec.start(250);
      mic.textContent = "⏹ Ho finito"; mic.style.background = "#dc2626";
      st.innerHTML = '<span style="color:#dc2626;">🔴 Ti ascolto… premi "Ho finito" quando hai detto tutto (massimo 2 minuti).</span>';
      fermo = setTimeout(ferma, 120000);
    };
    b.querySelector("#al-racc-salva").onclick = async (ev) => {
      const why = b.querySelector("#al-racc-why").value.trim(), how = b.querySelector("#al-racc-how").value.trim(), what = b.querySelector("#al-racc-what").value.trim();
      const es = b.querySelector("#al-racc-esito");
      if (!why && !how && !what) { es.innerHTML = '<span style="color:#dc2626;">Racconta a voce o scrivi almeno una risposta.</span>'; return; }
      ev.target.disabled = true;
      const { error } = await supabase.from("azienda_identita").upsert({ azienda_id: aziendaId, gc_why: why || null, gc_how: how || null, gc_what: what || null, updated_at: new Date().toISOString() }, { onConflict: "azienda_id" });
      ev.target.disabled = false;
      if (error) { es.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(error.message) + "</span>"; return; }
      es.innerHTML = '<span style="color:#16a34a;">✅ Racconto salvato: Tony lo usa per scrivere il tuo sito.</span>';
      segna(!!(why && how && what), why && how && what ? "Raccontato" : "Manca ancora qualche risposta");
    };
  });

  /* ---------- Il locale su Google (04/12: per ora solo nella versione serata) ----------
     Il titolare cerca il suo locale e lo tocca, senza password (locale-google, ricerca dei luoghi di Google).
     Sulla sede arrivano indirizzo, coordinate e link alla mappa; il sito mostra mappa e recensioni vere di Google. */
  const { data: sg } = sede?.id ? await supabase.from("sedi").select("google_place_id, indirizzo, citta").eq("id", sede.id).maybeSingle() : { data: null };
  passo(7, "google", "📍 Trova il tuo locale su Google", sg?.google_place_id ? ([sg.indirizzo, sg.citta].filter(Boolean).join(", ") || "Collegato") : "Un tocco: indirizzo, mappa e recensioni vere sul sito", !!sg?.google_place_id, (b, segna) => {
    b.innerHTML = `
      <div style="font-size:14px;color:#334155;line-height:1.6;margin-bottom:10px;">Cerca il tuo locale e toccalo: sul sito arrivano l'indirizzo, il pulsante della mappa e le recensioni vere di Google. Niente password.</div>
      <div style="display:flex;gap:8px;"><input id="al-g-testo" class="al-in" placeholder="Nome del locale e città" value="${esc([azienda.nome, sede?.citta].filter(Boolean).join(" "))}"><button id="al-g-cerca" class="al-btn" style="white-space:nowrap;">Cerca</button></div>
      <div id="al-g-esito" class="al-esito"></div>
      <div id="al-g-out"></div>`;
    const out = b.querySelector("#al-g-out"), es = b.querySelector("#al-g-esito");
    const stelleG = (v, n) => v ? "★ " + String(v).replace(".", ",") + " · " + n + " recensioni su Google" : "ancora senza recensioni su Google";
    const cerca = async () => {
      const testo = b.querySelector("#al-g-testo").value.trim();
      if (testo.length < 3) { es.textContent = "Scrivi il nome del locale e la città."; return; }
      es.innerHTML = '<span style="color:#7c3aed;">Cerco su Google…</span>'; out.innerHTML = "";
      const r = await chiama("locale-google", { azione: "cerca", azienda_id: aziendaId, testo });
      if (!r.ok) { es.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(r.errore || "Non riuscito") + "</span>"; return; }
      if (!(r.luoghi || []).length) { es.innerHTML = '<span style="color:#b45309;">Non lo trovo: prova con il nome esatto e il comune.</span>'; return; }
      es.textContent = "Tocca il tuo locale:";
      out.innerHTML = r.luoghi.map((l) => '<button class="al-g-luogo" data-id="' + esc(l.place_id) + '" style="display:block;width:100%;text-align:left;background:#fff;border:1px solid #d1d5db;border-radius:12px;padding:12px;margin-top:8px;cursor:pointer;font:inherit;">'
        + '<div style="font-weight:700;color:#0f172a;">' + esc(l.nome) + "</div>"
        + '<div style="font-size:13px;color:#64748b;">' + esc(l.indirizzo) + "</div>"
        + '<div style="font-size:13px;color:#b45309;margin-top:2px;">' + esc(stelleG(l.voto, l.n)) + "</div></button>").join("");
      out.querySelectorAll(".al-g-luogo").forEach((x) => x.onclick = async () => {
        out.querySelectorAll(".al-g-luogo").forEach((y) => { y.disabled = true; });
        es.innerHTML = '<span style="color:#7c3aed;">Collego il locale…</span>';
        const c = await chiama("locale-google", { azione: "collega", azienda_id: aziendaId, sede_id: sede?.id || null, place_id: x.dataset.id });
        if (!c.ok) { es.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(c.errore || "Non riuscito") + "</span>"; out.querySelectorAll(".al-g-luogo").forEach((y) => { y.disabled = false; }); return; }
        es.innerHTML = "";
        const dove = [c.indirizzo, c.citta].filter(Boolean).join(", ");
        out.innerHTML = '<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;color:#166534;">✅ <b>' + esc(c.nome) + "</b> collegato.<br>" + esc(dove) + "<br>" + esc(stelleG(c.voto, c.n))
          + '<div style="font-size:12px;color:#64748b;margin-top:6px;">Indirizzo, mappa e recensioni sono già sul tuo sito.</div></div>';
        if (sede && c.citta) sede.citta = c.citta;
        // 4/12 sera: il nome del locale e' quello di Google (alla serata l'azienda nasce con il nome scritto iscrivendosi)
        if (c.nome && c.nome !== azienda.nome && new URLSearchParams((window.location.hash || "").split("?")[1] || "").get("serata") === "1") {
          const en = await mettiNome(c.nome);
          if (!en) out.firstElementChild?.insertAdjacentHTML("beforeend", '<div style="font-size:12px;color:#64748b;margin-top:4px;">Sul sito il locale si chiama <b>' + esc(c.nome) + "</b>: lo cambi dal passo del sito.</div>");
        }
        segna(true, dove || "Collegato");
      });
    };
    b.querySelector("#al-g-cerca").onclick = cerca;
    b.querySelector("#al-g-testo").addEventListener("keydown", (e) => { if (e.key === "Enter") cerca(); });
  });

  /* ---------- 8. Il sito con un tocco (04/12: per ora solo nella versione serata) ----------
     sito-accendi fa scrivere a Tony i testi dal racconto e dal menu e li salva in sito_config;
     il sito si vede subito su sito.html?l=<slug>, con menu, orari e prenotazione letti dal vivo. */
  // 4/12 sera: il nome del locale, uno solo ovunque (azienda, sede, sito con un tocco). Un sito pubblicato a mano non si tocca.
  const mettiNome = async (nome) => {
    nome = String(nome || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (nome.length < 2) return "Scrivi il nome del locale.";
    const r = await supabase.from("aziende").update({ nome }).eq("id", aziendaId);
    if (r.error) return r.error.message;
    if (sede?.id) await supabase.from("sedi").update({ nome }).eq("id", sede.id);
    await supabase.from("sito_config").update({ nome, updated_at: new Date().toISOString() }).eq("azienda_id", aziendaId).is("repo_github", null).is("dominio", null);
    azienda.nome = nome; if (sede) sede.nome = nome;
    const so = container.querySelector("#al-sotto"); if (so && so.textContent.includes(" · ")) so.textContent = nome + " · " + so.textContent.split(" · ").slice(1).join(" · ");
    return null;
  };
  const { data: sitoC } = await supabase.from("sito_config").select("slug").eq("azienda_id", aziendaId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  passo(8, "sito", "🌐 Il tuo sito", sitoC?.slug ? "Acceso" : "Un tocco: Tony lo scrive con il tuo racconto e il tuo menu", !!sitoC?.slug, (b, segna) => {
    const indirizzo = (slug) => "https://app.ristoflow-ai.com/sito.html?l=" + encodeURIComponent(slug);
    b.innerHTML = `
      <div style="font-size:14px;color:#334155;line-height:1.6;margin-bottom:10px;">Tony scrive il tuo sito con le tue parole: il racconto, il menu, gli orari e il pulsante per prenotare. Ci mette pochi secondi.</div>
      <button id="al-sito-crea" class="al-btn" style="background:#7c3aed;">✨ Crea il mio sito</button>
      <div id="al-sito-esito" class="al-esito"></div>
      <div id="al-sito-out"></div>`;
    const out = b.querySelector("#al-sito-out"), es = b.querySelector("#al-sito-esito"), crea = b.querySelector("#al-sito-crea");
    const mostra = (slug) => {
      const u = indirizzo(slug);
      out.innerHTML = '<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;margin-top:8px;">'
        + '<a class="al-btn" style="display:block;text-align:center;text-decoration:none;background:#16a34a;" href="' + esc(u + "&anteprima=1") + '" target="_blank" rel="noopener">🌐 Apri il mio sito</a>'
        + '<div style="font-size:12px;color:#166534;margin-top:8px;word-break:break-all;">' + esc(u) + "</div>"
        + '<div style="font-size:12px;color:#64748b;margin-top:6px;">Se cambi un prezzo o un orario, il sito si aggiorna da solo.</div></div>';
      crea.textContent = "✨ Riscrivi il sito";
      disegnaFoto().then(disegnaNumero);
    };
    // 04/12: le foto del sito. Guidate in due mosse: prima la foto del locale (copertina), poi fino a 3 piatti (galleria a scorrimento).
    // Stanno in sito_config (foto_cover + foto_locale), gli stessi campi del costruttore completo.
    // 04/12: il numero WhatsApp del sito. Parte da quello che il titolare ha dato iscrivendosi alla serata
    // (lo mette sito-accendi); qui lo cambia con quello del locale. Vale subito, senza riscrivere il sito.
    const disegnaNumero = async () => {
      let box = b.querySelector("#al-sito-wa");
      if (!box) { box = document.createElement("div"); box.id = "al-sito-wa"; box.style.margin = "14px 0"; b.insertBefore(box, out); }
      const { data: sc1 } = await supabase.from("sito_config").select("id, telefono").eq("azienda_id", aziendaId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
      box.innerHTML = '<div class="al-lab" style="font-size:13px;color:#0f172a;">Il nome del locale sul sito</div>'
        + '<div style="display:flex;gap:8px;margin-bottom:12px;"><input id="al-sito-nome" class="al-in" autocomplete="organization" placeholder="Es. Trattoria da Maria" value="' + esc(azienda.nome || "") + '"><button id="al-sito-nome-salva" class="al-btn sec" style="white-space:nowrap;">Salva</button></div>'
        + '<div id="al-sito-nome-esito" class="al-esito"></div>'
        + '<div class="al-lab" style="font-size:13px;color:#0f172a;">Il numero WhatsApp sul sito</div>'
        + '<div style="display:flex;gap:8px;"><input id="al-sito-tel" class="al-in" type="tel" inputmode="tel" autocomplete="tel" placeholder="Es. 333 1234567" value="' + esc(sc1?.telefono || "") + '"><button id="al-sito-tel-salva" class="al-btn sec" style="white-space:nowrap;">Salva</button></div>'
        + '<div style="font-size:12px;color:#64748b;margin-top:6px;">I clienti ti scrivono qui dal pulsante WhatsApp del sito. ' + (sc1?.telefono ? "Ora c'è il tuo: mettici quello del locale quando vuoi." : "Scrivi un cellulare e il pulsante compare.") + "</div>"
        + '<div id="al-sito-tel-esito" class="al-esito"></div>';
      box.querySelector("#al-sito-nome-salva").onclick = async () => {
        const ne = box.querySelector("#al-sito-nome-esito");
        const en = await mettiNome(box.querySelector("#al-sito-nome").value);
        ne.innerHTML = en ? '<span style="color:#dc2626;">❌ ' + esc(en) + "</span>" : '<span style="color:#16a34a;">✅ Nome salvato: il sito è già aggiornato.</span>';
      };
      box.querySelector("#al-sito-tel-salva").onclick = async () => {
        const tel = box.querySelector("#al-sito-tel").value.trim(), te = box.querySelector("#al-sito-tel-esito");
        if (tel && tel.replace(/[^0-9]/g, "").length < 8) { te.innerHTML = '<span style="color:#dc2626;">Numero troppo corto.</span>'; return; }
        const r1 = sc1?.id ? await supabase.from("sito_config").update({ telefono: tel || null, updated_at: new Date().toISOString() }).eq("id", sc1.id) : { error: null };
        if (!r1.error && sede?.id) await supabase.from("sedi").update({ telefono: tel || null }).eq("id", sede.id);
        te.innerHTML = r1.error ? '<span style="color:#dc2626;">❌ ' + esc(r1.error.message) + "</span>" : '<span style="color:#16a34a;">✅ Numero salvato: il sito è già aggiornato.</span>';
      };
    };
    let fotoSito = null;
    const disegnaFoto = async () => {
      let box = b.querySelector("#al-sito-foto");
      if (!box) { box = document.createElement("div"); box.id = "al-sito-foto"; box.style.marginTop = "12px"; b.insertBefore(box, out); }
      if (!fotoSito || !fotoSito.id) {
        const { data: sc0 } = await supabase.from("sito_config").select("id, foto_cover, foto_locale").eq("azienda_id", aziendaId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
        fotoSito = { id: sc0?.id || null, lista: [sc0?.foto_cover].concat(Array.isArray(sc0?.foto_locale) ? sc0.foto_locale : []).filter(Boolean).filter((u, i, a) => a.indexOf(u) === i) };
      }
      const n = fotoSito.lista.length;
      box.innerHTML = '<div class="al-lab" style="font-size:13px;color:#0f172a;">' + (n === 0 ? "1. Metti la foto del tuo locale: fa da copertina al sito" : n < 4 ? "2. Adesso i piatti: scegline fino a 3, diventano la galleria" : "Foto a posto: il locale e tre piatti") + "</div>"
        + '<div style="display:flex;gap:10px;flex-wrap:wrap;">' + fotoSito.lista.map((u, i) => '<div style="position:relative;"><img src="' + esc(u) + '" alt="" style="width:76px;height:76px;object-fit:cover;border-radius:10px;display:block;' + (i === 0 ? "outline:3px solid #16a34a;" : "") + '"><button data-via="' + i + '" aria-label="Togli la foto" style="position:absolute;top:-6px;right:-6px;width:24px;height:24px;border-radius:50%;border:none;background:#0f172a;color:#fff;font-weight:700;cursor:pointer;">✕</button></div>').join("") + "</div>"
        + (n ? '<div style="font-size:12px;color:#64748b;margin-top:6px;">La prima, con il bordo verde, è il locale. Le altre sono i piatti.</div>' : "")
        + (n < 4 ? '<input type="file" id="al-sito-file" accept="image/*"' + (n ? " multiple" : "") + ' style="display:none;"><button id="al-sito-foto-btn" class="al-btn" style="margin-top:8px;background:#7c3aed;">' + (n ? "📸 Scegli i piatti" : "📸 Scegli la foto del locale") + "</button>" : "")
        + '<div id="al-sito-foto-esito" class="al-esito"></div>';
      const salvaFoto = async () => {
        const { error } = await supabase.from("sito_config").update({ foto_cover: fotoSito.lista[0] || null, foto_locale: fotoSito.lista.slice(1), updated_at: new Date().toISOString() }).eq("id", fotoSito.id);
        return error;
      };
      box.querySelectorAll("[data-via]").forEach((x) => x.onclick = async () => { fotoSito.lista.splice(Number(x.dataset.via), 1); await salvaFoto(); disegnaFoto(); });
      const file = box.querySelector("#al-sito-file"), bt = box.querySelector("#al-sito-foto-btn"), fe = box.querySelector("#al-sito-foto-esito");
      if (bt) bt.onclick = () => file.click();
      if (file) file.onchange = async () => {
        const scelti = Array.from(file.files || []).slice(0, fotoSito.lista.length ? 4 - fotoSito.lista.length : 1);
        file.value = "";
        if (!scelti.length || !fotoSito.id) return;
        bt.disabled = true;
        let fatte = 0, problema = "";
        for (const f of scelti) {
          fe.innerHTML = '<span style="color:#7c3aed;">Carico la foto ' + (fatte + 1) + " di " + scelti.length + "…</span>";
          try {
            let g = f;
            try { const m = await import("../utils/immagini.js"); g = await m.comprimiImmagine(f, { latoMax: 1800, pesoObiettivo: 500 * 1024 }); } catch (e) { /* originale */ }
            const nomeFile = "sito/" + aziendaId + "/" + Date.now() + "-" + fatte + ".jpg";
            const up = await supabase.storage.from("media-aziende").upload(nomeFile, g, { contentType: g.type || "image/jpeg", upsert: false });
            if (up.error) throw up.error;
            fotoSito.lista.push(supabase.storage.from("media-aziende").getPublicUrl(nomeFile).data.publicUrl);
            fatte++;
          } catch (e) { problema = String(e?.message || e); }
        }
        const err = fatte ? await salvaFoto() : null;
        await disegnaFoto();
        const fe2 = b.querySelector("#al-sito-foto-esito");
        if (fe2) fe2.innerHTML = (fatte && !err ? '<span style="color:#16a34a;">✅ ' + fatte + (fatte === 1 ? " foto aggiunta" : " foto aggiunte") + " al sito.</span> " : "")
          + (err ? '<span style="color:#dc2626;">❌ ' + esc(err.message) + "</span>" : "")
          + (problema ? '<span style="color:#dc2626;">Una foto non è stata caricata: ' + esc(problema) + "</span>" : "");
      };
    };
    if (sitoC?.slug) mostra(sitoC.slug);
    crea.onclick = async () => {
      crea.disabled = true; es.innerHTML = '<span style="color:#7c3aed;">🤖 Tony sta scrivendo il tuo sito…</span>';
      const r = await chiama("sito-accendi", { azienda_id: aziendaId, sede_id: sede?.id || null });
      crea.disabled = false;
      if (!r.ok) { es.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(r.errore || "Non riuscito") + "</span>"; return; }
      es.innerHTML = '<span style="color:#16a34a;">✅ Il tuo sito è scritto. Adesso mettici le foto, qui sotto, poi aprilo.</span>'
        + (!r.con_racconto ? ' <span style="color:#b45309;">Manca il racconto: fallo e poi riscrivi il sito, viene molto meglio.</span>' : "")
        + (!r.piatti ? ' <span style="color:#b45309;">Manca il menu: fotografalo e comparirà da solo.</span>' : "");
      mostra(r.slug);
      segna(true, "Acceso");
    };
  });

  /* ---------- 9. Quanto ti costa un piatto (04/12: per ora solo nella versione serata) ----------
     Il titolare sceglie un piatto del suo menu e dice cosa ci mette in una porzione. piatto-costo mette in ordine gli
     ingredienti e STIMA i prezzi all'ingrosso (un locale appena acceso non ha ancora le sue fatture): lui corregge quelli
     che conosce e il conto si rifa' qui. Solo materia prima, per scelta: personale ed energia stanno nel calcolo completo
     delle ricette. La stima resta in piatto_costo_stime. */
  passo(9, "piatto", "💶 Quanto ti costa un piatto", "Scegli il piatto che vendi di più e dimmi cosa ci metti", false, async (b, segna) => {
    b.innerHTML = '<div style="font-size:13px;color:#64748b;">Un momento…</div>';
    const [{ data: catsP }, { data: prodP }] = await Promise.all([
      supabase.from("categorie_vendita").select("id, nome, reparto_stampa, ordine").eq("azienda_id", aziendaId).order("ordine"),
      supabase.from("prodotti_vendita").select("id, nome, prezzo_base, categoria_vendita_id, ordine").eq("azienda_id", aziendaId).eq("attivo", true).order("ordine").limit(400),
    ]);
    const prodotti = prodP || [];
    const opzioni = (catsP || []).filter((c) => c.reparto_stampa !== "bar").map((c) => {
      const ps = prodotti.filter((p) => p.categoria_vendita_id === c.id);
      return ps.length ? '<optgroup label="' + esc(c.nome) + '">' + ps.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.nome) + "</option>").join("") + "</optgroup>" : "";
    }).join("");
    const euro = (n) => "€ " + (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",");
    b.innerHTML = `
      <div class="al-lab" style="margin-top:0;">Il piatto</div>
      ${opzioni ? '<select id="al-pc-piatto" class="al-in"><option value="">Scegli dal tuo menu…</option>' + opzioni + "</select>"
                : '<input id="al-pc-nome" class="al-in" placeholder="Nome del piatto (carica il menu per sceglierlo da lì)">'}
      <div class="al-lab">A quanto lo vendi (€)</div>
      <input id="al-pc-prezzo" class="al-in" inputmode="decimal" placeholder="Es. 12,00" style="max-width:160px;">
      <div style="font-size:14px;color:#334155;line-height:1.6;margin:12px 0 8px;">Premi il microfono e dimmi cosa metti in <b>una porzione</b>, con i grammi se li sai. Per esempio: «120 grammi di tonnarelli, 40 di pecorino, pepe».</div>
      <button id="al-pc-mic" class="al-btn" style="background:#7c3aed;">🎙️ Dimmi gli ingredienti</button>
      <div id="al-pc-stato" class="al-esito"></div>
      <div class="al-lab">Oppure scrivili</div>
      <textarea id="al-pc-testo" class="al-in" rows="2" placeholder="120 g tonnarelli, 40 g pecorino, pepe"></textarea>
      <div style="margin-top:8px;"><button id="al-pc-calcola" class="al-btn sec">Calcola dal testo</button></div>
      <div id="al-pc-out" style="margin-top:12px;"></div>`;
    const sel = b.querySelector("#al-pc-piatto"), inNome = b.querySelector("#al-pc-nome"), inPrezzo = b.querySelector("#al-pc-prezzo");
    const st = b.querySelector("#al-pc-stato"), out = b.querySelector("#al-pc-out"), mic = b.querySelector("#al-pc-mic");
    if (sel) sel.onchange = () => { const p = prodotti.find((x) => x.id === sel.value); if (p && Number(p.prezzo_base)) inPrezzo.value = Number(p.prezzo_base).toFixed(2).replace(".", ","); };
    const piattoScelto = () => sel ? (prodotti.find((x) => x.id === sel.value)?.nome || "") : (inNome?.value || "").trim();
    const numero = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return isFinite(n) && n > 0 ? n : 0; };

    let stima = null, stimaId = null, salvaTra = null;
    const conto = () => {
      const costo = stima.ingredienti.reduce((s, x) => s + numero(x.grammi) / 1000 * numero(x.prezzo_kg), 0);
      const prezzo = numero(inPrezzo.value), netto = prezzo / 1.1;
      return { costo, prezzo, netto, resta: netto - costo, pct: netto > 0 ? costo / netto * 100 : 0 };
    };
    const salva = () => {
      clearTimeout(salvaTra);
      salvaTra = setTimeout(async () => {
        const c = conto();
        const riga = { azienda_id: aziendaId, sede_id: sede?.id || null, prodotto_vendita_id: sel?.value || null, piatto: stima.piatto, prezzo_vendita: c.prezzo || null,
          costo_materia: Math.round(c.costo * 100) / 100, food_cost_pct: c.prezzo ? Math.round(c.pct * 100) / 100 : null, ingredienti: stima.ingredienti, trascrizione: stima.trascrizione || null, updated_at: new Date().toISOString() };
        if (stimaId) await supabase.from("piatto_costo_stime").update(riga).eq("id", stimaId);
        else { const { data } = await supabase.from("piatto_costo_stime").insert(riga).select("id").single(); stimaId = data?.id || null; }
      }, 900);
    };
    const testa = () => {
      const c = conto(), box = out.querySelector("#al-pc-testa");
      if (!box) return;
      box.innerHTML = '<div style="font-size:13px;color:#64748b;">' + esc(stima.piatto) + " · materia prima per una porzione</div>"
        + '<div style="font-size:34px;font-weight:800;color:#0f172a;line-height:1.1;margin-top:2px;">' + euro(c.costo) + "</div>"
        + (c.prezzo ? '<div style="font-size:14px;color:#334155;margin-top:8px;line-height:1.55;">Lo vendi a <b>' + euro(c.prezzo) + "</b> (" + euro(c.netto) + " senza IVA).<br>Tolta la materia prima ti restano <b>" + euro(c.resta) + "</b> a piatto: la materia prima pesa il <b>" + String(Math.round(c.pct * 10) / 10).replace(".", ",") + "%</b> del prezzo.</div>"
                    : '<div style="font-size:13px;color:#b45309;margin-top:8px;">Scrivi a quanto lo vendi e ti dico quanto ti resta.</div>');
    };
    const mostra = () => {
      out.innerHTML = '<div id="al-pc-testa" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;"></div>'
        + '<div style="margin-top:12px;display:grid;grid-template-columns:1fr 64px 72px 62px;gap:6px 8px;align-items:center;font-size:13px;">'
        + '<div style="font-weight:700;color:#64748b;">Ingrediente</div><div style="font-weight:700;color:#64748b;">grammi</div><div style="font-weight:700;color:#64748b;">€ al kg</div><div style="font-weight:700;color:#64748b;text-align:right;">costo</div>'
        + stima.ingredienti.map((x, i) => '<div style="color:#0f172a;min-width:0;overflow-wrap:anywhere;">' + esc(x.nome) + (x.quantita_stimata ? ' <span title="quantità stimata" style="color:#b45309;">*</span>' : "") + "</div>"
            + '<input class="al-in" style="padding:6px 6px;font-size:14px;" inputmode="decimal" data-g="' + i + '" aria-label="Grammi di ' + esc(x.nome) + '" value="' + String(x.grammi).replace(".", ",") + '">'
            + '<input class="al-in" style="padding:6px 6px;font-size:14px;" inputmode="decimal" data-k="' + i + '" aria-label="Euro al chilo di ' + esc(x.nome) + '" value="' + String(x.prezzo_kg).replace(".", ",") + '">'
            + '<div data-c="' + i + '" style="text-align:right;font-variant-numeric:tabular-nums;">' + euro(x.grammi / 1000 * x.prezzo_kg) + "</div>").join("")
        + "</div>"
        + '<div style="font-size:12px;color:#64748b;margin-top:10px;line-height:1.5;">I prezzi sono una <b>stima</b> dei prezzi medi all\'ingrosso: correggi quelli che conosci e il conto si rifà da solo.'
        + (stima.ingredienti.some((x) => x.quantita_stimata) ? " Con <span style=\"color:#b45309;\">*</span> le quantità che ho messo io perché non le hai dette." : "")
        + " È solo la materia prima: personale ed energia non ci sono.</div>"
        // 4/12: il numero e' l'assaggio. Sotto, cosa fa Ristoflow oltre questo conto (lo dice Antonio: non e' solo food cost).
        + '<div id="al-pc-oltre" style="margin-top:14px;border-top:1px solid #e2e8f0;padding-top:12px;">'
        + '<div style="font-size:13px;font-weight:800;color:#023C59;margin-bottom:8px;">Questo è un piatto, fatto a mano. Con Ristoflow:</div>'
        + [["🔄", "Si mantiene da solo", "i prezzi arrivano dalle tue fatture: quando un ingrediente sale lo vedi sul piatto il giorno stesso."],
           ["🍽️", "Tutti i piatti, non uno", "il costo di ogni piatto del menu, con personale ed energia dentro."],
           ["📊", "Menu ingegnerizzato", "quali piatti spingere, quali ritoccare e quali togliere."]]
          .map((r) => '<div style="display:flex;gap:8px;font-size:13.5px;color:#334155;line-height:1.45;margin-bottom:7px;"><span aria-hidden="true">' + r[0] + '</span><div style="min-width:0;"><b>' + r[1] + ":</b> " + r[2] + "</div></div>").join("")
        + "</div>";
      testa();
      out.querySelectorAll("[data-g],[data-k]").forEach((inp) => inp.addEventListener("input", () => {
        const i = Number(inp.dataset.g ?? inp.dataset.k), x = stima.ingredienti[i];
        if (inp.dataset.g !== undefined) { x.grammi = numero(inp.value); x.quantita_stimata = false; } else x.prezzo_kg = numero(inp.value);
        x.costo = Math.round(x.grammi / 1000 * x.prezzo_kg * 100) / 100;
        out.querySelector('[data-c="' + i + '"]').textContent = euro(x.grammi / 1000 * x.prezzo_kg);
        testa(); salva();
      }));
    };
    inPrezzo.addEventListener("input", () => { if (stima) { testa(); salva(); } });

    const calcola = async (corpo) => {
      const piatto = piattoScelto();
      if (!piatto) { st.innerHTML = '<span style="color:#dc2626;">Scegli prima il piatto.</span>'; return; }
      st.innerHTML = '<span style="color:#7c3aed;">🤖 Tony fa il conto…</span>';
      const r = await chiama("piatto-costo", Object.assign({ azienda_id: aziendaId, piatto }, corpo));
      if (!r.ok) { st.innerHTML = '<span style="color:#dc2626;">❌ ' + esc(r.errore || "Non riuscito") + "</span>"; return; }
      st.innerHTML = "";
      stima = { piatto: r.piatto, ingredienti: r.ingredienti, trascrizione: r.trascrizione }; stimaId = null;
      if (!b.querySelector("#al-pc-testo").value.trim() && r.trascrizione) b.querySelector("#al-pc-testo").value = r.trascrizione;
      mostra(); salva();
      segna(true, r.piatto + ": " + euro(conto().costo) + " di materia prima");
    };
    b.querySelector("#al-pc-calcola").onclick = () => {
      const testo = b.querySelector("#al-pc-testo").value.trim();
      if (testo.length < 8) { st.innerHTML = '<span style="color:#dc2626;">Scrivi gli ingredienti, anche solo tre o quattro.</span>'; return; }
      calcola({ testo });
    };
    let rec = null, pezzi = [], fermo = null;
    mic.onclick = async () => {
      if (rec && rec.state !== "inactive") { rec.stop(); return; }
      if (!piattoScelto()) { st.innerHTML = '<span style="color:#dc2626;">Scegli prima il piatto.</span>'; return; }
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { st.innerHTML = '<span style="color:#b45309;">Su questo telefono il microfono non parte: scrivi gli ingredienti qui sotto.</span>'; return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch (e) { st.innerHTML = '<span style="color:#b45309;">Microfono non autorizzato: consentilo, oppure scrivi gli ingredienti qui sotto.</span>'; return; }
      let mime = "audio/webm;codecs=opus";
      if (!MediaRecorder.isTypeSupported(mime)) mime = "audio/webm";
      if (!MediaRecorder.isTypeSupported(mime)) mime = "audio/mp4";
      pezzi = [];
      rec = new MediaRecorder(stream, { mimeType: mime });
      rec.ondataavailable = (e) => { if (e.data.size > 0) pezzi.push(e.data); };
      rec.onstop = async () => {
        clearTimeout(fermo);
        stream.getTracks().forEach((t) => t.stop());
        mic.textContent = "🎙️ Ripeti gli ingredienti"; mic.style.background = "#7c3aed"; mic.disabled = true;
        const audio = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r.readAsDataURL(new Blob(pezzi, { type: mime.split(";")[0] })); });
        b.querySelector("#al-pc-testo").value = "";
        if (audio) await calcola({ audio }); else st.innerHTML = '<span style="color:#dc2626;">Registrazione non riuscita.</span>';
        mic.disabled = false;
      };
      rec.start(250);
      mic.textContent = "⏹ Ho finito"; mic.style.background = "#dc2626";
      st.innerHTML = '<span style="color:#dc2626;">🔴 Ti ascolto… premi "Ho finito" quando li hai detti tutti.</span>';
      fermo = setTimeout(() => { if (rec && rec.state !== "inactive") rec.stop(); }, 60000);
    };
  });

  // 04/12: versione SERATA (#/attiva-locale?serata=1, ci arriva chi accende il locale dalla scheda della serata).
  // Al tavolo restano solo i passi che fanno vedere il locale vivo, in quest'ordine: menu da foto, orari, sala e tavoli, racconto a voce.
  // Partita IVA, staff, cassa e stampanti si fanno dopo, dalla versione completa.
  const serata = new URLSearchParams((window.location.hash || "").split("?")[1] || "").get("serata") === "1";
  if (serata) {
    ["dati", "staff", "cassa"].forEach((id) => { const el = passiEl.querySelector('[data-passo="' + id + '"]'); if (el) el.remove(); delete stato[id]; });
    ["listino", "orari", "sala", "racconto", "google", "sito", "piatto"].forEach((id, i) => {
      const el = passiEl.querySelector('[data-passo="' + id + '"]'); if (!el) return;
      passiEl.appendChild(el);
      if (!el.classList.contains("fatto")) el.querySelector(".al-num").textContent = i + 1;
    });
    const li = passiEl.querySelector('[data-passo="listino"]');
    if (li) { li.querySelector(".al-tit").textContent = "📋 Il tuo menu"; if (!li.classList.contains("fatto")) li.querySelector(".al-sub").textContent = "Fotografa il menu: Tony crea piatti e prezzi"; }
    container.querySelector("#al-titolo").textContent = "🚀 Accendi il tuo locale";
    container.querySelector("#al-sotto").textContent = (azienda.nome || "") + " · sette passi dal telefono, ognuno con un gesto.";
  } else {
    ["racconto", "sito"].forEach((id) => { const x = passiEl.querySelector('[data-passo="' + id + '"]'); if (x) x.remove(); delete stato[id]; });
  }

  aggiornaBarra();
  // apre il primo passo da fare
  const primo = passiEl.querySelector(".al-step:not(.fatto)");
  if (primo) primo.classList.add("aperto");
}
