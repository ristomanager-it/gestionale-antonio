/* Ponti dei clienti — vista piattaforma (solo superadmin).
   Per ogni cliente: i computer/Raspberry che stampano comande e scontrini, se sono collegati,
   le stampe ferme, gli errori recenti. Dati da ponti_panoramica() (security definer, superadmin).
   Si aggiorna da sola ogni 20 secondi finche' la pagina e' aperta. */

const sb = () => window.supabaseClient || window.supabase;

function esc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function quando(t) {
  if (!t) return "—";
  return new Date(t).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
function silenzio(sec) {
  if (sec == null) return "mai";
  if (sec < 90) return "adesso";
  if (sec < 3600) return Math.round(sec / 60) + " min fa";
  if (sec < 86400) return Math.round(sec / 3600) + " ore fa";
  return Math.round(sec / 86400) + " giorni fa";
}

export async function render(container) {
  container.innerHTML = `
    <div style="max-width:1100px;margin:0 auto;padding:16px;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
        <button onclick="window.location.hash='#/homePiattaforma'" style="background:#f1f5f9;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;">←</button>
        <div style="font-size:22px;font-weight:800;color:#0f172a;">🔌 Ponti dei clienti</div>
      </div>
      <div style="font-size:13px;color:#64748b;margin-bottom:16px;">I computer dei locali che stampano comande e scontrini. Si aggiorna da sola.</div>
      <div id="pc-corpo" style="color:#94a3b8;">Caricamento…</div>
    </div>`;
  const corpo = container.querySelector("#pc-corpo");

  async function carica() {
    if (!document.body.contains(corpo)) { clearInterval(timer); return; }
    const { data, error } = await sb().rpc("ponti_panoramica");
    if (error) { corpo.innerHTML = '<div style="color:#dc2626;">' + esc(error.message) + "</div>"; return; }
    disegna(data || {});
  }

  function disegna(d) {
    const ponti = d.ponti || [];
    const aziende = d.aziende || [];
    const errori = d.ultimi_errori || [];
    const mai = d.codici_mai_usati || [];
    const vivi = ponti.filter((p) => p.secondi_silenzio != null && p.secondi_silenzio < 300 && !p.revocato).length;
    const fermi = ponti.filter((p) => !p.revocato && (p.secondi_silenzio == null || p.secondi_silenzio >= 300)).length;
    const bloccate = aziende.reduce((s, a) => s + (a.stampe_ferme || 0) + (a.fiscali_fermi || 0), 0);
    const err24 = aziende.reduce((s, a) => s + (a.errori_24h || 0), 0);

    const kpi = (n, t, col) => `<div style="background:white;border:1px solid #e5e7eb;border-radius:12px;padding:12px;text-align:center;">
      <div style="font-size:24px;font-weight:800;color:${col};">${n}</div><div style="font-size:12px;color:#64748b;">${t}</div></div>`;

    const rigaPonte = (p) => {
      const ok = p.secondi_silenzio != null && p.secondi_silenzio < 300;
      const stato = p.revocato ? '<span style="color:#94a3b8;">revocato</span>'
        : ok ? '<span style="color:#16a34a;font-weight:700;">🟢 collegato</span>'
        : '<span style="color:#dc2626;font-weight:700;">🔴 fermo</span>';
      const tipo = p.con_codice ? '<span style="background:#dcfce7;color:#166534;border-radius:6px;padding:1px 6px;font-size:11px;">codice</span>'
        : '<span style="background:#fef3c7;color:#92400e;border-radius:6px;padding:1px 6px;font-size:11px;">vecchia chiave</span>';
      return `<tr style="border-top:1px solid #f1f5f9;">
        <td style="padding:8px;"><div style="font-weight:600;">${esc(p.azienda || "—")}</div><div style="font-size:12px;color:#64748b;">${esc(p.sede || "tutte le sedi")}</div></td>
        <td style="padding:8px;"><div>${esc(p.nome)} ${tipo}</div><div style="font-size:11px;color:#94a3b8;">${esc(p.versione || "")} · ${esc(p.ip_locale || "")}</div></td>
        <td style="padding:8px;">${stato}<div style="font-size:12px;color:#64748b;">${silenzio(p.secondi_silenzio)}</div></td>
        <td style="padding:8px;font-size:12px;color:#dc2626;max-width:260px;">${esc(p.ultimo_errore || "")}</td>
        <td style="padding:8px;text-align:right;">${p.revocato ? "" : `<button data-riavvia="${esc(p.id)}" style="background:#e0f2fe;color:#0369a1;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px;">↻ Riavvia</button>`}</td>
      </tr>`;
    };

    const rigaAzienda = (a) => {
      const allarme = (a.stampe_ferme || 0) + (a.fiscali_fermi || 0);
      return `<tr style="border-top:1px solid #f1f5f9;">
        <td style="padding:8px;font-weight:600;">${esc(a.azienda)}</td>
        <td style="padding:8px;text-align:center;">${a.rt}</td>
        <td style="padding:8px;text-align:center;">${a.stampanti}</td>
        <td style="padding:8px;text-align:center;color:#16a34a;">${a.stampe_ok_24h}</td>
        <td style="padding:8px;text-align:center;color:${a.errori_24h ? "#dc2626" : "#94a3b8"};">${a.errori_24h}</td>
        <td style="padding:8px;text-align:center;color:${allarme ? "#dc2626" : "#94a3b8"};font-weight:${allarme ? 700 : 400};">${allarme ? "⚠️ " + allarme : "0"}</td>
      </tr>`;
    };

    corpo.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:18px;">
        ${kpi(vivi, "ponti collegati", "#16a34a")}${kpi(fermi, "ponti fermi", fermi ? "#dc2626" : "#94a3b8")}
        ${kpi(bloccate, "stampe ferme ora", bloccate ? "#dc2626" : "#94a3b8")}${kpi(err24, "errori ultime 24 ore", err24 ? "#d97706" : "#94a3b8")}
      </div>

      <div style="font-weight:700;margin:6px 0;">Ponti</div>
      <div style="background:white;border:1px solid #e5e7eb;border-radius:12px;overflow:auto;margin-bottom:18px;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr style="background:#f8fafc;text-align:left;color:#64748b;font-size:12px;"><th style="padding:8px;">Cliente</th><th style="padding:8px;">Ponte</th><th style="padding:8px;">Stato</th><th style="padding:8px;">Ultimo errore</th><th></th></tr>
          ${ponti.map(rigaPonte).join("") || '<tr><td colspan="5" style="padding:12px;color:#94a3b8;">Nessun ponte</td></tr>'}
        </table>
      </div>

      ${mai.length ? `<div style="font-weight:700;margin:6px 0;">Codici creati ma mai installati</div>
      <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:10px;margin-bottom:18px;font-size:13px;">
        ${mai.map((m) => `<div style="padding:4px 0;">${esc(m.azienda)} · ${esc(m.sede || "tutte le sedi")} · <b>${esc(m.nome)}</b> · creato ${quando(m.created_at)}</div>`).join("")}
      </div>` : ""}

      <div style="font-weight:700;margin:6px 0;">Clienti con cassa</div>
      <div style="background:white;border:1px solid #e5e7eb;border-radius:12px;overflow:auto;margin-bottom:18px;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr style="background:#f8fafc;color:#64748b;font-size:12px;"><th style="padding:8px;text-align:left;">Cliente</th><th>RT</th><th>Stampanti</th><th>Stampe ok 24h</th><th>Errori 24h</th><th>Ferme ora</th></tr>
          ${aziende.map(rigaAzienda).join("") || '<tr><td colspan="6" style="padding:12px;color:#94a3b8;">Nessuno</td></tr>'}
        </table>
      </div>

      <div style="font-weight:700;margin:6px 0;">Ultimi errori (3 giorni)</div>
      <div style="background:white;border:1px solid #e5e7eb;border-radius:12px;padding:6px 10px;font-size:12px;">
        ${errori.map((e) => `<div style="padding:6px 0;border-top:1px solid #f1f5f9;"><b>${esc(e.azienda)}</b> · ${esc(e.coda)} ${esc(e.tipo || "")} · ${esc(e.ip || "")} · ${quando(e.quando)}<div style="color:#dc2626;">${esc(e.errore_msg)}</div></div>`).join("") || '<div style="padding:8px;color:#94a3b8;">Nessun errore 👍</div>'}
      </div>`;

    corpo.querySelectorAll("[data-riavvia]").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Riavviare il ponte " + b.dataset.riavvia + "? Si aggiorna all'ultima versione e riparte in pochi secondi.")) return;
        b.disabled = true;
        const { error } = await sb().rpc("ponte_riavvia", { p_id: b.dataset.riavvia });
        b.textContent = error ? "❌ " + error.message : "✓ richiesto";
      };
    });
  }

  const timer = setInterval(carica, 20000);
  carica();
}
