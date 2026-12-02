// Etichetta veloce: per conservare al volo qualcosa che non ha ricetta né lotto
// (mezzo pomodoro, una salsa avanzata, un trancio di pesce). Si scrive cosa è,
// si sceglie la conservazione e i giorni, si firma col PIN: esce dalla Brother
// con un codice (V-AAMMGG-HHMM), la scadenza e il nome di chi l'ha fatta.
import { inviaEtichetteLotto, scegliFormatoEtichetta } from "../modules/produzione/etichette-lotto.js?v=20261202r";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CONSERVAZIONI = [
  { t: "Frigo +4 °C", testo: "Conservare in frigorifero tra 0 e +4 °C", gg: 2 },
  { t: "Sottovuoto in frigo", testo: "Sottovuoto, in frigorifero tra 0 e +4 °C", gg: 5 },
  { t: "Abbattuto -18 °C", testo: "Abbattuto in negativo. Conservare a -18 °C. Una volta scongelato non ricongelare", gg: 180 },
  { t: "Ambiente", testo: "Conservare in luogo fresco e asciutto", gg: 1 },
];

export async function apriEtichettaVeloce(pre = {}) {
  const sb = window.supabaseClient || window.supabase;
  const az = window.state?.azienda?.id;
  if (!sb || !az) return;
  const oggiISO = new Date().toISOString().slice(0, 10);
  const [{ data: dip }, { data: ric }, { data: prod }, { data: ev }] = await Promise.all([
    sb.from("dipendenti").select("id, nome, pin").eq("azienda_id", az).eq("attivo", true),
    sb.from("etichette").select("ricetta_id, denominazione, ingredienti, allergeni, origine").eq("azienda_id", az).eq("confermata", true).limit(2000),
    sb.from("prodotti").select("id, nome, nome_etichetta, allergeni").eq("azienda_id", az).limit(3000),
    sb.from("etichette_veloci").select("cosa, destinazione, allergeni, conservazione, giorni, unita")
      .eq("azienda_id", az).order("created_at", { ascending: false }).limit(400),
  ]);
  // destinazione scritta dall'operatore; come suggerimento solo quelle gia' scritte di recente
  const DEST = Array.from(new Set((ev || []).map((e) => String(e.destinazione || "").trim()).filter(Boolean))).slice(0, 20);
  // suggerimenti: prodotti gia' esistenti (da produzione con la loro scheda etichetta, o da acquisti)
  const SUGG = new Map();
  (ric || []).forEach((e) => { if (e.denominazione) SUGG.set("🍳 " + e.denominazione, { nome: e.denominazione, ingredienti: e.ingredienti, allergeni: e.allergeni || [], origine: e.origine, da: "ricetta" }); });
  (prod || []).forEach((p) => {
    const n = String(p.nome_etichetta || p.nome || "").trim();
    if (n && !SUGG.has("📦 " + n)) SUGG.set("📦 " + n, { nome: n.charAt(0).toUpperCase() + n.slice(1), ingredienti: null, allergeni: p.allergeni || [], origine: null, da: "acquisti" });
  });
  // prodotti veloci: quello che e' gia' stato scritto almeno una volta resta in memoria,
  // con allergeni, conservazione, giorni e unita' dell'ultima volta
  (ev || []).forEach((v) => {
    const n = String(v.cosa || "").trim();
    if (!n || SUGG.has("🏷 " + n)) return;
    const ci = CONSERVAZIONI.findIndex((c) => c.t === v.conservazione);
    SUGG.set("🏷 " + n, { nome: n, ingredienti: null, allergeni: v.allergeni || [], origine: null, da: "veloce",
                          cons: ci >= 0 ? ci : null, gg: v.giorni, um: v.unita });
  });
  let scelto = null;
  let origine = null;   // pezzo intero fotografato: { lotto, scadenza, produttore, prodotto, prodotto_id, foto_url, letto }
  // telefono personale: firma chi e' entrato; tablet condiviso (o account non collegato a una persona): PIN
  let condiviso = false;
  try { condiviso = localStorage.getItem("rf_dispositivo_condiviso") === "1"; } catch (_) {}
  const io = condiviso ? null : (window.state?.dipendente || null);

  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center;";
  const st = "width:100%;font-size:16px;padding:11px;border:1.5px solid #e2e8f0;border-radius:10px;";
  ov.innerHTML = `
    <div style="background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));max-height:92vh;overflow:auto;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><div style="font-size:17px;font-weight:800;">🏷 Etichetta veloce</div><button type="button" id="ev-rotolo" style="border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;padding:6px 10px;font-size:13px;cursor:pointer;">⚙️ Rotolo</button></div>
      <div style="font-size:12.5px;color:#64748b;margin:4px 0 12px;">Per conservare al volo qualcosa che non ha una ricetta: scrivi cos'è, scegli come lo conservi, firma.</div>
      <label style="font-size:12px;font-weight:700;">Cos'è</label>
      <input id="ev-cosa" autocomplete="off" placeholder="Es: mezzo pomodoro cuore di bue — o cerca un prodotto" style="${st}margin-bottom:4px;">
      <div id="ev-tendina" style="display:none;max-height:240px;overflow:auto;border:1px solid #cbd5e1;border-radius:10px;margin-bottom:6px;background:#fff;"></div>
      <div id="ev-info" style="font-size:12px;color:#166534;font-weight:700;min-height:16px;margin:0 2px 8px;"></div>
      <label style="font-size:12px;font-weight:700;">Lotto d'origine (se è un pezzo di una confezione più grande)</label>
      <div style="display:flex;gap:6px;margin:4px 0 4px;">
        <input id="ev-lotto" autocomplete="off" placeholder="Lotto del pezzo intero" style="${st}flex:1;">
        <label style="flex:none;display:flex;align-items:center;justify-content:center;border:0;border-radius:10px;padding:0 14px;background:#0E5A7A;color:#fff;font-weight:800;font-size:15px;cursor:pointer;">📷<input id="ev-foto" type="file" accept="image/*" hidden></label>
      </div>
      <div id="ev-lotto-info" style="font-size:12px;color:#475569;min-height:14px;margin:0 2px 10px;"></div>
      <label style="font-size:12px;font-weight:700;">Conservazione</label>
      <div id="ev-cons" style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 10px;">
        ${CONSERVAZIONI.map((c, i) => `<button type="button" data-c="${i}" style="border:1.5px solid #cbd5e1;background:#fff;color:#334155;border-radius:10px;padding:8px 10px;font-weight:700;font-size:13.5px;">${esc(c.t)}</button>`).join("")}
      </div>
      <label style="font-size:12px;font-weight:700;">Allergeni (se ci sono)</label>
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin:4px 0 10px;">
        ${["glutine","crostacei","uova","pesce","arachidi","soia","latte","frutta a guscio","sedano","senape","sesamo","solfiti","lupini","molluschi"].map((a) =>
          `<label style="display:flex;align-items:center;gap:4px;font-size:12.5px;background:#f1f5f9;border-radius:8px;padding:4px 7px;"><input type="checkbox" class="ev-all" value="${a}"> ${a}</label>`).join("")}
      </div>
      <label style="font-size:12px;font-weight:700;">Giorni di vita</label>
      <div id="ev-ggq" style="display:flex;flex-wrap:wrap;gap:5px;margin:4px 0 6px;">
        ${[3, 7, 15, 30, 90, 180].map((n) => `<button type="button" data-gg="${n}" style="min-width:42px;border:1.5px solid #cbd5e1;background:#fff;border-radius:9px;padding:7px 8px;font-weight:800;font-size:13.5px;">${n}</button>`).join("")}
      </div>
      <div style="display:flex;gap:8px;">
        <div style="flex:1;"><label style="font-size:12px;font-weight:700;">Giorni (o scrivili)</label>
          <input id="ev-gg" type="number" inputmode="numeric" min="0" value="" placeholder="—" style="${st}"></div>
        <div style="width:80px;"><label style="font-size:12px;font-weight:700;">Copie</label>
          <input id="ev-copie" type="number" inputmode="numeric" min="1" value="1" style="${st}"></div>
      </div>
      <label style="font-size:12px;font-weight:700;margin-top:8px;display:block;">Quantità (facoltativa)</label>
      <div style="display:flex;gap:6px;">
        <input id="ev-q" type="text" inputmode="decimal" placeholder="es. 350" style="${st}flex:1;">
        <select id="ev-um" style="border:1.5px solid #e2e8f0;border-radius:10px;font-size:15px;padding:0 8px;">
          <option value="g">g</option><option value="kg">kg</option><option value="pz">pz</option><option value="porzioni">porzioni</option><option value="ml">ml</option><option value="l">l</option>
        </select>
      </div>
      <label style="font-size:12px;font-weight:700;margin-top:8px;display:block;">Destinazione (facoltativa)</label>
      <input id="ev-dest" list="ev-dest-l" autocomplete="off" placeholder="Scrivi per chi è: es. matrimonio, trattoria…" style="${st}">
      <datalist id="ev-dest-l">${DEST.map((d) => `<option value="${esc(d)}">`).join("")}</datalist>
      <div id="ev-scad" style="font-size:13px;color:#b91c1c;font-weight:700;margin:6px 2px 10px;"></div>
      <label style="font-size:12px;font-weight:700;">Firma: PIN di chi lo fa</label>
      <input id="ev-pin" type="password" inputmode="numeric" autocomplete="off" placeholder="${io?.nome ? "PIN (vuoto = " + esc(io.nome) + ")" : "PIN"}" style="${st}">
      <div style="display:flex;gap:8px;margin-top:14px;">
        <button type="button" data-no style="flex:1;border:0;border-radius:12px;padding:13px;background:#f1f5f9;font-weight:700;">Annulla</button>
        <button type="button" data-si style="flex:2;border:0;border-radius:12px;padding:13px;background:#0E5A7A;color:#fff;font-weight:800;">Stampa 🏷</button>
      </div>
    </div>`;
  ov.querySelector("#ev-rotolo")?.addEventListener("click", () => scegliFormatoEtichetta({ chiedi: true, salva: true }));
  document.body.appendChild(ov);

  let cons = -1;   // la conservazione si sceglie sempre: nessuna e' gia' selezionata
  const gg = ov.querySelector("#ev-gg"), scad = ov.querySelector("#ev-scad");
  // prodotto gia' esistente: nome pulito, ingredienti e allergeni dalla sua scheda
  const cosaEl = ov.querySelector("#ev-cosa"), info = ov.querySelector("#ev-info");
  const applica = () => {
    const s = SUGG.get(cosaEl.value);
    if (!s) { if (scelto && cosaEl.value !== scelto.nome) { scelto = null; info.textContent = ""; } return; }
    scelto = s;
    cosaEl.value = s.nome;
    ov.querySelectorAll(".ev-all").forEach((c) => { c.checked = (s.allergeni || []).includes(c.value); });
    if (s.da === "veloce") {
      if (Number.isInteger(s.cons)) ov.querySelector(`[data-c="${s.cons}"]`)?.click();
      if (s.gg != null) { gg.value = s.gg; mostra(); }
      if (s.um) ov.querySelector("#ev-um").value = s.um;
    }
    info.textContent = s.da === "ricetta" ? "📋 Etichetta completa dalla ricetta: ingredienti e allergeni"
      : s.da === "veloce" ? "🏷 Già usato: allergeni, conservazione e giorni come l'ultima volta" : "📦 Prodotto degli acquisti: allergeni dalla sua scheda";
  };
  // tendina con i nomi interi (la lista del telefono li tagliava): prodotti, ricette e quelli gia' usati
  const tendina = ov.querySelector("#ev-tendina");
  const apriTendina = () => {
    const v = cosaEl.value.trim().toLowerCase();
    if (v.length < 2) { tendina.style.display = "none"; tendina.innerHTML = ""; return; }
    const parole = v.split(/\s+/);
    const voci = Array.from(SUGG.entries()).filter(([k]) => { const n = k.toLowerCase(); return parole.every((w) => n.includes(w)); }).slice(0, 12);
    if (!voci.length || (voci.length === 1 && voci[0][0] === cosaEl.value)) { tendina.style.display = "none"; tendina.innerHTML = ""; return; }
    const icona = (d) => d === "ricetta" ? "📋" : d === "veloce" ? "🏷" : "📦";
    tendina.innerHTML = voci.map(([k, x]) => `<button type="button" data-k="${esc(k)}" style="display:block;width:100%;text-align:left;border:0;border-bottom:1px solid #eef2f7;background:#fff;padding:10px 12px;font-size:15px;line-height:1.3;white-space:normal;">${icona(x.da)} ${esc(k)}</button>`).join("");
    tendina.style.display = "block";
    tendina.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => {
      cosaEl.value = b.dataset.k; tendina.style.display = "none"; tendina.innerHTML = ""; applica();
    }));
  };
  cosaEl.addEventListener("input", () => { applica(); apriTendina(); });
  cosaEl.addEventListener("change", applica);
  // precompilata (es. "abbatti in negativo" dal magazzino): cosa e conservazione gia' scelti
  if (pre.cosa) ov.querySelector("#ev-cosa").value = pre.cosa;
  if (Number.isInteger(pre.cons)) setTimeout(() => ov.querySelector(`[data-c="${pre.cons}"]`)?.click(), 0);
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const scadenza = () => {
    const d = new Date(); d.setDate(d.getDate() + (Number(gg.value) || 0));
    // il pezzo piccolo non puo' scadere dopo il pezzo intero da cui viene
    if (origine?.scadenza) { const o = new Date(origine.scadenza + "T12:00:00"); if (o < d) return o; }
    return d;
  };
  // nessun giorno scelto: niente scadenza da mostrare
  const mostra = () => {
    scad.textContent = gg.value === "" ? "" : "Scade il " + scadenza().toLocaleDateString("it-IT");
    ov.querySelectorAll("[data-gg]").forEach((b) => { const on = Number(b.dataset.gg) === Number(gg.value); b.style.background = on ? "#b91c1c" : "#fff"; b.style.color = on ? "#fff" : "#334155"; });
  };
  mostra();
  gg.addEventListener("input", mostra);
  ov.querySelectorAll("[data-gg]").forEach((b) => b.addEventListener("click", () => { gg.value = b.dataset.gg; mostra(); }));
  ov.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => {
    cons = Number(b.dataset.c);
    ov.querySelectorAll("[data-c]").forEach((x) => { const on = x === b; x.style.background = on ? "#0E5A7A" : "#fff"; x.style.color = on ? "#fff" : "#334155"; });
    if (gg.value === "") gg.value = CONSERVAZIONI[cons].gg;   // proposta: si cambia dalla griglia
    mostra();
  }));
  // 📷 etichetta del pezzo intero: Tony legge lotto e scadenza, i pezzi piccoli portano lo stesso lotto
  ov.querySelector("#ev-foto").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    const li = ov.querySelector("#ev-lotto-info");
    li.textContent = "🔎 Tony legge l'etichetta…";
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); });
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
      const percorso = `lotti-fornitore/${az}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
      const up = sb.storage.from("media-aziende").upload(percorso, blob, { upsert: false, cacheControl: "31536000", contentType: "image/jpeg" })
        .then(({ error }) => error ? "" : sb.storage.from("media-aziende").getPublicUrl(percorso).data?.publicUrl || "").catch(() => "");
      const { data: { session } } = await sb.auth.getSession();
      const r = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/tony-etichetta-lotto", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + (session?.access_token || "") },
        // stesso formato delle altre letture (Lotti in arrivo, Carico magazzino): immagini[]
        body: JSON.stringify({ azienda_id: az, immagini: [{ base64: c.toDataURL("image/jpeg", 0.82).split(",")[1], mime: "image/jpeg" }] }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.errore || d.error || "lettura non riuscita");
      const L = d.letto || {};
      // niente letto: lo si dice, invece di un "Letto:" vuoto
      if (!L.prodotto && !L.lotto && !L.scadenza) throw new Error("non ho trovato lotto né scadenza");
      origine = { lotto: L.lotto || "", scadenza: L.scadenza || null, produttore: L.produttore || null, prodotto: L.prodotto || null,
                  prodotto_id: d.candidati?.[0]?.id || null, foto_url: await up, letto: L };
      ov.querySelector("#ev-lotto").value = origine.lotto;
      if (!cosaEl.value.trim() && L.prodotto) { cosaEl.value = L.prodotto; applica(); }
      li.innerHTML = `✅ Letto: <b>${esc(L.prodotto || "")}</b>${L.produttore ? " · " + esc(L.produttore) : ""}${origine.lotto ? " · lotto <b>" + esc(origine.lotto) + "</b>" : ""}${origine.scadenza ? " · scade " + new Date(origine.scadenza + "T12:00:00").toLocaleDateString("it-IT") : ""}${L.dubbi ? `<br><span style="color:#b45309">⚠ ${esc(L.dubbi)}</span>` : ""}`;
      mostra();
    } catch (err) { li.innerHTML = `<span style="color:#b91c1c;font-weight:700;">⚠ Lettura non riuscita (${esc(err?.message || err)}): rifai la foto con più luce o scrivi il lotto a mano.</span>`; }
  });
  ov.querySelector("[data-no]").onclick = () => ov.remove();
  setTimeout(() => ov.querySelector("#ev-cosa")?.focus(), 50);

  ov.querySelector("[data-si]").onclick = async () => {
    const cosa = ov.querySelector("#ev-cosa").value.trim();
    if (!cosa) return alert("Scrivi cos'è.");
    if (cons < 0) return alert("Scegli come lo conservi (frigo, sottovuoto, abbattuto, ambiente).");
    if (gg.value === "" || !(Number(gg.value) >= 0)) return alert("Scegli i giorni di vita.");
    const pin = ov.querySelector("#ev-pin").value.trim();
    const chi = pin ? (dip || []).find((d) => String(d.pin ?? "") === pin) : (io ? { id: io.id, nome: io.nome } : null);
    if (!chi) return alert(pin ? "PIN non valido ❌" : "Serve la firma: inserisci il PIN.");
    const formato = await scegliFormatoEtichetta();
    if (!formato) return;
    const d = new Date();
    const codice = "V-" + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0")
      + "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
    const copie = Math.max(1, Number(ov.querySelector("#ev-copie").value) || 1);
    // un numero fuori dal normale quasi sempre e' un tasto battuto due volte: si chiede prima di stampare
    if (copie > 30 && !confirm(`Stai per stampare ${copie} etichette. Sono giuste?`)) return;
    const scadISO = iso(scadenza());
    const { data: produttore } = await sb.from("etichette_produttore").select("ragione_sociale, indirizzo, partita_iva").eq("azienda_id", az).limit(1).maybeSingle();
    // quantita': in g/kg va come peso; in pezzi, porzioni o litri si aggiunge al nome
    const qv = Number(String(ov.querySelector("#ev-q").value || "").replace(",", "."));
    const um = ov.querySelector("#ev-um").value;
    const peso = qv > 0 && (um === "g" || um === "kg") ? Math.round(um === "kg" ? qv * 1000 : qv) : null;
    const nomeEt = cosa + (qv > 0 && !peso ? " · " + String(qv).replace(".", ",") + " " + um : "");
    const dest = ov.querySelector("#ev-dest").value.trim();
    const esito = await inviaEtichetteLotto({
      etichetta: { denominazione: nomeEt, ingredienti: (scelto && scelto.nome === cosa) ? scelto.ingredienti : null,
                   // carni: la provenienza letta dal cartellino del pezzo intero (nato, allevato, macellato, sezionato)
                   origine: (scelto && scelto.nome === cosa && scelto.origine) ? scelto.origine : (ov.querySelector("#ev-lotto").value.trim() && origine?.letto?.origine) || null, titolo_grande: 1.4,
                   allergeni: (() => { const a = Array.from(ov.querySelectorAll(".ev-all:checked")).map((c) => c.value);
                     return a.length ? a : (scelto && scelto.nome === cosa && scelto.da === "ricetta" ? [] : null); })(),
                   conservazione: CONSERVAZIONI[cons].testo, confermata: true },
      // il codice non si stampa: resta nell'app per ritrovarla in magazzino
      // lotto d'origine: i pezzi portano il lotto del pezzo intero (tracciabilita' nel frazionamento)
      produttore: produttore || {}, info: { codice_lotto: ov.querySelector("#ev-lotto").value.trim() || null, data_scadenza: scadISO, operatore: chi.nome, destinazione: dest || null,
              scadenza_origine: origine?.scadenza || null, tipo_origine: origine?.letto?.tipo_data || null },
      peso, copie, formato,
    });
    if (esito.motivo === "troppo_lungo") return alert("Il testo non entra nell'etichetta: accorcialo o allunga l'etichetta.");
    if (!esito.ok) return alert("Errore invio etichetta: " + esito.motivo);
    // il pezzo intero fotografato resta registrato come lotto fornitore, con la foto
    const lottoOrig = ov.querySelector("#ev-lotto").value.trim() || null;
    let lfId = null;
    if (lottoOrig && origine?.foto_url) {
      const { data: lf } = await sb.from("lotti_fornitore").insert({ azienda_id: az, sede_id: window.state?.sedeAttiva?.id || null,
        prodotto_id: origine.prodotto_id, prodotto_letto: origine.prodotto, produttore: origine.produttore, lotto: lottoOrig,
        data_scadenza: origine.scadenza, tipo_data: origine.letto?.tipo_data === "tmc" ? "tmc" : "scadenza", quantita: origine.letto?.peso ?? null,
        unita: origine.letto?.unita || "kg", foto_url: origine.foto_url, letto_da: { ...origine.letto, fonte: "etichetta veloce" }, stato: "in_uso",
        ricevuto_il: new Date().toISOString(), creato_da: window.state?.user?.id || null }).select("id").single().then((x) => x, () => ({ data: null }));
      lfId = lf?.id || null;
    }
    sb.from("etichette_veloci").insert({ azienda_id: az, sede_id: window.state?.sedeAttiva?.id || null, codice, cosa,
      lotto_origine: lottoOrig, scadenza_origine: origine?.scadenza || null, lotto_fornitore_id: lfId, foto_origine_url: origine?.foto_url || null,
      conservazione: CONSERVAZIONI[cons].t, giorni: Number(gg.value) || 0, data_scadenza: scadISO,
      operatore_id: chi.id || null, operatore_nome: chi.nome, copie,
      quantita: qv > 0 ? qv : null, unita: qv > 0 ? um : null, destinazione: dest || null,
      allergeni: Array.from(ov.querySelectorAll(".ev-all:checked")).map((c) => c.value) }).then(() => {}, () => {});
    ov.remove();
    alert("🏷 Etichetta inviata alla Brother.");
    try { pre.dopo && pre.dopo(); } catch (_) {}
  };
}

// 🖨 Ristampa: stessa etichetta di prima (stessa scadenza, stesso lotto d'origine, stessa firma), anche in altre copie
export async function ristampaEtichettaVeloce(id, dopo) {
  const sb = window.supabaseClient || window.supabase;
  const az = window.state?.azienda?.id;
  if (!sb || !az) return;
  const { data: r } = await sb.from("etichette_veloci").select("*").eq("id", id).maybeSingle();
  if (!r) return alert("Etichetta non trovata.");
  const c = CONSERVAZIONI.find((x) => x.t === r.conservazione);
  const risp = prompt(`Quante copie di "${r.cosa}"?`, String(r.copie || 1));
  if (risp === null) return;
  const copie = Math.max(1, Math.floor(Number(risp) || 1));
  const formato = await scegliFormatoEtichetta();
  if (!formato) return;
  const { data: produttore } = await sb.from("etichette_produttore").select("ragione_sociale, indirizzo, partita_iva").eq("azienda_id", az).limit(1).maybeSingle();
  let origineTxt = null, tipoOrigine = null;
  if (r.lotto_fornitore_id) {
    const { data: lf } = await sb.from("lotti_fornitore").select("letto_da, tipo_data").eq("id", r.lotto_fornitore_id).maybeSingle();
    origineTxt = lf?.letto_da?.origine || null;
    tipoOrigine = lf?.tipo_data || lf?.letto_da?.tipo_data || null;
  }
  const qv = Number(r.quantita) || 0, um = r.unita;
  const peso = qv > 0 && (um === "g" || um === "kg") ? Math.round(um === "kg" ? qv * 1000 : qv) : null;
  const nomeEt = r.cosa + (qv > 0 && !peso ? " · " + String(qv).replace(".", ",") + " " + um : "");
  const all = Array.isArray(r.allergeni) && r.allergeni.length ? r.allergeni : null;
  const esito = await inviaEtichetteLotto({
    etichetta: { denominazione: nomeEt, ingredienti: null, origine: origineTxt, titolo_grande: 1.4, allergeni: all,
                 conservazione: c ? c.testo : r.conservazione, confermata: true },
    produttore: produttore || {}, info: { codice_lotto: r.lotto_origine || null, data_scadenza: r.data_scadenza, operatore: r.operatore_nome, destinazione: r.destinazione || null,
            scadenza_origine: r.scadenza_origine || null, tipo_origine: tipoOrigine },
    peso, copie, formato,
  });
  if (esito.motivo === "troppo_lungo") return alert("Il testo non entra nell'etichetta: allunga l'etichetta.");
  if (!esito.ok) return alert("Errore invio etichetta: " + esito.motivo);
  alert(`🏷 ${copie} ${copie === 1 ? "etichetta inviata" : "etichette inviate"} alla Brother.`);
  try { dopo && dopo(); } catch (_) {}
}

window.apriEtichettaVeloce = apriEtichettaVeloce;
window.ristampaEtichettaVeloce = ristampaEtichettaVeloce;
