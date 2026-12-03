// js/views/bo/formula-sala.js
// 🍣 Formula a prezzo fisso (all you can eat). Il cameriere apre il tavolo con formula e coperti,
// il cliente ordina dal QR a giri (tavolo.html), a fine pasto si segnano gli avanzi.
// Le regole le applica il database (ayce_apri_tavolo, ayce_invia, ayce_avanzi): qui solo la sala.
// La comanda resta una comanda normale: conto, cassa e cucina la vedono come le altre.
const sb = () => window.supabaseClient || window.supabase;
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euro = (n) => (Number(n) || 0).toFixed(2).replace(".", ",") + " €";
const linkQR = (tok) => location.origin + "/tavolo.html?t=" + tok;

const CSS = `
.fs{max-width:1100px;margin:0 auto;padding:12px 14px 60px;color:#13201b}
.fs h1{font-size:22px;margin:4px 0 2px}.fs .sub{color:#6b726c;font-size:14px;margin-bottom:12px}
.fs-tabs{display:flex;gap:6px;margin:8px 0 14px;flex-wrap:wrap}
.fs-tabs button{border:1px solid #e3ddd1;background:#fff;border-radius:999px;padding:8px 14px;font-size:14px;min-height:40px}
.fs-tabs button.on{background:#13201b;color:#fff;border-color:#13201b}
.fs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}
.fs-t{background:#fff;border:2px solid #e3ddd1;border-radius:14px;padding:12px;text-align:left;min-height:92px}
.fs-t b{font-size:17px;display:block}.fs-t small{color:#6b726c;font-size:12.5px;display:block;margin-top:2px}
.fs-t.on{border-color:#f2673a;background:#fff4ef}
.fs-pan{background:#fff;border-radius:16px;padding:16px;margin-top:14px;box-shadow:0 10px 30px -18px rgba(0,0,0,.4)}
.fs-pan h2{font-size:18px;margin-bottom:10px}
.fs-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #f0ebe2}
.fs-q{display:flex;align-items:center;gap:8px}.fs-q button{width:42px;height:42px;border-radius:50%;border:1px solid #e3ddd1;background:#fff;font-size:20px;font-weight:700}
.fs-q b{min-width:22px;text-align:center;font-size:17px}
.fs-f{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}.fs-f button{border:1px solid #e3ddd1;background:#fff;border-radius:12px;padding:10px 14px;font-size:15px;min-height:44px}
.fs-f button.on{background:#13201b;color:#fff;border-color:#13201b}
.fs-btn{display:inline-block;background:#f2673a;color:#fff;border:0;border-radius:12px;padding:12px 18px;font-size:15px;font-weight:700;min-height:46px;margin-top:12px}
.fs-btn.g{background:#fff;color:#13201b;border:1px solid #e3ddd1}
.fs-qr{display:flex;gap:18px;flex-wrap:wrap;align-items:center}.fs-qr .qr{background:#fff;padding:10px;border:1px solid #e3ddd1;border-radius:12px}
.fs-link{font-size:12.5px;color:#6b726c;word-break:break-all;margin-top:6px}
.fs table{width:100%;border-collapse:collapse;font-size:14px}.fs th,.fs td{padding:8px 6px;border-bottom:1px solid #f0ebe2;text-align:left}
.fs th{font-size:12.5px;color:#6b726c;font-weight:500}.fs td input,.fs td select{width:100%;min-width:60px;padding:8px;border:1px solid #e3ddd1;border-radius:8px;font-size:16px}
.fs .scroll{overflow-x:auto}.fs .num{text-align:right;white-space:nowrap}
.fs-note{font-size:13px;color:#6b726c;margin-top:8px}
@media print{body *{visibility:hidden}.fs-stampa,.fs-stampa *{visibility:visible}.fs-stampa{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}}
`;

