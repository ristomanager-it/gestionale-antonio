// Rotolo etichette: quale rotolo e' montato nella Brother (62, 50, 38 mm…) e quanto e' lunga l'etichetta.
// La scelta resta salvata sulla stampante (vale per tutti i dispositivi) e su questo dispositivo.
// Tutte le stampe (lotti, etichetta veloce, coprodotti, fasi di riposo) usano questa misura.
import { scegliFormatoEtichetta, formatoEtichettaAttuale, FORMATI_ETICHETTA } from "../modules/produzione/etichette-lotto.js?v=20261202r";

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function render(app) {
  app.innerHTML = '<div style="max-width:640px;margin:0 auto;padding:16px;"><p>Caricamento…</p></div>';
  await disegna(app);
}

async function disegna(app) {
  const { stampante, formato, salvatoSu } = await formatoEtichettaAttuale();
  const f = FORMATI_ETICHETTA[formato.id] || {};
  const dove = salvatoSu === "stampante" ? "Salvato sulla stampante: vale per tutti i telefoni e tablet."
    : salvatoSu === "dispositivo" ? "Salvato solo su questo dispositivo."
    : "Non ancora scelto: si usa il 62 mm.";
  app.innerHTML = `
    <div style="max-width:640px;margin:0 auto;padding:16px;">
      <h1 style="margin:0 0 4px;font-size:22px;">🏷 Rotolo etichette</h1>
      <div style="color:#64748b;font-size:13px;margin-bottom:16px;">Il rotolo montato nell'etichettatrice Brother. Tutte le etichette escono con questa misura.</div>
      <div class="view" style="border-radius:14px;padding:16px;">
        <div style="font-size:13px;color:#64748b;">Rotolo montato</div>
        <div style="font-size:20px;font-weight:700;margin:4px 0;">${esc(f.nome || formato.id)}</div>
        <div style="font-size:15px;">Etichetta <b>${formato.larghezzaMm} x ${formato.lunghezzaMm} mm</b>${formato.rosso ? " · allergeni e scadenza in rosso" : " · solo nero"}</div>
        <div class="form-help" style="margin-top:8px;">${esc(dove)}${stampante ? "" : " Nessuna etichettatrice collegata a Ristoflow."}</div>
        <div class="form-actions" style="margin-top:14px;">
          <button type="button" id="rt-cambia" class="app-button">⚙️ Cambia rotolo o lunghezza</button>
        </div>
      </div>
    </div>`;
  app.querySelector("#rt-cambia").onclick = async () => {
    const m = await scegliFormatoEtichetta({ chiedi: true, salva: true });
    if (m) await disegna(app);
  };
}
