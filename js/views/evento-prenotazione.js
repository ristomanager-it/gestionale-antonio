// js/views/evento-prenotazione.js
// Rotta PUBBLICA #/evento-prenotazione?t=TOKEN — nessun login richiesto.
// La scheda della propria prenotazione: dettagli, come arrivare, calendario,
// modifica dei coperti e disdetta. Stessa logica di prenotazione.html del locale.

export async function render(container) {
  const supabase = window.supabase || window.supabaseClient;
  const qs = new URLSearchParams((window.location.hash || "").split("?")[1] || "");
  const token = (qs.get("t") || qs.get("token") || "").trim();

  const guscio = (dentro) => `
    <style>
      .pr-page{--navy:#023C59;--arancio:#E66101;--ambra:#F1B302;--verde:#348127;
        --carta:#FBFAF7;--riga:#E4E0D8;--testo:#12232E;--muto:#6B7A83;
        background:var(--carta);color:var(--testo);min-height:100vh;
        font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;}
      .pr-in{max-width:560px;margin:0 auto;padding:30px 20px 70px;}
      .pr-marchio{text-align:center;margin-bottom:26px;}
      .pr-marchio img{width:130px;}
      .pr-esito{text-align:center;margin-bottom:26px;}
      .pr-esito .segno{width:56px;height:56px;border-radius:50%;background:#EAF5E3;color:#2F6B1E;
        display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 14px;}
      .pr-esito .segno.attesa{background:#FEF6E0;color:#9A6A00;}
      .pr-attesa{background:#FEF6E0;border:1px solid #F5DFA0;color:#7A5300;border-radius:12px;
        padding:13px 15px;font-size:15.5px;line-height:1.55;margin-top:14px;text-align:left;}
      .pr-esito h1{font-family:Georgia,serif;font-size:27px;margin:0 0 8px;color:var(--navy);}
      .pr-esito p{margin:0;font-size:17px;color:#3D4C55;line-height:1.55;}
      .pr-card{background:#fff;border:1px solid var(--riga);border-radius:16px;padding:20px;margin-bottom:16px;}
      .pr-card h2{font-size:12.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;
        color:var(--muto);margin:0 0 14px;}
      .pr-riga{display:flex;gap:12px;padding:9px 0;font-size:17px;line-height:1.45;border-top:1px solid #F2EFE9;}
      .pr-riga:first-of-type{border-top:none;}
      .pr-riga i{font-style:normal;flex:0 0 24px;}
      .pr-riga b{font-weight:700;}
      .pr-btn{display:block;text-align:center;text-decoration:none;font-weight:700;font-size:16.5px;
        padding:15px;border-radius:12px;margin-top:10px;border:none;width:100%;cursor:pointer;}
      .pr-primario{background:var(--navy);color:#fff;}
      .pr-secondario{background:#fff;border:1.5px solid var(--riga);color:var(--navy);}
      .pr-rosso{background:#fff;border:1.5px solid #FECACA;color:#B91C1C;}
      .pr-mini{font-size:13.5px;color:var(--muto);text-align:center;margin-top:14px;line-height:1.55;}
      .pr-form label{display:block;font-size:13px;font-weight:700;margin:12px 0 5px;}
      .pr-form select,.pr-form textarea{width:100%;padding:12px;border:1.5px solid #D9D5CD;border-radius:10px;
        font-size:16px;font-family:inherit;box-sizing:border-box;background:#fff;}
      .pr-avviso{border-radius:10px;padding:12px 14px;font-size:15px;margin-top:12px;display:none;}
      .pr-avviso.ok{background:#F3F8EF;border:1px solid #CFE4C2;color:#2F6B1E;display:block;}
      .pr-avviso.ko{background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;display:block;}
      .pr-annullata{background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;border-radius:12px;
        padding:14px 16px;font-size:16px;margin-bottom:16px;}
      .pr-foot{text-align:center;margin-top:36px;font-size:12.5px;color:var(--muto);line-height:1.9;}
      .pr-cv-tit{font-family:Georgia,serif;font-size:25px;color:var(--navy);margin:30px 0 14px;text-align:center;}
      .pr-sl{background:#023C59;color:#fff;border-radius:18px;overflow:hidden;margin-bottom:14px;}
      .pr-sl .t{padding:20px 20px 16px;}
      .pr-sl .ey{font-size:11.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#F1B302;margin-bottom:8px;}
      .pr-sl h3{font-family:Georgia,serif;font-size:25px;line-height:1.15;margin:0 0 8px;color:#fff;}
      .pr-sl p{font-size:15.5px;line-height:1.5;margin:0;color:#D6E4EC;}
      .pr-sl img{display:block;width:100%;}
      .pr-sl .scr{background:#0b4d70;padding:16px 16px 0;text-align:center;position:relative;}
      .pr-sl .scr img{width:78%;height:170px;object-fit:cover;object-position:top;margin:0 auto;border-radius:14px 14px 0 0;}
      .pr-sl .due{display:flex;gap:10px;background:#0b4d70;padding:16px 12px 0;position:relative;}
      .pr-sl .due img{width:50%;height:150px;object-fit:cover;object-position:top;border-radius:12px 12px 0 0;}
      .pr-sl .scr:after,.pr-sl .due:after{content:"";position:absolute;left:0;right:0;bottom:0;height:70%;background:linear-gradient(rgba(11,77,112,0),#0b4d70 85%);}
      .pr-sl .chi{display:flex;gap:14px;align-items:center;padding:20px;}
      .pr-sl .chi img{flex:0 0 96px;width:96px;height:96px;border-radius:50%;object-fit:cover;border:3px solid #F1B302;}
      .pr-sl .luoghi{display:flex;flex-wrap:wrap;gap:6px;padding:0 20px 18px;}
      .pr-sl .luoghi span{background:rgba(255,255,255,.12);border-radius:999px;padding:4px 10px;font-size:12.5px;}
      .pr-sl.chiaro{background:#fff;border:1px solid var(--riga);}
      .pr-sl.chiaro .ey{color:var(--arancio);} .pr-sl.chiaro h3{color:var(--navy);} .pr-sl.chiaro p{color:#3D4C55;}
      .pr-verde{background:#348127;color:#fff;}
      .pr-ok{background:#F3F8EF;border:1px solid #CFE4C2;color:#2F6B1E;border-radius:12px;padding:14px;text-align:center;font-weight:700;font-size:16px;}
    </style>
    <div class="pr-page"><div class="pr-in">
      <div class="pr-marchio"><img src="assets/ristoflow-logo.png" alt="Ristoflow.AI"></div>
      ${dentro}
      <div class="pr-foot">Ristoflow.AI — Nato in cucina. Non in laboratorio.</div>
    </div></div>`;

  if (!token) {
    container.innerHTML = guscio(`<div class="pr-card"><p style="margin:0;font-size:16px;">
      Questo link non è valido. Se hai prenotato, apri il collegamento che ti è arrivato via messaggio.</p></div>`);
    return;
  }

  let d = null;
  try {
    const { data } = await supabase.rpc("evento_prenotazione_info", { p_token: token });
    d = data || null;
  } catch (e) { console.error(e); }

  if (!d) {
    container.innerHTML = guscio(`<div class="pr-card"><p style="margin:0;font-size:16px;">
      Non trovo questa prenotazione. Può darsi che il link sia incompleto:
      riprova dal messaggio che hai ricevuto, oppure scrivici su WhatsApp.</p></div>`);
    return;
  }

  const ev = d.evento || {};
  // 2/12: conta le aperture della pagina (segnale per noi e per l'agente); una volta per caricamento
  if (!window.__prVista) { window.__prVista = true; supabase.rpc("evento_prenotazione_vista", { p_token: token }).then(() => {}, () => {}); }
  const dt = ev.data_ora ? new Date(ev.data_ora) : null;
  const giorno = dt ? dt.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
  const ora = dt ? dt.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "";
  const annullata = d.stato === "annullato" || d.stato === "rifiutato";
  const inAttesa = d.stato === "richiesta";
  const maps = "https://maps.google.com/?q=" + encodeURIComponent(ev.maps_query || ev.luogo || "");
  const tel = (ev.telefono || "").replace(/\D/g, "");

  const gcal = dt ? ("https://www.google.com/calendar/render?action=TEMPLATE"
    + "&text=" + encodeURIComponent(ev.titolo || "Serata Ristoflow")
    + "&dates=" + fmtCal(dt) + "/" + fmtCal(new Date(dt.getTime() + 4 * 3600000))
    + "&location=" + encodeURIComponent(ev.luogo || "")
    + "&details=" + encodeURIComponent("Prenotazione a nome di " + d.nome)) : "#";

  container.innerHTML = guscio(`
    ${annullata ? `<div class="pr-annullata">Questa richiesta non è più attiva. Se hai cambiato idea scrivimi: se c'è posto lo rimettiamo.</div>` : (inAttesa ? `
    <div class="pr-esito">
      <div class="segno attesa">🕐</div>
      <h1>Grazie, richiesta ricevuta</h1>
      <p>A nome di <b>${esc(d.nome)}</b>${d.locale ? " · " + esc(d.locale) : ""}</p>
      <div class="pr-attesa">Il tavolo è messo da parte. Vi confermo io entro poche ore
      con un messaggio su WhatsApp: da lì in poi il posto è vostro.</div>
    </div>` : `
    <div class="pr-esito">
      <div class="segno">✓</div>
      <h1>Tavolo confermato</h1>
      <p>A nome di <b>${esc(d.nome)}</b>${d.locale ? " · " + esc(d.locale) : ""}</p>
    </div>`)}

    <div class="pr-card">
      <h2>La serata</h2>
      <div class="pr-riga"><i>📅</i><div><b>${cap(giorno)}</b><br>dalle ${ora}</div></div>
      <div class="pr-riga"><i>📍</i><div>${esc(ev.luogo || "")}${ev.indirizzo ? "<br>" + esc(ev.indirizzo) : ""}</div></div>
      <div class="pr-riga"><i>👥</i><div><b>${d.persone}</b> ${d.persone === 1 ? "coperto" : "coperti"}</div></div>
      ${d.locale ? `<div class="pr-riga"><i>🏠</i><div>${esc(d.locale)}${d.partita_iva ? " · P.IVA " + esc(d.partita_iva) : ""}</div></div>` : ""}
      ${d.note ? `<div class="pr-riga"><i>📝</i><div>${esc(d.note)}</div></div>` : ""}
      <a class="pr-btn pr-primario" href="${maps}" target="_blank" rel="noopener">🗺️ Apri in Google Maps</a>
      <a class="pr-btn pr-secondario" href="${gcal}" target="_blank" rel="noopener">📆 Aggiungi al calendario</a>
    </div>

    ${annullata ? "" : cosaVedrai(d)}

    ${annullata ? "" : `
    <div class="pr-card pr-form">
      <h2>${inAttesa ? "Correggere la richiesta" : "Cambiare qualcosa"}</h2>
      <label for="pr-persone">Coperti</label>
      <select id="pr-persone">
        ${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${n === d.persone ? " selected" : ""}>${n} ${n === 1 ? "coperto" : "coperti"}</option>`).join("")}
      </select>
      <label for="pr-note">Intolleranze o richieste</label>
      <textarea id="pr-note" rows="2">${esc(d.note || "")}</textarea>
      <button class="pr-btn pr-primario" id="pr-salva">Salva le modifiche</button>
      <div class="pr-avviso" id="pr-avviso"></div>
      <button class="pr-btn pr-rosso" id="pr-annulla">${inAttesa ? "Ritiro la richiesta" : "Non posso venire"}</button>
      <p class="pr-mini">Se disdici liberi il posto per qualcun altro: è la cosa più utile che puoi fare.</p>
    </div>`}

    <div class="pr-card">
      <h2>Serve qualcosa</h2>
      <p style="margin:0 0 4px;font-size:16px;line-height:1.55;">Scrivimi direttamente, rispondo io.</p>
      <a class="pr-btn pr-secondario" href="https://wa.me/${tel}" target="_blank" rel="noopener">💬 Scrivi su WhatsApp</a>
    </div>
  `);

  const avviso = document.getElementById("pr-avviso");
  const mostra = (t, ok) => { avviso.textContent = t; avviso.className = "pr-avviso " + (ok ? "ok" : "ko"); };

  const btnSalva = document.getElementById("pr-salva");
  if (btnSalva) btnSalva.addEventListener("click", async () => {
    btnSalva.disabled = true; btnSalva.textContent = "Salvo…";
    const { data, error } = await supabase.rpc("evento_prenotazione_modifica", {
      p_token: token,
      p_persone: parseInt(document.getElementById("pr-persone").value, 10),
      p_note: document.getElementById("pr-note").value.trim() || null,
    });
    btnSalva.disabled = false; btnSalva.textContent = "Salva le modifiche";
    if (error || !data || !data.ok) return mostra((data && data.errore) || "Non è andata, riprova.", false);
    mostra("Modifica salvata.", true);
  });

  const btnAnnulla = document.getElementById("pr-annulla");
  if (btnAnnulla) btnAnnulla.addEventListener("click", async () => {
    if (!confirm("Vuoi disdire la prenotazione?")) return;
    const { data, error } = await supabase.rpc("evento_prenotazione_annulla", { p_token: token });
    if (error || !data || !data.ok) return mostra("Non è andata, riprova o scrivici.", false);
    render(container);
  });

  const btnCiSaro = document.getElementById("pr-cisaro");
  if (btnCiSaro) btnCiSaro.addEventListener("click", async () => {
    btnCiSaro.disabled = true;
    const { data, error } = await supabase.rpc("evento_prenotazione_ci_saro", { p_token: token });
    if (error || !data || !data.ok) { btnCiSaro.disabled = false; return; }
    render(container);
  });
  const btnNo = document.getElementById("pr-noninteressa");
  if (btnNo) btnNo.addEventListener("click", async () => {
    if (!confirm("Liberi il posto per un altro ristoratore?")) return;
    const { data, error } = await supabase.rpc("evento_prenotazione_non_interessa", { p_token: token });
    if (error || !data || !data.ok) return;
    render(container);
  });

  // 04/12: "Accendi il tuo locale" — l'ospite crea la sua azienda in prova dalla scheda, senza password (serata-accendi).
  // IN PROVA: compare solo con &accendi=1 nel link, finche' il percorso della serata non e' pronto.
  if (qs.get("accendi") === "1") {
    const dentro = container.querySelector(".pr-in");
    const card = document.createElement("div");
    card.className = "pr-card";
    card.innerHTML = `<h2>Il tuo locale in Ristoflow</h2>
      <p style="margin:0 0 4px;font-size:16px;line-height:1.55;">Accendi il tuo locale adesso: menu, tavoli e sito. Bastano pochi minuti dal telefono.</p>
      <div id="pr-acc-campi"></div>
      <button class="pr-btn pr-primario" id="pr-accendi">Accendi il mio locale</button>
      <div class="pr-avviso" id="pr-acc-avviso"></div>`;
    if (dentro) dentro.insertBefore(card, dentro.children[1] || null);
    const avv = card.querySelector("#pr-acc-avviso");
    const btnAcc = card.querySelector("#pr-accendi");
    btnAcc.addEventListener("click", async () => {
      btnAcc.disabled = true; btnAcc.textContent = "Accendo…"; avv.className = "pr-avviso";
      const corpo = { token: token };
      const em = card.querySelector("#pr-acc-email"); if (em) corpo.email = em.value.trim();
      const lo = card.querySelector("#pr-acc-locale"); if (lo) corpo.locale = lo.value.trim();
      let d = null;
      try {
        const res = await fetch("https://cuhcscpvhypoaplcmtjk.supabase.co/functions/v1/serata-accendi", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
        d = await res.json();
      } catch (e) { d = { ok: false, errore: "Connessione non riuscita, riprova." }; }
      if (!d || !d.ok) {
        btnAcc.disabled = false; btnAcc.textContent = "Accendi il mio locale";
        const campi = card.querySelector("#pr-acc-campi");
        if (d && d.codice === "serve_email" && !em) campi.innerHTML += '<div class="pr-form"><label for="pr-acc-email">La tua email</label><input id="pr-acc-email" type="email" inputmode="email" autocomplete="email" style="width:100%;padding:12px;border:1.5px solid #D9D5CD;border-radius:10px;font-size:16px;box-sizing:border-box;"></div>';
        if (d && d.codice === "serve_locale" && !lo) campi.innerHTML += '<div class="pr-form"><label for="pr-acc-locale">Il nome del tuo locale</label><input id="pr-acc-locale" style="width:100%;padding:12px;border:1.5px solid #D9D5CD;border-radius:10px;font-size:16px;box-sizing:border-box;"></div>';
        avv.textContent = (d && d.errore) || "Non è andata, riprova."; avv.className = "pr-avviso ko";
        return;
      }
      try {
        localStorage.setItem("active_azienda_id", d.azienda_id);
        if (d.sede_id) localStorage.setItem("active_sede_id", d.sede_id);
      } catch (e) { /* si entra comunque */ }
      const { error: eSess } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token });
      if (eSess) { btnAcc.disabled = false; btnAcc.textContent = "Accendi il mio locale"; avv.textContent = eSess.message; avv.className = "pr-avviso ko"; return; }
      window.location.hash = "#/attiva-locale?serata=1";
      setTimeout(() => location.reload(), 300);
    });
  }
}

// 2/12: "Cosa vedrai il 18" — assaggio della serata senza spoiler (i numeri restano per la sala),
// poi la scelta: confermare la presenza o liberare il posto se il prodotto non interessa.
const IMG18 = "https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/assets/ristoflow/serata/";
function cosaVedrai(d) {
  const scelta = d.presenza_ok
    ? `<div class="pr-ok">✓ Ci sei. Ti aspettiamo il 18 a Campo Antico.</div>`
    : `<button class="pr-btn pr-verde" id="pr-cisaro">✓ Ci sarò</button>
       <button class="pr-btn pr-rosso" id="pr-noninteressa">Non fa per me, libero il posto</button>
       <p class="pr-mini">I posti sono contati: se Ristoflow non fa per il tuo locale, liberarlo è la cosa più utile che puoi fare. Grazie comunque per il tempo.</p>`;
  return `
    <div class="pr-cv-tit">Cosa vedrai il 18</div>
    <div class="pr-sl">
      <div class="chi"><img src="${IMG18}antonio.jpg" alt="Antonio Carullo">
        <div><div class="ey">Chi ti aspetta</div><h3>Sono Antonio Carullo, ristoratore come te.</h3></div></div>
      <div class="t" style="padding-top:0"><p>Ogni giorno faccio dieci mestieri: cuoco, contabile, capo del personale, centralinista, pubblicitario. Ristoflow è nato dai problemi delle mie cucine, per togliermi di dosso gli altri nove.</p></div>
      <div class="luoghi"><span>Trattoria dell'Aquila</span><span>Centro cottura</span><span>Catering</span><span>Ricevimenti a Campo Antico</span></div>
      <img src="${IMG18}sala.jpg" alt="La sala di Campo Antico" loading="lazy">
    </div>
    <div class="pr-sl">
      <div class="t"><div class="ey">I conti</div><h3>Il piatto che vendi di più ti fa guadagnare?</h3><p>Noi pensavamo di sì. Il 18 ti racconto cosa abbiamo scoperto su questo piatto, e cosa abbiamo cambiato.</p></div>
      <img src="${IMG18}capp.jpg" alt="I nostri cappellacci verdi" loading="lazy">
    </div>
    <div class="pr-sl">
      <div class="t"><div class="ey">I conti</div><h3>A fine mese sai se hai guadagnato?</h3><p>Noi lo vediamo ogni giorno, su una schermata sola. Il 18 te la apro dal vivo, con i nostri numeri.</p></div>
      <div class="scr"><img src="${IMG18}bussola.jpg" alt="La Bussola" loading="lazy"></div>
    </div>
    <div class="pr-sl">
      <div class="t"><div class="ey">Il personale</div><h3>Quanto ti costa davvero il personale?</h3><p>Ore, turni e presenze senza quaderni né fogli. Il 18 ti faccio vedere come lo seguiamo noi, giorno per giorno.</p></div>
      <div class="due"><img src="${IMG18}timbra.jpg" alt="Timbratura" loading="lazy"><img src="${IMG18}costo.jpg" alt="Costo del personale" loading="lazy"></div>
    </div>
    <div class="pr-sl">
      <div class="t"><div class="ey">I clienti</div><h3>Le serate vuote si possono riempire?</h3><p>Quest'anno il Capodanno l'abbiamo riempito in anticipo. Il 18 ti mostro come, con quanto e da dove sono arrivati i clienti.</p></div>
      <img src="${IMG18}evento.jpg" alt="Un ricevimento a Campo Antico" loading="lazy">
    </div>
    <div class="pr-sl">
      <div class="t"><div class="ey">E poi c'è Tony</div><h3>Un collaboratore in più, sempre disponibile.</h3><p>Gli fai una domanda sul tuo locale e ti risponde con i tuoi numeri. Il 18 gliene facciamo qualcuna insieme.</p></div>
    </div>
    <div class="pr-sl chiaro">
      <div class="t"><div class="ey">Come si parte</div><h3>Il tuo locale lo inseriamo noi.</h3><p>Ricette, fornitori, personale. Poi una formazione online per te e il tuo staff. Si usa dal telefono, anche da chi con la tecnologia non va d'accordo.</p></div>
    </div>
    <div class="pr-card">
      <h2>Ci vediamo il 18?</h2>
      ${scelta}
    </div>`;
}

function fmtCal(d) {
  return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