export async function render(container) {
  const az = window.state?.azienda?.id;
  if (!az) { container.innerHTML = "<p style='padding:20px'>Seleziona un'azienda.</p>"; return; }
  if (!document.getElementById("fs-css")) { const s = document.createElement("style"); s.id = "fs-css"; s.textContent = CSS; document.head.appendChild(s); }

  let tab = "sala", formule = [], tavoli = [], aperte = [], piatti = [], sel = null, nuovo = { formula: null, adulti: 2, bambini: 0 }, avanzi = 0;

  async function carica() {
    const [f, t, c, p] = await Promise.all([
      sb().from("formule_fisse").select("*").eq("azienda_id", az).order("ordine"),
      sb().from("tavoli").select("id,nome,numero,coperti_max").eq("azienda_id", az).eq("attivo", true).order("numero"),
      sb().from("comande").select("id,tavolo_id,formula_id,adulti,bambini,qr_token,totale,created_at,giro_ultimo_at,avanzi_pezzi").eq("azienda_id", az).eq("stato", "aperta"),
      sb().from("prodotti_vendita").select("id,nome,numero_menu,formula_ruolo,formula_limite_persona,prezzo_base,categoria_vendita_id").eq("azienda_id", az).eq("attivo", true).order("numero_menu"),
    ]);
    formule = f.data || []; tavoli = t.data || []; aperte = c.data || []; piatti = p.data || [];
    if (!nuovo.formula && formule.length) nuovo.formula = (formule.find((x) => x.attiva) || formule[0]).id;
  }

  const apertaDi = (tid) => aperte.find((c) => c.tavolo_id === tid);

  async function giriDi(cid) {
    const { data } = await sb().from("comanda_righe").select("giro,quantita").eq("comanda_id", cid).neq("stato", "annullato").not("giro", "is", null);
    const g = new Set(), n = (data || []).reduce((s, r) => (g.add(r.giro), s + r.quantita), 0);
    return { giri: g.size, piatti: n };
  }

  async function vistaSala() {
    let pan = "";
    const t = tavoli.find((x) => x.id === sel);
    if (t) {
      const c = apertaDi(t.id);
      if (!c) {
        pan = `<div class="fs-pan"><h2>${esc(t.nome)} · apri con formula</h2>
          <div class="fs-f">${formule.filter((f) => f.attiva).map((f) => `<button data-f="${f.id}" class="${f.id === nuovo.formula ? "on" : ""}">${esc(f.nome)} · ${euro(f.prezzo_adulto)}</button>`).join("")}</div>
          <div class="fs-row"><span>Adulti</span><div class="fs-q"><button data-a="-1">−</button><b>${nuovo.adulti}</b><button data-a="1">+</button></div></div>
          <div class="fs-row"><span>Bambini</span><div class="fs-q"><button data-b="-1">−</button><b>${nuovo.bambini}</b><button data-b="1">+</button></div></div>
          <p class="fs-note">La formula vale per tutto il tavolo. Sabato e domenica si applica da solo il prezzo weekend.</p>
          <button class="fs-btn" id="fs-apri">Apri tavolo e mostra QR</button></div>`;
      } else {
        const f = formule.find((x) => x.id === c.formula_id) || {};
        const st = await giriDi(c.id);
        avanzi = c.avanzi_pezzi ?? avanzi;
        pan = `<div class="fs-pan"><h2>${esc(t.nome)} · ${esc(f.nome || "")}</h2>
          <div class="fs-qr"><div class="fs-stampa"><div class="qr" id="fs-qr"></div><div style="text-align:center;font-weight:700;margin-top:6px">${esc(t.nome)}</div></div>
            <div><div><b>${c.adulti || 0}</b> adulti · <b>${c.bambini || 0}</b> bambini</div>
              <div>Giri fatti: <b>${st.giri}</b>${f.giri_max ? " di " + f.giri_max : ""} · piatti usciti: <b>${st.piatti}</b></div>
              <div>Conto: <b>${euro(c.totale)}</b></div>
              <div class="fs-link">${esc(linkQR(c.qr_token))}</div>
              <button class="fs-btn g" id="fs-stampa">Stampa QR</button> <a class="fs-btn g" href="${esc(linkQR(c.qr_token))}" target="_blank" rel="noopener">Apri come cliente</a></div></div>
          <div class="fs-row" style="margin-top:12px"><span>Pezzi avanzati<br><small style="color:#6b726c">tolleranza ${f.avanzi_tolleranza || 0}, poi ${euro(f.avanzo_prezzo_pezzo)} a pezzo</small></span>
            <div class="fs-q"><button data-av="-1">−</button><b>${avanzi}</b><button data-av="1">+</button></div></div>
          <button class="fs-btn" id="fs-avanzi">Segna avanzi sul conto</button>
          <a class="fs-btn g" href="#/bo-comande">Vai al conto in Comande</a></div>`;
      }
    }
    return `<div class="fs-grid">${tavoli.map((x) => {
      const c = apertaDi(x.id), f = c && formule.find((y) => y.id === c.formula_id);
      return `<button class="fs-t ${c ? "on" : ""}" data-t="${x.id}" style="${x.id === sel ? "outline:3px solid #13201b" : ""}"><b>${esc(x.nome)}</b>
        <small>${c ? (f ? esc(f.nome) : "aperto") + " · " + ((c.adulti || 0) + (c.bambini || 0)) + " pers." : "libero"}</small>${c ? `<small>${euro(c.totale)}</small>` : ""}</button>`;
    }).join("")}</div>${pan}`;
  }

  function vistaFormule() {
    const campi = [["nome", "Nome", "text"], ["prezzo_adulto", "Adulto €", "number"], ["prezzo_weekend", "Weekend €", "number"], ["prezzo_bambino", "Bambino €", "number"],
      ["coperto", "Coperto €", "number"], ["piatti_giro_adulto", "Piatti/giro adulto", "number"], ["piatti_giro_bambino", "Piatti/giro bambino", "number"],
      ["minuti_tra_giri", "Minuti tra giri", "number"], ["giri_max", "Giri max", "number"], ["durata_max_min", "Durata max (min)", "number"],
      ["avanzi_tolleranza", "Avanzi tollerati", "number"], ["avanzo_prezzo_pezzo", "€ a pezzo avanzato", "number"]];
    return `<div class="scroll"><table><thead><tr>${campi.map((c) => `<th>${c[1]}</th>`).join("")}<th>Attiva</th></tr></thead><tbody>
      ${formule.map((f) => `<tr data-fid="${f.id}">${campi.map((c) => `<td><input data-k="${c[0]}" type="${c[2]}" ${c[2] === "number" ? 'step="any" inputmode="decimal"' : ""} value="${esc(f[c[0]] ?? "")}"></td>`).join("")}
        <td><input type="checkbox" data-k="attiva" ${f.attiva ? "checked" : ""} style="width:22px;height:22px"></td></tr>`).join("")}</tbody></table></div>
      <button class="fs-btn" id="fs-salva-f">Salva formule</button> <button class="fs-btn g" id="fs-nuova-f">Nuova formula</button>
      <p class="fs-note">Giri max e durata vuoti = senza limite.</p>`;
  }

  function vistaPiatti() {
    return `<p class="fs-note" style="margin-bottom:8px"><b>Incluso</b> conta nei piatti del giro. <b>Premium</b> è incluso ma con limite a persona per tutta la cena. <b>A parte</b> si paga e si ordina sempre (bevande, dolci). Vuoto = non compare nel QR.</p>
      <div class="scroll"><table><thead><tr><th>N.</th><th>Piatto</th><th>Nella formula</th><th>Limite a persona</th><th class="num">Prezzo</th></tr></thead><tbody>
      ${piatti.map((p) => `<tr data-pid="${p.id}"><td>${esc(p.numero_menu || "")}</td><td>${esc(p.nome)}</td>
        <td><select data-k="formula_ruolo">${[["", "—"], ["incluso", "Incluso"], ["premium", "Premium"], ["fuori", "A parte"]].map((o) => `<option value="${o[0]}" ${(p.formula_ruolo || "") === o[0] ? "selected" : ""}>${o[1]}</option>`).join("")}</select></td>
        <td><input data-k="formula_limite_persona" type="number" inputmode="numeric" value="${esc(p.formula_limite_persona ?? "")}"></td><td class="num">${euro(p.prezzo_base)}</td></tr>`).join("")}</tbody></table></div>
      <button class="fs-btn" id="fs-salva-p">Salva piatti</button>`;
  }

  async function disegna() {
    const corpo = tab === "sala" ? await vistaSala() : tab === "formule" ? vistaFormule() : vistaPiatti();
    container.innerHTML = `<div class="fs"><h1>🍣 Formula a prezzo fisso</h1><div class="sub">All you can eat a giri: il cliente ordina dal QR, la cucina riceve, il conto resta in Comande.</div>
      <div class="fs-tabs">${[["sala", "Sala"], ["formule", "Formule"], ["piatti", "Piatti"]].map((x) => `<button data-tab="${x[0]}" class="${tab === x[0] ? "on" : ""}">${x[1]}</button>`).join("")}</div>${corpo}</div>`;
    const c = sel && apertaDi(sel), box = document.getElementById("fs-qr");
    if (c && box) {
      if (window.QRCode) new window.QRCode(box, { text: linkQR(c.qr_token), width: 180, height: 180 });
      else box.innerHTML = `<img alt="QR" width="180" height="180" src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(linkQR(c.qr_token))}">`;
    }
  }

  const toast = (m, tipo) => (window.mostraToast ? window.mostraToast(m, tipo) : window.showToast ? window.showToast(m) : alert(m));

  container.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; return disegna(); }
    if (b.dataset.t) { sel = b.dataset.t === sel ? null : b.dataset.t; avanzi = 0; return disegna(); }
    if (b.dataset.f) { nuovo.formula = b.dataset.f; return disegna(); }
    if (b.dataset.a) { nuovo.adulti = Math.max(0, nuovo.adulti + Number(b.dataset.a)); return disegna(); }
    if (b.dataset.b) { nuovo.bambini = Math.max(0, nuovo.bambini + Number(b.dataset.b)); return disegna(); }
    if (b.dataset.av) { avanzi = Math.max(0, avanzi + Number(b.dataset.av)); const c = apertaDi(sel); if (c) c.avanzi_pezzi = avanzi; return disegna(); }
    if (b.id === "fs-apri") {
      b.disabled = true;
      const { error } = await sb().rpc("ayce_apri_tavolo", { p_tavolo: sel, p_formula: nuovo.formula, p_adulti: nuovo.adulti, p_bambini: nuovo.bambini, p_cameriere: window.state?.user?.email || null });
      if (error) { toast("Errore: " + error.message, "error"); b.disabled = false; return; }
      await carica(); return disegna();
    }
    if (b.id === "fs-avanzi") {
      const c = apertaDi(sel); if (!c) return;
      const { data, error } = await sb().rpc("ayce_avanzi", { p_comanda: c.id, p_pezzi: avanzi });
      if (error) { toast("Errore: " + error.message, "error"); return; }
      toast(data.a_pagamento ? "Supplemento: " + data.a_pagamento + " pezzi, " + euro(data.importo) : "Nessun supplemento", "success");
      await carica(); return disegna();
    }
    if (b.id === "fs-stampa") { window.print(); return; }
    if (b.id === "fs-nuova-f") {
      const { error } = await sb().from("formule_fisse").insert({ azienda_id: az, nome: "Nuova formula", prezzo_adulto: 0, ordine: formule.length + 1 });
      if (error) { toast("Errore: " + error.message, "error"); return; }
      await carica(); return disegna();
    }
    if (b.id === "fs-salva-f") {
      for (const tr of container.querySelectorAll("tr[data-fid]")) {
        const up = {};
        tr.querySelectorAll("[data-k]").forEach((i) => { up[i.dataset.k] = i.type === "checkbox" ? i.checked : i.type === "number" ? (i.value === "" ? null : Number(i.value)) : i.value.trim(); });
        for (const k of ["prezzo_adulto", "coperto", "piatti_giro_adulto", "piatti_giro_bambino", "minuti_tra_giri", "avanzi_tolleranza", "avanzo_prezzo_pezzo"]) if (up[k] == null) up[k] = 0;
        const { error } = await sb().from("formule_fisse").update(up).eq("id", tr.dataset.fid);
        if (error) { toast("Errore: " + error.message, "error"); return; }
      }
      toast("Formule salvate", "success"); await carica(); return disegna();
    }
    if (b.id === "fs-salva-p") {
      for (const tr of container.querySelectorAll("tr[data-pid]")) {
        const r = tr.querySelector('[data-k="formula_ruolo"]').value || null, l = tr.querySelector('[data-k="formula_limite_persona"]').value;
        const p = piatti.find((x) => x.id === tr.dataset.pid);
        const lim = l === "" ? null : Number(l);
        if (p && ((p.formula_ruolo || null) !== r || (p.formula_limite_persona ?? null) !== lim)) {
          const { error } = await sb().from("prodotti_vendita").update({ formula_ruolo: r, formula_limite_persona: lim }).eq("id", p.id);
          if (error) { toast("Errore: " + error.message, "error"); return; }
        }
      }
      toast("Piatti salvati", "success"); await carica(); return disegna();
    }
  };

  container.innerHTML = "<p style='padding:20px'>Carico…</p>";
  await carica();
  await disegna();
}
