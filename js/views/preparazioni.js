// FILE: js/pages/preparazioni.js
import { createPageLayout, createCard } from "../utils/pageLayout.js";
import { apriGuidaPreparazioni } from "./guida-preparazioni.js";
import { getStampanteEtichette, stampaEtichetteEpos } from "../modules/produzione/epos-etichette.js";
import { inviaEtichetteLotto, scegliFormatoEtichetta, misureEtichetta, disegnaEtichetta, FORMATI_ETICHETTA, stampanteEtichette as stampanteEtichetteBrother } from "../modules/produzione/etichette-lotto.js?v=20261202r";

/*
  PRODUZIONE (flusso industriale)
  - Tabella principale: produzione_lotti (bigserial id, codice_lotto trigger)
  - Righe: schede_produzione_righe (1 riga per tipologia confezione + righe coprodotti)
  - Magazzino: magazzino_movimenti (scarico ingredienti + carichi output + carichi coprodotti)
  - HACCP: produzione_eventi_log (opzionale, best-effort)

  Confezionamento (modello A):
  - 1 riga = 1 tipologia di confezione (porzionatura) scelta da ricette_porzione
  - Campi: porzione, pezzi_per_confezione, numero_confezioni, note
  - kg_riga = peso_porzione_kg * pezzi_per_confezione * numero_confezioni
  - Stampa etichette: numero etichette = numero_confezioni (una per confezione)

  NOTE SCHEMA (necessario):
  - schede_produzione_righe.produzione_id UUID FK produzione_lotti(lotto_uuid)
  - per coprodotti in schede_produzione_righe: prodotto_id BIGINT NULL FK prodotti(id)
  - dipendenti: pin (fallback su codice)
  - ricette_conservazione: (opz) fasi_operativo TEXT
*/

let ricetteCache = [];
let ricettaSelezionata = null;

let porzioniCache = [];
let dipendentiCache = [];
let prodottiCache = [];
let scenariConservazione = [];
// Il manager definisce gli scenari di conservazione in crea-ricetta (tabella ricette_conservazione).
// In preparazioni l'operatore li trova nel select scenario (caricati da loadConservazioni).
// Solo manager/admin ("anagrafante") vedono un campo libero per casi non previsti.
function isManagerAnagrafante() {
  const r = String(window.state?.ruolo || "").toLowerCase();
  return r.includes("manager") || r.includes("admin") || r === "superadmin";
}

let operatoreRisolto = null;

let confezioniRows = []; // [{ id, porzione_id, pezzi_per_confezione, numero_confezioni, note }]
let confezioniMemoria = []; // etichette confezione gia' usate in azienda
let coprodottiRows = []; // [{ id, prodotto_id, quantita, unita_misura, data_scadenza, note }]

let savedLotto = null;
let savedLottoUUID = null;
let resumeLottoId = null;
let resumeLottoUUID = null;
let savedRighe = [];

let fasiCache = [];       // ricette_preparazione_fasi della ricetta selezionata
let logHaccp = [];        // registrazioni cuoco per fase
let dispositividMap = {}; // uuid → dispositivo
let passaggiConservazioneMap = {}; // scenarioId → [passaggi]
let costoOrarioDipendente = 12; // €/h default — sovrascrivibile da azienda

export async function render(container) {
  ricetteCache = [];
  ricettaSelezionata = null;

  porzioniCache = [];
  dipendentiCache = [];
  prodottiCache = [];
  scenariConservazione = [];

  operatoreRisolto = null;

  confezioniRows = [];
  coprodottiRows = [];

  savedLotto = null;
  savedLottoUUID = null;
  resumeLottoId = null;
  resumeLottoUUID = null;
  savedRighe = [];

  fasiCache = [];
  logHaccp = [];
  dispositividMap = {};
  passaggiConservazioneMap = {};

  container.innerHTML = createPageLayout({
    title: "Produzione",
    subtitle: "Peso reale, confezionamento a porzionature, coprodotti, firma e magazzino (HACCP-ready)",
    content: `
      <div class="form-actions" style="margin-bottom:16px; display:flex; gap:10px; flex-wrap:wrap;">
        <button type="button" id="btn-salva-produzione-top" class="app-button" ${savedLotto ? "disabled" : ""}>💾 Registra / apri in Produzioni</button>
        <button type="button" id="btn-scheda-tecnica" class="app-button secondary">📘 Scheda tecnica</button>
        <!-- in alto restano solo Registra/apri e Scheda tecnica; gli altri pulsanti restano nascosti (il programma li usa ancora) -->
        <span id="rf-toolbar-nascosti" style="display:none;">
          <button type="button" id="btn-back" class="app-button secondary">← Centro Produzione</button>
          <button type="button" class="app-button secondary" onclick="import('./js/components/etichetta-veloce.js?v='+(window.APP_V||1)).then(m=>m.apriEtichettaVeloce())">🏷 Etichetta veloce</button>
          <button type="button" id="btn-guida-preparazioni" class="app-button secondary">❓ Come si usa</button>
          <button type="button" id="btn-stampa-produzione" class="app-button secondary">🖨 Stampa scheda produzione</button>
          <button type="button" id="btn-stampa-etichetta" class="app-button secondary">🏷 Etichetta (anteprima)</button>
        </span>
      </div>

      <div id="card-cartellini"></div>

      ${createCard({
        title: "Ricetta",
        body: `
          <div class="form-group" style="position:relative;">
            <label>Ricetta</label>
            <input id="prod-ricetta-search" class="input" placeholder="Cerca ricetta..." autocomplete="off" ${savedLotto ? "disabled" : ""} />
            <input id="prod-ricetta-id" type="hidden" />
            <div id="prod-ricetta-suggest" class="suggest-list"></div>
            <div id="prod-ricetta-info" class="form-help" style="margin-top:10px;">Nessuna ricetta selezionata</div>
          </div>

          <div class="form-actions">
            <button type="button" id="btn-vedi-ricetta" class="app-button secondary" disabled>👁 Vedi ricetta</button>
          </div>

          <div id="scala-box" style="display:none;margin-top:14px;padding:12px;border:1px solid #e2e8f0;border-radius:10px;background:#fbfcfd;">
            <div id="stampo-prod" style="display:none;margin-bottom:12px;padding:10px;border:1.5px solid #e9d5ff;background:#fdf4ff;border-radius:10px;">
              <div style="font-size:13px;font-weight:700;color:#6b21a8;margin-bottom:6px;">🍰 Stampo di oggi</div>
              <div id="sp-chips" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;"></div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:6px;">
                <div><label style="font-size:11px;color:#64748b;">Forma</label>
                  <select id="sp-forma" class="input"><option value="tonda">⭕ Tonda</option><option value="quadrata">⬛ Quadrata</option><option value="rettangolare">▭ Rettangolare</option><option value="anello">◎ Ad anello</option></select></div>
                <div id="sp-d-w"><label style="font-size:11px;color:#64748b;">Diametro cm</label><input id="sp-diametro" class="input" type="number" step="0.5" min="0" inputmode="decimal"></div>
                <div id="sp-l1-w" style="display:none;"><label style="font-size:11px;color:#64748b;">Lato cm</label><input id="sp-lato1" class="input" type="number" step="0.5" min="0" inputmode="decimal"></div>
                <div id="sp-l2-w" style="display:none;"><label style="font-size:11px;color:#64748b;">2° lato cm</label><input id="sp-lato2" class="input" type="number" step="0.5" min="0" inputmode="decimal"></div>
                <div><label style="font-size:11px;color:#64748b;">Altezza cm</label><input id="sp-altezza" class="input" type="number" step="0.5" min="0" inputmode="decimal"></div>
                <div><label style="font-size:11px;color:#64748b;">Quanti pezzi</label><input id="sp-pezzi" class="input" type="number" step="1" min="1" inputmode="numeric" value="1"></div>
              </div>
              <div id="sp-rif" style="font-size:12px;color:#64748b;margin-top:6px;"></div>
              <button type="button" id="btn-sp-calcola" class="app-button" style="width:100%;margin-top:8px;background:#7e22ce;">Calcola le dosi per questo stampo</button>
            </div>
            <div style="font-size:13px;font-weight:700;color:#0f2b3d;margin-bottom:8px;">📐 Quanto ne devo fare</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <select id="scala-modo" class="input" style="flex:1;min-width:130px;">
                <option value="porzioni">Porzioni da fare</option>
                <option value="vincolo">Ho questa quantita di…</option>
                <option value="pezzi">Pezzi (pezzature)</option>
              </select>
              <input id="scala-valore" class="input" type="number" step="0.01" placeholder="quanto" style="width:92px;" />
              <input id="scala-um" class="input" placeholder="kg" style="width:66px;display:none;" value="kg" />
            </div>
            <input id="scala-ingr" class="input" placeholder="quale ingrediente (es. pelati)" style="margin-top:6px;display:none;" />
            <select id="scala-ingr-sel" class="input" style="margin-top:6px;display:none;"></select>
            <div id="scala-pezzature" style="display:none;margin-top:8px;"></div>
            <button type="button" id="btn-scala" class="app-button" style="width:100%;margin-top:9px;">Calcola le dosi</button>
            <div id="scala-esito" style="margin-top:10px;"></div>
          </div>
        `
      })}

      ${createCard({
        title: "Punto di partenza",
        body: `
          <div id="stadi-box" style="display:none;">
            <div class="form-grid">
              <div class="form-group">
                <label>Entro da</label>
                <select id="stadio-da" class="input"></select>
                <div class="form-help">Da dove attacchi la lavorazione.</div>
              </div>
              <div class="form-group">
                <label>Chiudo a</label>
                <select id="stadio-a" class="input"></select>
                <div class="form-help">Dove ti fermi. Chiudendo prima esce un semilavorato con lotto suo.</div>
              </div>
              <div class="form-group">
                <label>Quanto ne ho</label>
                <input id="stadio-qta" class="input" type="number" min="0" step="0.001" placeholder="Es: 21" />
                <div id="stadio-qta-help" class="form-help">Quantità di partenza che hai davvero in mano.</div>
              </div>
              <div class="form-group">
                <label>Fattore</label>
                <input id="stadio-fattore" class="input" readonly />
                <div class="form-help">Scala gli ingredienti. Il confezionamento si decide sotto, sul lotto.</div>
              </div>
            </div>
            <div class="form-actions">
              <button type="button" id="btn-calcola-stadi" class="app-button secondary">Calcola ingredienti</button>
            </div>
            <div id="stadi-risultato" style="margin-top:12px;"></div>
          </div>
          <div id="stadi-vuoto" class="form-help">Questa ricetta si lavora tutta di seguito: nessun punto di sosta.</div>
        `
      })}

      ${createCard({
        title: "Dati Lotto",
        body: `
          <div class="form-grid">

            <div class="form-group">
              <label>Data produzione</label>
              <input id="prod-data" type="date" class="input" />
            </div>

            <div class="form-group">
              <label>Lotto</label>
              <input id="prod-lotto" class="input" readonly placeholder="Generato al salvataggio" />
              <div class="form-help">Lotto unico per azienda. Dopo salvataggio non modificabile.</div>
            </div>

            <div class="form-group">
              <label>PIN operatore</label>
              <input id="prod-operatore-pin" type="password" inputmode="numeric" class="input" placeholder="Inserisci PIN..." ${savedLotto ? "disabled" : ""} />
              <div id="prod-operatore-info" class="form-help">Nessun operatore identificato</div>
            </div>

            <div class="form-group">
              <label>Note lotto / destinatario</label>
              <input id="prod-note-lotto" class="input" placeholder="Es: Battesimo Lucia" ${savedLotto ? "disabled" : ""} />
              <div class="form-help">Questa nota apparirà anche in stampa.</div>
            </div>

          </div>
        `
      })}

      ${createCard({
        title: "Processo HACCP — Registrazione fasi",
        body: `
          <div id="haccp-empty-msg" style="color:#94a3b8;font-size:13px;font-style:italic;">
            Seleziona una ricetta per registrare le fasi di processo.
          </div>
          <div id="haccp-fasi-wrap" style="display:none;">
            <div style="font-size:13px;color:#64748b;margin-bottom:12px;">
              Registra i parametri di ogni fase prima di confermare la produzione. Il registro viene salvato insieme al lotto.
            </div>
            <div id="haccp-firma-continue-wrap" style="display:none;margin-bottom:12px;"></div>
            <div id="haccp-fasi-list"></div>

            <div style="margin-top:12px;padding-top:12px;border-top:1px dashed #e2e8f0;">
              <div style="font-size:12px;color:#64748b;margin-bottom:8px;">
                Aggiungi una fase al processo (es. a cottura ultimata → abbattimento; dopo il confezionamento → riabbattimento):
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
                <div class="form-group" style="margin:0;min-width:170px;">
                  <label style="font-size:12px;">Tipo fase</label>
                  <select id="haccp-nuova-tipo" class="input">
                    <option value="abbattimento">❄️ Abbattimento</option>
                    <option value="conservazione">🧊 Conservazione / stoccaggio</option>
                    <option value="raffreddamento">❄️ Raffreddamento</option>
                    <option value="cottura">🔥 Cottura</option>
                    <option value="preparazione">🔪 Preparazione</option>
                    <option value="porzionatura">🔪 Porzionatura</option>
                    <option value="confezionamento">📦 Confezionamento</option>
                  </select>
                </div>
                <div class="form-group" style="margin:0;flex:1;min-width:200px;">
                  <label style="font-size:12px;">Cosa fare (descrizione)</label>
                  <input id="haccp-nuova-desc" class="input" type="text" placeholder="Es: Abbattere a +3°C entro 90 min" />
                </div>
                <button type="button" id="btn-add-fase-haccp" class="app-button secondary" ${savedLotto ? "disabled" : ""}>➕ Aggiungi fase</button>
              </div>
            </div>
          </div>
        `
      })}

      ${createCard({
        title: "Totale prodotto (peso reale + controllo)",
        body: `
          <div class="form-grid">
            <div class="form-group">
              <label>Resa teorica (media dei lotti)</label>
              <input id="resa-teorica" class="input" type="number" min="0" step="0.001" placeholder="—" readonly />
              <div class="form-help">Non si scrive: parte dalla resa della ricetta e si affina con la media dei lotti già fatti. Serve per il moltiplicatore e lo scarico ingredienti.</div>
            </div>

            <div id="peso-casa"><div id="peso-blocco" class="form-group">
              <label>⚖️ Resa: peso totale reale prodotto (kg)</label>
              <input id="prod-peso-reale" class="input" type="text" inputmode="decimal" placeholder="Es: 12,500 — più pesate: 3,944 + 3,894 + 1,9" ${savedLotto ? "disabled" : ""} />
              <div class="form-help">Pesa il prodotto finito, prima di confezionarlo.</div>
            </div></div>

            <div class="form-group">
              <label>Totale confezionato (kg)</label>
              <input id="peso-allocato" class="input" readonly />
              <div class="form-help">Somma delle righe confezionamento.</div>
            </div>

            <div class="form-group">
              <label>Differenza (reale - confezionato) (kg)</label>
              <input id="peso-differenza" class="input" readonly />
              <div class="form-help">Solo informativo (ritagli/calo/extra).</div>
            </div>

            <div class="form-group">
              <label>Scarto (teorica - reale) (kg)</label>
              <input id="resa-scarto" class="input" readonly />
            </div>

            <div class="form-group">
              <label>Moltiplicatore produzione</label>
              <input id="moltiplicatore" class="input" readonly />
              <div class="form-help">Moltiplica gli ingredienti per lo scarico magazzino.</div>
              <div id="molt-avviso" style="display:none;margin-top:6px;background:#fef3c7;border:1px solid #fcd34d;color:#92400e;border-radius:8px;padding:7px 10px;font-size:12px;font-weight:600;">⚠️ Per questa ricetta non c'è ancora una resa: il moltiplicatore resta 1× finché non si registrano lotti con le dosi.</div>
            </div>
          </div>
        `
      })}

      ${createCard({
        title: "Conservazione",
        body: `
          <div class="form-grid">

            <div class="form-group">
              <label>Scenario conservazione</label>
              <select id="prod-conservazione" class="input" ${savedLotto ? "disabled" : ""}>
                <option value="">Seleziona...</option>
              </select>
              <div id="prod-conservazione-help" class="form-help">Seleziona uno scenario, oppure scrivi la conservazione qui sotto.</div>
              ${isManagerAnagrafante() ? `
              <input id="prod-conservazione-libera" class="input" style="margin-top:6px;" placeholder="Solo manager: conservazione non prevista in ricetta" ${savedLotto ? "disabled" : ""} value="" />
              <div class="form-help">Campo libero riservato al manager. Gli scenari si definiscono nella ricetta (Crea ricetta → Conservazione).</div>
              ` : `<div class="form-help">Se la tendina è vuota, chiedi al manager di aggiungere gli scenari di conservazione nella ricetta.</div>`}
            </div>

            <div class="form-group">
              <label>Scadenza (automatica)</label>
              <input id="prod-scadenza" type="date" class="input" ${savedLotto ? "readonly" : ""} />
              <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;" id="prod-giorni-rapidi">
                ${[3,7,15,30,60,90].map(g => `<button type="button" data-gg="${g}" class="app-button gray small" style="padding:4px 10px;font-size:12px;">${g} gg</button>`).join("")}
              </div>
              <div class="form-help">Scegli lo scenario, un tempo rapido di stoccaggio, o scrivi la scadenza a mano.</div>
            </div>

            <div class="form-group">
              <label>Temperatura conservazione</label>
              <input id="prod-temp" class="input" readonly placeholder="—" />
            </div>

          </div>

          <!-- Suggerimento scenario in base al momento -->
          <div id="cons-suggerimento" style="display:none;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 14px;margin:10px 0;font-size:13px;color:#1e40af;"></div>

          <!-- Passaggi tecnici dello scenario selezionato -->
          <div id="cons-passaggi-wrap" style="display:none;margin-top:14px;">
            <div style="font-weight:600;font-size:14px;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
              📋 Procedura di conservazione
              <span style="font-size:11px;font-weight:400;color:#6b7280;">— spunta ogni step durante il lavoro</span>
            </div>
            <div id="cons-passaggi-list"></div>
          </div>

          <!-- Campo fasi legacy (nascosto, usato internamente) -->
          <input type="hidden" id="prod-fasi" />
        `
      })}

      <div id="card-riposi"></div><!-- i cartellini sono in alto, sotto i pulsanti -->

      <div id="card-confezionamento">${createCard({
        title: "Confezionamento reale (porzionature)",
        body: `
          <div id="confezioni-casa"><div id="confezioni-blocco">
            <div id="rimanenza-conf" style="position:sticky;top:0;z-index:5;margin-bottom:10px;border-radius:10px;padding:10px 12px;font-size:14px;font-weight:700;background:#f1f5f9;color:#334155;">Inserisci la resa per vedere quanto resta da confezionare</div>
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;margin-bottom:10px;">
              <div style="font-weight:800;font-size:13.5px;">⚖️ Pesi delle buste — un'etichetta per busta</div>
              <div style="font-size:12px;color:#475569;margin:2px 0 6px;">Per i pezzi di peso diverso (arista, roast-beef…): scrivi i pesi, ognuno avrà la sua etichetta col suo peso.</div>
              <div style="display:flex;gap:6px;">
                <input id="pesate-buste" class="input" type="text" inputmode="decimal" placeholder="3,944 + 3,894 + 1,9" style="flex:1;">
                <button type="button" id="btn-pesate-buste" class="app-button">Aggiungi</button>
              </div>
            </div>
            <div id="confezioni-wrap"></div>

            <div class="form-actions" style="margin-top:10px;">
              <button type="button" id="btn-add-confezione" class="app-button secondary" ${savedLotto ? "disabled" : ""}>+ Aggiungi confezione</button>
            </div>

            <div id="nota-porzionatura" style="margin-top:10px;"></div>
            <div class="form-help" style="margin-top:10px;">
              1 riga = 1 tipologia confezione. Stampa: 1 etichetta per confezione.
            </div>
          </div></div>
        `
      })}</div>

      ${createCard({
        title: "Coprodotti",
        body: `
          <div id="coprodotti-wrap"></div>

          <div class="form-actions">
            <button type="button" id="btn-add-coprodotto" class="app-button secondary" ${savedLotto ? "disabled" : ""}>+ Aggiungi coprodotto</button>
          </div>

          <div class="form-help">
            I coprodotti vengono caricati a magazzino con lo stesso lotto.
          </div>
        `
      })}

      ${createCard({
        title: "Azioni",
        body: `
          <div class="form-actions">
            <button type="button" id="btn-salva-produzione" class="app-button" ${savedLotto ? "disabled" : ""}>💾 Registra / apri in Produzioni</button>
            <button type="button" id="btn-print-lotto" class="app-button secondary" disabled style="display:none;">🏷 Stampa etichette (PDF)</button>
            <button type="button" id="btn-print-etichettatrice" class="app-button" disabled>🖨️ Stampa etichette</button>
            <button type="button" id="btn-rotolo" class="app-button gray small" title="Cambia il rotolo della Brother">⚙️ Rotolo</button>
            <button type="button" id="btn-print-coprodotti" class="app-button secondary" disabled>🏷 Stampa etichette coprodotti</button>
            <button type="button" id="btn-print-haccp" class="app-button gray small">📋 Stampa registro HACCP</button>
          </div>

          <div id="produzione-result" class="form-result"></div>
        `
      })}

      ${createCard({
        title: "💰 Riepilogo economico produzione",
        body: `
          <div id="econ-empty" style="color:#94a3b8;font-size:13px;font-style:italic;">
            Registra la produzione per vedere il riepilogo economico.
          </div>
          <div id="econ-wrap" style="display:none;">
            <div class="tb-kpi-grid compact" id="econ-kpi-grid" style="margin-bottom:14px;"></div>
            <div id="econ-dettaglio" style="font-size:13px;color:#374151;"></div>
            <div style="margin-top:12px;padding:12px;background:#f0fdf4;border-radius:10px;border:1px solid #bbf7d0;">
              <div style="font-weight:600;font-size:13px;color:#15803d;margin-bottom:6px;">📅 Utilità per programmazione settimanale</div>
              <div id="econ-programmazione" style="font-size:12px;color:#374151;line-height:1.6;"></div>
            </div>
          </div>
        `
      })}

      <div id="prod-modal-backdrop" style="display:none; position:fixed; inset:0; background:#f1f5f9; z-index:9999; overflow:auto; -webkit-overflow-scrolling:touch;">
        <div class="view rf-scheda-ric" style="max-width:920px; margin:0 auto; min-height:100%; padding:0 14px 40px; font-size:17px;">
          <div style="position:sticky; top:0; z-index:2; background:#f1f5f9; display:flex; justify-content:space-between; gap:10px; align-items:center; padding:calc(12px + env(safe-area-inset-top,0px)) 0 10px;">
            <h3 id="prod-modal-title" style="margin:0; font-size:20px;">Ricetta</h3>
            <button id="prod-modal-close" class="app-button secondary">✕ Chiudi</button>
          </div>
          <div id="prod-modal-body" style="margin-top:4px;"></div>
        </div>
      </div>

      <div id="prod-tech-backdrop" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,.55); z-index:9999; padding:16px; overflow:auto;">
        <div class="view" style="max-width:920px; margin:0 auto; background:var(--card-bg, #111); border-radius:14px; padding:16px;">
          <div style="display:flex; justify-content:space-between; gap:10px; align-items:center; flex-wrap:wrap;">
            <h3 style="margin:0;">📘 Scheda tecnica — Modulo Produzione</h3>
            <button id="prod-tech-close" class="app-button secondary">✕ Chiudi</button>
          </div>
          <div id="prod-tech-body" style="margin-top:12px;"></div>
        </div>
      </div>
    `
  });

  presetDataOggi();

// =========================
// 🔥 PLANNER PARAM
// =========================
const params = new URLSearchParams(location.hash.split("?")[1] || "")
const plannerId = params.get("planner_id")
window.__rfPlannerIdCorrente = plannerId || null

await Promise.all([preloadRicette(), preloadDipendenti(), preloadProdotti()]);

// =========================
// 🔥 PRELOAD DA PLANNER
// =========================
window.__rfLavorazionePlanning = null
window.__rfDosiPlanning = null
window.__rfMostraTutteFasi = false
if (plannerId) {
  // quale lavorazione del planning si sta facendo: si mostrano solo le sue fasi
  try {
    const { data: rp } = await (window.supabaseClient || window.supabase)
      .from("produzioni_settimanali").select("lavorazione, prodotto").eq("id", plannerId).maybeSingle()
    window.__rfLavorazionePlanning = rp?.lavorazione || null
    window.__rfProdottoPlanning = rp?.prodotto || null
  } catch (_) {}
  await preloadFromPlanner(plannerId)
  soloLaFase(container)
}

// =========================
// 🔥 RESUME DA PRODUZIONI APERTE (#/preparazioni?lotto=<uuid>)
// =========================
const lottoParam = params.get("lotto")
if (lottoParam) {
  await resumeDaLotto(lottoParam)
}

// 📷 cartellini della materia prima (tracciabilita'): foto -> lotto fornitore legato a questa lavorazione
import("../utils/cartellini-lotto.js?v=" + (window.APP_V || ""))
  .then((m) => m.montaCartellini(document.getElementById("card-cartellini"), { lotto: () => lottoCorrente() }))
  .catch((e) => console.warn("[preparazioni] cartellini non disponibili", e))
// 🏷 etichette dei riposi: cos'e', inizio, a che ora la fase dopo
import("../utils/etichette-riposo.js?v=" + (window.APP_V || ""))
  .then((m) => m.montaRiposi(document.getElementById("card-riposi"), { lotto: () => lottoCorrente() }))
  .catch((e) => console.warn("[preparazioni] etichette riposi non disponibili", e))

// Lavoro partito a voce o dallo schermo produzioni (es. "Arista... in sottovuoto"):
// si apre con la sua ricetta, si segnano i pesi e si registra il lotto; il lavoro si chiude da solo.
window.__rfLavoroVoce = null
const lavoroParam = params.get("lavoro")
if (lavoroParam) {
  try {
    const sbL = window.supabaseClient || window.supabase
    const { data: lv } = await sbL.from("voce_lavori_aperti").select("id, testo").eq("id", lavoroParam).maybeSingle()
    if (lv) {
      window.__rfLavoroVoce = lv.id
      const t = String(lv.testo || "").toLowerCase().replace(/^(sto |ok |allora )?(comincio|inizio|iniziando|cominciando|attacco|parto) a /, "").trim()
      // la ricetta con piu' parole in comune ("Pulizia e porzionatura filetto di manzo" =
      // "Filetto di manzo - pulizia e porzionatura"), anche in ordine diverso
      const parole = (x) => String(x || "").toLowerCase().split(/[^a-zà-ù0-9]+/).filter((w) => w.length >= 4)
      const pt = parole(t)
      let r = ricetteCache.find((x) => String(x.nome || "").toLowerCase() === t) || null
      if (!r && pt.length) {
        let best = 0
        ricetteCache.forEach((x) => {
          const pr = parole(x.nome)
          if (!pr.length) return
          const comuni = pt.filter((w) => pr.some((q) => q.startsWith(w.slice(0, -1)) || w.startsWith(q.slice(0, -1)))).length
          const punti = comuni / Math.max(pt.length, pr.length)
          if (punti > best) { best = punti; r = x }
        })
        if (best < 0.6) r = null
      }
      if (r) {
        ricettaSelezionata = r
        const inp = document.getElementById("prod-ricetta-search"), hid = document.getElementById("prod-ricetta-id")
        if (inp) inp.value = r.nome
        if (hid) hid.value = r.id
        const bv = document.getElementById("btn-vedi-ricetta"); if (bv) bv.disabled = false
        setRicettaInfo("Dal lavoro in corso ✔")
        await Promise.all([loadPorzioniRicetta(r.id), loadConservazioni(r.id), loadFasiHaccp(r.id), loadStadiRicetta(r.id), loadConfezioniMemoria()])
        recalcResaUI()
      } else {
        const inp = document.getElementById("prod-ricetta-search"); if (inp) inp.value = lv.testo || ""
        setRicettaInfo("Scegli la ricetta di questo lavoro dall'elenco")
      }
      // si comincia dalle fasi (il peso si segna dopo, nel confezionamento)
      setTimeout(() => document.getElementById("haccp-fasi-wrap")?.scrollIntoView({ behavior: "smooth", block: "start" }), 400)
    }
  } catch (e) { console.warn("lavoro:", e) }
}

setupAutocompleteRicette();
setupOperatorePIN();
bindEvents();

// azzero conservazione e scadenza solo su una pagina nuova: se la lavorazione arriva dal planning
// o da un lotto aperto, le hanno appena caricate (prima venivano cancellate subito dopo: tendina vuota)
if (!plannerId && !lottoParam) {
  resetConservazioneUI();
  resetConservazioneDettagli();
  resetScadenza();
}

renderConfezioniRows();
renderCoprodottiRows();

renderSchedaTecnica();
recalcResaUI();
}

function presetDataOggi() {
  const el = document.getElementById("prod-data");
  if (el) el.value = new Date().toISOString().slice(0, 10);
}

/* ========================================================= */
/* DATA LOAD */
/* ========================================================= */

async function attendiClient(tentativi) {
  for (let i = 0; i < (tentativi || 20); i++) {
    const c = window.supabaseClient || window.supabase;
    if (c && window.state?.azienda?.id) return c;
    await new Promise((r) => setTimeout(r, 150));
  }
  return window.supabaseClient || window.supabase || null;
}

async function preloadRicette() {
  const supabase = await attendiClient(20);
  const aziendaId = window.state?.azienda?.id;

  ricetteCache = [];
  if (!supabase || !aziendaId) {
    console.error("[preparazioni] client o azienda non disponibili: ricette non caricate");
    return;
  }

  // Carico TUTTE le ricette a blocchi (range) per evitare troncamenti del limite di default.
  // Ordino per id (non per nome) cosi' la collation non sposta le maiuscole in coda oltre il limite.
  let tutte = [];
  const BLOCCO = 1000;
  for (let start = 0; start < 20000; start += BLOCCO) {
    const { data, error } = await supabase
      .from("ricette")
      .select("id, nome, pezzi_base, prodotto_output_id, scaling_tempo_pct, stampo_attivo, stampo_forma, stampo_diametro_cm, stampo_lato1_cm, stampo_lato2_cm, stampo_altezza_cm, stampo_pezzi, stampo_porzioni")
      .eq("azienda_id", aziendaId)
      .eq("attivo", true)
      .order("id", { ascending: true })
      .range(start, start + BLOCCO - 1);
    if (error) { console.error("Errore preload ricette:", error); break; }
    if (!data || !data.length) break;
    tutte = tutte.concat(data);
    if (data.length < BLOCCO) break; // ultimo blocco
  }

  ricetteCache = tutte.map((r) => ({
    id: r.id,
    nome: r.nome,
    pezzi_base: r.pezzi_base,
    prodotto_output_id: r.prodotto_output_id ?? null,
    scaling_tempo_pct: (r.scaling_tempo_pct == null ? 20 : Number(r.scaling_tempo_pct)),
    resa_teorica: null,
    resa_unita: "kg"
  }));
  // riordino alfabetico lato client (per la visualizzazione)
  ricetteCache.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
  console.log("[preparazioni] ricette caricate:", ricetteCache.length, "| ragù presente:", ricetteCache.some(r => /rag/i.test(r.nome)));

  // Carico le rese (ricette_output) a parte e le aggancio; se fallisce, le ricette restano comunque cercabili
  try {
    const ids = ricetteCache.map(r => r.id);
    if (ids.length) {
      const { data: outs } = await supabase
        .from("ricette_output")
        .select("ricetta_id, peso_finale, unita_misura")
        .in("ricetta_id", ids);
      const mappa = new Map((outs || []).map(o => [String(o.ricetta_id), o]));
      ricetteCache.forEach(r => {
        const o = mappa.get(String(r.id));
        if (o) { r.resa_teorica = o.peso_finale ?? null; r.resa_unita = o.unita_misura || "kg"; }
      });
    }
  } catch (e) { console.warn("Rese ricette non caricate (non bloccante):", e); }

  // resa media dei lotti gia' fatti (peso reale / peso atteso): con almeno 3 lotti affina la resa teorica della ricetta
  try {
    const { data: medie } = await supabase.from("vw_resa_media_ricetta").select("ricetta_id, lotti, fattore_medio").gte("lotti", 3);
    const mm = new Map((medie || []).map((m) => [String(m.ricetta_id), m]));
    ricetteCache.forEach((r) => {
      const m = mm.get(String(r.id));
      if (m) { r.fattore_resa = Number(m.fattore_medio) || null; r.fattore_n = Number(m.lotti) || 0; }
    });
  } catch (e) { console.warn("Resa media dei lotti non caricata (non bloccante):", e); }
}

async function preloadDipendenti() {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;

  dipendentiCache = [];
  if (!supabase || !aziendaId) return;

  {
    const { data, error } = await supabase
      .from("dipendenti")
      .select("id, nome, pin, codice, costo_orario")
      .eq("azienda_id", aziendaId)
      .eq("attivo", true)
      .order("nome");

    if (!error) {
      dipendentiCache = (data || []).map((d) => ({
        id: d.id,
        nome: d.nome,
        pin: (d.pin ?? d.codice ?? "").toString(),
        costo_orario: toNumber(d.costo_orario) || null
      }));
      return;
    }
  }

  const { data, error } = await supabase
    .from("dipendenti")
    .select("id, nome, codice, costo_orario")
    .eq("azienda_id", aziendaId)
    .eq("attivo", true)
    .order("nome");

  if (error) {
    console.error("Errore preload dipendenti:", error);
    dipendentiCache = [];
    return;
  }

  dipendentiCache = (data || []).map((d) => ({
    id: d.id,
    nome: d.nome,
    pin: (d.codice ?? "").toString(),
    costo_orario: toNumber(d.costo_orario) || null
  }));
}

async function preloadProdotti() {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;

  prodottiCache = [];
  if (!supabase || !aziendaId) return;

  // a blocchi: il server ne restituisce al massimo 1000 per volta
  let data = [], error = null;
  for (let start = 0; start < 20000; start += 1000) {
    const res = await supabase
      .from("prodotti")
      .select("id, nome, unita_misura")
      .eq("azienda_id", aziendaId)
      .eq("attivo", true)
      .order("id", { ascending: true })
      .range(start, start + 999);
    if (res.error) { error = res.error; break; }
    data = data.concat(res.data || []);
    if (!res.data || res.data.length < 1000) break;
  }
  data.sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "it"));

  if (error) {
    console.error("Errore preload prodotti:", error);
    prodottiCache = [];
    return;
  }

  prodottiCache = (data || []).map((p) => ({
    id: p.id,
    nome: p.nome,
    unita_misura: p.unita_misura || "kg"
  }));
}

async function loadPorzioniRicetta(ricettaId) {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;

  porzioniCache = [];
  confezioniRows = [];

  if (!supabase || !aziendaId || !ricettaId) return;

  const { data, error } = await supabase
    .from("ricette_porzione")
    .select("id, label, peso_porzione, unita_misura, note, tipo_porzione, pezzi_per_stampo, pezzi_per_porzione")
    .eq("azienda_id", aziendaId)
    .eq("ricetta_id", ricettaId)
    .eq("attivo", true)
    .order("label");

  if (error) {
    console.error("Errore load porzioni:", error);
    porzioniCache = [];
    confezioniRows = [];
    renderConfezioniRows();
    recalcResaUI();
    return;
  }

  porzioniCache = data || [];
  confezioniRows = [];
  renderConfezioniRows();
  recalcResaUI();
}

async function loadConservazioni(ricettaId) {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;

  scenariConservazione = [];
  if (!supabase || !aziendaId || !ricettaId) return;

  const { data, error } = await supabase
    .from("ricette_conservazione")
    .select("*")
    .eq("azienda_id", aziendaId)
    .eq("ricetta_id", ricettaId)
    .eq("attivo", true)
    .order("scenario_label");

  if (error) {
    console.error("Errore load conservazioni:", error);
    scenariConservazione = [];
  } else {
    scenariConservazione = data || [];
  }

  // Carica passaggi tecnici per ogni scenario
  passaggiConservazioneMap = {};
  if (scenariConservazione.length && supabase && aziendaId && ricettaId) {
    const { data: passaggi } = await supabase
      .from("ricette_conservazione_passaggi")
      .select("*")
      .eq("azienda_id", aziendaId)
      .eq("ricetta_id", ricettaId)
      .order("posizione", { ascending: true });

    (passaggi || []).forEach(p => {
      const sid = String(p.ricette_conservazione_id);
      if (!passaggiConservazioneMap[sid]) passaggiConservazioneMap[sid] = [];
      passaggiConservazioneMap[sid].push(p);
    });
  }

  const select = document.getElementById("prod-conservazione");
  const help = document.getElementById("prod-conservazione-help");
  if (!select) return;

  select.innerHTML = `<option value="">Seleziona...</option>`;
  scenariConservazione.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.id;
    const nPassaggi = (passaggiConservazioneMap[String(s.id)] || []).length;
    opt.textContent = (s.scenario_label || "Scenario") + (nPassaggi ? ` (${nPassaggi} step)` : "");
    select.appendChild(opt);
  });

  if (help) {
    help.innerText = scenariConservazione.length
      ? "Seleziona uno scenario per vedere la procedura completa."
      : "Nessuno scenario attivo per questa ricetta.";
  }

  // Suggerimento automatico scenario in base al momento
  suggerisciScenario();

  resetScadenza();
  resetConservazioneDettagli();

  // la conservazione di default della ricetta (prima quella in frigo, il -18 solo se c'e' solo quello):
  // cosi' la scadenza e' gia' calcolata e nessuno deve sceglierla a mano
  if (!select.value && scenariConservazione.length) {
    const negativo = (x) => /-\s*18|negativ|congel|surgel/i.test(String(x.scenario_label || ""));
    const def = scenariConservazione.find((x) => !negativo(x)) || scenariConservazione[0];
    select.value = String(def.id);
    select.dispatchEvent(new Event("change"));
    const sc = document.getElementById("prod-scadenza");
    if (sc && !sc.value && Number(def.shelf_life_giorni) >= 0) {
      const base = document.getElementById("prod-data")?.value || new Date().toISOString().slice(0, 10);
      sc.value = addDaysISO(base, Number(def.shelf_life_giorni) || 0);
    }
  }
}

/* ========================================================= */
/* RICETTA AUTOCOMPLETE + VEDI */
/* ========================================================= */

function setupAutocompleteRicette() {
  const input = document.getElementById("prod-ricetta-search");
  const suggest = document.getElementById("prod-ricetta-suggest");
  const hidden = document.getElementById("prod-ricetta-id");
  const btnVedi = document.getElementById("btn-vedi-ricetta");

  if (!input || !suggest || !hidden || !btnVedi) return;

  input.addEventListener("input", () => {
    if (savedLotto) return;

    const q = (input.value || "").toLowerCase().trim();
    suggest.innerHTML = "";

    ricettaSelezionata = null;
    hidden.value = "";
    btnVedi.disabled = true;
    document.querySelectorAll(".suggest-aperto").forEach((el) => {
      el.style.overflow = el.dataset.prevOverflow || "";
      el.classList.remove("suggest-aperto");
    });

    setRicettaInfo("Nessuna ricetta selezionata");
    porzioniCache = [];
    confezioniRows = [];
    renderConfezioniRows();

    resetConservazioneUI();
    resetConservazioneDettagli();
    resetScadenza();
    recalcResaUI();

    if (q.length < 2) {
      suggest.classList.remove("open");
      return;
    }

    const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const nq = norm(q);
    // Cerco per PAROLE, in qualunque ordine: "bbq salsa" deve trovare
    // "Salsa BBQ Campo Antico". Prima si cercava la frase intera con
    // includes(), quindi bastava invertire due parole per non trovare piu'
    // niente — e in cucina nessuno ricorda l'ordine esatto del nome.
    const paroleQ = nq.split(/\s+/).filter((w) => w.length > 1);
    const risultati = ricetteCache
      .filter((r) => {
        const n = norm(r.nome);
        if (n.includes(nq)) return true;
        return paroleQ.length > 0 && paroleQ.every((w) => n.includes(w));
      })
      .sort((a, b) => {
        const na = norm(a.nome), nb = norm(b.nome);
        const ia = na.startsWith(nq) ? 0 : (na.split(/\s+/).some(w => w.startsWith(nq)) ? 1 : 2);
        const ib = nb.startsWith(nq) ? 0 : (nb.split(/\s+/).some(w => w.startsWith(nq)) ? 1 : 2);
        if (ia !== ib) return ia - ib;
        return na.localeCompare(nb, "it");
      })
      .slice(0, 10);

    risultati.forEach((r) => {
      const div = document.createElement("div");
      div.className = "suggest-item";
      div.textContent = r.nome;

      div.onclick = async () => {
        hidden.value = r.id;
        input.value = r.nome;
        suggest.classList.remove("open");
        document.querySelectorAll(".suggest-aperto").forEach((el) => {
          el.style.overflow = el.dataset.prevOverflow || "";
          el.classList.remove("suggest-aperto");
        });

        ricettaSelezionata = r;
        btnVedi.disabled = false;

        const resaTxt = r.resa_teorica != null ? ` — Resa teorica batch base: ${String(r.resa_teorica)} ${r.resa_unita || "kg"}` : "";
        setRicettaInfo("Pezzi base: " + (r.pezzi_base ?? "-") + resaTxt);

        await Promise.all([loadPorzioniRicetta(r.id), loadConservazioni(r.id), loadFasiHaccp(r.id), loadStadiRicetta(r.id), loadConfezioniMemoria()]);
        recalcResaUI();
        const _sb = document.getElementById("scala-box");
        if (_sb) { _sb.style.display = "block"; document.getElementById("scala-esito").innerHTML = ""; }
        stampoProdInit(r);
      };

      suggest.appendChild(div);
    });

    suggest.classList.add("open");
    /* La card ritaglia quello che esce dai suoi bordi, quindi dei risultati
       si vedeva solo il primo e mezzo: cercando "BBQ" la Salsa BBQ c'era ma
       restava sotto il taglio. Finche' la lista e' aperta la card non ritaglia. */
    let _p = suggest.parentElement;
    while (_p && _p !== document.body) {
      const _st = window.getComputedStyle(_p);
      if (_st.overflow !== "visible" || _st.overflowY !== "visible") {
        _p.dataset.prevOverflow = _p.style.overflow || "";
        _p.style.overflow = "visible";
        _p.classList.add("suggest-aperto");
      }
      _p = _p.parentElement;
    }
  });

  /* Riscalo delle dosi. Il calcolo lo fa il database con scala_ricetta():
     e' matematica, non serve un modello linguistico e cosi' non puo' sbagliare
     una moltiplicazione davanti a chi sta cucinando.
     Due modi, come lo chiede un cuoco: "devo fare 20 porzioni" oppure
     "ho 1,4 kg di pelati, adattami il resto". */
  const scalaModo = document.getElementById("scala-modo");
  if (scalaModo) {
    scalaModo.addEventListener("change", async () => {
      const vincolo = scalaModo.value === "vincolo";
      const inPezzi = scalaModo.value === "pezzi";
      const vVal = document.getElementById("scala-valore"); if (vVal) vVal.style.display = inPezzi ? "none" : "";
      const pBox = document.getElementById("scala-pezzature");
      if (pBox) { pBox.style.display = inPezzi ? "block" : "none"; if (inPezzi) disegnaPezzatureScala(); }
      const ing = document.getElementById("scala-ingr");
      const um = document.getElementById("scala-um");
      const sel = document.getElementById("scala-ingr-sel");
      if (um) um.style.display = vincolo ? "block" : "none";
      // l'ingrediente si sceglie dall'elenco della ricetta; se l'elenco non c'e' resta il campo libero
      const lista = vincolo && ricettaSelezionata?.id ? await elencoIngredientiRicetta(ricettaSelezionata.id) : [];
      if (sel && lista.length) {
        sel.innerHTML = lista.map((x) => `<option value="${escapeAttr(x.nome)}" data-um="${escapeAttr(x.um)}">${escapeHtml(x.label || x.nome)}</option>`).join("");
        const applica = () => { if (ing) ing.value = sel.value; const u = sel.selectedOptions[0]?.dataset.um; if (um && u) um.value = u; };
        sel.onchange = applica; applica();
        sel.style.display = "block"; if (ing) ing.style.display = "none";
      } else {
        if (sel) sel.style.display = "none";
        if (ing) ing.style.display = vincolo ? "block" : "none";
      }
    });
  }

  const btnScala = document.getElementById("btn-scala");
  if (btnScala) {
    btnScala.addEventListener("click", async () => {
      const esito = document.getElementById("scala-esito");
      if (!ricettaSelezionata?.id) { if (esito) esito.textContent = "Scegli prima una ricetta."; return; }
      const modo = document.getElementById("scala-modo")?.value || "porzioni";
      let valore = Number(document.getElementById("scala-valore")?.value || 0);
      let modoCalc = modo, extraPezzi = "";
      if (modo === "pezzi") {
        // piu' pezzature nello stesso lotto (es. 40 pz da 100 g + 20 pz da 30 g): il peso totale diventa le porzioni della ricetta
        const righe = (window.__rfPezzatureScala || []).map((r) => ({ pz: Number(r.pz) || 0, g: Number(r.g) || 0 })).filter((r) => r.pz > 0 && r.g > 0);
        if (!righe.length) { if (esito) esito.textContent = "Scrivi almeno una pezzatura: quanti pezzi e di quanti grammi."; return; }
        const totG = righe.reduce((a, r) => a + r.pz * r.g, 0);
        const gPorz = await pesoPorzioneRicetta(ricettaSelezionata.id);
        if (!gPorz) { if (esito) esito.innerHTML = '<div style="padding:9px;border-radius:8px;background:#fff7e6;border-left:3px solid #d99a2b;font-size:13px;">Nella ricetta manca la resa (peso finale) o le porzioni: senza non posso trasformare i pezzi in dosi.</div>'; return; }
        valore = Math.round(totG / gPorz * 100) / 100;
        modoCalc = "porzioni";
        extraPezzi = "🥖 " + righe.map((r) => r.pz + " pz da " + String(r.g).replace(".", ",") + " g").join(" + ") + " = <b>" + (totG / 1000).toLocaleString("it-IT", { maximumFractionDigits: 3 }) + " kg</b> → " + valore.toLocaleString("it-IT") + " porzioni";
      }
      if (!valore || valore <= 0) { if (esito) esito.textContent = "Scrivi quanto ne devi fare."; return; }
      const ingr = (document.getElementById("scala-ingr")?.value || "").trim();
      const um = (document.getElementById("scala-um")?.value || "kg").trim();
      if (modo === "vincolo" && !ingr) { if (esito) esito.textContent = "Scrivi di quale ingrediente hai quella quantita."; return; }

      btnScala.disabled = true;
      const testoOrig = btnScala.textContent;
      btnScala.textContent = "Calcolo…";
      if (esito) esito.innerHTML = "";
      try {
        const cli = window.supabaseClient || window.supabase;
        const { data, error } = await cli.rpc("scala_ricetta", {
          p_ricetta_id: ricettaSelezionata.id, p_modo: modoCalc,
          p_valore: valore, p_ingrediente: modo === "vincolo" ? ingr : null,
          p_um: modo === "vincolo" ? um : null
        });
        if (error) throw error;
        if (!data || data.ok !== true) {
          if (esito) esito.innerHTML = '<div style="padding:9px;border-radius:8px;background:#fff7e6;border-left:3px solid #d99a2b;font-size:13px;">'
            + escapeHtml(data?.errore || "Non riesco a calcolare le dosi.") + '</div>';
          return;
        }
        mostraEsitoScala(esito, data, extraPezzi);
        // se la ricetta si moltiplica o si divide troppo, quasi sempre e' stato scelto l'ingrediente sbagliato
        if (modo === "vincolo" && esito && Number(data.fattore) && (Number(data.fattore) >= 3 || Number(data.fattore) <= 0.34)) {
          esito.insertAdjacentHTML("afterbegin", '<div style="padding:9px;border-radius:8px;background:#fff7e6;border-left:3px solid #d99a2b;font-size:13px;margin-bottom:8px;">⚠️ Con questa scelta la ricetta viene moltiplicata per <b>'
            + String(data.fattore).replace(".", ",") + '</b>' + (data.porzioni_risultanti ? ' (' + data.porzioni_risultanti + ' porzioni)' : '')
            + '. Controlla di aver scelto la voce giusta: accanto a ogni ingrediente c\'è quanto ne serve nella ricetta.</div>');
        }
        return;
        const righe = (data.ingredienti || []).map((r) =>
          '<tr><td style="padding:4px 0;font-size:13px;">' + escapeHtml(r.ingrediente) + '</td>'
          + '<td style="padding:4px 0;font-size:13px;font-weight:700;text-align:right;white-space:nowrap;">' + escapeHtml(r.dose || "") + '</td></tr>').join("");
        const testa = (data.porzioni_risultanti ? data.porzioni_risultanti + " porzioni" : "")
          + (data.resa_kg ? (data.porzioni_risultanti ? " · " : "") + "resa " + data.resa_kg + " kg" : "");
        if (esito) esito.innerHTML =
          '<div style="border-top:1px solid #e2e8f0;padding-top:9px;">'
          + (testa ? '<div style="font-size:12.5px;color:#475569;margin-bottom:6px;">' + escapeHtml(testa) + '</div>' : "")
          + '<table style="width:100%;border-collapse:collapse;">' + righe + '</table>'
          + '<div style="margin-top:8px;font-size:13px;font-weight:700;color:#0f2b3d;">Materia prima: € '
          + Number(data.costo_totale || 0).toFixed(2) + '</div></div>';
      } catch (e) {
        console.error("scala_ricetta:", e);
        if (esito) esito.textContent = "Errore nel calcolo: " + (e?.message || e);
      } finally {
        btnScala.disabled = false;
        btnScala.textContent = testoOrig;
      }
    });
  }

  document.addEventListener("click", (e) => {
    const wrap = input.parentElement;
    if (!wrap) return;
    if (!wrap.contains(e.target)) suggest.classList.remove("open");
  });
}


/* ========================================================= */
/* STADI — punto di partenza e di chiusura                    */
/* ========================================================= */

let stadiCache = [];

async function loadConfezioniMemoria() {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  if (!supabase || !aziendaId) return;
  try {
    const { data } = await supabase
      .from("produzione_lotti")
      .select("dettaglio_confezionamento")
      .eq("azienda_id", aziendaId)
      .not("dettaglio_confezionamento", "is", null)
      .order("id", { ascending: false })
      .limit(80);
    const set = new Set();
    (data || []).forEach((l) => {
      const det = Array.isArray(l.dettaglio_confezionamento) ? l.dettaglio_confezionamento : [];
      det.forEach((d) => { if (d && d.label) set.add(String(d.label)); });
    });
    confezioniMemoria = Array.from(set);
  } catch (e) {
    confezioniMemoria = [];
  }
}

async function loadStadiRicetta(ricettaId) {
  stadiCache = [];
  const box = document.getElementById("stadi-box");
  const vuoto = document.getElementById("stadi-vuoto");
  const ris = document.getElementById("stadi-risultato");
  if (ris) ris.innerHTML = "";

  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  if (!supabase || !aziendaId || !ricettaId) return;

  const { data, error } = await supabase
    .from("ricette_stadi")
    .select("numero, nome, ingresso_label, chiudibile, ingresso, resa_kg, shelf_life_giorni, shelf_life_tipo")
    .eq("ricetta_id", ricettaId)
    .eq("azienda_id", aziendaId)
    .order("numero", { ascending: true });

  if (error) {
    console.error("Errore caricamento stadi:", error);
    return;
  }

  stadiCache = data || [];

  const selDa = document.getElementById("stadio-da");
  const selA = document.getElementById("stadio-a");

  if (!stadiCache.length) {
    if (box) box.style.display = "none";
    if (vuoto) vuoto.style.display = "";
    return;
  }

  if (box) box.style.display = "";
  if (vuoto) vuoto.style.display = "none";

  if (selDa) {
    selDa.innerHTML = stadiCache
      .filter((s) => s.ingresso)
      .map((s) => "<option value=\"" + s.numero + "\">" + escapeHtml(s.ingresso_label || s.nome) + "</option>")
      .join("");
  }
  if (selA) {
    selA.innerHTML = stadiCache
      .filter((s) => s.chiudibile)
      .map((s) => "<option value=\"" + s.numero + "\">" + escapeHtml(s.nome) + "</option>")
      .join("");
    selA.value = String(stadiCache[stadiCache.length - 1].numero);
  }

  aggiornaHelpQuantita();
  await ricaricaFasiPerStadio();
}

function aggiornaHelpQuantita() {
  const selDa = document.getElementById("stadio-da");
  const help = document.getElementById("stadio-qta-help");
  if (!selDa || !help) return;

  const da = Number(selDa.value || 1);
  const st = stadiCache.find((s) => Number(s.numero) === da);
  const eti = st && st.ingresso_label ? st.ingresso_label.toLowerCase() : null;
  if (da <= 1) {
    help.innerText = eti ? ("Quanti kg di " + eti + " metti in lavorazione.") : "Quantità del primo ingrediente della ricetta.";
    return;
  }
  help.innerText = eti ? ("Quanti kg di " + eti + " hai in cella.") : "Quantità di partenza.";
}

async function ricaricaFasiPerStadio() {
  const ricettaId = document.getElementById("prod-ricetta-id")?.value;
  if (!ricettaId || savedLotto) return;
  const da = Number(document.getElementById("stadio-da")?.value || 1);
  const a  = Number(document.getElementById("stadio-a")?.value || 999);
  await loadFasiHaccp(Number(ricettaId), da, a);
}

async function calcolaStadi() {
  const supabase = window.supabaseClient || window.supabase;
  const ricettaId = document.getElementById("prod-ricetta-id")?.value;
  const da = Number(document.getElementById("stadio-da")?.value || 1);
  const a = Number(document.getElementById("stadio-a")?.value || 999);
  const qta = parseFloat((document.getElementById("stadio-qta")?.value || "").replace(",", "."));
  const ris = document.getElementById("stadio-fattore");
  const box = document.getElementById("stadi-risultato");

  if (!supabase || !ricettaId) return;
  if (!Number.isFinite(qta) || qta <= 0) {
    if (box) box.innerHTML = "<div class=\"form-help\">Scrivi quanto ne hai per calcolare.</div>";
    return;
  }

  const params = { p_ricetta_id: Number(ricettaId), p_quantita: qta, p_stadio_da: da, p_stadio_a: a };
  if (da <= 1) {
    const primo = await primoIngrediente(Number(ricettaId));
    if (primo) params.p_ingrediente = primo;
  }

  const { data, error } = await supabase.rpc("ricetta_scala", params);

  if (error) {
    console.error("Errore calcolo stadi:", error);
    if (box) box.innerHTML = "<div class=\"form-help\">" + escapeHtml(error.message || "Calcolo non riuscito") + "</div>";
    return;
  }
  if (!data || !data.length) {
    if (box) box.innerHTML = "<div class=\"form-help\">Nessun ingrediente per questi stadi.</div>";
    return;
  }

  if (ris) ris.value = Number(data[0].fattore).toFixed(3) + " x";

  let tot = 0;
  const righe = data.map((r) => {
    tot += Number(r.costo_scalato || 0);
    return "<tr><td style=\"padding:4px 8px 4px 0;vertical-align:top;width:55%;\">" + escapeHtml(r.ingrediente) +
      "</td><td style=\"text-align:right;padding:4px 8px 4px 0;white-space:nowrap;vertical-align:top;\">" +
      Number(r.quantita_scalata).toFixed(3) + " " + escapeHtml(r.unita || "") +
      "</td><td style=\"text-align:right;padding:4px 0;white-space:nowrap;vertical-align:top;\">" +
      Number(r.costo_scalato || 0).toFixed(2) + " &euro;</td></tr>";
  }).join("");

  if (box) {
    box.innerHTML =
      "<div class=\"form-help\" style=\"margin-bottom:6px;\">Base: " + escapeHtml(data[0].base_calcolo || "") + "</div>" +
      "<table style=\"width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed;\">" + righe +
      "<tr><td style=\"padding-top:8px;font-weight:700;\">Totale materiali</td><td></td>" +
      "<td style=\"text-align:right;padding-top:8px;font-weight:700;white-space:nowrap;\">" +
      tot.toFixed(2) + " &euro;</td></tr></table>";
  }
}

async function primoIngrediente(ricettaId) {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  if (!supabase || !aziendaId) return null;
  const { data } = await supabase
    .from("ricetta_ingredienti")
    .select("prodotto_id")
    .eq("ricetta_id", ricettaId)
    .eq("azienda_id", aziendaId)
    .eq("stadio", 1)
    .order("ordine", { ascending: true })
    .limit(1);
  return data && data.length ? data[0].prodotto_id : null;
}

// Promemoria di porzionatura e confezionamento (es. tagliata: 180 g ricevimento, 250 g Trattoria)
// mostrato dove si registrano porzioni, coprodotti e sottoprodotti.
async function notaPorzionatura(supabase, ricettaId) {
  const box = document.getElementById("nota-porzionatura");
  if (!box) return;
  box.innerHTML = "";
  const [{ data: r }, { data: f }] = await Promise.all([
    supabase.from("ricette").select("porzione_base_note, stoccaggio").eq("id", ricettaId).maybeSingle(),
    supabase.from("ricette_preparazione_fasi").select("nome_fase, descrizione_operativa").eq("ricetta_id", ricettaId)
      .or("nome_fase.ilike.%porzion%,nome_fase.ilike.%confezion%").order("ordine")
  ]);
  const righe = []
  if (r?.porzione_base_note) righe.push(r.porzione_base_note)
  ;(f || []).forEach((x) => { if (x.descrizione_operativa) righe.push(x.descrizione_operativa) })
  if (!righe.length) return;
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  box.innerHTML = `<div style="background:#fef9c3;border:1px solid #fde047;border-radius:10px;padding:10px 12px;font-size:13.5px;line-height:1.45;">
    <div style="font-weight:800;margin-bottom:4px;">📏 Come porzionare e confezionare</div>
    ${righe.map((t) => `<div>• ${esc(t)}</div>`).join("")}</div>`;
}

function setRicettaInfo(text) {
  const el = document.getElementById("prod-ricetta-info");
  if (el) el.innerText = text;
}

/* ========================================================= */
/* CONSERVAZIONE */
/* ========================================================= */

function resetConservazioneUI() {
  const select = document.getElementById("prod-conservazione");
  const help = document.getElementById("prod-conservazione-help");
  if (!select) return;
  select.innerHTML = `<option value="">Seleziona...</option>`;
  if (help) help.innerText = "Seleziona una ricetta per caricare gli scenari.";
}

function resetConservazioneDettagli() {
  const t = document.getElementById("prod-temp");
  if (t) t.value = "";
  const wrap = document.getElementById("cons-passaggi-wrap");
  if (wrap) wrap.style.display = "none";
  const sug = document.getElementById("cons-suggerimento");
  if (sug) sug.style.display = "none";
}

function resetScadenza() {
  const el = document.getElementById("prod-scadenza");
  if (el) el.value = "";
}

function aggiornaScadenza() {
  const scenarioId = document.getElementById("prod-conservazione")?.value || "";
  const scenario = scenariConservazione.find((s) => String(s.id) === String(scenarioId));
  if (!scenario) {
    resetScadenza();
    resetConservazioneDettagli();
    document.getElementById("cons-passaggi-wrap")?.style && (document.getElementById("cons-passaggi-wrap").style.display = "none");
    return;
  }

  const dataProd = document.getElementById("prod-data")?.value || "";
  if (!dataProd) return;

  const scad = addDaysISO(dataProd, scenario.shelf_life_giorni || 0);
  const scadEl = document.getElementById("prod-scadenza");
  if (scadEl) scadEl.value = scad;

  const tempEl = document.getElementById("prod-temp");
  if (tempEl) tempEl.value = scenario.temperatura != null ? `${scenario.temperatura}°C` : "";

  // Passaggi tecnici reali
  renderPassaggiConservazione(String(scenario.id));

  coprodottiRows = coprodottiRows.map((r) => ({
    ...r,
    data_scadenza: r.data_scadenza || scad
  }));
  renderCoprodottiRows();
}

// ── Render checklist passaggi conservazione ────────────────────────────────
const TIPO_PASSAGGIO_ICON = {
  abbattimento: "❄️",
  raffreddamento: "🌡",
  sottovuoto: "🧴",
  confezionamento: "📦",
  etichettatura: "🏷",
  stoccaggio: "🏠",
  congelamento: "🧊",
  surgelamento: "🧊",
  pastorizzazione: "🔥",
  sterilizzazione: "🔥",
  altro: "📋"
};

function renderPassaggiConservazione(scenarioId) {
  const wrap = document.getElementById("cons-passaggi-wrap");
  const list = document.getElementById("cons-passaggi-list");
  if (!wrap || !list) return;

  const passaggi = passaggiConservazioneMap[scenarioId] || [];

  if (!passaggi.length) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "";

  list.innerHTML = passaggi.map((p, idx) => {
    const icon = TIPO_PASSAGGIO_ICON[p.tipo_passaggio] || "📋";
    const durataText = p.durata_min ? `⏱ ${p.durata_min} min` : "";
    const tempText = p.temperatura_c != null ? `🌡 ${p.temperatura_c}°C` : "";
    const attrText = p.attrezzatura ? `🔧 ${p.attrezzatura}` : "";
    const badge = [durataText, tempText, attrText].filter(Boolean).join(" · ");

    return `
      <div class="azienda-card" style="margin-bottom:8px;padding:10px 14px;display:flex;gap:12px;align-items:flex-start;border-left:4px solid #0E5A7A;">
        <div style="padding-top:2px;">
          <input type="checkbox" class="cons-step-check" data-idx="${idx}"
            style="width:18px;height:18px;cursor:pointer;accent-color:#0E5A7A;">
        </div>
        <div style="flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <span style="font-size:18px;">${icon}</span>
            <strong style="font-size:14px;">Step ${p.posizione} — ${escapeHtml(p.titolo || p.tipo_passaggio)}</strong>
            ${badge ? `<span style="font-size:11px;color:#6b7280;">${badge}</span>` : ""}
            ${p.gruppo_alternativa ? `<span style="background:#fef3c7;color:#92400e;font-size:10px;padding:1px 6px;border-radius:10px;">ALT ${p.gruppo_alternativa}</span>` : ""}
          </div>
          ${p.descrizione_operativa ? `
            <div style="font-size:13px;color:#374151;background:#f8fafc;border-radius:8px;padding:6px 10px;border:1px solid #e5e7eb;">
              ${escapeHtml(p.descrizione_operativa)}
            </div>` : ""}
        </div>
      </div>
    `;
  }).join("");

  // Bind checkbox: barra lo step completato
  list.querySelectorAll(".cons-step-check").forEach(cb => {
    cb.addEventListener("change", e => {
      const card = e.target.closest(".azienda-card");
      if (card) {
        card.style.opacity = e.target.checked ? "0.55" : "1";
        card.style.background = e.target.checked ? "#f0fdf4" : "";
        card.style.borderLeftColor = e.target.checked ? "#16a34a" : "#0E5A7A";
      }
    });
  });
}

// ── Suggerimento scenario in base al momento/giorno ───────────────────────
function suggerisciScenario() {
  const el = document.getElementById("cons-suggerimento");
  if (!el || !scenariConservazione.length) return;

  const ora = new Date().getHours();
  const giorno = new Date().getDay(); // 0=Dom, 5=Ven, 6=Sab

  let messaggio = "";

  // Scenari ordinati per shelf_life
  const byShelf = [...scenariConservazione].sort((a, b) =>
    (a.shelf_life_giorni || 0) - (b.shelf_life_giorni || 0)
  );
  const breve = byShelf[0]; // shelf life più corta = frigo
  const lungo = byShelf[byShelf.length - 1]; // shelf life più lunga = freezer

  if (giorno === 5 || giorno === 6) {
    // Venerdì o Sabato
    if (lungo && lungo.shelf_life_giorni >= 30) {
      messaggio = `🧊 Siamo a ${giorno === 5 ? "venerdì" : "sabato"} — considera lo scenario <strong>${escapeHtml(lungo.scenario_label)}</strong> per coprire il weekend e i giorni successivi.`;
    }
  } else if (ora >= 14 && ora <= 18) {
    // Produzione pomeridiana → consegna domani
    if (breve) {
      messaggio = `🌙 Produzione pomeridiana — lo scenario <strong>${escapeHtml(breve.scenario_label)}</strong> (${breve.shelf_life_giorni || 0} gg) è adatto per il servizio di domani.`;
    }
  } else if (ora >= 6 && ora <= 11) {
    // Produzione mattutina → servizio pranzo
    if (breve) {
      messaggio = `☀️ Produzione mattutina — lo scenario <strong>${escapeHtml(breve.scenario_label)}</strong> copre il servizio pranzo e cena di oggi.`;
    }
  }

  if (messaggio) {
    el.innerHTML = `💡 ${messaggio}`;
    el.style.display = "";
  } else {
    el.style.display = "none";
  }
}

/* ========================================================= */
/* DIPENDENTI / PIN */
/* ========================================================= */

/* Firma automatica: chi lavora dal SUO telefono (account collegato a un dipendente)
   firma col suo nome senza PIN. Sul tablet condiviso (account non collegato a una
   persona, o dispositivo segnato come condiviso) il PIN si chiede sempre. */
function firmatarioDelTelefono() {
  try { if (localStorage.getItem("rf_dispositivo_condiviso") === "1") return null; } catch (_) {}
  const io = window.state?.dipendente;
  if (!io?.id) return null;
  return dipendentiCache.find((d) => String(d.id) === String(io.id)) || { id: io.id, nome: io.nome };
}
window.firmatarioDelTelefono = firmatarioDelTelefono;

function setupOperatorePIN() {
  const pinInput = document.getElementById("prod-operatore-pin");
  const info = document.getElementById("prod-operatore-info");
  if (!pinInput || !info) return;

  operatoreRisolto = null;
  info.innerText = "Nessun operatore identificato";
  const auto = firmatarioDelTelefono();
  if (auto) {
    operatoreRisolto = auto;
    info.innerText = "✍️ Firmi come " + auto.nome + " (telefono personale)";
  }

  /* Il campo e' type="password" e iPhone lo riempie da solo con una password
     salvata: con l'autofill l'evento "input" non scatta e il PIN non veniva
     mai risolto, restava scritto "Nessun operatore identificato".
     Ascolto anche change e blur, e provo una volta all'avvio nel caso il
     campo arrivi gia' pieno. */
  const risolviPin = () => {
    if (savedLotto) return;

    const pin = (pinInput.value || "").trim();
    if (!pin) {
      const auto = firmatarioDelTelefono();
      operatoreRisolto = auto;
      info.innerText = auto ? "✍️ Firmi come " + auto.nome + " (telefono personale)" : "Nessun operatore identificato";
      return;
    }

    const match = dipendentiCache.find((d) => (d.pin ?? "").toString() === pin);
    if (!match) {
      operatoreRisolto = null;
      info.innerText = "PIN non valido ❌";
      return;
    }

    operatoreRisolto = match;
    info.innerText = `Operatore: ${match.nome} ✅`;
    // Aggiorna il costo orario con quello reale del dipendente
    if (match.costo_orario) {
      costoOrarioDipendente = match.costo_orario;
    }
  };

  pinInput.addEventListener("input", risolviPin);
  pinInput.addEventListener("change", risolviPin);
  pinInput.addEventListener("blur", risolviPin);
  pinInput.setAttribute("autocomplete", "one-time-code");
  if ((pinInput.value || "").trim()) risolviPin();
}

/* ========================================================= */
/* CONFEZIONI */
/* ========================================================= */

// "3,944 + 3,894 + 1,9" -> tre buste da 1, ognuna col suo peso (stampa: un'etichetta per busta)
function aggiungiPesateBuste() {
  const el = document.getElementById("pesate-buste");
  const pesi = String(el?.value || "").split(/[+;\n]|\s{2,}/).map((x) => Number(String(x).trim().replace(",", "."))).filter((n) => n > 0);
  if (!pesi.length) return alert("Scrivi i pesi delle buste, per esempio 3,944 + 3,894 + 1,9");
  confezioniRows = (confezioniRows || []).filter((r) => r.porzione_id || r.confezione_label || Number(r.numero_confezioni) > 0);
  pesi.forEach((kg) => confezioniRows.push({
    id: cryptoRandomId(), porzione_id: "", confezione_label: "Busta sottovuoto " + String(kg).replace(".", ",") + " kg",
    peso_kg: kg, pezzi_per_confezione: 1, numero_confezioni: 1, note: ""
  }));
  if (el) el.value = "";
  renderConfezioniRows();
  recalcResaUI();
  try { pianificaSalvataggioLottoAperto(); } catch (_) {}
}

function addConfezioneRow() {
  confezioniRows.push({
    id: cryptoRandomId(),
    porzione_id: "",
    pezzi_per_confezione: 1,
    numero_confezioni: "",
    note: ""
  });
  renderConfezioniRows();
  recalcResaUI();
}

function removeConfezioneRow(rowId) {
  confezioniRows = confezioniRows.filter((r) => String(r.id) !== String(rowId));
  renderConfezioniRows();
  recalcResaUI();
}

function renderConfezioniRows() {
  const wrap = document.getElementById("confezioni-wrap");
  if (!wrap) return;

  if (!ricettaSelezionata?.id) {
    wrap.innerHTML = `<div class="form-help">Seleziona una ricetta per gestire le porzionature.</div>`;
    return;
  }

  if (!confezioniRows.length) {
    wrap.innerHTML = `<div class="form-help">Nessuna confezione inserita. Premi “+ Aggiungi confezione”.</div>`;
    return;
  }

  const memoria = Array.from(new Set([
    ...porzioniCache.map((p) => p.label),
    ...confezioniMemoria,
  ].filter(Boolean)));

  const datalist = '<datalist id="confezioni-note">' +
    memoria.map((l) => '<option value="' + escapeAttr(l) + '"></option>').join("") +
    '</datalist>';

  wrap.innerHTML = datalist + confezioniRows
    .map((row) => {
      const porz = porzioniCache.find((p) => String(p.id) === String(row.porzione_id))
                || porzioniCache.find((p) => p.label === row.confezione_label) || null;
      const pesoKgFormato = porz ? toKg(porz.peso_porzione, porz.unita_misura) : 0;
      const pesoKg = toNumber(row.peso_kg) > 0 ? toNumber(row.peso_kg) : pesoKgFormato;
      const pezzi = Math.max(0, Math.floor(toNumber(row.pezzi_per_confezione) || 1));
      const numConf = Math.max(0, Math.floor(toNumber(row.numero_confezioni) || 0));
      // peso scritto = peso della confezione intera (i pezzi dentro sono solo da contare);
      // senza peso scritto: peso del formato x pezzi
      const kgConf = toNumber(row.peso_kg) > 0 ? toNumber(row.peso_kg) : pesoKgFormato * pezzi;
      const kgTot = kgConf * numConf;

      return `
        <div class="card menu-card" data-confezione-id="${escapeAttr(String(row.id))}">
          <div class="form-grid">

            <div class="form-group">
              <label>Confezione</label>
              <input class="input" list="confezioni-note" data-field="confezione_label"
                value="${escapeAttr(String(row.confezione_label ?? (porz?.label || "")))}"
                placeholder="Es: Vaso 1 kg" ${savedLotto ? "readonly" : ""} />
              <div class="form-help">Scegli dall'elenco o scrivine una nuova.</div>
            </div>

            <div class="form-group">
              <label>Peso della confezione intera (kg)</label>
              <input class="input" type="number" min="0" step="0.001" data-field="peso_kg"
                value="${escapeAttr(String(row.peso_kg ?? (pesoKgFormato || "")))}"
                placeholder="Es: 1.000" ${savedLotto ? "readonly" : ""} />
              <div class="form-help">Il peso reale della busta/vaschetta piena.</div>
            </div>

            <div class="form-group">
              <label>Pezzi per confezione</label>
              <input class="input"
                type="number"
                min="0"
                step="1"
                data-field="pezzi_per_confezione"
                value="${escapeAttr(String(row.pezzi_per_confezione ?? ""))}"
                placeholder="Es: 10"
                ${savedLotto ? "readonly" : ""} />
              <div class="form-help">Quanti pezzi ci sono dentro (va anche in etichetta).</div>
            </div>

            <div class="form-group">
              <label>Numero confezioni</label>
              <input class="input"
                type="number"
                min="0"
                step="1"
                data-field="numero_confezioni"
                value="${escapeAttr(String(row.numero_confezioni ?? ""))}"
                placeholder="Es: 3"
                ${savedLotto ? "readonly" : ""} />
            </div>

            <div class="form-group">
              <label>Kg per confezione</label>
              <input class="input" readonly data-riep-conf value="${escapeAttr(formatNumber(kgConf))} kg" />
            </div>

            <div class="form-group">
              <label>Kg totali riga</label>
              <input class="input" readonly data-riep-tot value="${escapeAttr(formatNumber(kgTot))} kg" />
            </div>

            <div class="form-group">
              <label>Note</label>
              <input class="input"
                type="text"
                data-field="note"
                value="${escapeAttr(String(row.note ?? ""))}"
                placeholder="Es: Battesimo Lucia"
                ${savedLotto ? "readonly" : ""} />
            </div>

          </div>

          <div class="form-actions">
            <button type="button"
              class="app-button secondary"
              data-action="remove-confezione"
              ${savedLotto ? "disabled" : ""}>
              Rimuovi
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function aggiornaRiepilogoRiga(card, row) {
  if (!card || !row) return;
  const boxConf = card.querySelector("[data-riep-conf]");
  const boxTot = card.querySelector("[data-riep-tot]");
  const porz = porzioniCache.find((p) => String(p.id) === String(row.porzione_id))
            || porzioniCache.find((p) => p.label === row.confezione_label) || null;
  const pesoKg = toNumber(row.peso_kg) > 0
    ? toNumber(row.peso_kg)
    : (porz ? toKg(porz.peso_porzione, porz.unita_misura) : 0);
  const pezzi = Math.max(0, Math.floor(toNumber(row.pezzi_per_confezione) || 1));
  const numConf = Math.max(0, Math.floor(toNumber(row.numero_confezioni) || 0));
  const kgConfR = toNumber(row.peso_kg) > 0 ? toNumber(row.peso_kg) : pesoKg * pezzi;
  if (boxConf) boxConf.value = formatNumber(kgConfR) + " kg";
  if (boxTot) boxTot.value = formatNumber(kgConfR * numConf) + " kg";
}

function onConfezioniChange(e) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  const card = target.closest("[data-confezione-id]");
  if (!card) return;

  const rowId = card.getAttribute("data-confezione-id");
  if (!rowId) return;

  const idx = confezioniRows.findIndex((r) => String(r.id) === String(rowId));
  if (idx < 0) return;

  const field = target.getAttribute("data-field");
  if (!field) return;

  if (savedLotto) return;

  if (field === "confezione_label" && target instanceof HTMLInputElement) {
    const val = (target.value || "").toString();
    confezioniRows[idx].confezione_label = val;
    // se corrisponde a un formato della ricetta, aggancio il formato e propongo il suo peso
    const porz = porzioniCache.find((p) => p.label === val);
    confezioniRows[idx].porzione_id = porz ? String(porz.id) : "";
    if (porz && !(toNumber(confezioniRows[idx].peso_kg) > 0)) {
      confezioniRows[idx].peso_kg = toKg(porz.peso_porzione, porz.unita_misura);
      const campoPeso = card.querySelector('[data-field="peso_kg"]');
      if (campoPeso) campoPeso.value = String(confezioniRows[idx].peso_kg);
    }
    aggiornaRiepilogoRiga(card, confezioniRows[idx]);
    recalcResaUI();
    return;
  }

  if (field === "peso_kg" && target instanceof HTMLInputElement) {
    confezioniRows[idx].peso_kg = target.value ?? "";
    aggiornaRiepilogoRiga(card, confezioniRows[idx]);
    recalcResaUI();
    return;
  }

  if (field === "pezzi_per_confezione" && target instanceof HTMLInputElement) {
    confezioniRows[idx].pezzi_per_confezione = target.value ?? "";
    aggiornaRiepilogoRiga(card, confezioniRows[idx]);
    recalcResaUI();
    return;
  }

  if (field === "numero_confezioni" && target instanceof HTMLInputElement) {
    confezioniRows[idx].numero_confezioni = target.value ?? "";
    aggiornaRiepilogoRiga(card, confezioniRows[idx]);
    recalcResaUI();
    return;
  }

  if (field === "note" && target instanceof HTMLInputElement) {
    confezioniRows[idx].note = target.value ?? "";
    return;
  }
}

function onConfezioniClick(e) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  const btn = target.closest("[data-action]");
  if (!btn) return;

  const action = btn.getAttribute("data-action");
  const card = btn.closest("[data-confezione-id]");
  if (!card) return;

  const rowId = card.getAttribute("data-confezione-id");
  if (!rowId) return;

  if (action === "remove-confezione") {
    if (savedLotto) return;
    removeConfezioneRow(rowId);
  }
}

/* ========================================================= */
/* COPRODOTTI */
/* ========================================================= */

function addCoprodottoRow() {
  coprodottiRows.push({
    id: cryptoRandomId(),
    prodotto_id: "",
    quantita: "",
    unita_misura: "",
    data_scadenza: "",
    note: ""
  });

  const scadBase = document.getElementById("prod-scadenza")?.value || "";
  if (scadBase) {
    coprodottiRows = coprodottiRows.map((r) => ({
      ...r,
      data_scadenza: r.data_scadenza || scadBase
    }));
  }

  renderCoprodottiRows();
}

function removeCoprodottoRow(rowId) {
  coprodottiRows = coprodottiRows.filter((r) => String(r.id) !== String(rowId));
  renderCoprodottiRows();
}

function renderCoprodottiRows() {
  const wrap = document.getElementById("coprodotti-wrap");
  if (!wrap) return;

  if (!coprodottiRows.length) {
    wrap.innerHTML = `<div class="form-help">Nessun coprodotto inserito.</div>`;
    return;
  }

  wrap.innerHTML = coprodottiRows
    .map((row) => {
      const prodotto = prodottiCache.find((p) => String(p.id) === String(row.prodotto_id)) || null;
      const umDefault = row.unita_misura || prodotto?.unita_misura || "";

      return `
        <div class="card menu-card" data-coprodotto-id="${escapeAttr(row.id)}">
          <div class="form-grid">

            <div class="form-group">
              <label>Prodotto</label>
              <div class="cop-search-wrap" style="position:relative;">
                <input class="input cop-search" type="text" autocomplete="off"
                  placeholder="Scrivi per cercare o creare..."
                  value="${escapeAttr(prodotto ? String(prodotto.nome) : "")}"
                  ${savedLotto ? "readonly" : ""} />
                <input type="hidden" data-field="prodotto_id" value="${escapeAttr(String(row.prodotto_id ?? ""))}" />
                <div class="cop-suggest" style="display:none;position:absolute;left:0;right:0;top:100%;z-index:30;background:#fff;border:1px solid #e2e8f0;border-radius:0 0 10px 10px;max-height:220px;overflow:auto;box-shadow:0 8px 24px rgba(0,0,0,.12);"></div>
              </div>
            </div>

            <div class="form-group">
              <label>Quantità</label>
              <input class="input"
                type="number"
                min="0"
                step="0.001"
                data-field="quantita"
                value="${escapeAttr(String(row.quantita ?? ""))}"
                placeholder="Es: 0.500"
                ${savedLotto ? "readonly" : ""} />
            </div>

            <div class="form-group">
              <label>UM</label>
              <input class="input"
                type="text"
                data-field="unita_misura"
                value="${escapeAttr(String(umDefault || ""))}"
                placeholder="Es: kg"
                ${savedLotto ? "readonly" : ""} />
            </div>

            <div class="form-group">
              <label>Scadenza</label>
              <input class="input"
                type="date"
                data-field="data_scadenza"
                value="${escapeAttr(String(row.data_scadenza || ""))}"
                ${savedLotto ? "readonly" : ""} />
            </div>

            <div class="form-group">
              <label>Note</label>
              <input class="input"
                type="text"
                data-field="note"
                value="${escapeAttr(String(row.note ?? ""))}"
                placeholder="Es: Per salsa / evento..."
                ${savedLotto ? "readonly" : ""} />
            </div>

          </div>

          <div class="form-actions">
            <button type="button"
              class="app-button secondary"
              data-action="remove-coprodotto"
              ${savedLotto ? "disabled" : ""}>
              Rimuovi
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  bindCoprodottoAutocomplete();
}

// Autocomplete di ricerca prodotto per ogni riga coprodotto
function bindCoprodottoAutocomplete() {
  if (savedLotto) return;
  const wrap = document.getElementById("coprodotti-wrap");
  if (!wrap) return;
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  wrap.querySelectorAll(".cop-search-wrap").forEach((box) => {
    const input = box.querySelector(".cop-search");
    const hidden = box.querySelector('[data-field="prodotto_id"]');
    const sug = box.querySelector(".cop-suggest");
    const card = box.closest("[data-coprodotto-id]");
    const rowId = card?.getAttribute("data-coprodotto-id");
    if (!input || input.dataset.bound === "1") return;
    input.dataset.bound = "1";

    const setRow = (prodId, um) => {
      const idx = coprodottiRows.findIndex((r) => String(r.id) === String(rowId));
      if (idx < 0) return;
      coprodottiRows[idx].prodotto_id = prodId ? String(prodId) : "";
      if (um && !coprodottiRows[idx].unita_misura) coprodottiRows[idx].unita_misura = um;
    };

    const chiudi = () => { sug.style.display = "none"; sug.innerHTML = ""; };

    input.addEventListener("input", () => {
      const q = norm(input.value.trim());
      hidden.value = ""; setRow("", null);
      if (q.length < 1) { chiudi(); return; }
      // per parole, in qualunque ordine: "base guacamole" trova "base avocado per guacamole"
      const parole = q.split(/\s+/).filter((w) => w.length > 1);
      const ris = prodottiCache.filter((p) => {
        const nn = norm(p.nome);
        return nn.includes(q) || (parole.length > 0 && parole.every((w) => nn.includes(w)));
      }).slice(0, 12);
      let html = ris.map((p) =>
        `<div class="cop-opt" data-id="${escapeAttr(String(p.id))}" data-um="${escapeAttr(String(p.unita_misura || ""))}" data-nome="${escapeAttr(String(p.nome))}" style="padding:9px 12px;cursor:pointer;font-size:14px;border-bottom:1px solid #f1f5f9;">${escapeHtml(p.nome)}</div>`
      ).join("");
      html += `<div class="cop-crea" style="padding:9px 12px;cursor:pointer;font-size:14px;font-weight:700;color:#0E5A7A;">➕ Crea nuovo: "${escapeHtml(input.value.trim())}"</div>`;
      sug.innerHTML = html;
      sug.style.display = "block";

      sug.querySelectorAll(".cop-opt").forEach((opt) => {
        opt.onmousedown = (e) => {
          e.preventDefault();
          input.value = opt.dataset.nome;
          hidden.value = opt.dataset.id;
          setRow(opt.dataset.id, opt.dataset.um);
          chiudi();
        };
      });
      const creaEl = sug.querySelector(".cop-crea");
      if (creaEl) creaEl.onmousedown = async (e) => {
        e.preventDefault();
        const nuovo = await creaProdottoCoprodottoInline(input.value.trim());
        if (nuovo) {
          input.value = nuovo.nome;
          hidden.value = String(nuovo.id);
          setRow(nuovo.id, nuovo.unita_misura);
        }
        chiudi();
      };
    });

    input.addEventListener("blur", () => setTimeout(chiudi, 150));
  });
}

async function creaProdottoCoprodottoInline(nome) {
  if (!nome || nome.length < 2) { alert("Scrivi almeno il nome."); return null; }
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const um = (prompt("Unità di misura (kg, gr, pz, lt):", "kg") || "kg").trim();
  const { data, error } = await supabase.from("prodotti")
    .insert({ azienda_id: aziendaId, nome: nome, descrizione: nome, unita_misura: um, um: um, attivo: true })
    .select("id, nome, unita_misura").maybeSingle();
  if (error || !data) { alert("Errore creazione: " + (error?.message || "sconosciuto")); return null; }
  prodottiCache.push(data);
  prodottiCache.sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
  return data;
}

async function creaNuovoProdottoCoprodotto(rowId, selectEl) {
  const nome = prompt("Nome del nuovo prodotto (coprodotto):");
  if (!nome || !nome.trim()) { selectEl.value = ""; return; }
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const um = prompt("Unità di misura (kg, pz, lt...):", "kg") || "kg";
  const { data, error } = await supabase.from("prodotti")
    .insert({ azienda_id: aziendaId, nome: nome.trim(), unita_misura: um.trim(), attivo: true })
    .select("id, nome, unita_misura").maybeSingle();
  if (error || !data) { alert("Errore creazione prodotto: " + (error?.message || "sconosciuto")); selectEl.value = ""; return; }
  prodottiCache.push(data);
  prodottiCache.sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
  const row = coprodottiRows.find(r => String(r.id) === String(rowId));
  if (row) { row.prodotto_id = String(data.id); if (!row.unita_misura) row.unita_misura = data.unita_misura; }
  renderCoprodottiRows();
}

function onCoprodottiChange(e) {
  const selNuovo = e.target;
  if (selNuovo?.getAttribute && selNuovo.getAttribute("data-field") === "prodotto_id" && selNuovo.value === "__nuovo__") {
    const cardN = selNuovo.closest("[data-coprodotto-id]");
    if (cardN) { creaNuovoProdottoCoprodotto(cardN.getAttribute("data-coprodotto-id"), selNuovo); return; }
  }
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  const card = target.closest("[data-coprodotto-id]");
  if (!card) return;

  const rowId = card.getAttribute("data-coprodotto-id");
  if (!rowId) return;

  const idx = coprodottiRows.findIndex((r) => String(r.id) === String(rowId));
  if (idx < 0) return;

  const field = target.getAttribute("data-field");
  if (!field) return;

  if (savedLotto) return;

  if (field === "prodotto_id" && target instanceof HTMLSelectElement) {
    coprodottiRows[idx].prodotto_id = (target.value || "").toString();
    const prodotto = prodottiCache.find((p) => String(p.id) === String(coprodottiRows[idx].prodotto_id)) || null;
    if (prodotto && !coprodottiRows[idx].unita_misura) {
      coprodottiRows[idx].unita_misura = prodotto.unita_misura || "kg";
    }
    renderCoprodottiRows();
    return;
  }

  if (field === "quantita" && target instanceof HTMLInputElement) {
    coprodottiRows[idx].quantita = target.value ?? "";
    return;
  }

  if (field === "unita_misura" && target instanceof HTMLInputElement) {
    coprodottiRows[idx].unita_misura = target.value ?? "";
    return;
  }

  if (field === "data_scadenza" && target instanceof HTMLInputElement) {
    coprodottiRows[idx].data_scadenza = target.value ?? "";
    return;
  }

  if (field === "note" && target instanceof HTMLInputElement) {
    coprodottiRows[idx].note = target.value ?? "";
    return;
  }
}

function onCoprodottiClick(e) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  const btn = target.closest("[data-action]");
  if (!btn) return;

  const action = btn.getAttribute("data-action");
  const card = btn.closest("[data-coprodotto-id]");
  if (!card) return;

  const rowId = card.getAttribute("data-coprodotto-id");
  if (!rowId) return;

  if (action === "remove-coprodotto") {
    if (savedLotto) return;
    removeCoprodottoRow(rowId);
  }
}

/* ========================================================= */
/* RESA / TOTALI */
/* ========================================================= */

function recalcResaUI() {
  const resaTeoEl = document.getElementById("resa-teorica");
  const pesoRealeEl = document.getElementById("prod-peso-reale");
  const pesoAllocEl = document.getElementById("peso-allocato");
  const diffEl = document.getElementById("peso-differenza");
  const scartoEl = document.getElementById("resa-scarto");
  const moltEl = document.getElementById("moltiplicatore");

  if (!resaTeoEl || !pesoRealeEl || !pesoAllocEl || !diffEl || !scartoEl || !moltEl) return;

  const resaTeoKg = getResaTeoricaKg();
  const pesoRealeKg = getPesoRealeKg();
  const confezionatoKg = getTotaleConfezionatoKg();

  const diffKg = pesoRealeKg - confezionatoKg;
  const scartoKg = resaTeoKg == null ? null : resaTeoKg - pesoRealeKg;
  const moltiplicatore = getMoltiplicatoreRicetta();

  if (resaTeoEl.dataset.manuale !== "1") {
    resaTeoEl.value = resaTeoKg == null ? "" : formatNumber(resaTeoKg);
  }
  pesoAllocEl.value = `${formatNumber(confezionatoKg)} kg`;
  const rimEl = document.getElementById("rimanenza-conf");
  if (rimEl) {
    if (!(pesoRealeKg > 0)) {
      rimEl.style.background = "#f1f5f9"; rimEl.style.color = "#334155";
      rimEl.textContent = "Inserisci la resa per vedere quanto resta da confezionare";
    } else {
      const resto = Math.round((pesoRealeKg - confezionatoKg) * 1000) / 1000;
      const col = resto > 0.001 ? ["#fef2f2", "#b91c1c"] : resto < -0.001 ? ["#fff7ed", "#c2410c"] : ["#f0fdf4", "#15803d"];
      rimEl.style.background = col[0]; rimEl.style.color = col[1];
      rimEl.innerHTML = "Resa " + formatNumber(pesoRealeKg) + " kg · confezionato " + formatNumber(confezionatoKg) + " kg<br>"
        + (resto > 0.001 ? "📦 Da confezionare: <span style=\"font-size:18px;\">" + formatNumber(resto) + " kg</span>"
          : resto < -0.001 ? "⚠️ Confezionato più della resa: " + formatNumber(-resto) + " kg in più"
          : "✅ Tutto confezionato");
    }
  }
  diffEl.value = `${formatNumber(diffKg)} kg`;
  scartoEl.value = scartoKg == null ? "" : `${formatNumber(scartoKg)} kg`;
  moltEl.value = `${formatNumber(moltiplicatore)} x`;

  // Avviso "manca la resa": compare quando c'è un peso reale ma la resa non c'è → moltiplicatore bloccato a 1
  const avvisoEl = document.getElementById("molt-avviso");
  if (avvisoEl) {
    const resaMancante = (resaTeoKg == null || resaTeoKg <= 0);
    const haPesoReale = Number.isFinite(pesoRealeKg) && pesoRealeKg > 0;
    avvisoEl.style.display = (resaMancante && haPesoReale) ? "block" : "none";
    moltEl.style.color = (resaMancante && haPesoReale) ? "#b45309" : "";
  }
}

function getResaTeoricaKg() {
  // la resa teorica non si scrive piu': e' quella della ricetta, affinata con la media dei lotti (se ce ne sono almeno 3)
  if (!ricettaSelezionata) return null;
  if (ricettaSelezionata.resa_teorica == null) return null;

  const v = toNumber(ricettaSelezionata.resa_teorica);
  const u = (ricettaSelezionata.resa_unita || "kg").toString().toLowerCase().trim();

  const kg = (u === "g" || u === "gr" || u === "grammi") ? v / 1000 : v;
  const f = Number(ricettaSelezionata.fattore_resa) > 0 && Number(ricettaSelezionata.fattore_n) >= 3 ? Number(ricettaSelezionata.fattore_resa) : 1;
  return kg * f;
}

// peso atteso di questo lotto = quello calcolato dalle dosi usate (Planning o "Quanto ne devo fare"): serve a misurare la resa vera
function resaAttesaKg() {
  const s = window.__rfScalaResa;
  if (!s || !(s.kg > 0) || !ricettaSelezionata?.id) return null;
  return s.ricetta == null || String(s.ricetta) === String(ricettaSelezionata.id) ? s.kg : null;
}

function getPesoRealeKg() {
  const el = document.getElementById("prod-peso-reale");
  const raw = (el?.value ?? "").toString().trim();
  // anche piu' pesate scritte di fila: "3,944 + 3,894 + 1,9"
  const n = raw.split("+").map((x) => parseFloat(String(x).trim().replace(",", ".")) || 0).reduce((a, b) => a + b, 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function getMoltiplicatoreRicetta() {
  const teo = getResaTeoricaKg();
  const reale = getPesoRealeKg();
  if (teo == null || teo <= 0) return 1;
  if (!Number.isFinite(reale) || reale <= 0) return 1;
  return reale / teo;
}

function getTotaleConfezionatoKg() {
  let tot = 0;

  for (const r of confezioniRows) {
    // il peso scritto a mano vince: e' quello pesato davvero
    const porz = porzioniCache.find((p) => String(p.id) === String(r.porzione_id))
              || porzioniCache.find((p) => p.label === r.confezione_label) || null;
    const pesoKg = toNumber(r.peso_kg) > 0
      ? toNumber(r.peso_kg)
      : (porz ? toKg(porz.peso_porzione, porz.unita_misura) : 0);
    if (!(pesoKg > 0)) continue;

    const pezzi = Math.max(0, Math.floor(toNumber(r.pezzi_per_confezione) || 1));
    const numConf = Math.max(0, Math.floor(toNumber(r.numero_confezioni) || 0));

    if (pezzi <= 0 || numConf <= 0) continue;

    tot += (toNumber(r.peso_kg) > 0 ? toNumber(r.peso_kg) : pesoKg * pezzi) * numConf;
  }

  return tot;
}

/* ========================================================= */
/* MODAL: VEDI RICETTA */
/* ========================================================= */

async function apriModalRicetta() {
  if (!ricettaSelezionata?.id) return;

  const backdrop = document.getElementById("prod-modal-backdrop");
  const title = document.getElementById("prod-modal-title");
  const body = document.getElementById("prod-modal-body");
  if (!backdrop || !title || !body) return;

  title.innerText = `📖 ${ricettaSelezionata.nome || "Ricetta"}`;
  body.innerHTML = `<div class="form-help">Caricamento...</div>`;
  backdrop.style.display = "block";

  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;

  const [ingRes, fasiRes, ricRes] = await Promise.all([
    supabase
      .from("ricetta_ingredienti")
      .select("*")
      .eq("azienda_id", aziendaId)
      .eq("ricetta_id", ricettaSelezionata.id)
      .order("ordine"),
    supabase
      .from("ricette_preparazione_fasi")
      .select("*")
      .eq("azienda_id", aziendaId)
      .eq("ricetta_id", ricettaSelezionata.id)
      .order("ordine"),
    supabase
      .from("ricette")
      .select("descrizione, note_procedimento, impiattamento, disegno_url, schizzo_url, foto_url")
      .eq("azienda_id", aziendaId)
      .eq("id", ricettaSelezionata.id)
      .maybeSingle()
  ]);

  const ingredienti = ingRes.data || [];
  const fasi = fasiRes.data || [];
  const ricettaDett = ricRes.data || null;

  if (!ricettaDett) {
    body.innerHTML = `<div class="form-help">Ricetta non disponibile (permessi/RLS o record mancante).</div>`;
    return;
  }

  body.innerHTML = `
    <div style="display:grid; gap:12px;">

      ${renderComeDeveVenire(ricettaDett)}

      ${(ricettaDett.descrizione || ricettaDett.note_procedimento) ? `
        <div class="card">
          <div class="form-group">
            <label>Note</label>
            ${ricettaDett.descrizione ? `<div>${escapeHtml(ricettaDett.descrizione)}</div>` : ""}
            ${ricettaDett.note_procedimento ? `<div style="margin-top:8px;">${escapeHtml(ricettaDett.note_procedimento)}</div>` : ""}
          </div>
        </div>
      ` : ""}

      ${(() => {
        // ogni fase con le sue grammature: non serve riaprire la ricetta per sapere quanto mettere
        const nomeIng = (i) => escapeHtml(i.nome_ingrediente || i.nome || i.nome_prodotto || "Ingrediente");
        const ingFase = (id) => ingredienti.filter((i) => i.fase_id === id);
        const senzaFase = ingredienti.filter((i) => !i.fase_id || !fasi.some((f) => f.id === i.fase_id));
        const riga = (i) => `<li style="display:flex; justify-content:space-between; gap:10px; padding:5px 0; border-bottom:1px solid #f1f5f9;"><span>${nomeIng(i)}</span><b style="white-space:nowrap;">${escapeHtml([i.qta ?? i.quantita ?? "", i.unita ?? i.unita_misura ?? ""].filter((x) => x !== "" && x !== null).join(" ").replace(/\.000\b/, ""))}</b></li>`;
        const meta = (f) => [f.temperatura ? `🌡 ${escapeHtml(f.temperatura)} °C` : "", f.durata_min ? `⏱ ${f.durata_min >= 60 ? (Math.round(f.durata_min / 6) / 10).toString().replace(".", ",") + " h" : f.durata_min + " min"}` : "", f.giorni_prima ? `📅 ${f.giorni_prima} ${f.giorni_prima === 1 ? "giorno" : "giorni"} prima` : ""].filter(Boolean).join(" · ");
        return `
          ${senzaFase.length ? `<div class="card"><div class="form-group"><label style="font-size:15px;">Ingredienti</label>
            <ul style="margin:0; padding:0; list-style:none;">${senzaFase.map(riga).join("")}</ul></div></div>` : ""}
          ${fasi.length ? fasi.map((f) => {
            const ii = ingFase(f.id);
            return `<div class="card" style="padding:14px;">
              <div style="font-weight:800; font-size:18px;">${escapeHtml(f.ordine ?? "")}. ${escapeHtml(f.nome_fase || "Fase")}</div>
              ${meta(f) ? `<div style="color:#64748b; font-size:15px; margin-top:3px;">${meta(f)}</div>` : ""}
              ${ii.length ? `<ul style="margin:10px 0 0; padding:10px 12px; list-style:none; background:#f8fafc; border-radius:10px;">${ii.map(riga).join("")}</ul>` : ""}
              ${f.descrizione_operativa ? `<div style="margin-top:10px; font-size:18px; line-height:1.5;">${escapeHtml(f.descrizione_operativa)}</div>` : ""}
            </div>`;
          }).join("") : `<div class="card"><div class="form-help">Nessuna fase disponibile</div></div>`}`;
      })()}

    </div>
  `;
}

function chiudiModalRicetta() {
  const backdrop = document.getElementById("prod-modal-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

function formatQta(i) {
  const q = i.qta ?? i.quantita ?? i.qta_ingrediente ?? "";
  const u = i.unita ?? i.unita_misura ?? "";
  const out = [q, u].filter(Boolean).join(" ");
  return out ? `— ${escapeHtml(out)}` : "";
}

/* ========================================================= */
/* SCHEDA TECNICA */
/* ========================================================= */

function renderSchedaTecnica() {
  const body = document.getElementById("prod-tech-body");
  if (!body) return;

  body.innerHTML = `
    <div style="display:grid; gap:12px;">

      <div class="card">
        <div class="form-group">
          <label>Obiettivo</label>
          <div class="form-help">
            Registrare un lotto di produzione tracciato, con confezionamento a porzionature, coprodotti, firma operatore, movimenti magazzino e stampa etichette.
          </div>
        </div>
      </div>

      <div class="card">
        <div class="form-group">
          <label>Flusso operativo</label>
          <ol style="margin:0; padding-left:18px;">
            <li>Seleziona la ricetta (autocomplete) e, se serve, apri “Vedi ricetta”.</li>
            <li>Inserisci il <b>peso reale totale</b> (kg).</li>
            <li>Compila i dati lotto (data, PIN operatore, note).</li>
            <li>Seleziona lo <b>scenario conservazione</b> per calcolare scadenza e mostrare temperatura/fasi.</li>
            <li>Inserisci le righe di <b>confezionamento</b> (porzionatura, pezzi per confezione, numero confezioni, note).</li>
            <li>Inserisci eventuali <b>coprodotti</b>.</li>
            <li>Registra produzione: lotto firmato, righe inserite, movimenti magazzino generati, log HACCP (se tabella presente).</li>
            <li>Stampa etichette: 1 etichetta per confezione (numero confezioni).</li>
          </ol>
        </div>
      </div>

      <div class="card">
        <div class="form-group">
          <label>Logica resa</label>
          <div class="form-help">
            <b>Resa teorica</b> è la resa del batch base della ricetta (ricette_output).<br>
            <b>Moltiplicatore</b> = peso reale / resa teorica → scala lo scarico ingredienti.<br>
            <b>Totale confezionato</b> = somma righe confezionamento (kg).<br>
            <b>Differenza</b> = peso reale - confezionato (solo informativa).
          </div>
        </div>
      </div>

      <div class="card">
        <div class="form-group">
          <label>Magazzino automatico</label>
          <div class="form-help">
            1) Scarico ingredienti (ricetta_ingredienti × moltiplicatore).<br>
            2) Carico prodotto finito (totale kg confezionato, suddiviso per righe confezione).<br>
            3) Carico coprodotti (quantità/UM inserite).<br>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="form-group">
          <label>HACCP / Tracciabilità</label>
          <div class="form-help">
            Il lotto è univoco (codice_lotto trigger). La firma avviene tramite PIN operatore (firmato_at).<br>
            Se esiste la tabella <b>produzione_eventi_log</b>, vengono registrati eventi di processo (best-effort).
          </div>
        </div>
      </div>

    </div>
  `;
}

function apriSchedaTecnica() {
  const backdrop = document.getElementById("prod-tech-backdrop");
  if (backdrop) backdrop.style.display = "block";
}

function chiudiSchedaTecnica() {
  const backdrop = document.getElementById("prod-tech-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

/* ========================================================= */
/* STAMPA SCHEDA PRODUZIONE (anteprima A4 browser)           */
/* ========================================================= */
async function stampaSchedaProduzione() {
  if (!ricettaSelezionata?.id) { alert("Seleziona prima una ricetta."); return; }
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const azienda = window.state?.azienda;

  const [ingRes, fasiRes] = await Promise.all([
    supabase.from("ricetta_ingredienti").select("*").eq("azienda_id", aziendaId).eq("ricetta_id", ricettaSelezionata.id).order("ordine"),
    supabase.from("ricette_preparazione_fasi").select("*").eq("azienda_id", aziendaId).eq("ricetta_id", ricettaSelezionata.id).order("ordine"),
  ]);
  const ingredienti = ingRes.data || [];
  const fasi = fasiRes.data || [];

  const molt = getMoltiplicatoreRicetta();
  const dataProd = document.getElementById("prod-data")?.value || new Date().toISOString().slice(0, 10);
  const dataFmt = new Date(dataProd).toLocaleDateString("it-IT");
  const lotto = (document.getElementById("prod-lotto")?.value || "").trim() || "—";
  const note = (document.getElementById("prod-note-lotto")?.value || "").trim();
  const operatore = (document.getElementById("prod-operatore-info")?.innerText || "").replace(/nessun operatore identificato/i, "").trim() || "—";
  const resaTeo = getResaTeoricaKg();
  const pesoReale = getPesoRealeKg();

  const righeIng = ingredienti.length ? ingredienti.map((i) => {
    const base = Number(i.qta ?? i.quantita ?? i.qta_ingrediente ?? 0);
    const um = i.unita_misura || i.um || "";
    const nome = i.nome_ingrediente || i.nome || i.nome_prodotto || "Ingrediente";
    const scaled = base * (Number.isFinite(molt) && molt > 0 ? molt : 1);
    return `<tr style="border-bottom:1px solid #e5e7eb;">
      <td style="padding:8px;text-align:center;font-size:16px;">☐</td>
      <td style="padding:8px;">${escapeHtml(nome)}</td>
      <td style="padding:8px;text-align:right;font-weight:700;font-size:15px;">${formatNumber(scaled)} ${escapeHtml(um)}</td>
      <td style="padding:8px;text-align:right;color:#94a3b8;font-size:12px;">${formatNumber(base)} ${escapeHtml(um)}</td>
    </tr>`;
  }).join("") : `<tr><td colspan="4" style="padding:12px;color:#64748b;">Nessun ingrediente in ricetta</td></tr>`;

  const listaFasi = fasi.length
    ? `<ol style="margin:0;padding-left:20px;">${fasi.map((f) => `<li style="margin-bottom:10px;">☐ &nbsp;${escapeHtml(f.nome_fase || f.testo || f.descrizione || "Fase")}</li>`).join("")}</ol>`
    : `<div style="color:#64748b;">Nessuna fase registrata</div>`;

  const moltInfo = (Number.isFinite(molt) && Math.abs(molt - 1) > 0.001)
    ? `<div class="meta-item"><div class="meta-label">Moltiplicatore</div><div class="meta-value">${formatNumber(molt)} x</div></div>`
    : "";

  const win = window.open("", "_blank");
  if (!win) { alert("Consenti i popup del browser per vedere l'anteprima di stampa."); return; }
  win.document.write(`<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
    <title>Scheda produzione — ${escapeHtml(ricettaSelezionata.nome || "")}</title>
    <style>
      * { box-sizing:border-box; margin:0; padding:0; font-family:Arial,sans-serif; }
      body { padding:32px; color:#1a1a2e; }
      h1 { font-size:22px; margin-bottom:2px; }
      .sub { font-size:13px; color:#64748b; margin-bottom:20px; }
      .meta { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:22px; }
      .meta-item { background:#f8fafc; border:1px solid #e5e7eb; border-radius:8px; padding:10px; }
      .meta-label { font-size:10px; text-transform:uppercase; color:#64748b; letter-spacing:1px; }
      .meta-value { font-size:15px; font-weight:700; margin-top:3px; }
      h2 { font-size:14px; text-transform:uppercase; letter-spacing:1px; color:#0E5A7A; margin:20px 0 10px; border-bottom:2px solid #0E5A7A; padding-bottom:4px; }
      table { width:100%; border-collapse:collapse; font-size:13px; }
      th { background:#0E5A7A; color:white; padding:8px; text-align:left; font-size:11px; text-transform:uppercase; }
      th.r, td.r { text-align:right; }
      .note-box { background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:10px 12px; font-size:13px; margin-top:10px; }
      .firma-box { margin-top:44px; display:flex; justify-content:space-between; gap:40px; }
      .firma-line { border-top:1px solid #1a1a2e; width:220px; text-align:center; padding-top:6px; font-size:11px; color:#64748b; }
      @media print { .no-print { display:none; } body { padding:12px; } }
    </style></head><body>
    <div class="no-print" style="text-align:center;padding:12px;background:#f8fafc;margin-bottom:16px;border-radius:8px;">
      <button onclick="window.print()" style="background:#0E5A7A;color:white;border:none;padding:10px 24px;border-radius:8px;font-size:14px;cursor:pointer;">🖨️ Stampa / Salva PDF</button>
    </div>
    <h1>Scheda di produzione</h1>
    <div class="sub">${escapeHtml(azienda?.nome || "")}</div>
    <div class="meta">
      <div class="meta-item"><div class="meta-label">Ricetta</div><div class="meta-value">${escapeHtml(ricettaSelezionata.nome || "—")}</div></div>
      <div class="meta-item"><div class="meta-label">Data produzione</div><div class="meta-value">${dataFmt}</div></div>
      <div class="meta-item"><div class="meta-label">Lotto</div><div class="meta-value">${escapeHtml(lotto)}</div></div>
      <div class="meta-item"><div class="meta-label">Operatore</div><div class="meta-value">${escapeHtml(operatore)}</div></div>
      ${resaTeo ? `<div class="meta-item"><div class="meta-label">Resa teorica</div><div class="meta-value">${formatNumber(resaTeo)} kg</div></div>` : ""}
      ${pesoReale ? `<div class="meta-item"><div class="meta-label">Peso reale</div><div class="meta-value">${formatNumber(pesoReale)} kg</div></div>` : ""}
      ${moltInfo}
    </div>
    ${note ? `<div class="note-box"><b>Note / destinatario:</b> ${escapeHtml(note)}</div>` : ""}
    <h2>Ingredienti da preparare</h2>
    <table>
      <thead><tr><th style="width:34px;"></th><th>Ingrediente</th><th class="r">Q.tà produzione</th><th class="r">Base ricetta</th></tr></thead>
      <tbody>${righeIng}</tbody>
    </table>
    <h2>Fasi di preparazione</h2>
    ${listaFasi}
    <div class="firma-box">
      <div class="firma-line">Preparato da (firma)</div>
      <div class="firma-line">Controllo (firma)</div>
    </div>
  </body></html>`);
  win.document.close();
  try { win.document.body.insertAdjacentHTML("beforeend", '<button onclick="window.close()" class="rf-no-print" style="position:fixed;top:10px;right:10px;z-index:999;background:#0E5A7A;color:#fff;border:none;border-radius:999px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,.25);">✕ Chiudi</button><style>@media print{.rf-no-print{display:none!important}}</style>'); } catch(e) {}
}

/* ========================================================= */
/* EVENTS */
/* ========================================================= */

async function stampaEtichettaProduzione() {
  if (!ricettaSelezionata?.id) { alert("Seleziona prima una ricetta."); return; }
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const azienda = window.state?.azienda;
  const sedeNome = window.state?.sedeAttiva?.nome || azienda?.nome || "";

  const { data: ric } = await supabase
    .from("ricette")
    .select("nome, shelf_life_giorni, shelf_life_tipo, allergeni")
    .eq("id", ricettaSelezionata.id)
    .maybeSingle();

  const nome = ric?.nome || ricettaSelezionata.nome || "Prodotto";
  const dataProd = document.getElementById("prod-data")?.value || new Date().toISOString().slice(0, 10);
  const dataFmt = new Date(dataProd).toLocaleDateString("it-IT");
  const lotto = (document.getElementById("prod-lotto")?.value || "").trim() || "________";
  const note = (document.getElementById("prod-note-lotto")?.value || "").trim();
  const operatore = (document.getElementById("prod-operatore-info")?.innerText || "").replace(/nessun operatore identificato/i, "").trim() || "____________";

  let scadenza = "____ / ____ / ________";
  if (ric?.shelf_life_giorni) {
    const d = new Date(dataProd);
    d.setDate(d.getDate() + Number(ric.shelf_life_giorni));
    scadenza = d.toLocaleDateString("it-IT");
  }
  const conservazione = ric?.shelf_life_tipo ? escapeHtml(ric.shelf_life_tipo) : "____________";

  let allergeniTxt = "—";
  if (Array.isArray(ric?.allergeni) && ric.allergeni.length) {
    allergeniTxt = ric.allergeni.map((a) => (typeof a === "string" ? a : (a?.nome || a?.label || ""))).filter(Boolean).join(", ");
  }

  const copie = Math.max(1, Math.min(40, parseInt(prompt("Quante etichette vuoi stampare?", "1"), 10) || 1));

  const etichetta = `
    <div class="lbl">
      <div class="lbl-name">${escapeHtml(nome)}</div>
      <div class="lbl-sede">${escapeHtml(sedeNome)}</div>
      <div class="lbl-row"><span>Lotto</span><b>${escapeHtml(lotto)}</b></div>
      <div class="lbl-row"><span>Prodotto il</span><b>${dataFmt}</b></div>
      <div class="lbl-row"><span>Consumare entro</span><b>${scadenza}</b></div>
      <div class="lbl-row"><span>Conservazione</span><b>${conservazione}</b></div>
      <div class="lbl-aller"><span>Allergeni:</span> ${escapeHtml(allergeniTxt)}</div>
      ${note ? `<div class="lbl-note">${escapeHtml(note)}</div>` : ""}
      <div class="lbl-row"><span>Operatore</span><b>${escapeHtml(operatore)}</b></div>
    </div>`;

  const win = window.open("", "_blank");
  if (!win) { alert("Consenti i popup del browser per vedere l'anteprima."); return; }
  win.document.write(`<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
    <title>Etichetta — ${escapeHtml(nome)}</title>
    <style>
      * { box-sizing:border-box; margin:0; padding:0; font-family:Arial,sans-serif; }
      body { padding:16px; background:#f1f5f9; }
      .grid { display:flex; flex-wrap:wrap; gap:8px; }
      .lbl { width:88mm; border:1.5px solid #1a1a2e; border-radius:6px; padding:8px 10px; background:white; }
      .lbl-name { font-size:17px; font-weight:800; color:#0E5A7A; line-height:1.1; }
      .lbl-sede { font-size:10px; color:#64748b; margin-bottom:6px; text-transform:uppercase; letter-spacing:.5px; }
      .lbl-row { display:flex; justify-content:space-between; font-size:12px; padding:2px 0; border-bottom:1px dotted #cbd5e1; }
      .lbl-row span { color:#64748b; }
      .lbl-aller { font-size:11px; margin-top:5px; background:#fff7ed; border:1px solid #fed7aa; border-radius:4px; padding:3px 6px; }
      .lbl-aller span { font-weight:700; color:#9a3412; }
      .lbl-note { font-size:11px; font-style:italic; color:#334155; margin-top:4px; }
      @media print { body { padding:0; background:white; } .no-print { display:none; } .lbl { break-inside:avoid; } }
    </style></head><body>
    <div class="no-print" style="text-align:center;padding:10px;margin-bottom:12px;">
      <button onclick="window.print()" style="background:#0E5A7A;color:white;border:none;padding:10px 24px;border-radius:8px;font-size:14px;cursor:pointer;">🖨️ Stampa etichette</button>
    </div>
    <div class="grid">${etichetta.repeat(copie)}</div>
  </body></html>`);
  win.document.close();
  try { win.document.body.insertAdjacentHTML("beforeend", '<button onclick="window.close()" class="rf-no-print" style="position:fixed;top:10px;right:10px;z-index:999;background:#0E5A7A;color:#fff;border:none;border-radius:999px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,.25);">✕ Chiudi</button><style>@media print{.rf-no-print{display:none!important}}</style>'); } catch(e) {}
}

function bindEvents() {
  document.getElementById("btn-back")?.addEventListener("click", () => {
    window.location.hash = "#/produzione";
  });

  document.getElementById("btn-guida-preparazioni")?.addEventListener("click", apriGuidaPreparazioni);
  document.getElementById("btn-scheda-tecnica")?.addEventListener("click", apriSchedaTecnica);
  document.getElementById("btn-stampa-produzione")?.addEventListener("click", stampaSchedaProduzione);
  document.getElementById("btn-stampa-etichetta")?.addEventListener("click", stampaEtichettaProduzione);
  document.getElementById("prod-tech-close")?.addEventListener("click", chiudiSchedaTecnica);
  document.getElementById("prod-tech-backdrop")?.addEventListener("click", (e) => {
    if (e.target?.id === "prod-tech-backdrop") chiudiSchedaTecnica();
  });

  document.getElementById("btn-vedi-ricetta")?.addEventListener("click", apriModalRicetta);
  document.getElementById("btn-calcola-stadi")?.addEventListener("click", calcolaStadi);
  document.getElementById("stadio-da")?.addEventListener("change", () => { aggiornaHelpQuantita(); calcolaStadi(); ricaricaFasiPerStadio(); });
  document.getElementById("stadio-a")?.addEventListener("change", () => { calcolaStadi(); ricaricaFasiPerStadio(); });
  document.getElementById("stadio-qta")?.addEventListener("change", calcolaStadi);

  document.getElementById("prod-modal-close")?.addEventListener("click", chiudiModalRicetta);
  document.getElementById("prod-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target?.id === "prod-modal-backdrop") chiudiModalRicetta();
  });

  document.getElementById("prod-conservazione")?.addEventListener("change", () => {
    if (savedLotto) return;
    aggiornaScadenza();
  });

  document.getElementById("prod-data")?.addEventListener("change", () => {
    if (savedLotto) return;
    aggiornaScadenza();
  });

  document.getElementById("prod-peso-reale")?.addEventListener("input", () => {
    if (savedLotto) return;
    recalcResaUI();
    aggiornaBadgeTempiFasi();
  });

  document.getElementById("btn-add-confezione")?.addEventListener("click", () => {
    if (savedLotto) return;
    addConfezioneRow();
  });

  document.getElementById("confezioni-wrap")?.addEventListener("change", (e) => { onConfezioniChange(e); pianificaSalvataggioLottoAperto(); });
  document.getElementById("confezioni-wrap")?.addEventListener("input", (e) => { onConfezioniChange(e); pianificaSalvataggioLottoAperto(); });
  document.getElementById("confezioni-wrap")?.addEventListener("click", (e) => { onConfezioniClick(e); pianificaSalvataggioLottoAperto(); });
  document.getElementById("prod-peso-reale")?.addEventListener("input", () => pianificaSalvataggioLottoAperto());
  document.getElementById("btn-pesate-buste")?.addEventListener("click", aggiungiPesateBuste);
  // piu' pesate: "3,944 + 3,894 + 1,9" diventa il totale quando si esce dal campo
  document.getElementById("prod-peso-reale")?.addEventListener("change", (e) => {
    const v = String(e.target.value || "");
    if (!v.includes("+")) return;
    const tot = v.split("+").map((x) => Number(String(x).trim().replace(",", ".")) || 0).reduce((a, b) => a + b, 0);
    e.target.value = String(Math.round(tot * 1000) / 1000);
    e.target.dispatchEvent(new Event("input", { bubbles: true }));
  });
  document.getElementById("prod-scadenza")?.addEventListener("change", () => pianificaSalvataggioLottoAperto());

  document.getElementById("btn-add-coprodotto")?.addEventListener("click", () => {
    if (savedLotto) return;
    addCoprodottoRow();
  });

  document.getElementById("btn-add-fase-haccp")?.addEventListener("click", () => {
    if (savedLotto) return;
    aggiungiFaseHaccpManuale();
  });

  document.getElementById("coprodotti-wrap")?.addEventListener("change", (e) => onCoprodottiChange(e));
  document.getElementById("coprodotti-wrap")?.addEventListener("input", (e) => onCoprodottiChange(e));
  document.getElementById("coprodotti-wrap")?.addEventListener("click", (e) => onCoprodottiClick(e));

  document.getElementById("resa-teorica")?.addEventListener("input", (e) => {
    e.target.dataset.manuale = (e.target.value || "").trim() ? "1" : "0";
    recalcResaUI();
  });

  document.getElementById("prod-giorni-rapidi")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-gg]");
    if (!b || savedLotto) return;
    const dataProd = document.getElementById("prod-data")?.value;
    if (!dataProd) { alert("Imposta prima la data di produzione."); return; }
    const d = new Date(dataProd + "T00:00:00");
    d.setDate(d.getDate() + parseInt(b.dataset.gg));
    const scadEl = document.getElementById("prod-scadenza");
    if (scadEl) scadEl.value = d.toISOString().split("T")[0];
  });

  document.getElementById("btn-salva-produzione")?.addEventListener("click", salvaProduzione);
  document.getElementById("btn-salva-produzione-top")?.addEventListener("click", salvaProduzione);

  document.getElementById("btn-print-lotto")?.addEventListener("click", stampaEtichetteConfezioni);
  document.getElementById("btn-print-etichettatrice")?.addEventListener("click", stampaEtichetteSuEtichettatrice);
  document.getElementById("btn-rotolo")?.addEventListener("click", () => scegliFormatoEtichetta({ chiedi: true, salva: true }));
  document.getElementById("btn-print-coprodotti")?.addEventListener("click", stampaEtichetteCoprodotti);
  document.getElementById("btn-print-haccp")?.addEventListener("click", stampaRegistroHaccp);
}

/* ========================================================= */
/* VALIDAZIONE */
/* ========================================================= */

function raccogliDatiForm() {
  const dataProduzione = document.getElementById("prod-data")?.value || "";
  const scenarioId = document.getElementById("prod-conservazione")?.value || "";
  const scadenza = document.getElementById("prod-scadenza")?.value || "";
  const noteLotto = document.getElementById("prod-note-lotto")?.value || "";
  const pesoRealeKg = getPesoRealeKg();

  const confezioni = confezioniRows.map((r) => ({
    id: r.id,
    porzione_id: (r.porzione_id || "").toString(),
    pezzi_per_confezione: Math.max(0, Math.floor(toNumber(r.pezzi_per_confezione) || 1)),
    numero_confezioni: Math.max(0, Math.floor(toNumber(r.numero_confezioni) || 0)),
    note: (r.note || "").toString()
  }));

  const coprodotti = coprodottiRows.map((r) => ({
    ...r,
    prodotto_id: (r.prodotto_id || "").toString(),
    quantita: r.quantita,
    unita_misura: (r.unita_misura || "").toString(),
    data_scadenza: (r.data_scadenza || "").toString(),
    note: (r.note || "").toString()
  }));

  return {
    dataProduzione,
    scenarioId,
    scadenza,
    noteLotto,
    operatore: operatoreRisolto,
    pesoRealeKg,
    confezioni,
    coprodotti
  };
}

function validaForm(dati) {
  if (savedLotto) return "Produzione già registrata.";

  if (!ricettaSelezionata?.id) return "Seleziona una ricetta.";
  if (!dati.dataProduzione) return "Seleziona la data produzione.";
  if (!dati.operatore?.id) return "Inserisci un PIN operatore valido.";
  if (!dati.scenarioId) return "Seleziona lo scenario di conservazione.";
  if (!dati.scadenza) return "Scadenza non disponibile. Controlla conservazione e data produzione.";

  if (!Number.isFinite(dati.pesoRealeKg) || dati.pesoRealeKg <= 0) {
    return "Inserisci il peso totale reale (kg) > 0.";
  }

  if (!ricettaSelezionata?.prodotto_output_id) {
    return "La ricetta non ha un prodotto output associato (prodotto_output_id).";
  }

  const confezioniValide = (dati.confezioni || []).filter((c) => c.porzione_id && c.pezzi_per_confezione > 0 && c.numero_confezioni > 0);
  if (!confezioniValide.length) return "Inserisci almeno una confezione valida (porzionatura + pezzi + numero confezioni).";

  const totConfezionato = getTotaleConfezionatoKg();
  if (!Number.isFinite(totConfezionato) || totConfezionato <= 0) {
    return "Totale confezionato non valido. Controlla le righe confezionamento.";
  }

  const invalidCop = (dati.coprodotti || []).some((c) => {
    const hasProd = !!c.prodotto_id;
    if (!hasProd) return false;

    const q = toNumber(c.quantita);
    if (!Number.isFinite(q) || q <= 0) return true;
    if (!c.unita_misura) return true;
    if (!c.data_scadenza) return true;
    return false;
  });

  if (invalidCop) return "Compila correttamente i coprodotti (quantità > 0, UM e scadenza).";

  return null;
}


function getLottoRefId(lotto) {
  // Usa lotto_uuid se presente (tracciabilità universale), fallback su id.
  return lotto?.lotto_uuid ?? lotto?.id ?? null;
}

/* ========================================================= */
/* ========================================================= */
/* HACCP — FASI PRODUZIONE                                   */
/* ========================================================= */

/* Ricette "a gusti" (paninetti, cornetti, tramezzini): per ogni ricevimento chi lavora
   sceglie 3 gusti tra le ricette Aperitivi, almeno uno vegetariano e uno con pesce.
   La scelta resta sul lotto; le quantita' si dividono tra i gusti. */
async function sceltaGusti(ricettaId) {
  const sb = window.supabaseClient || window.supabase;
  const wrap = document.getElementById("haccp-fasi-wrap");
  if (!sb || !wrap) return;
  document.getElementById("rf-gusti")?.remove();
  const { data: ric } = await sb.from("ricette").select("gusti_tipologia, nome").eq("id", ricettaId).maybeSingle();
  if (!ric?.gusti_tipologia) return;
  const pref = ric.gusti_tipologia;
  const [{ data: opz }, lotto] = [await sb.from("ricette").select("id, nome, vegetariano, con_pesce")
      .eq("azienda_id", window.state?.azienda?.id).eq("attivo", true).ilike("nome", pref + " %").order("nome"), lottoCorrente()];
  let scelti = [], tot = null;
  if (lotto?.lotto_uuid) {
    const { data: lt } = await sb.from("produzione_lotti").select("gusti, quantita_output").eq("lotto_uuid", lotto.lotto_uuid).maybeSingle();
    scelti = (lt?.gusti || []).map(Number);
    tot = Number(lt?.quantita_output) || null;
  }
  const box = document.createElement("div");
  box.id = "rf-gusti";
  box.style.cssText = "background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:12px 14px;margin-bottom:12px;";
  const disegna = () => {
    const sel = (opz || []).filter((o) => scelti.includes(Number(o.id)));
    const okVeg = sel.some((o) => o.vegetariano), okPesce = sel.some((o) => o.con_pesce);
    box.innerHTML = `
      <div style="font-weight:800;font-size:15px;">🥪 ${escapeHtml(ric.nome)}: scegli 3 gusti</div>
      <div style="font-size:12.5px;color:#9a3412;margin:2px 0 8px;">Almeno uno 🌱 vegetariano e uno 🐟 con pesce.</div>
      ${(opz || []).map((o) => `
        <label style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #fde7d2;font-size:14px;">
          <input type="checkbox" data-g="${o.id}" ${scelti.includes(Number(o.id)) ? "checked" : ""}>
          <span style="flex:1;">${escapeHtml(String(o.nome).slice(pref.length + 1))}</span>
          ${o.vegetariano ? "<span title='vegetariano'>🌱</span>" : ""}${o.con_pesce ? "<span title='con pesce'>🐟</span>" : ""}
        </label>`).join("")}
      <div style="margin-top:8px;font-size:13px;font-weight:700;color:${sel.length === 3 && okVeg && okPesce ? "#166534" : "#9a3412"};">
        ${sel.length}/3 scelti${sel.length ? " · " + (okVeg ? "🌱 ok" : "manca il vegetariano") + " · " + (okPesce ? "🐟 ok" : "manca quello con pesce") : ""}
        ${sel.length === 3 && tot ? " · circa " + Math.ceil(tot / 3) + " pezzi per gusto" : ""}
      </div>`;
    box.querySelectorAll("[data-g]").forEach((c) => c.addEventListener("change", async () => {
      const id = Number(c.dataset.g);
      if (c.checked) { if (scelti.length >= 3) { c.checked = false; return alert("Massimo 3 gusti: togline uno prima."); } scelti.push(id); }
      else scelti = scelti.filter((x) => x !== id);
      if (lotto?.lotto_uuid) await sb.from("produzione_lotti").update({ gusti: scelti }).eq("lotto_uuid", lotto.lotto_uuid);
      disegna();
    }));
  };
  disegna();
  wrap.prepend(box);
}

/* Porzionatura carne: una sola ricetta, il taglio si sceglie qui (dai prodotti degli acquisti)
   con fornitore e lotto del fornitore. Il nome in etichetta diventa "<taglio> porzionato". */
window.__rfTaglio = null;
async function pannelloTaglio(ricettaId) {
  const sb = window.supabaseClient || window.supabase;
  const wrap = document.getElementById("haccp-fasi-wrap");
  document.getElementById("rf-taglio")?.remove();
  window.__rfTaglio = null;
  if (!sb || !wrap) return;
  const { data: ric } = await sb.from("ricette").select("taglio_da_scegliere").eq("id", ricettaId).maybeSingle();
  if (!ric?.taglio_da_scegliere) return;
  const az = window.state?.azienda?.id;
  const [{ data: prod }, lotto] = [await sb.from("prodotti").select("id, nome, nome_etichetta, allergeni, fornitore_preferito")
    .eq("azienda_id", az).order("nome").limit(3000), lottoCorrente()];
  let att = {};
  if (lotto?.lotto_uuid) {
    const { data: lt } = await sb.from("produzione_lotti").select("taglio_prodotto_id, taglio_nome, fornitore_materia, lotto_fornitore_materia").eq("lotto_uuid", lotto.lotto_uuid).maybeSingle();
    att = lt || {};
  }
  const nomeP = (p) => String(p.nome_etichetta || p.nome || "").trim();
  const box = document.createElement("div");
  box.id = "rf-taglio";
  box.style.cssText = "background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px 14px;margin-bottom:12px;";
  box.innerHTML = `
    <div style="font-weight:800;font-size:15px;">🥩 Taglio e provenienza</div>
    <label style="font-size:12px;font-weight:700;margin-top:6px;display:block;">Taglio (dai prodotti acquistati)</label>
    <input id="tg-nome" class="input" list="tg-prod" autocomplete="off" placeholder="Es: lombo di maiale" style="width:100%;" value="${escapeAttr(att.taglio_nome || "")}">
    <datalist id="tg-prod">${(prod || []).map((p) => `<option value="${escapeAttr(nomeP(p))}">`).join("")}</datalist>
    <div style="display:flex;gap:6px;margin-top:6px;">
      <div style="flex:1;"><label style="font-size:12px;font-weight:700;">Fornitore</label>
        <input id="tg-forn" class="input" style="width:100%;" value="${escapeAttr(att.fornitore_materia || "")}"></div>
      <div style="flex:1;"><label style="font-size:12px;font-weight:700;">Lotto del fornitore</label>
        <input id="tg-lotto" class="input" style="width:100%;" placeholder="dall'etichetta della carne" value="${escapeAttr(att.lotto_fornitore_materia || "")}"></div>
    </div>
    <div id="tg-esito" style="font-size:12px;color:#166534;font-weight:700;margin-top:6px;"></div>`;
  wrap.prepend(box);
  const salva = async () => {
    const n = box.querySelector("#tg-nome").value.trim();
    const p = (prod || []).find((x) => nomeP(x).toLowerCase() === n.toLowerCase());
    if (p && !box.querySelector("#tg-forn").value.trim() && p.fornitore_preferito) box.querySelector("#tg-forn").value = p.fornitore_preferito;
    window.__rfTaglio = n ? { nome: n, prodotto_id: p?.id || null, allergeni: p?.allergeni || [] } : null;
    box.querySelector("#tg-esito").textContent = n ? "In etichetta: " + n.charAt(0).toUpperCase() + n.slice(1) + " porzionato" : "";
    const lt = lottoCorrente();
    if (lt?.lotto_uuid) await sb.from("produzione_lotti").update({ taglio_nome: n || null, taglio_prodotto_id: p?.id || null,
      fornitore_materia: box.querySelector("#tg-forn").value.trim() || null, lotto_fornitore_materia: box.querySelector("#tg-lotto").value.trim() || null })
      .eq("lotto_uuid", lt.lotto_uuid);
  };
  box.querySelectorAll("input").forEach((i) => i.addEventListener("change", salva));
  if (att.taglio_nome) salva();
}

async function loadFasiHaccp(ricettaId, stadioDa, stadioA) {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  if (!supabase || !aziendaId || !ricettaId) return;
  sceltaGusti(ricettaId);
  pannelloTaglio(ricettaId);
  notaPorzionatura(supabase, ricettaId);

  // Entrando da uno stadio successivo, le fasi precedenti sono gia' state eseguite e
  // firmate sul lotto del semilavorato: non vanno rifirmate qui.
  const da = Number(stadioDa) > 0 ? Number(stadioDa) : 1;
  const a  = Number(stadioA)  > 0 ? Number(stadioA)  : 999;

  let q = supabase
    .from("ricette_preparazione_fasi")
    .select("id, ordine, stadio, nome_fase, tipo_fase, descrizione_operativa, tecnologia, temperatura, durata_min, dispositivo_id, momento, giorni_prima, giorno_settimana, riposo")
    .eq("ricetta_id", ricettaId)
    .eq("azienda_id", aziendaId)
    .gte("stadio", da)
    .lte("stadio", a)
    .order("ordine", { ascending: true });

  const { data, error } = await q;

  if (error) { console.error(error); fasiCache = []; renderFasiHaccp(); return; }
  fasiCache = data || [];

  // ── FASI HACCP STANDARD: porzionatura e conservazione sono SEMPRE firmabili,
  //    anche se la ricetta non le prevede (aggiunte come fasi sintetiche, fase_id null)
  const nomiEsistenti = fasiCache.map(f => String((f.nome_fase || "") + " " + (f.tipo_fase || "")).toLowerCase());
  const haTipo = (kw) => nomiEsistenti.some(n => kw.some(k => n.includes(k)));
  let ordMax = fasiCache.reduce((m, f) => Math.max(m, Number(f.ordine) || 0), 0);
  // Porzionatura
  if (!haTipo(["porzion"])) {
    ordMax += 1;
    fasiCache.push({ id: null, ordine: ordMax, nome_fase: "Porzionatura", tipo_fase: "porzionatura", descrizione_operativa: "Porzionare rispettando le buone prassi igieniche.", tecnologia: null, temperatura: null, durata_min: null, dispositivo_id: null, sintetica: true });
  }
  // Confezionamento (fase firmabile a sé)
  if (!haTipo(["confezion"])) {
    ordMax += 1;
    fasiCache.push({ id: null, ordine: ordMax, nome_fase: "Confezionamento", tipo_fase: "confezionamento", descrizione_operativa: "Confezionare ed etichettare (lotto e scadenza) rispettando le buone prassi igieniche.", tecnologia: null, temperatura: null, durata_min: null, dispositivo_id: null, sintetica: true });
  }
  // Conservazione
  if (!haTipo(["conserv", "stocc", "abbatt"])) {
    ordMax += 1;
    fasiCache.push({ id: null, ordine: ordMax, nome_fase: "Conservazione / stoccaggio", tipo_fase: "conservazione", descrizione_operativa: "Riporre il prodotto etichettato alla temperatura di conservazione prevista.", tecnologia: null, temperatura: null, durata_min: null, dispositivo_id: null, sintetica: true });
  }

  // Carica dispositivi collegati alle fasi
  const dispIds = [...new Set(fasiCache.map(f => f.dispositivo_id).filter(Boolean))];
  dispositividMap = {};
  if (dispIds.length) {
    const { data: disps } = await supabase
      .from("dispositivi")
      .select("id, nome, tipo, connesso, temperatura_min, temperatura_max")
      .in("id", dispIds);
    (disps || []).forEach(d => { dispositividMap[d.id] = d; });
  }

  // Inizializza log vuoto per ogni fase
  logHaccp = fasiCache.map(f => {
    const disp = f.dispositivo_id ? (dispositividMap[f.dispositivo_id] || null) : null;
    return {
      fase_id: f.id,
      fase_ordine: f.ordine,
      fase_nome: f.nome_fase || f.tipo_fase || `Fase ${f.ordine}`,
      fase_tipo: f.tipo_fase,
      dispositivo_id: f.dispositivo_id || null,
      fonte_dato: disp?.connesso ? "automatico" : "manuale",
      tecnologia_prevista: disp ? disp.nome : (f.tecnologia || ""),
      temperatura_prevista: f.temperatura ?? null,
      temperatura_min: disp?.temperatura_min ?? null,
      temperatura_max: disp?.temperatura_max ?? null,
      temperatura_rilevata: "",
      temperatura_ok: null,
      ora_inizio: "",
      ora_fine: "",
      durata_reale_min: null,
      esito: "ok",
      note: "",
      firmato: false,
      firmato_da: "",
      firmato_il: "",
      firme: []
    };
  });

  renderFasiHaccp();
}

function aggiungiFaseHaccpManuale() {
  const tipoEl = document.getElementById("haccp-nuova-tipo");
  const descEl = document.getElementById("haccp-nuova-desc");
  const tipo = (tipoEl?.value || "abbattimento").trim();
  const desc = (descEl?.value || "").trim();

  const nomiTipo = {
    abbattimento: "Abbattimento",
    conservazione: "Conservazione / stoccaggio",
    raffreddamento: "Raffreddamento",
    cottura: "Cottura",
    preparazione: "Preparazione",
    porzionatura: "Porzionatura",
    confezionamento: "Confezionamento",
  };
  const nome = nomiTipo[tipo] || "Fase";

  // ordine = dopo l'ultima fase attuale
  const ordMax = fasiCache.reduce((m, f) => Math.max(m, Number(f.ordine) || 0), 0) + 1;

  const nuovaFase = {
    id: null,
    ordine: ordMax,
    nome_fase: nome,
    tipo_fase: tipo,
    descrizione_operativa: desc || null,
    tecnologia: null,
    temperatura: null,
    durata_min: null,
    dispositivo_id: null,
    sintetica: true,
  };
  fasiCache.push(nuovaFase);

  // riga di registrazione corrispondente
  logHaccp.push({
    fase_id: null,
    fase_ordine: ordMax,
    fase_nome: nome,
    fase_tipo: tipo,
    dispositivo_id: null,
    fonte_dato: "manuale",
    tecnologia_prevista: "",
    temperatura_prevista: null,
    temperatura_min: null,
    temperatura_max: null,
    temperatura_rilevata: "",
    temperatura_ok: null,
    ora_inizio: "",
    ora_fine: "",
    durata_reale_min: null,
    esito: "ok",
    note: desc || "",
    firmato: false,
    firmato_da: null,
    firmato_il: null,
    firme: [],
  });

  if (descEl) descEl.value = "";
  renderFasiHaccp();

  // porto l'utente sulla fase appena aggiunta (l'ultima)
  setTimeout(() => {
    const list = document.getElementById("haccp-fasi-list");
    const card = list?.querySelector(`[data-idx="${logHaccp.length - 1}"]`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.style.transition = "background .4s";
      card.style.background = "#ecfeff";
      setTimeout(() => { card.style.background = ""; }, 1600);
    }
  }, 100);
}

// Calcola il tempo previsto di una fase tenendo conto dello scaling per dose
// (solo cottura/abbattimento). Ritorna { min, scalato } o null se non c'è durata.
// Aggiorna solo i badge del tempo previsto (senza re-render, per non perdere i dati digitati)
function aggiornaBadgeTempiFasi() {
  const list = document.getElementById("haccp-fasi-list");
  if (!list) return;
  fasiCache.forEach((f, idx) => {
    const card = list.querySelector(`[data-idx="${idx}"]`);
    if (!card) return;
    const badge = card.querySelector(".rf-tempo-badge");
    if (!badge) return;
    const tp = tempoPrevistoFase(f);
    if (!tp) { badge.style.display = "none"; return; }
    badge.style.display = "";
    if (tp.scalato) {
      badge.style.cssText = "background:#fef9c3;color:#854d0e;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;";
      badge.textContent = "⏱ " + formattaDurata(tp.min) + " (" + formatNumber(tp.dosi) + "× dosi)";
    } else {
      badge.style.cssText = "background:#f0fdf4;color:#166534;padding:2px 8px;border-radius:20px;font-size:11px;";
      badge.textContent = "⏱ " + formattaDurata(tp.min);
    }
  });
}

function tempoPrevistoFase(f) {
  const base = Number(f.durata_min) || 0;
  if (base <= 0) return null;
  const tipo = String(f.tipo_fase || "").toLowerCase();
  const scalabile = (tipo === "cottura" || tipo === "abbattimento");
  const molt = getMoltiplicatoreRicetta();
  const pct = (ricettaSelezionata && ricettaSelezionata.scaling_tempo_pct != null) ? Number(ricettaSelezionata.scaling_tempo_pct) : 20;
  if (scalabile && molt > 1) {
    const scal = base * (1 + (pct / 100) * (molt - 1));
    return { min: Math.round(scal), scalato: true, base: base, dosi: molt };
  }
  return { min: base, scalato: false, base: base, dosi: molt };
}

// Formatta minuti in "Xh Ym" leggibile
function formattaDurata(min) {
  min = Math.round(min);
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60), m = min % 60;
  return m ? (h + "h " + m + "min") : (h + "h");
}

/* In quale fase si fanno resa e confezioni: quella di tipo confezionamento,
   altrimenti quella che nel nome confeziona o mette sottovuoto (es. tagliata:
   "Sottovuoto, etichettatura e stoccaggio"), altrimenti la porzionatura. */
function idxConfezionamento() {
  const tipo = (i) => String(logHaccp[i]?.fase_tipo || fasiCache[i]?.tipo_fase || "").toLowerCase();
  const nome = (i) => String(logHaccp[i]?.fase_nome || fasiCache[i]?.nome_fase || "");
  const n = Math.max(logHaccp.length, fasiCache.length);
  // aperta dal planning: si confeziona nella fase di adesso (es. mercoledi' i filetti cotti)
  let vis = null;
  try { vis = typeof fasiDelPlanning === "function" ? fasiDelPlanning() : null; } catch (_) {}
  if (vis && vis.size) {
    const v = Array.from(vis).sort((a, b) => a - b);
    const t = v.find((i) => tipo(i) === "confezionamento"); if (t != null) return t;
    const sl = v.filter((i) => fasiCache[i]?.semilavorato_nome).pop(); if (sl != null) return sl;
    const nm = v.find((i) => /confezion|sottovuot|porzionat/i.test(nome(i))); if (nm != null) return nm;
  }
  for (let i = 0; i < n; i++) if (tipo(i) === "confezionamento") return i;
  for (let i = 0; i < n; i++) if (/confezion|sottovuot/i.test(nome(i))) return i;
  for (let i = 0; i < n; i++) if (/porzionat/i.test(nome(i))) return i;
  return -1;
}

function renderFasiHaccp() {
  const emptyEl = document.getElementById("haccp-empty-msg");
  const wrap = document.getElementById("haccp-fasi-wrap");
  const list = document.getElementById("haccp-fasi-list");
  if (!wrap || !list) return;
  // (l'abilitazione stampe viene ricalcolata a fine funzione)

  // Se non c'è nessuna ricetta selezionata → mostro solo il messaggio.
  // Se c'è una ricetta (anche senza fasi) → mostro il wrap col bottone "aggiungi fase".
  if (!ricettaSelezionata) {
    if (emptyEl) emptyEl.style.display = "";
    wrap.style.display = "none";
    return;
  }

  if (emptyEl) emptyEl.style.display = "none";
  wrap.style.display = "";

  // Barra di firma unica per le fasi continue (preparazione/cottura senza riposo in mezzo)
  const barra = document.getElementById("haccp-firma-continue-wrap");
  if (barra) {
    const nDaFirmare = idxFasiContinueDaFirmare().length;
    if (nDaFirmare > 1) {
      barra.style.display = "";
      barra.innerHTML = `
        <button type="button" id="btn-firma-continue" class="app-button" style="background:#0E5A7A;">
          ✍️ Firma tutte le fasi continue (${nDaFirmare})
        </button>
        <div style="font-size:11px;color:#94a3b8;margin-top:4px;">Un solo PIN per preparazione e cottura. Attesa, raffreddamento, confezionamento e conservazione restano firme a sé.</div>
      `;
      barra.querySelector("#btn-firma-continue")?.addEventListener("click", firmaFasiContinue);
    } else {
      barra.style.display = "none";
      barra.innerHTML = "";
    }
  }

  /* Il blocco confezioni viene spostato dentro la fase di confezionamento in
     fondo a questa funzione. Ma qui sotto si riscrive innerHTML, che distrugge
     tutto quello che c'e' dentro: al secondo ridisegno il blocco spariva e
     restava solo il titolo. Lo riporto al sicuro PRIMA di riscrivere. */
  try {
    const _b = document.getElementById("confezioni-blocco");
    const _casa = document.getElementById("confezioni-casa");
    if (_b && _casa && _b.parentElement !== _casa) _casa.appendChild(_b);
    const _p = document.getElementById("peso-blocco");
    const _pc = document.getElementById("peso-casa");
    if (_p && _pc && _p.parentElement !== _pc) _pc.appendChild(_p);
  } catch (e) { /* niente */ }

  if (!fasiCache.length) {
    list.innerHTML = `<div style="color:#94a3b8;font-size:13px;font-style:italic;padding:8px 0;">Nessuna fase dalla ricetta. Aggiungine una qui sotto (es. abbattimento a cottura ultimata).</div>`;
    aggiornaAbilitazioneStampe();
    return;
  }

  const tipoLabel = { preparazione: "🔪 Prep.", cottura: "🔥 Cottura", raffreddamento: "❄️ Raffr.", attesa: "⏳ Attesa", abbattimento: "❄️ Abbatt.", confezionamento: "📦 Confez.", porzionatura: "🔪 Porz.", conservazione: "🧊 Conserv." };
  const borderColor = { cottura: "#f97316", raffreddamento: "#0ea5e9", preparazione: "#0E5A7A", attesa: "#a855f7", abbattimento: "#0891b2", confezionamento: "#7c3aed", porzionatura: "#0E5A7A", conservazione: "#0ea5e9" };

  list.innerHTML = fasiCache.map((f, idx) => {
    const log = logHaccp[idx];
    const disp = f.dispositivo_id ? (dispositividMap[f.dispositivo_id] || null) : null;
    const automatico = disp?.connesso === true;
    const hasTempPrevista = f.temperatura != null || disp?.temperatura_min != null;
    const tempLabel = f.temperatura != null ? `${f.temperatura}°C`
      : disp?.temperatura_min != null ? `${disp.temperatura_min}–${disp.temperatura_max ?? "?"}°C` : null;

    const dispBadge = disp
      ? automatico
        ? `<span style="background:#dcfce7;color:#15803d;padding:2px 8px;border-radius:20px;font-size:11px;">🤖 ${escapeHtml(disp.nome)}</span>`
        : `<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:20px;font-size:11px;">✋ ${escapeHtml(disp.nome)}</span>`
      : `<span style="background:#f1f5f9;color:#64748b;padding:2px 8px;border-radius:20px;font-size:11px;">✋ Manuale</span>`;

    const ro = automatico ? "readonly" : "";
    const bgAuto = automatico ? "background:#f0fdf4;" : "";

    const tipoF = String(log?.fase_tipo || f.tipo_fase || "").toLowerCase();
    const isPh = /\bph\b/i.test(String(log?.fase_nome || f.nome_fase || ""));
    const primaConf = idx === idxConfezionamento();
    const passoResa = primaConf
      ? `<div class="azienda-card" style="margin-bottom:12px;border-left:4px solid #16a34a;background:#f0fdf4;">
           <strong>⚖️ Resa del lotto</strong>
           <div style="font-size:12.5px;color:#166534;margin:4px 0 10px;">Processo finito: pesa il prodotto prima di confezionarlo.</div>
           <div id="resa-prima-conf"></div>
         </div>`
      : "";
    return passoResa + `<div class="azienda-card" style="margin-bottom:12px;border-left:4px solid ${borderColor[f.tipo_fase] || "#0E5A7A"};" data-idx="${idx}">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
        <div>
          <strong>Fase ${f.ordine} — ${escapeHtml(f.nome_fase || f.tipo_fase)}</strong>
          <span style="margin-left:6px;font-size:12px;color:#64748b;">${tipoLabel[f.tipo_fase] || f.tipo_fase}</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          ${dispBadge}
          ${tempLabel ? `<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:20px;font-size:11px;">🌡 ${tempLabel}</span>` : ""}
          ${(() => {
            const tp = tempoPrevistoFase(f);
            if (!tp) return `<span class="rf-tempo-badge" style="display:none;"></span>`;
            if (tp.scalato) {
              return `<span class="rf-tempo-badge" style="background:#fef9c3;color:#854d0e;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;">⏱ ${formattaDurata(tp.min)} (${formatNumber(tp.dosi)}× dosi)</span>`;
            }
            return `<span class="rf-tempo-badge" style="background:#f0fdf4;color:#166534;padding:2px 8px;border-radius:20px;font-size:11px;">⏱ ${formattaDurata(tp.min)}</span>`;
          })()}
        </div>
      </div>

      <div class="rf-ing-fase" data-ordine="${f.ordine}"></div>
      ${f.descrizione_operativa ? `<div style="background:var(--bg,#f8fafc);border-radius:8px;padding:10px 12px;font-size:17.5px;line-height:1.5;margin-bottom:10px;border:1px solid #e5e7eb;">📋 ${escapeHtml(f.descrizione_operativa)}</div>` : ""}
      ${automatico ? `<div style="background:#dcfce7;border-radius:8px;padding:8px 12px;font-size:12px;color:#15803d;margin-bottom:10px;">🤖 Dati automatici da <strong>${escapeHtml(disp.nome)}</strong> — aggiungi note se necessario.</div>` : ""}

      ${tipoF === "porzionatura" ? `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-bottom:10px;">
        <div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">📏 Grammature per destinazione (dalla ricetta)</div>
        ${porzioniCache.length
          ? porzioniCache.map((p) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:3px 0;border-top:1px dashed #e2e8f0;"><span>${escapeHtml(p.label || "")}${p.note ? ` <span style="color:#64748b;">· ${escapeHtml(p.note)}</span>` : ""}</span><strong>${p.tipo_porzione === "pezzi" && p.pezzi_per_stampo ? escapeHtml(p.pezzi_per_stampo + " pz a teglia" + (Number(p.pezzi_per_porzione) > 0 && Number(p.pezzi_per_porzione) !== 1 ? " · " + p.pezzi_per_porzione + " pz a porzione" : "") + (p.unita_misura !== "pz" ? " · " + p.peso_porzione + " " + p.unita_misura : "")) : escapeHtml(String(p.peso_porzione ?? "") + " " + (p.unita_misura || ""))}</strong></div>`).join("")
          : `<div style="font-size:12.5px;color:#b45309;">Nessuna grammatura nella ricetta: aggiungile in Crea ricetta › Porzionature (trattoria, banchetto, buffet, market…).</div>`}
        <div style="font-size:11.5px;color:#64748b;margin-top:6px;">Promemoria per porzionare e stoccare secondo la destinazione. Qui non si misurano tempi.</div>
      </div>` : tipoF === "conservazione" ? `
      <div class="form-grid" style="margin-bottom:10px;">
        <div class="form-group">
          <label style="font-size:11px;">Stoccato alle</label>
          <div style="display:flex;gap:6px;">
            <input type="datetime-local" class="input haccp-inizio" data-idx="${idx}" value="${log.ora_inizio || ""}" ${ro} style="flex:1;${bgAuto}">
            <button type="button" class="app-button small haccp-adesso" data-idx="${idx}" ${ro}>⏱ Adesso</button>
          </div>
        </div>
        ${hasTempPrevista ? `
        <div class="form-group">
          <label style="font-size:11px;">Temp. rilevata (°C)</label>
          <input type="number" step="0.1" class="input haccp-temp" data-idx="${idx}" value="${log.temperatura_rilevata || ""}" placeholder="${automatico ? "Da dispositivo..." : "es. 72.5"}" ${ro} style="${bgAuto}">
        </div>` : ""}
        <div class="form-group">
          <label style="font-size:11px;">Esito</label>
          <select class="input haccp-esito" data-idx="${idx}">
            <option value="ok" ${log.esito === "ok" ? "selected" : ""}>✅ OK</option>
            <option value="attenzione" ${log.esito === "attenzione" ? "selected" : ""}>⚠️ Attenzione</option>
            <option value="nc" ${log.esito === "nc" ? "selected" : ""}>❌ Non conforme</option>
          </select>
        </div>
      </div>` : `
      <div class="form-grid" style="margin-bottom:10px;">
        ${automatico ? `
        <div class="form-group">
          <label style="font-size:11px;">Ora inizio</label>
          <input type="datetime-local" class="input haccp-inizio" data-idx="${idx}" value="${log.ora_inizio || ""}" ${ro} style="${bgAuto}">
        </div>
        <div class="form-group">
          <label style="font-size:11px;">Ora fine</label>
          <input type="datetime-local" class="input haccp-fine" data-idx="${idx}" value="${log.ora_fine || ""}" ${ro} style="${bgAuto}">
        </div>` : log.ora_fine ? `
        <div class="form-group" style="grid-column:1/-1;font-size:13px;color:#334155;">
          ⏱ ${log.ora_inizio ? "dalle " + escapeHtml(oraBreve(log.ora_inizio)) : ""}${log.ora_fine ? " alle " + escapeHtml(oraBreve(log.ora_fine)) : ""}${log.durata_reale_min ? " · <b>" + Math.round(log.durata_reale_min) + " min</b>" : ""}
        </div>` : ""}
        ${hasTempPrevista ? `
        <div class="form-group">
          <label style="font-size:11px;">Temp. rilevata (°C)</label>
          <input type="number" step="0.1" class="input haccp-temp" data-idx="${idx}" value="${log.temperatura_rilevata || ""}" placeholder="${automatico ? "Da dispositivo..." : "es. 72.5"}" ${ro} style="${bgAuto}">
        </div>` : ""}
        <div class="form-group">
          <label style="font-size:11px;">Esito</label>
          <select class="input haccp-esito" data-idx="${idx}">
            <option value="ok" ${log.esito === "ok" ? "selected" : ""}>✅ OK</option>
            <option value="attenzione" ${log.esito === "attenzione" ? "selected" : ""}>⚠️ Attenzione</option>
            <option value="nc" ${log.esito === "nc" ? "selected" : ""}>❌ Non conforme</option>
          </select>
        </div>
      </div>`}
      ${isPh ? `
      <div class="form-group" style="margin-bottom:10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:10px;">
        <label style="font-size:11px;font-weight:700;">pH misurato (obbligatorio)</label>
        <input type="number" step="0.01" min="0" max="14" inputmode="decimal" class="input haccp-ph" data-idx="${idx}" value="${log.valore_misurato ?? ""}" placeholder="es. 3.95" ${ro}>
        <div class="form-help" id="ph-esito-${idx}">Lo scenario di conservazione e la scadenza si scelgono dal valore.</div>
      </div>` : ""}
      <div class="form-group" style="margin-bottom:10px;">
        <label style="font-size:11px;">Note / azioni correttive</label>
        <input type="text" class="input haccp-note" data-idx="${idx}" value="${escapeHtml(log.note || "")}" placeholder="Annotazioni, deviazioni...">
      </div>

      <div>
        ${(Array.isArray(log.firme) && log.firme.length) ? `
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
            ${log.firme.map((f, i) => `<span style="background:#dcfce7;color:#166534;border-radius:12px;padding:2px 10px;font-size:11px;font-weight:600;">✅ ${escapeHtml(f.operatore_nome)}<span style="color:#16a34a;cursor:pointer;margin-left:6px;" onclick="window.__rimuoviFirmaFase(${idx},${i})">✕</span></span>`).join("")}
          </div>` : ""}
        ${!(log.firme && log.firme.length) ? (log.ora_inizio
          ? `<div style="font-size:12px;font-weight:700;color:#0e7490;margin-bottom:6px;">⏱ In corso dalle ${escapeHtml(oraBreve(log.ora_inizio))}</div>`
          : `<button type="button" class="app-button small haccp-apri" data-idx="${idx}" style="background:#0e7490;margin-right:6px;">▶ Inizia fase</button>`) : ""}
        <button type="button" class="app-button small ${(log.firme && log.firme.length) ? "gray" : ""} haccp-firma" data-idx="${idx}">
          ${(log.firme && log.firme.length) ? "➕ Aggiungi firma" : "✍️ Firma fase"}
        </button>
        ${(Array.isArray(log.firme) && log.firme.length) ? `<span style="font-size:11px;color:#64748b;margin-left:8px;">${escapeHtml(new Date(log.firme[0].firmato_il).toLocaleString("it-IT"))}</span>` : ""}
      </div>

      ${idx === idxConfezionamento()
        ? `<div id="conf-dentro-fase-${idx}" style="margin-top:12px;padding-top:12px;border-top:2px solid #ede9fe;">
             <div style="font-size:12px;font-weight:700;color:#6d28d9;margin-bottom:8px;">📦 Confezioni uscite da questo lotto</div>
           </div>`
        : ""}

      <div class="rf-stampa-fase" data-ordine="${f.ordine}"></div>

      <div class="rf-copro" data-idx="${idx}" style="margin-top:10px;padding-top:8px;border-top:1px dashed #e2e8f0;">
        <div class="rf-copro-lista" data-idx="${idx}"></div>
        <button type="button" class="app-button small secondary rf-copro-apri" data-idx="${idx}">♻️ Coprodotto / sottoprodotto</button>
      </div>

      <div style="margin-top:8px;padding-top:8px;border-top:1px dashed #e2e8f0;display:${["admin", "superadmin"].includes(String(window.state?.ruolo || "").toLowerCase()) ? "flex" : "none"};gap:4px;align-items:center;">
        <span style="font-size:10.5px;color:#b6c0cc;flex-shrink:0;">+ fase:</span>
        <button type="button" class="haccp-add-after" data-after="${idx}" data-tipo="abbattimento" title="Abbattimento"
          style="flex:1;min-width:0;background:#0891b2;color:#fff;border:none;border-radius:7px;padding:6px 2px;font-size:11px;cursor:pointer;">❄️</button>
        <button type="button" class="haccp-add-after" data-after="${idx}" data-tipo="conservazione" title="Conservazione"
          style="flex:1;min-width:0;background:#0ea5e9;color:#fff;border:none;border-radius:7px;padding:6px 2px;font-size:11px;cursor:pointer;">🧊</button>
        <button type="button" class="haccp-add-after" data-after="${idx}" data-tipo="confezionamento" title="Confezionamento"
          style="flex:1;min-width:0;background:#7c3aed;color:#fff;border:none;border-radius:7px;padding:6px 2px;font-size:11px;cursor:pointer;">📦</button>
        <button type="button" class="haccp-add-after" data-after="${idx}" data-tipo="__scegli__" title="Altra fase"
          style="flex:1;min-width:0;background:#eef2f6;color:#475569;border:none;border-radius:7px;padding:6px 2px;font-size:11px;cursor:pointer;">➕</button>
      </div>
    </div>`;
  }).join("");

  // solo le fasi della lavorazione aperta dal planning
  {
    const vis = fasiDelPlanning();
    if (vis) {
      list.querySelectorAll(":scope > .azienda-card[data-idx]").forEach((el) => {
        if (vis.has(+el.dataset.idx)) return;
        el.style.display = "none";
        const prima = el.previousElementSibling;   // il passo "resa" sta subito prima del confezionamento
        if (prima && !prima.hasAttribute("data-idx")) prima.style.display = "none";
      });
      const nascoste = fasiCache.length - vis.size;
      if (nascoste > 0) {
        const nomi = Array.from(vis).map((i) => fasiCache[i]?.nome_fase).filter(Boolean).join(", ");
        list.insertAdjacentHTML("afterbegin", `<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:13.5px;">
          <b>Da fare adesso:</b> ${escapeHtml(nomi)}
          <div style="margin-top:4px;"><a href="#" id="rf-mostra-tutte" style="font-size:12.5px;">Mostra tutte le fasi (${fasiCache.length})</a></div></div>`);
        list.querySelector("#rf-mostra-tutte")?.addEventListener("click", (e) => { e.preventDefault(); window.__rfMostraTutteFasi = true; renderFasiHaccp(); });
      }
    }
  }

  /* Il confezionamento si segna DENTRO la sua fase, non in una card a mezzo
     metro di distanza: chi confeziona firma e conta le confezioni nello stesso
     punto, con lo stesso gesto. Sposto il nodo invece di ridisegnarlo altrove,
     cosi' tutta la logica che lo alimenta (righe, calcolo resa, etichette)
     resta esattamente quella di prima e continua a funzionare. */
  try {
    const blocco = document.getElementById("confezioni-blocco");
    const cardConf = document.getElementById("card-confezionamento");
    if (blocco) {
      const iConf = idxConfezionamento();
      const dest = iConf >= 0 ? document.getElementById("conf-dentro-fase-" + iConf) : null;
      if (dest && blocco.parentElement !== dest) {
        dest.appendChild(blocco);
        if (cardConf) cardConf.style.display = "none";
      }
      // nella fase di confezionamento la prima riga e' gia' pronta: si scrive cosa, peso e quante
      if (dest && !savedLotto && Array.isArray(confezioniRows) && !confezioniRows.length && ricettaSelezionata?.id) {
        addConfezioneRow();
      }
      const pesoB = document.getElementById("peso-blocco");
      const destPeso = document.getElementById("resa-prima-conf");
      if (pesoB && destPeso && pesoB.parentElement !== destPeso) destPeso.appendChild(pesoB); else if (!dest && cardConf) {
        // Nessuna fase di confezionamento in questa ricetta: la card torna al suo posto
        cardConf.style.display = "";
        const casa = document.getElementById("confezioni-casa");
        if (casa && blocco.parentElement !== casa) casa.appendChild(blocco);
      }
    }
  } catch (e) {
    console.warn("confezioni nella fase:", e);
  }

  // Nessun blocco sulla firma delle fasi: chi apre la lavorazione, da dove vuole, avvia e firma.
  // Bind eventi
  list.querySelectorAll(".haccp-ph").forEach(el => {
    el.addEventListener("change", e => {
      const idx = +e.target.dataset.idx;
      const v = e.target.value === "" ? null : Number(String(e.target.value).replace(",", "."));
      logHaccp[idx].valore_misurato = v;
      logHaccp[idx].valore_um = "pH";
      const msg = applicaScenarioDaPh(v);
      const out = document.getElementById("ph-esito-" + idx);
      if (out && msg) out.innerHTML = msg;
    });
  });
  list.querySelectorAll(".haccp-adesso").forEach(el => {
    el.addEventListener("click", e => {
      const idx = +e.currentTarget.dataset.idx;
      const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      const ora = d.toISOString().slice(0, 16);
      logHaccp[idx].ora_inizio = ora;
      logHaccp[idx].ora_fine = ora;
      const inp = list.querySelector('.haccp-inizio[data-idx="' + idx + '"]');
      if (inp) inp.value = ora;
      calcolaHaccpDurata(idx);
    });
  });
  list.querySelectorAll(".haccp-inizio").forEach(el => {
    el.addEventListener("change", e => {
      const idx = +e.target.dataset.idx;
      logHaccp[idx].ora_inizio = e.target.value;
      if (String(logHaccp[idx].fase_tipo || "").toLowerCase() === "conservazione") logHaccp[idx].ora_fine = e.target.value;
      calcolaHaccpDurata(idx);
    });
  });
  list.querySelectorAll(".haccp-fine").forEach(el => {
    el.addEventListener("change", e => {
      const idx = +e.target.dataset.idx;
      logHaccp[idx].ora_fine = e.target.value;
      calcolaHaccpDurata(idx);
    });
  });
  list.querySelectorAll(".haccp-temp").forEach(el => {
    el.addEventListener("input", e => {
      const idx = +e.target.dataset.idx;
      logHaccp[idx].temperatura_rilevata = e.target.value;
      verificaHaccpTemp(idx, e.target);
    });
  });
  list.querySelectorAll(".haccp-esito").forEach(el => {
    el.addEventListener("change", e => { logHaccp[+e.target.dataset.idx].esito = e.target.value; });
  });
  list.querySelectorAll(".haccp-note").forEach(el => {
    el.addEventListener("input", e => { logHaccp[+e.target.dataset.idx].note = e.target.value; });
  });
  list.querySelectorAll(".haccp-firma").forEach(btn => {
    btn.addEventListener("click", () => firmaFaseHaccp(+btn.dataset.idx));
  });
  list.querySelectorAll(".rf-copro-apri").forEach(btn => {
    btn.addEventListener("click", () => apriCoproFase(+btn.dataset.idx));
  });
  caricaCoproFasi(list);
  list.querySelectorAll(".haccp-apri").forEach(btn => {
    btn.addEventListener("click", () => { avviaFase(+btn.dataset.idx, "apri_fase"); renderFasiHaccp(); });
  });
  list.querySelectorAll(".haccp-add-after").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      inserisciFaseDopo(+btn.dataset.after, btn.dataset.tipo);
    });
  });
  aggiornaAbilitazioneStampe();
}

// Inserisce una nuova fase HACCP SUBITO DOPO la fase all'indice `dopoIdx` (non in fondo)
function inserisciFaseDopo(dopoIdx, tipo) {
  const nomiTipo = {
    abbattimento: "Abbattimento",
    conservazione: "Conservazione / stoccaggio",
    raffreddamento: "Raffreddamento",
    cottura: "Cottura",
    preparazione: "Preparazione",
    porzionatura: "Porzionatura",
    confezionamento: "Confezionamento",
  };

  // "Altra" → chiedo il tipo con un piccolo prompt
  if (tipo === "__scegli__") {
    const scelta = (prompt("Tipo fase da aggiungere (abbattimento, conservazione, confezionamento, porzionatura, cottura, preparazione, raffreddamento):", "abbattimento") || "").trim().toLowerCase();
    if (!scelta || !nomiTipo[scelta]) return;
    tipo = scelta;
  }

  let nome = nomiTipo[tipo] || "Fase";
  const descDefault = {
    abbattimento: "Abbattere a +3°C entro 90 min (o -18°C se congelamento)",
    conservazione: "Riporre alla temperatura di conservazione prevista",
    confezionamento: "Confezionare ed etichettare (lotto e scadenza)",
  };

  /* L'abbattimento positivo e quello negativo sono due lavorazioni diverse:
     +3°C in 90 minuti per il servizio, -18°C in 240 per il congelamento.
     La nota citava tutte e due le temperature e non si sceglieva niente,
     quindi il registro non diceva quale delle due era stata fatta. */
  let tempPrevista = null;
  let durataPrevista = null;
  if (tipo === "abbattimento") {
    const scelta = prompt(
      "Che abbattimento?\n\n1 = positivo, +3°C entro 90 min (servizio/frigo)\n2 = negativo, -18°C entro 240 min (congelamento)",
      "1"
    );
    if (scelta === null) return;
    if (String(scelta).trim() === "2") {
      nome = "Abbattimento negativo";
      descDefault.abbattimento = "Abbattere a -18°C al cuore entro 240 min (congelamento)";
      tempPrevista = -18;
      durataPrevista = 240;
    } else {
      nome = "Abbattimento positivo";
      descDefault.abbattimento = "Abbattere a +3°C al cuore entro 90 min";
      tempPrevista = 3;
      durataPrevista = 90;
    }
  }

  const nuovaFase = {
    id: null, ordine: 0, nome_fase: nome, tipo_fase: tipo,
    descrizione_operativa: descDefault[tipo] || null,
    tecnologia: null, temperatura: tempPrevista, durata_min: durataPrevista,
    dispositivo_id: null, sintetica: true,
  };
  const nuovoLog = {
    fase_id: null, fase_ordine: 0, fase_nome: nome, fase_tipo: tipo,
    dispositivo_id: null, fonte_dato: "manuale", tecnologia_prevista: "",
    temperatura_prevista: tempPrevista, temperatura_min: null, temperatura_max: null,
    temperatura_rilevata: "", temperatura_ok: null, ora_inizio: "", ora_fine: "",
    durata_reale_min: null, esito: "ok", note: descDefault[tipo] || "",
    firmato: false, firmato_da: null, firmato_il: null, firme: [],
  };

  // inserisco subito dopo la fase indicata
  const pos = dopoIdx + 1;
  fasiCache.splice(pos, 0, nuovaFase);
  logHaccp.splice(pos, 0, nuovoLog);

  // rinumero l'ordine di tutte le fasi
  fasiCache.forEach((f, i) => { f.ordine = i + 1; if (logHaccp[i]) logHaccp[i].fase_ordine = i + 1; });

  renderFasiHaccp();

  // porto l'operatore sulla fase appena inserita ed evidenziala
  setTimeout(() => {
    const card = document.getElementById("haccp-fasi-list")?.querySelector(`[data-idx="${pos}"]`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
      card.style.transition = "background .4s";
      card.style.background = "#ecfeff";
      setTimeout(() => { card.style.background = ""; }, 1600);
    }
  }, 100);
}
function calcolaHaccpDurata(idx) {
  const log = logHaccp[idx];
  if (!log.ora_inizio || !log.ora_fine) return;
  const diff = (new Date(log.ora_fine) - new Date(log.ora_inizio)) / 60000;
  log.durata_reale_min = diff > 0 ? Math.round(diff * 10) / 10 : 0;
}

function verificaHaccpTemp(idx, inputEl) {
  const log = logHaccp[idx];
  const fase = fasiCache[idx];
  if (!fase?.temperatura || !log.temperatura_rilevata) { inputEl.style.borderColor = ""; return; }
  const scarto = Math.abs(Number(log.temperatura_rilevata) - Number(fase.temperatura));
  const ok = scarto <= 3;
  inputEl.style.borderColor = ok ? "#22c55e" : "#ef4444";
  log.temperatura_ok = ok;
  if (!ok && log.esito === "ok") {
    log.esito = "attenzione";
    const sel = inputEl.closest("[data-idx]")?.querySelector(".haccp-esito");
    if (sel) sel.value = "attenzione";
  }
}

// Sceglie lo scenario di conservazione dal pH: uno scenario con ph_max vale solo se pH <= ph_max.
// Tra quelli ammessi prende quello con la shelf life piu' lunga.
function applicaScenarioDaPh(v) {
  if (v == null || !(v > 0) || !scenariConservazione.length) return "";
  const conPh = scenariConservazione.filter((s) => s.ph_max != null);
  if (!conPh.length) return "";
  const ammessi = scenariConservazione.filter((s) => s.ph_max == null || v <= Number(s.ph_max));
  if (!ammessi.length) return "";
  ammessi.sort((a, b) => (Number(b.shelf_life_giorni) || 0) - (Number(a.shelf_life_giorni) || 0));
  const scelto = ammessi[0];
  const sel = document.getElementById("prod-conservazione");
  if (sel && !savedLotto) { sel.value = String(scelto.id); aggiornaScadenza(); }
  const soglia = Number(conPh[0].ph_max);
  const ok = v <= soglia;
  return '<b style="color:' + (ok ? '#15803d' : '#b45309') + ';">pH ' + String(v).replace(".", ",") + (ok ? " ≤ " : " > ") + String(soglia).replace(".", ",")
    + " → " + escapeHtml(scelto.scenario_label || "scenario") + (scelto.shelf_life_giorni ? " (" + scelto.shelf_life_giorni + " giorni)" : "") + "</b>";
}

/* TEMPI REALI SENZA TIMER: l'inizio di una fase e' quando si apre la lavorazione
   (dal planning) o si preme "Apri fase"; la fine e' la firma. Niente start/stop
   da ricordarsi: si usano gesti che in cucina si fanno comunque. */
function oraLocaleRf(d) {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
}
function oraBreve(v) {
  const d = new Date(v);
  return isNaN(d) ? String(v).slice(11, 16) : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}
function avviaFase(idx, origine) {
  const log = logHaccp[idx];
  if (!log || (Array.isArray(log.firme) && log.firme.length)) return;
  log.ora_inizio = oraLocaleRf(new Date());
  log.inizio_origine = origine;
  // nessun lotto ancora (lavorazione dal planning senza evento): lo apro adesso, cosi' la
  // lavorazione compare sullo schermo produzioni e in Produzioni aperte (e l'inizio si salva)
  if (!(resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid)) && ricettaSelezionata?.id) {
    assicuraLottoPerFirme();
  }
  try {
    const _uuid = resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid) || null;
    const _cli = window.supabaseClient || window.supabase;
    if (_uuid && _cli && log.fase_id) {
      _cli.from("produzione_log_haccp").update({ ora_inizio: new Date(log.ora_inizio).toISOString(), inizio_origine: origine })
        .eq("lotto_id", _uuid).eq("fase_id", log.fase_id)
        .then((r) => { if (r && r.error) console.warn("inizio fase non salvato:", r.error.message); });
      // il lotto passa da "in programma" ad "aperto": compare sullo schermo produzioni (KDS)
      _cli.from("produzione_lotti").update({ stato: "aperta" }).eq("lotto_uuid", _uuid).eq("stato", "bozza")
        .then((r) => { if (r && r.error) console.warn("lotto non aperto:", r.error.message); });
    }
  } catch (e) { console.warn("inizio fase:", e); }
  // sul planning la lavorazione compare IN CORSO, con l'ora e chi l'ha iniziata
  try {
    const pid = window.__rfPlannerIdCorrente;
    const _cli = window.supabaseClient || window.supabase;
    const chi = operatoreRisolto?.nome || window.state?.dipendente?.nome || "";
    if (pid && _cli) {
      _cli.from("produzioni_settimanali").update({ stato: "in_corso", iniziata_il: new Date().toISOString(), iniziata_da: chi || null })
        .eq("id", pid).neq("stato", "completato")
        .then((r) => { if (r && r.error) console.warn("in corso non segnato:", r.error.message); });
    }
  } catch (e) { console.warn("in corso:", e); }
}

async function firmaFaseHaccp(idx) {
  const log = logHaccp[idx];
  const fase = fasiCache[idx];
  if (/\bph\b/i.test(String(log?.fase_nome || fase?.nome_fase || "")) && !(Number(log.valore_misurato) > 0)) {
    alert("Inserisci il valore di pH misurato prima di firmare questa fase.");
    return;
  }
  const nomeFase = fase?.nome_fase || fase?.tipo_fase || "fase";
  log.firme = Array.isArray(log.firme) ? log.firme : [];
  const primaFirma = log.firme.length === 0;
  // Prima firma: se l'operatore e' gia' identificato in alto, firma direttamente.
  // Il prompt del browser viene spesso bloccato su mobile e il pulsante sembra morto.
  let match = null;
  if (primaFirma && operatoreRisolto?.id) {
    match = dipendentiCache.find((d) => String(d.id) === String(operatoreRisolto.id)) || operatoreRisolto;
  } else {
    const msg = primaFirma
      ? `PIN di chi ha eseguito la fase «${nomeFase}»:`
      : `PIN del collega che ha lavorato la fase «${nomeFase}» insieme:`;
    const pin = (prompt(msg, "") || "").trim();
    if (!pin) return;
    match = dipendentiCache.find((d) => (d.pin ?? "").toString() === pin);
    if (!match) { alert("PIN non valido ❌"); return; }
  }
  if (!match) { alert("Inserisci prima il PIN operatore in alto ❌"); return; }
  if (log.firme.some((f) => String(f.operatore_id) === String(match.id))) { alert(match.nome + " ha già firmato questa fase."); return; }
  // Firme a raffica: se la fase dura un po' ma la precedente e' stata firmata da meno di 2 minuti,
  // si chiede conferma. Firmare quando la fase finisce davvero rende misurabili i tempi delle ricette.
  try {
    const durata = Number(fase?.durata_min) || 0;
    const ultime = logHaccp.map((l, i) => (i !== idx && l?.firmato_il ? new Date(l.firmato_il).getTime() : 0)).filter((t) => t > 0);
    const ultima = ultime.length ? Math.max(...ultime) : 0;
    const minuti = ultima ? (Date.now() - ultima) / 60000 : 999;
    if (primaFirma && durata >= 15 && minuti < 2) {
      const ok = confirm(`La fase «${nomeFase}» dura circa ${durata} minuti, ma la fase prima è stata firmata ${Math.max(0, Math.round(minuti))} minuti fa.\n\nFirma quando la fase è finita davvero: così i tempi delle ricette diventano giusti.\n\nL'hai finita adesso?`);
      if (!ok) return;
    }
  } catch (_) {}
  // Fasi prima non firmate (es. patate gia' cotte): una sola domanda, senza scegliere niente da elenchi
  try {
    if (primaFirma) {
      const vis = fasiDelPlanning();
      const saltate = [];
      for (let k = 0; k < idx; k++) {
        const lk = logHaccp[k];
        if (!lk || (lk.firme && lk.firme.length) || lk.salto_chiesto) continue;
        if (vis && !vis.has(k)) continue;
        if (!TIPI_FASE_CONTINUA.includes(String(lk.fase_tipo || fasiCache[k]?.tipo_fase || "").toLowerCase())) continue;
        saltate.push(k);
      }
      if (saltate.length) {
        const r = await chiediFasiSaltate(saltate.map((k) => logHaccp[k].fase_nome || fasiCache[k]?.nome_fase || "fase"));
        if (!r) return;
        saltate.forEach((k) => { logHaccp[k].salto_chiesto = true; });
        if (r.tipo === "prima") await segnaGiaSvolte(saltate, r);
      }
    }
  } catch (e) { console.warn("fasi saltate:", e); }
  applicaFirmaAIdx(idx, match);
  if (primaFirma) autoFirmaRiposi(idx, match);
  renderFasiHaccp();
  aggiornaAbilitazioneStampe();
}

/* Fasi "continue" (preparazione/cottura, senza un riposo/attesa/raffreddamento
   in mezzo): firmate tutte insieme con un solo PIN invece di una alla volta,
   richiesta di Antonio ("ogni 2 minuti tocca firmare"). Attesa, raffreddamento,
   confezionamento, porzionatura e conservazione restano firmabili singolarmente:
   sono i punti critici (CCP) con un loro orario/temperatura da tracciare a se'. */
const TIPI_FASE_CONTINUA = ["preparazione", "cottura"];

/* Aperta dal planning, la lavorazione mostra solo le fasi di quella riga
   (es. "Pelatura patate"): le fasi dopo le fa chi ha la riga successiva. */
function eFaseDelServizio(f) {
  return String(f?.momento || "").toLowerCase() === "servizio";
}
function apertaDalServizio() {
  return String(window.__rfProdottoPlanning || "").startsWith("🍽");
}
function fasiDelPlanning() {
  if (window.__rfMostraTutteFasi) return null;
  // aperta dal planning: le fasi "al servizio" (es. cottura al banchetto) non sono di oggi,
  // a meno che la riga aperta sia proprio quella del servizio
  if (window.__rfPlannerIdCorrente && !apertaDalServizio()) {
    const base = fasiDelPlanningTesto();
    const set = new Set((base ? Array.from(base) : fasiCache.map((_, i) => i)).filter((i) => !eFaseDelServizio(fasiCache[i])));
    return set.size ? set : base;
  }
  // aperta da fuori (Produzioni aperte, registro...): le fasi del servizio restano nascoste
  // fino al banchetto, dove si firmano dalla riga "al servizio" del planning
  if (!window.__rfPlannerIdCorrente && fasiCache.some(eFaseDelServizio)) {
    const set = new Set(fasiCache.map((_, i) => i).filter((i) => !eFaseDelServizio(fasiCache[i])));
    return set.size ? set : null;
  }
  return fasiDelPlanningTesto();
}
function fasiDelPlanningTesto() {
  const lav = String(window.__rfLavorazionePlanning || "").split(" · ")[0].toLowerCase();
  if (!lav || !fasiCache.length) return null;
  // stesso trattamento per i due testi: niente parentesi, punteggiatura e simboli (°, virgole...)
  const pulisci = (x) => String(x || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9àèéìòù]+/g, " ").replace(/\s+/g, " ").trim();
  const pezzi = lav.split("→").map(pulisci).filter((x) => x.length > 3);
  const set = new Set();
  fasiCache.forEach((f, i) => {
    const n = pulisci(f.nome_fase);
    if (n.length > 3 && pezzi.some((p) => p.includes(n) || n.includes(p))) set.add(i);
  });
  return set.size ? set : null;
}

/* Aperta dal planning (o dalla home operatore) la pagina mostra SOLO la fase da fare:
   niente modulo ricetta, peso, confezioni... Chi vuole la scheda intera la riapre. */
// Lavorazione del planning SENZA ricetta in archivio (es. "Pan di Spagna: basi" della torta):
// niente fasi da firmare, ma si puo' iniziare e finire, cosi' tempo e stato restano registrati.
function lavorazioneSenzaRicetta(container) {
  const pid = window.__rfPlannerIdCorrente;
  const azioni = container.querySelector(".form-actions");
  if (!pid || !azioni) return;
  const padre = azioni.parentElement;
  Array.from(padre.children).forEach((el) => { el.style.display = "none"; });
  const sb = window.supabaseClient || window.supabase;
  const box = document.createElement("div");
  padre.insertBefore(box, padre.firstChild);
  const disegna = async () => {
    const { data: r } = await sb.from("produzioni_settimanali").select("stato, iniziata_il, iniziata_da, quantita, unita, note").eq("id", pid).maybeSingle();
    const st = r?.stato || "da_fare";
    const dalle = r?.iniziata_il ? new Date(r.iniziata_il).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "";
    box.innerHTML = `
      <div style="background:#0E5A7A;color:#fff;border-radius:14px;padding:14px 16px;margin-bottom:12px;">
        <div style="font-size:12px;opacity:.85;">Lavorazione da fare</div>
        <div style="font-size:18px;font-weight:800;line-height:1.25;">${escapeHtml(window.__rfProdottoPlanning || "")}</div>
        ${r?.quantita ? `<div style="font-size:14.5px;margin-top:2px;">${formatNumber(r.quantita)} ${escapeHtml(r.unita || "")}</div>` : ""}
        <button type="button" data-home style="margin-top:10px;border:0;border-radius:10px;padding:8px 12px;background:rgba(255,255,255,.18);color:#fff;font-weight:700;">← Le mie lavorazioni</button>
      </div>
      <div class="card" style="padding:16px;">
        <div style="font-size:13.5px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:12px;">
          Questa lavorazione non ha ancora una ricetta in archivio: niente fasi da firmare. Segna quando inizi e quando hai finito.
        </div>
        ${st === "completato" ? `<div style="font-size:16px;font-weight:800;color:#166534;">✓ Fatta</div>` :
          st === "in_corso" ? `<div style="font-size:15px;font-weight:700;color:#1d4ed8;margin-bottom:10px;">▶ In corso${dalle ? " dalle " + dalle : ""}${r?.iniziata_da ? " · " + escapeHtml(r.iniziata_da) : ""}</div>
            <button type="button" data-fine class="app-button" style="width:100%;background:#16a34a;">✓ Finito</button>` :
          `<button type="button" data-inizio class="app-button" style="width:100%;background:#0e7490;">▶ Inizia</button>`}
      </div>`;
    box.querySelector("[data-home]").onclick = () => { location.hash = "#/home"; };
    box.querySelector("[data-inizio]")?.addEventListener("click", async () => {
      await sb.from("produzioni_settimanali").update({ stato: "in_corso", iniziata_il: new Date().toISOString(),
        iniziata_da: window.state?.dipendente?.nome || null }).eq("id", pid);
      disegna();
    });
    box.querySelector("[data-fine]")?.addEventListener("click", async () => {
      const { data: min, error: eFin } = await sb.rpc("lavorazione_finita", { p_id: pid });
      if (eFin) { alert(eFin.message); return; }
      if (min) alert("Fatto in " + min + " minuti 👍");
      disegna();
    });
  };
  disegna();
  window.scrollTo(0, 0);
}

function soloLaFase(container) {
  if (!ricettaSelezionata?.id) { lavorazioneSenzaRicetta(container); return; }
  const wrap = document.getElementById("haccp-fasi-wrap");
  const azioni = container.querySelector(".form-actions");
  if (!wrap || !azioni) return;
  const padre = azioni.parentElement;
  let card = wrap;
  while (card && card.parentElement !== padre) card = card.parentElement;
  if (!card) return;
  // Se la fase da fare e' quella che chiude il lavoro (porzionatura, confezionamento, sottovuoto)
  // o l'ultima prima del servizio, restano visibili anche confezioni e stampa etichette:
  // es. tagliata: si porziona, si mette sottovuoto e si etichetta; la cottura e' al banchetto.
  const vis = fasiDelPlanning();
  const ultimaPrimaDelServizio = (() => {
    let k = -1;
    fasiCache.forEach((f, i) => { if (!/servizio/i.test(String(f.momento || "") + " " + String(f.nome_fase || ""))) k = i; });
    return k;
  })();
  const chiudeIlLavoro = !vis || Array.from(vis).some((i) =>
    /porzion|confezion|sottovuot|stoccag|etichett|abbatt/i.test(String(fasiCache[i]?.nome_fase || "")) || !!fasiCache[i]?.semilavorato_nome || i === ultimaPrimaDelServizio);
  const stampa = document.getElementById("btn-print-etichettatrice");
  const cons = document.getElementById("prod-conservazione");   // la scadenza serve all'etichetta
  const daTenere = (el) => el.id === "card-cartellini" || (chiudeIlLavoro && (el.id === "card-confezionamento" || (stampa && el.contains(stampa)) || (cons && el.contains(cons))));
  const nascosti = [];
  Array.from(padre.children).forEach((el) => { if (el !== card && !daTenere(el) && el.style.display !== "none") { el.style.display = "none"; nascosti.push(el); } });
  const lav = String(window.__rfLavorazionePlanning || "").split(" · ")[0];
  const banner = document.createElement("div");
  banner.style.cssText = "background:#0E5A7A;color:#fff;border-radius:14px;padding:14px 16px;margin-bottom:12px;";
  banner.innerHTML = `<div style="font-size:12px;opacity:.85;">Lavorazione da fare</div>
    <div style="font-size:18px;font-weight:800;line-height:1.25;">${escapeHtml(window.__rfProdottoPlanning || "")}</div>
    ${lav ? `<div style="font-size:14.5px;margin-top:2px;">${escapeHtml(lav)}</div>` : ""}
    ${(() => {
       const sc = window.__rfDosiPlanning;
       if (sc && Array.isArray(sc.ingredienti) && sc.ingredienti.length) {
         return `<div style="margin-top:8px;background:rgba(255,255,255,.14);border-radius:10px;padding:8px 10px;font-size:14px;">
           <b>🧾 Dosi${sc.porzioni_risultanti ? " per " + escapeHtml(String(sc.porzioni_risultanti)) + " porzioni" : ""}</b>
           <table style="width:100%;border-collapse:collapse;margin-top:4px;">${sc.ingredienti.map((r) =>
             `<tr><td style="padding:2px 0;">${escapeHtml(r.ingrediente)}</td><td style="padding:2px 0;text-align:right;font-weight:800;white-space:nowrap;">${escapeHtml(r.dose || "")}</td></tr>`).join("")}</table></div>`;
       }
       const ingr = String(window.__rfLavorazionePlanning || "").split(" · ").slice(1).join(" · ").trim();
       return ingr ? `<div style="margin-top:8px;background:rgba(255,255,255,.14);border-radius:10px;padding:8px 10px;font-size:14px;"><b>🧾 Ti servono:</b> ${escapeHtml(ingr)}</div>` : ""; })()}
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
      <button type="button" data-home style="border:0;border-radius:10px;padding:8px 12px;background:rgba(255,255,255,.18);color:#fff;font-weight:700;">← Le mie lavorazioni</button>
      <button type="button" data-tutto style="border:0;border-radius:10px;padding:8px 12px;background:rgba(255,255,255,.18);color:#fff;font-weight:700;">Scheda completa</button>
    </div>`;
  padre.insertBefore(banner, card);
  // 📷 Fotografa i cartellini: in alto, subito sotto la lavorazione da fare, per quando si comincia
  const cartellini = document.getElementById("card-cartellini");
  if (cartellini) padre.insertBefore(cartellini, card);
  mostraDaPrelevare(card).catch(() => {});
  aggiungiCalcoloDosi(banner).catch(() => {});
  avvisoGiacenzaAlternative().catch(() => {});
  banner.querySelector("[data-home]").onclick = () => { location.hash = "#/home"; };
  banner.querySelector("[data-tutto]").onclick = () => { nascosti.forEach((el) => { el.style.display = ""; }); banner.remove(); };
  // il titolo "Produzione" e la descrizione in alto non servono qui
  try { const h = container.querySelector("h1, h2"); const sub = h?.parentElement?.querySelector("p"); if (sub) sub.style.display = "none"; } catch (_) {}
  window.scrollTo(0, 0);
}

/* Ingredienti con "se non basta, compra" (es. ritagli di vitellone -> reale): se in magazzino
   c'e' gia' qualcosa del primo, all'apertura della lavorazione un avviso dice di usare prima quello
   e quanto prendere dell'alternativa. Nessuno deve scrivere niente. */
async function avvisoGiacenzaAlternative() {
  const cli = window.supabaseClient || window.supabase;
  if (!ricettaSelezionata?.id || !cli) return;
  const { data: ing } = await cli.from("ricetta_ingredienti")
    .select("nome_prodotto, prodotto_id, alternativa_prodotto_id, quantita, unita_misura")
    .eq("ricetta_id", ricettaSelezionata.id).not("alternativa_prodotto_id", "is", null);
  if (!ing || !ing.length) return;
  const ids = [...new Set(ing.flatMap((i) => [i.prodotto_id, i.alternativa_prodotto_id]).filter(Boolean))];
  const [{ data: gia }, { data: prod }] = await Promise.all([
    cli.from("v_magazzino_giacenze").select("prodotto_id, giacenza_attuale").in("prodotto_id", ids),
    cli.from("prodotti").select("id, nome").in("id", ids),
  ]);
  const g = new Map((gia || []).map((x) => [String(x.prodotto_id), Number(x.giacenza_attuale) || 0]));
  const nome = new Map((prod || []).map((x) => [String(x.id), x.nome]));
  const kg = (q, u) => { u = String(u || "").toLowerCase(); q = Number(q) || 0; return u === "kg" ? q : ["gr", "g", "grammi"].includes(u) ? q / 1000 : null; };
  const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString("it-IT");
  const righe = [];
  for (const i of ing) {
    const disp = g.get(String(i.prodotto_id)) || 0;
    if (disp <= 0) continue;
    // quanto serve: dalle dosi della lavorazione (planning), se ci sono
    const dose = (window.__rfDosiPlanning?.ingredienti || []).find((r) => String(r.ingrediente || "").toLowerCase() === String(i.nome_prodotto || "").toLowerCase());
    const serve = dose ? kg(dose.quantita, dose.unita_misura) : null;
    const alt = nome.get(String(i.alternativa_prodotto_id)) || "l'alternativa";
    const primo = nome.get(String(i.prodotto_id)) || i.nome_prodotto;
    if (serve != null && serve > 0) {
      const usa = Math.min(disp, serve), manca = Math.max(serve - disp, 0);
      righe.push(`Servono <b>${fmt(serve)} kg</b> di carne: prendi <b>${fmt(usa)} kg di ${escapeHtml(primo)}</b> dal magazzino`
        + (manca > 0 ? ` e <b>${fmt(manca)} kg di ${escapeHtml(alt)}</b>.` : `: bastano, niente ${escapeHtml(alt)}.`));
    } else {
      righe.push(`In magazzino ci sono <b>${fmt(disp)} kg di ${escapeHtml(primo)}</b>: usa prima quelli, poi ${escapeHtml(alt)} per quello che manca.`);
    }
  }
  if (!righe.length) return;
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center;";
  ov.innerHTML = `<div style="background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));">
    <div style="font-size:17px;font-weight:800;margin-bottom:8px;">♻️ Prima usa quello che c'è</div>
    ${righe.map((t) => `<div style="font-size:15px;line-height:1.45;margin-bottom:8px;">${t}</div>`).join("")}
    <button type="button" style="width:100%;margin-top:6px;border:0;border-radius:12px;padding:13px;background:#0E5A7A;color:#fff;font-weight:800;">Ok</button></div>`;
  document.body.appendChild(ov);
  ov.querySelector("button").onclick = () => ov.remove();
}

// Nel riquadro "Lavorazione da fare": scrivo quanto ho di un ingrediente e l'app sviluppa le dosi del resto
async function aggiungiCalcoloDosi(banner) {
  if (!ricettaSelezionata?.id || !banner) return;
  const lista = await elencoIngredientiRicetta(ricettaSelezionata.id);
  if (!lista.length) return;
  const box = document.createElement("div");
  box.style.cssText = "margin-top:10px;background:#fff;color:#0f2b3d;border-radius:10px;padding:10px;";
  box.innerHTML = `<div style="font-weight:800;font-size:14px;margin-bottom:6px;">📐 Ho questa quantità di…</div>
    <select id="bd-ing" class="input" style="width:100%;margin-bottom:6px;">${lista.map((x) => `<option value="${escapeAttr(x.nome)}" data-um="${escapeAttr(x.um)}">${escapeHtml(x.nome)}</option>`).join("")}</select>
    <div style="display:flex;gap:6px;">
      <input id="bd-q" class="input" type="number" inputmode="decimal" step="0.01" min="0" placeholder="quanto" style="flex:1;min-width:0;">
      <select id="bd-um" class="input" style="width:80px;"><option>kg</option><option>g</option><option>l</option><option>pz</option></select>
      <button type="button" id="bd-calc" class="app-button" style="white-space:nowrap;">Calcola</button>
    </div>
    <div id="bd-esito" style="margin-top:6px;"></div>`;
  banner.appendChild(box);
  const selI = box.querySelector("#bd-ing"), selU = box.querySelector("#bd-um");
  const unita = () => { const u = selI.selectedOptions[0]?.dataset.um; if (u && [...selU.options].some((o) => o.value === u)) selU.value = u; };
  selI.addEventListener("change", unita); unita();
  box.querySelector("#bd-calc").addEventListener("click", async () => {
    const esito = box.querySelector("#bd-esito");
    const q = Number(String(box.querySelector("#bd-q").value || "").replace(",", "."));
    if (!(q > 0)) { esito.textContent = "Scrivi quanto ne hai."; return; }
    const um = selU.value === "g" ? "kg" : selU.value;
    const valore = selU.value === "g" ? q / 1000 : q;
    const { data, error } = await (window.supabaseClient || window.supabase).rpc("scala_ricetta", {
      p_ricetta_id: ricettaSelezionata.id, p_modo: "vincolo", p_valore: valore, p_ingrediente: selI.value, p_um: um });
    if (error || !data || data.ok !== true) { esito.textContent = data?.errore || error?.message || "Non riesco a calcolare le dosi."; return; }
    mostraEsitoScala(esito, data, "");
  });
}

// Ingredienti della ricetta per "ho questa quantita' di..." (unita' proposta: kg, l o pz)
const _ingrScala = {};
async function elencoIngredientiRicetta(ricettaId) {
  if (_ingrScala[ricettaId]) return _ingrScala[ricettaId];
  const { data } = await (window.supabaseClient || window.supabase).from("ricetta_ingredienti")
    .select("nome_prodotto, unita_misura, quantita").eq("ricetta_id", ricettaId).order("ordine");
  const um = (u) => { u = String(u || "").toLowerCase(); return ["gr", "g", "kg", "grammi"].includes(u) ? "kg" : ["ml", "lt", "l"].includes(u) ? "l" : (u || "kg"); };
  // nell'elenco ogni voce dice quanta ne serve nella ricetta, e la piu' abbondante sta in cima:
  // cosi' "6 kg di farina" non si confonde con la farina del rinfresco del lievito madre (540 g)
  const grezzo = (x) => { const u = String(x.unita_misura || "").toLowerCase(), q = Number(x.quantita) || 0; return ["gr", "g", "grammi", "ml"].includes(u) ? q : ["kg", "lt", "l"].includes(u) ? q * 1000 : 0; };
  const etichetta = (x) => {
    const v = grezzo(x), u = String(x.unita_misura || "").toLowerCase(), liquido = ["ml", "lt", "l"].includes(u);
    if (!v) return Number(x.quantita).toLocaleString("it-IT", { maximumFractionDigits: 2 }) + " " + (x.unita_misura || "");
    return v >= 1000 ? (v / 1000).toLocaleString("it-IT", { maximumFractionDigits: 2 }) + (liquido ? " l" : " kg") : Math.round(v) + (liquido ? " ml" : " g");
  };
  const visti = new Set();
  const righe = (data || []).filter((x) => x.nome_prodotto && Number(x.quantita) > 0)
    .filter((x) => { const k = x.nome_prodotto.trim().toLowerCase(); if (visti.has(k)) return false; visti.add(k); return true; })
    .map((x) => ({ nome: x.nome_prodotto, um: um(x.unita_misura), peso: grezzo(x), label: x.nome_prodotto + " · in ricetta " + etichetta(x) }));
  righe.sort((a, b) => b.peso - a.peso);
  return (_ingrScala[ricettaId] = righe);
}

// Scelta veloce della conservazione quando il lotto non ha ancora la scadenza
function scegliConservazioneAlVolo() {
  return new Promise((resolve) => {
    const sc = (scenariConservazione || []).filter((x) => x && x.id != null);
    if (!sc.length) { alert("Manca la data di scadenza: questa ricetta non ha conservazioni impostate (Crea ricetta › Conservazione)."); return resolve(null); }
    const base = document.getElementById("prod-data")?.value || new Date().toISOString().slice(0, 10);
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center;";
    ov.innerHTML = `<div style="background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));">
      <div style="font-size:17px;font-weight:800;margin-bottom:4px;">Come si conserva?</div>
      <div style="font-size:13px;color:#64748b;margin-bottom:10px;">Serve per la scadenza sull'etichetta.</div>
      ${sc.map((x) => { const gg = Number(x.shelf_life_giorni) || 0; return `<button type="button" data-sc="${escapeAttr(String(x.id))}" data-gg="${gg}"
        style="display:block;width:100%;text-align:left;margin-bottom:6px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:12px;padding:12px;font-size:15px;">
        <b>${escapeHtml(x.scenario_label || "Conservazione")}</b> · ${gg} gg → scade il ${escapeHtml(rfFormatDateITA(addDaysISO(base, gg)))}</button>`; }).join("")}
      <button type="button" data-no style="width:100%;margin-top:4px;border:0;border-radius:12px;padding:12px;background:#f1f5f9;font-weight:700;">Annulla</button></div>`;
    document.body.appendChild(ov);
    ov.querySelector("[data-no]").onclick = () => { ov.remove(); resolve(null); };
    ov.querySelectorAll("[data-sc]").forEach((b) => b.addEventListener("click", () => {
      const iso = addDaysISO(base, Number(b.dataset.gg) || 0);
      const sel = document.getElementById("prod-conservazione");
      if (sel) { sel.value = b.dataset.sc; sel.dispatchEvent(new Event("change")); }
      const scEl = document.getElementById("prod-scadenza");
      if (scEl) scEl.value = iso;
      ov.remove();
      resolve(iso);
    }));
  });
}

// la fase (tra quelle da fare adesso) che produce un semilavorato da mettere in frigo
function faseSemilavoratoCorrente() {
  const vis = fasiDelPlanning();
  if (!vis) return null;
  const idx = Array.from(vis).filter((i) => fasiCache[i]?.semilavorato_nome).sort((a, b) => b - a)[0];
  return idx != null ? fasiCache[idx] : null;
}

// semilavorati delle fasi prima, in frigo, da prendere per la fase di adesso
async function mostraDaPrelevare(contenitore) {
  const lt = lottoCorrente();
  const vis = fasiDelPlanning();
  const cli = window.supabaseClient || window.supabase;
  if (!lt?.lotto_uuid || !vis || !contenitore || !cli) return;
  const primo = Math.min(...Array.from(vis).map((i) => Number(fasiCache[i]?.ordine) || 999));
  const { data } = await cli.from("produzione_semilavorati_fase").select("*").eq("lotto_uuid", lt.lotto_uuid).is("prelevato_il", null).order("fase_ordine");
  const righe = (data || []).filter((r) => (Number(r.fase_ordine) || 0) < primo);
  if (!righe.length) return;
  const box = document.createElement("div");
  box.style.cssText = "background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:12px 14px;margin-bottom:12px;";
  const disegna = () => {
    box.innerHTML = `<div style="font-weight:800;margin-bottom:6px;">🧩 Prendi dal frigo</div>` + righe.map((r) => `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:6px 0;border-top:1px solid #fde7cf;">
        <div style="font-size:14px;"><b>${escapeHtml(r.nome)}</b>${r.quantita ? " · " + formatNumber(r.quantita) + " " + escapeHtml(r.unita || "") : ""}${r.confezioni ? " · " + r.confezioni + " conf." : ""}
          <div style="font-size:12px;color:#7c2d12;">lotto ${escapeHtml(r.codice_lotto || "")}${r.data_scadenza ? " · scade " + escapeHtml(rfFormatDateITA(r.data_scadenza)) : ""}${r.creato_da ? " · " + escapeHtml(r.creato_da) : ""}</div></div>
        ${r.prelevato_il ? `<span style="color:#15803d;font-weight:800;">✓ preso</span>`
          : `<button type="button" data-prel="${r.id}" style="border:0;border-radius:10px;padding:8px 12px;background:#ea580c;color:#fff;font-weight:800;">✓ Preso</button>`}
      </div>`).join("");
    box.querySelectorAll("[data-prel]").forEach((b) => b.addEventListener("click", async () => {
      const r = righe.find((x) => String(x.id) === b.dataset.prel);
      const quando = new Date().toISOString();
      const chi = operatoreRisolto?.nome || window.state?.dipendente?.nome || null;
      const { error } = await cli.from("produzione_semilavorati_fase").update({ prelevato_il: quando, prelevato_da: chi }).eq("id", r.id);
      if (error) return alert("Non registrato: " + error.message);
      r.prelevato_il = quando; disegna();
    }));
  };
  disegna();
  contenitore.parentElement.insertBefore(box, contenitore);
}

function idxFasiContinueDaFirmare() {
  const vis = fasiDelPlanning();
  return logHaccp
    .map((log, idx) => ({ log, idx, tipo: String(fasiCache[idx]?.tipo_fase || "").toLowerCase() }))
    .filter((r) => !vis || vis.has(r.idx))
    .filter((r) => TIPI_FASE_CONTINUA.includes(r.tipo) && (!Array.isArray(r.log.firme) || r.log.firme.length === 0))
    .map((r) => r.idx);
}

function applicaFirmaAIdx(idx, match) {
  const log = logHaccp[idx];
  log.firme = Array.isArray(log.firme) ? log.firme : [];
  log.firme.push({ operatore_id: match.id ?? null, operatore_nome: match.nome, firmato_il: new Date().toISOString() });
  applicaFirmePrincipale(log);

  /* Orario LOCALE, non UTC. toISOString() restituisce l'ora di Greenwich:
     firmando alle 08:44 il campo scriveva 06:44, due ore indietro, e su un
     registro HACCP l'ora sbagliata vale meno di nessuna ora. */
  const _oraLocale = (d) => {
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
         + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  };
  const _ora = new Date();
  const _tipoFirma = String(log.fase_tipo || "").toLowerCase();

  // Porzionatura: solo promemoria delle grammature, nessun orario
  if (_tipoFirma === "porzionatura") { log.ora_inizio = ""; log.ora_fine = ""; }
  // Stoccaggio: un solo orario, quello in cui il prodotto e' stato riposto
  else if (_tipoFirma === "conservazione") {
    if (!log.ora_inizio) log.ora_inizio = _oraLocale(_ora);
    log.ora_fine = log.ora_inizio;
  }
  else if (!log.ora_fine) log.ora_fine = _oraLocale(_ora);

  /* L'inizio della fase e' la fine di quella precedente: cosi' la durata
     reale esce da sola e nessuno deve scrivere due orari a mano mentre
     cucina. Se e' la prima fase, parte dalla firma stessa. */
  if (!log.ora_inizio && _tipoFirma !== "porzionatura") {
    let inizio = null;
    for (let k = idx - 1; k >= 0; k--) {
      // dopo un riposo partito da solo l'inizio vero non si sa: si chiede quanto ci si e' messo
      if (logHaccp[k]?.inizio_origine === "automatica") break;
      if (logHaccp[k]?.ora_fine) { inizio = logHaccp[k].ora_fine; break; }
    }
    log.ora_inizio = inizio || log.ora_fine;
  }
  calcolaHaccpDurata(idx);

  /* Tempo che non torna (Inizia fase premuto solo alla fine, o mai): invece di salvare
     "0 minuti", che falsano le medie, si chiede quanto ci si e' messo. Vuoto = non lo so. */
  if (!["porzionatura", "conservazione", "raffreddamento", "abbattimento", "attesa"].includes(_tipoFirma)
      && !(Number(log.durata_reale_min) >= 2)) {
    const risp = window.prompt("Quanti minuti ci hai messo per \"" + (log.fase_nome || "questa fase") + "\"?\n(Lascia vuoto se non lo sai)", "");
    const min = Number(String(risp || "").replace(",", "."));
    if (min > 0 && min < 1440) {
      const fine = new Date(log.ora_fine || Date.now());
      log.ora_inizio = _oraLocale(new Date(fine.getTime() - min * 60000));
      log.durata_reale_min = Math.round(min);
      log.inizio_origine = "dichiarato";
    } else {
      log.durata_reale_min = null;
    }
  }

  /* La firma va nel database SUBITO, non al salvataggio della produzione.
     Prima le firme restavano nel browser fino a "Registra produzione": il KDS
     mostrava 4/7 mentre in cucina ne erano state firmate sei, e tutte
     finivano registrate con lo stesso orario, quello del salvataggio, invece
     che con l'ora vera in cui la fase e' stata eseguita. Se la pagina si
     ricaricava, le firme non ancora salvate sparivano.
     Le righe fase esistono gia' dall'apertura del lotto (le crea un trigger
     sul database), quindi qui basta aggiornare quella giusta.
     Niente async e niente await: se la rete e' lenta la cucina non aspetta,
     e in caso di errore la firma resta a schermo e viene comunque riscritta
     dal salvataggio finale. */
  // nessun lotto ancora: lo apro adesso e salvo tutte le firme fatte finora
  if (!(resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid)) && ricettaSelezionata?.id) {
    assicuraLottoPerFirme();
  }
  try {
    const _uuid = resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid) || null;
    const _cli = window.supabaseClient || window.supabase;
    if (_uuid && _cli && log.fase_id) {
      _cli.from("produzione_log_haccp").update({
        operatore_id: log.operatore_id || null,
        operatore_nome: log.operatore_nome || null,
        temperatura_rilevata: (log.temperatura_rilevata === "" || log.temperatura_rilevata == null)
                              ? null : Number(log.temperatura_rilevata),
        ora_inizio: log.ora_inizio ? new Date(log.ora_inizio).toISOString() : null,
        ora_fine: log.ora_fine ? new Date(log.ora_fine).toISOString() : null,
        valore_misurato: log.valore_misurato ?? null, valore_um: log.valore_um || null,
        durata_reale_min: log.durata_reale_min ?? null,
        inizio_origine: log.inizio_origine || null,
        esito: log.esito || "ok",
        note: log.note || null,
        firmato_da: log.firmato_da || null,
        firmato_il: log.firmato_il || new Date().toISOString(),
        firme: log.firme || []
      }).eq("lotto_id", _uuid).eq("fase_id", log.fase_id)
        .then(function (r) { if (r && r.error) console.warn("firma non salvata subito:", r.error.message); })
        .catch(function (e) { console.warn("firma non salvata subito:", e); });
    }
  } catch (e) {
    console.warn("firma immediata saltata:", e);
  }
}

/* RIPOSI: le fasi di riposo (frigo, lievitazione, riposo in stoffa...) non si firmano a mano.
   Appena si firma la fase prima, il riposo parte e si firma da solo con lo stesso operatore.
   Nel registro resta l'ora in cui il riposo e' iniziato; la durata prevista sta nella ricetta e nel Planning. */
// Fasi che partono e si firmano da sole quando si firma quella prima: riposi, frigo, raffreddamento, abbattitore.
// Es. finita la preparazione, il prodotto va in frigo o in abbattitore per X tempo: niente firma. Il tempo e' quello della ricetta.
// Restano a mano le fasi con una misura da registrare (pH).
function faseAutomatica(f) {
  if (!f) return false;
  if (/\bph\b/i.test(String(f.nome_fase || ""))) return false;
  return !!f.riposo || ["attesa", "raffreddamento", "abbattimento"].includes(String(f.tipo_fase || "").toLowerCase());
}

function autoFirmaRiposi(idxFirmata, match) {
  const p2 = (n) => String(n).padStart(2, "0");
  let k = idxFirmata + 1, n = 0;
  while (k < logHaccp.length && n < 4) {
    const log = logHaccp[k];
    if (!faseAutomatica(fasiCache[k]) || !log || (Array.isArray(log.firme) && log.firme.length)) break;
    const ora = new Date();
    log.firme = [{ operatore_id: match.id ?? null, operatore_nome: match.nome, firmato_il: ora.toISOString() }];
    applicaFirmePrincipale(log);
    const locale = ora.getFullYear() + "-" + p2(ora.getMonth() + 1) + "-" + p2(ora.getDate()) + "T" + p2(ora.getHours()) + ":" + p2(ora.getMinutes());
    log.ora_inizio = locale;
    log.ora_fine = locale;
    log.durata_reale_min = null;
    log.inizio_origine = "automatica";
    try {
      const _uuid = resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid) || null;
      const _cli = window.supabaseClient || window.supabase;
      if (_uuid && _cli && log.fase_id) {
        _cli.from("produzione_log_haccp").update({
          operatore_id: log.operatore_id || null,
          operatore_nome: log.operatore_nome || null,
          ora_inizio: new Date(locale).toISOString(),
          ora_fine: new Date(locale).toISOString(),
          durata_reale_min: null,
          inizio_origine: "automatica",
          esito: log.esito || "ok",
          firmato_da: log.firmato_da || null,
          firmato_il: log.firmato_il || ora.toISOString(),
          firme: log.firme
        }).eq("lotto_id", _uuid).eq("fase_id", log.fase_id)
          .then(function (r) { if (r && r.error) console.warn("riposo non salvato subito:", r.error.message); })
          .catch(function (e) { console.warn("riposo non salvato subito:", e); });
      }
    } catch (e) { console.warn("firma riposo saltata:", e); }
    k++; n++;
  }
}

function firmaFasiContinue() {
  const targets = idxFasiContinueDaFirmare();
  if (!targets.length) { alert("Nessuna fase di preparazione/cottura da firmare."); return; }

  let match = null;
  if (operatoreRisolto?.id) {
    match = dipendentiCache.find((d) => String(d.id) === String(operatoreRisolto.id)) || operatoreRisolto;
  } else {
    const pin = (prompt(`PIN di chi ha eseguito queste ${targets.length} fasi (preparazione/cottura):`, "") || "").trim();
    if (!pin) return;
    match = dipendentiCache.find((d) => (d.pin ?? "").toString() === pin);
    if (!match) { alert("PIN non valido ❌"); return; }
  }
  if (!match) { alert("Inserisci prima il PIN operatore in alto ❌"); return; }

  targets.forEach((idx) => { applicaFirmaAIdx(idx, match); autoFirmaRiposi(idx, match); });
  renderFasiHaccp();
  aggiornaAbilitazioneStampe();
}

function aggiornaAbilitazioneStampe() {
  // Le etichette si possono stampare se il lotto e' salvato/ripreso OPPURE
  // se tutte le fasi HACCP risultano firmate (preparazione di fatto completata).
  const tutteFirmate = logHaccp.length > 0 && logHaccp.every((l) => l.firmato);
  const abilita = !!lottoCorrente() || tutteFirmate;
  const pL = document.getElementById("btn-print-lotto");
  const pC = document.getElementById("btn-print-coprodotti");
  const pE = document.getElementById("btn-print-etichettatrice");
  if (pL) { if (abilita) pL.removeAttribute("disabled"); else pL.setAttribute("disabled", "disabled"); }
  if (pC) { if (abilita) pC.removeAttribute("disabled"); else pC.setAttribute("disabled", "disabled"); }
  if (pE) { if (abilita) pE.removeAttribute("disabled"); else pE.setAttribute("disabled", "disabled"); }
}

/* "Le hai fatte tu o erano gia' fatte prima?": scheda a tutto schermo (i prompt del browser su mobile spesso non compaiono) */
function chiediFasiSaltate(nomi) {
  return new Promise((resolve) => {
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99999;display:flex;align-items:flex-end;justify-content:center;";
    const opz = "";
    ov.innerHTML = '<div style="background:#fff;width:100%;max-width:520px;border-radius:16px 16px 0 0;padding:16px 16px 22px;max-height:92vh;overflow:auto;">'
      + '<div style="font-weight:800;font-size:17px;margin-bottom:6px;">Fasi prima non firmate</div>'
      + '<div style="font-size:15px;margin-bottom:10px;">' + nomi.map((n) => "• " + escapeHtml(n)).join("<br>") + '</div>'
      + '<div style="font-size:15px;margin-bottom:12px;">Le hai fatte tu o erano già fatte prima?</div>'
      + '<button type="button" id="sx-io" class="app-button" style="width:100%;margin-bottom:8px;">Le ho fatte io</button>'
      + '<button type="button" id="sx-prima" class="app-button secondary" style="width:100%;">↩︎ Erano già fatte prima</button>'
      + '<div id="sx-form" style="display:none;margin-top:12px;">'
      + opz
      + '<div style="font-size:13px;color:#475569;margin-bottom:4px;">📷 Foto dell\'etichetta del lavoro già fatto</div>'
      + '<input id="sx-foto" type="file" accept="image/*" capture="environment" class="input" style="margin-bottom:10px;">'
      + '<button type="button" id="sx-ok" class="app-button" style="width:100%;">Conferma</button></div>'
      + '<button type="button" id="sx-annulla" style="width:100%;margin-top:10px;border:0;background:none;color:#64748b;font-size:14px;padding:8px;">Annulla</button></div>';
    document.body.appendChild(ov);
    const chiudi = (v) => { ov.remove(); resolve(v); };
    ov.querySelector("#sx-io").addEventListener("click", () => chiudi({ tipo: "io" }));
    ov.querySelector("#sx-annulla").addEventListener("click", () => chiudi(null));
    ov.querySelector("#sx-prima").addEventListener("click", () => { ov.querySelector("#sx-form").style.display = "block"; });
    ov.querySelector("#sx-ok").addEventListener("click", () => {
      const chi = null;
      const foto = ov.querySelector("#sx-foto").files?.[0] || null;
      /* basta la foto dell'etichetta: chi l'ha fatto lo dice l'etichetta */
      if (!foto) { alert("Fotografa l'etichetta del lavoro già fatto."); return; }
      chiudi({ tipo: "prima", foto });
    });
  });
}

async function segnaGiaSvolte(idxs, r) {
  const cli = window.supabaseClient || window.supabase;
  const azId = window.state?.azienda?.id;
  let url = "";
  try {
    if (r.foto && cli) {
      const path = "fasi-gia-svolte/" + azId + "/" + Date.now() + "_" + Math.random().toString(36).slice(2, 6) + ".jpg";
      const up = await cli.storage.from("media-aziende").upload(path, r.foto, { contentType: r.foto.type || "image/jpeg", upsert: false });
      if (!up.error) url = cli.storage.from("media-aziende").getPublicUrl(path).data.publicUrl || "";
    }
  } catch (e) { console.warn("foto fase gia' svolta non caricata:", e); }
  const chi = null, nome = null;
  const ora = new Date().toISOString();
  const _uuid = resumeLottoUUID || (savedLotto && savedLotto.lotto_uuid) || null;
  for (const k of idxs) {
    const log = logHaccp[k];
    log.firme = [{ operatore_id: null, operatore_nome: "Già svolta prima (foto etichetta)", firmato_il: ora, gia_svolta: true }];
    applicaFirmePrincipale(log);
    log.esito = "ok"; log.gia_svolta = true; log.svolta_da = null; log.svolta_foto_url = url || null;
    // niente orari inventati: la fase non e' stata fatta adesso
    log.ora_inizio = ""; log.ora_fine = ""; log.durata_reale_min = null;
    log.note = [log.note, "Già svolta in precedenza" + (url ? " — foto etichetta: " + url : " (foto non caricata)")].filter(Boolean).join(" · ");
    if (_uuid && cli && log.fase_id) {
      cli.from("produzione_log_haccp").update({
        operatore_id: log.operatore_id || null, operatore_nome: log.operatore_nome || null,
        ora_inizio: null, ora_fine: null, durata_reale_min: null, esito: "ok", note: log.note,
        firmato_da: log.firmato_da || null, firmato_il: log.firmato_il || ora, firme: log.firme,
        gia_svolta: true, svolta_da: null, svolta_foto_url: url || null
      }).eq("lotto_id", _uuid).eq("fase_id", log.fase_id)
        .then(function (res) { if (res && res.error) console.warn("fase gia' svolta non salvata subito:", res.error.message); })
        .catch(function (e) { console.warn("fase gia' svolta non salvata subito:", e); });
    }
  }
}

function applicaFirmePrincipale(log) {
  const firme = Array.isArray(log.firme) ? log.firme : [];
  if (!firme.length) {
    log.firmato = false; log.operatore_id = null; log.operatore_nome = ""; log.firmato_da = ""; log.firmato_il = "";
    return;
  }
  const primo = firme[0];
  log.firmato = true;
  log.operatore_id = primo.operatore_id;      // il primo firmatario resta il principale (per costo/valutazioni)
  log.operatore_nome = primo.operatore_nome;
  log.firmato_da = firme.map((f) => f.operatore_nome).join(" + ");
  log.firmato_il = primo.firmato_il;
}

function rimuoviFirmaFase(idx, i) {
  const log = logHaccp[idx];
  if (!log || !Array.isArray(log.firme)) return;
  log.firme.splice(i, 1);
  applicaFirmePrincipale(log);
  renderFasiHaccp();
}
window.__rimuoviFirmaFase = rimuoviFirmaFase;

// ── Lotto aperto: salvataggio di resa, confezioni, scadenza e note sul lotto ──
let lottoApertoCodice = null;
// Lotto su cui si lavora: chiuso (savedLotto) oppure aperto/ripreso (resumeLottoUUID)
/* ============ COPRODOTTI E SOTTOPRODOTTI DI FASE ============
   Durante una fase (es. porzionatura) si registrano ritagli e scarti,
   ognuno con la sua etichetta stampata subito. */
const _coproCache = {};
async function caricaCoproFasi(list) {
  const lotto = lottoCorrente();
  const cli = window.supabaseClient || window.supabase;
  if (!lotto?.lotto_uuid || !cli) return;
  const { data } = await cli.from("produzione_fasi_coprodotti").select("*").eq("lotto_uuid", lotto.lotto_uuid).order("id");
  (data || []).forEach((r) => { (_coproCache[r.fase_id] ||= new Map()).set(r.id, r); });
  list.querySelectorAll(".rf-copro-lista").forEach((box) => {
    const f = fasiCache[+box.dataset.idx];
    const righe = f ? Array.from((_coproCache[f.id] || new Map()).values()) : [];
    box.innerHTML = righe.map((r) => `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:13px;padding:5px 0;">
        <span><b>${r.tipo === "sottoprodotto" ? "🗑 Sottoprodotto" : "♻️ Coprodotto"}</b> · ${escapeHtml(r.nome)} · ${formatNumber(r.quantita)} ${escapeHtml(r.unita || "")}</span>
        <button type="button" class="app-button small gray rf-copro-stampa" data-id="${r.id}" data-fase="${f.id}">🏷</button>
      </div>`).join("");
    box.querySelectorAll(".rf-copro-stampa").forEach((b) => b.addEventListener("click", () => {
      const r = _coproCache[b.dataset.fase]?.get(+b.dataset.id); if (r) stampaCoproFase(r);
    }));
  });
}

function apriCoproFase(idx) {
  const f = fasiCache[idx];
  if (!f) return;
  if (!lottoCorrente()?.lotto_uuid) return alert("Apri prima la lavorazione dal planning o riprendi il lotto.");
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center;";
  const nomiProdotti = (prodottiCache || []).map((p) => p.nome).filter(Boolean).slice(0, 3000);
  ov.innerHTML = `
    <div style="background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));">
      <div style="font-size:17px;font-weight:800;">♻️ ${escapeHtml(f.nome_fase || "Fase")}</div>
      <div style="display:flex;gap:6px;margin:12px 0;">
        <button type="button" data-tipo="coprodotto" class="app-button" style="flex:1;">♻️ Coprodotto</button>
        <button type="button" data-tipo="sottoprodotto" class="app-button gray" style="flex:1;">🗑 Sottoprodotto</button>
      </div>
      <div style="font-size:12px;color:#64748b;margin-bottom:8px;">Coprodotto: si riusa (ritagli per ragù, ripieni…). Sottoprodotto: scarto per brodo, fondi o smaltimento.</div>
      <label style="font-size:12px;font-weight:700;">Cos'è</label>
      <input id="cp-nome" class="input" list="cp-prodotti" placeholder="Es: ritagli di manzo" style="width:100%;margin-bottom:8px;">
      <datalist id="cp-prodotti">${nomiProdotti.map((n) => `<option value="${escapeAttr(n)}">`).join("")}</datalist>
      <div style="display:flex;gap:8px;">
        <div style="flex:1;"><label style="font-size:12px;font-weight:700;">Quantità</label>
          <input id="cp-q" class="input" type="number" inputmode="decimal" step="0.001" min="0" placeholder="0,500" style="width:100%;"></div>
        <div style="width:90px;"><label style="font-size:12px;font-weight:700;">Unità</label>
          <select id="cp-um" class="input" style="width:100%;"><option>kg</option><option>g</option><option>pz</option><option>lt</option></select></div>
      </div>
      <label style="font-size:12px;font-weight:700;margin-top:8px;display:block;">Conservazione</label>
      <select id="cp-cons" class="input" style="width:100%;">
        ${(scenariConservazione || []).map((sc) => `<option value="${escapeAttr(String(sc.id))}" data-gg="${Number(sc.shelf_life_giorni) || 0}" ${String(sc.id) === String(document.getElementById("prod-conservazione")?.value || "") ? "selected" : ""}>${escapeHtml(sc.scenario_label || "Conservazione")} · ${Number(sc.shelf_life_giorni) || 0} gg</option>`).join("")}
        <option value="" data-gg="">Altro: scrivo io la data</option>
      </select>
      <label style="font-size:12px;font-weight:700;margin-top:8px;display:block;">Scadenza</label>
      <input id="cp-scad" class="input" type="date" style="width:100%;">
      <label style="font-size:12px;font-weight:700;margin-top:8px;display:block;">Firma: PIN di chi lo fa</label>
      <input id="cp-pin" class="input" type="password" inputmode="numeric" autocomplete="off" placeholder="${firmatarioDelTelefono() ? "vuoto = firmi tu (" + escapeAttr(firmatarioDelTelefono().nome) + ")" : "PIN"}" style="width:100%;">
      <div style="display:flex;gap:8px;margin-top:14px;">
        <button type="button" data-no class="app-button gray" style="flex:1;">Annulla</button>
        <button type="button" data-si class="app-button" style="flex:2;">Salva e stampa 🏷</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  // scadenza con gli stessi parametri della ricetta: oggi + giorni della conservazione scelta
  const consSel = ov.querySelector("#cp-cons"), scadEl = ov.querySelector("#cp-scad");
  const oggiISO = (() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })();
  const ricalcola = () => {
    const gg = consSel.selectedOptions[0]?.dataset.gg;
    if (gg !== "" && gg != null) scadEl.value = addDaysISO(document.getElementById("prod-data")?.value || oggiISO, Number(gg) || 0);
  };
  consSel.addEventListener("change", ricalcola);
  if (consSel.value) ricalcola(); else scadEl.value = document.getElementById("prod-scadenza")?.value || "";
  let tipo = "coprodotto";
  ov.querySelectorAll("[data-tipo]").forEach((b) => b.addEventListener("click", () => {
    tipo = b.dataset.tipo;
    ov.querySelectorAll("[data-tipo]").forEach((x) => x.classList.toggle("gray", x !== b));
  }));
  ov.querySelector("[data-no]").onclick = () => ov.remove();
  ov.querySelector("[data-si]").onclick = async () => {
    const nome = ov.querySelector("#cp-nome").value.trim();
    const q = Number(String(ov.querySelector("#cp-q").value || "").replace(",", "."));
    if (!nome || !(q > 0)) return alert("Scrivi cos'è e la quantità.");
    if (!scadEl.value) return alert("La scadenza è obbligatoria.");
    const pin = String(ov.querySelector("#cp-pin").value || "").trim();
    const firma = pin ? dipendentiCache.find((d) => (d.pin ?? "").toString() === pin) : firmatarioDelTelefono();
    if (!firma) return alert(pin ? "PIN non valido ❌" : "Serve la firma: inserisci il PIN di chi lo fa.");
    const prod = (prodottiCache || []).find((p) => String(p.nome || "").toLowerCase() === nome.toLowerCase()) || null;
    const lotto = lottoCorrente();
    const cli = window.supabaseClient || window.supabase;
    const riga = {
      azienda_id: window.state?.azienda?.id, lotto_uuid: lotto.lotto_uuid, codice_lotto: lotto.codice_lotto || null,
      fase_id: f.id, fase_nome: f.nome_fase || null, tipo, prodotto_id: prod?.id || null, nome: prod?.nome || nome,
      quantita: q, unita: ov.querySelector("#cp-um").value, data_scadenza: scadEl.value,
      creato_da: firma.nome, operatore_id: firma.id || null,
      note: consSel.value ? "Conservazione: " + (consSel.selectedOptions[0]?.textContent || "") : null
    };
    const { data, error } = await cli.from("produzione_fasi_coprodotti").insert(riga).select().single();
    if (error) return alert("Non salvato: " + error.message);
    ov.remove();
    (_coproCache[f.id] ||= new Map()).set(data.id, data);
    renderFasiHaccp();
    stampaCoproFase(data);
  };
}

// chi ha firmato le fasi di questo lotto (va sull'etichetta)
function operatoriDelLotto() {
  const nomi = [];
  (logHaccp || []).forEach((l) => {
    (Array.isArray(l.firme) ? l.firme : []).forEach((f) => { if (f?.operatore_nome && !nomi.includes(f.operatore_nome)) nomi.push(f.operatore_nome); });
    if (l.operatore_nome && !nomi.includes(l.operatore_nome)) nomi.push(l.operatore_nome);
  });
  return nomi.join(", ");
}

// Etichetta coprodotto/sottoprodotto sulla Brother (Raspberry), come quelle del lotto
async function stampaCoproFase(r) {
  const supabase = window.supabaseClient || window.supabase;
  const { data: produttore } = await supabase.from("etichette_produttore").select("ragione_sociale, indirizzo, partita_iva")
    .eq("azienda_id", window.state?.azienda?.id).limit(1).maybeSingle();
  const formato = await scegliFormatoEtichetta();
  if (!formato) return;
  const um = String(r.unita || "").toLowerCase();
  const peso = um === "kg" ? Math.round(Number(r.quantita) * 1000) : um === "g" ? Math.round(Number(r.quantita)) : null;
  const etichetta = {
    denominazione: (r.tipo === "sottoprodotto" ? "SOTTOPRODOTTO · " : "COPRODOTTO · ") + String(r.nome || ""),
    ingredienti: null, allergeni: [],
    conservazione: "Da " + (window.__rfProdottoPlanning || ricettaSelezionata?.nome || "lavorazione") + (r.fase_nome ? " · fase " + r.fase_nome : "")
      + (peso ? "" : " · " + formatNumber(r.quantita) + " " + (r.unita || "")),
    confermata: true,
  };
  const info = { codice_lotto: r.codice_lotto || lottoCorrente()?.codice_lotto || "", data_scadenza: r.data_scadenza || null,
                 operatore: r.creato_da || operatoriDelLotto() };
  const esito = await inviaEtichetteLotto({ etichetta, produttore: produttore || {}, info, peso, copie: 1, formato });
  if (esito.motivo === "troppo_lungo") return alert("Il testo non entra nell'etichetta: allungala nella scelta del formato.");
  if (!esito.ok) return alert("Errore invio etichetta: " + esito.motivo);
  alert("🏷 Etichetta inviata alla Brother.");
}

function stampaCoproFasePdf(r) {
  rfChooseLabelFormat().then(async (format) => {
    if (!format) return;
    const oggiISO = new Date().toISOString().slice(0, 10);
    await rfPrintLabelsPdf({
      format,
      title: r.tipo === "sottoprodotto" ? "Etichetta sottoprodotto" : "Etichetta coprodotto",
      labels: [{
        titolo: (r.tipo === "sottoprodotto" ? "SOTTOPRODOTTO · " : "COPRODOTTO · ") + String(r.nome || ""),
        lotto: r.codice_lotto || ("LOTTO-" + String(r.lotto_uuid || "").slice(0, 8)),
        lotto_uuid: r.lotto_uuid || null,
        dataProduzione: rfFormatDateITA(String(r.created_at || oggiISO).slice(0, 10)),
        dataScadenza: r.data_scadenza ? rfFormatDateITA(r.data_scadenza) : "",
        rows: [
          { k: "Quantità", v: `${formatNumber(r.quantita)} ${r.unita || ""}` },
          r.fase_nome ? { k: "Da fase", v: r.fase_nome } : null,
          r.creato_da ? { k: "Operatore", v: r.creato_da } : null
        ],
        footer: "Generato da Ristoflow — Produzione"
      }]
    });
  });
}

function lottoCorrente() {
  if (savedLotto) return savedLotto;
  if (resumeLottoUUID) return { lotto_uuid: resumeLottoUUID, codice_lotto: lottoApertoCodice || null };
  return null;
}
let _timerLottoAperto = null;
function pianificaSalvataggioLottoAperto() {
  if (!resumeLottoUUID || savedLotto) return;
  clearTimeout(_timerLottoAperto);
  _timerLottoAperto = setTimeout(() => aggiornaLottoAperto(false), 1200);
}
async function aggiornaLottoAperto(manuale) {
  if (!resumeLottoUUID || savedLotto) return;
  const supabase = window.supabaseClient || window.supabase;
  const esito = document.getElementById("r-esito");
  try {
    const pesoReale = getPesoRealeKg();
    const agg = {
      quantita_output: pesoReale || null,
      ...(resaAttesaKg() ? { resa_attesa_kg: resaAttesaKg() } : {}),
      dettaglio_confezionamento: buildDettaglioConfezionamento(),
      ...(stampoOggi ? { stampo: stampoOggi } : {}),
      note: document.getElementById("prod-note-lotto")?.value || null,
    };
    const scad = document.getElementById("prod-scadenza")?.value || null;
    if (scad) agg.data_scadenza = scad;
    const scen = document.getElementById("prod-conservazione")?.value || null;
    if (scen) agg.scenario_conservazione_id = scen;
    const { error } = await supabase.from("produzione_lotti").update(agg)
      .eq("lotto_uuid", resumeLottoUUID).eq("stato", "aperta");
    if (error) throw error;
    if (manuale) await salvaLogHaccpConLotto(resumeLottoUUID, window.state?.azienda?.id, true);
    if (esito) { esito.textContent = "💾 Salvato alle " + new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); esito.style.color = "#15803d"; }
  } catch (e) {
    console.error("aggiornaLottoAperto:", e);
    if (esito) { esito.textContent = "❌ Salvataggio non riuscito: " + (e.message || e); esito.style.color = "#b91c1c"; }
  }
}

// Firma senza lotto ancora registrato: il lotto si apre da solo, cosi' la firma va nel database.
// (Prima restava solo sul telefono: chi usciva senza "Registra" perdeva tutte le firme.)
function assicuraLottoPerFirme() {
  if (window.__rfCreaLottoPromise) return window.__rfCreaLottoPromise;
  window.__rfCreaLottoPromise = (async () => {
    try { await salvaProduzione({ auto: true }); } catch (e) { console.warn("lotto per firme:", e); }
    finally { window.__rfCreaLottoPromise = null; }
  })();
  return window.__rfCreaLottoPromise;
}

// i cartellini fotografati all'inizio aprono da soli la lavorazione
window.__rfAssicuraLotto = assicuraLottoPerFirme;

async function salvaProduzione(opzioni = {}) {
  const esito = document.getElementById("r-esito") || null;
  const setEsito = (msg, err) => { if (esito) { esito.textContent = msg; esito.style.color = err ? "#b91c1c" : "#15803d"; } };

  if (!ricettaSelezionata?.id) { alert("Seleziona prima una ricetta."); return; }
  if (savedLotto) { alert("Produzione già registrata."); return; }
  // Lotto gia' aperto: non se ne crea un altro, si aggiorna quello
  if (resumeLottoUUID) { await aggiornaLottoAperto(true); return; }

  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  if (!supabase || !aziendaId) { alert("Sessione non valida."); return; }

  const btn = document.getElementById("btn-salva-produzione");
  const btnTop = document.getElementById("btn-salva-produzione-top");
  if (btn) { btn.disabled = true; btn.textContent = "Salvataggio..."; }

  try {
    const dataProd = document.getElementById("prod-data")?.value || new Date().toISOString().slice(0, 10);
    const scadenza = document.getElementById("prod-scadenza")?.value || null;
    const note = document.getElementById("prod-note-lotto")?.value || null;
    const pesoReale = getPesoRealeKg();
    const scenarioId = document.getElementById("prod-conservazione")?.value || null;
    const conservazioneLibera = (document.getElementById("prod-conservazione-libera")?.value || "").trim() || null;
    const lottoUuid = (crypto?.randomUUID && crypto.randomUUID()) || null;

    // 0) c'e' gia' un lotto aperto oggi della stessa ricetta? si continua su quello invece di farne un doppione
    //    (oggi: 4 lotti di crostata aperti in 3 minuti premendo piu' volte)
    {
      const { data: gia } = await supabase.from("produzione_lotti")
        .select("lotto_uuid, codice_lotto, created_at").eq("azienda_id", aziendaId).eq("ricetta_id", ricettaSelezionata.id)
        .eq("stato", "aperta").eq("data_produzione", dataProd).order("created_at", { ascending: false }).limit(1);
      const g = gia && gia[0];
      if (g && opzioni.auto) {
        // firma automatica: si aggancia al lotto gia' aperto oggi, senza chiedere
        resumeLottoUUID = g.lotto_uuid;
        lottoApertoCodice = g.codice_lotto || null;
        await salvaLogHaccpConLotto(g.lotto_uuid, aziendaId, true);
        if (btn) { btn.disabled = false; btn.textContent = "💾 Salva avanzamento"; }
        return;
      }
      if (g) {
        const ora = new Date(g.created_at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
        if (confirm(`C'è già un lotto aperto oggi per questa ricetta: ${g.codice_lotto} (aperto alle ${ora}).\n\nOK = continua su quello\nAnnulla = apri un lotto nuovo`)) {
          if (btn) { btn.disabled = false; btn.textContent = "💾 Registra / apri in Produzioni"; }
          await resumeDaLotto(g.lotto_uuid);
          return;
        }
      }
    }

    // 1) crea il lotto in stato "aperta" -> comparirà in Produzioni aperte
    const { data: nuovo, error } = await supabase.from("produzione_lotti").insert({
      azienda_id: aziendaId,
      ricetta_id: ricettaSelezionata.id,
      data_produzione: dataProd,
      data_scadenza: scadenza,
      quantita_output: pesoReale || null,
      resa_attesa_kg: resaAttesaKg(),
      unita_misura: "kg",
      scenario_conservazione_id: scenarioId,
      conservazione_libera: conservazioneLibera,
      stato: "aperta",
      sede_uuid: window.state?.sedeAttiva?.id || null,
      luogo: window.state?.sedeAttiva?.nome || null,
      note: note,
      operatore_id: operatoreRisolto?.id || null,
      lotto_uuid: lottoUuid,
      dettaglio_confezionamento: buildDettaglioConfezionamento(),
      ...(stampoOggi ? { stampo: stampoOggi } : {}),
    }).select("id, lotto_uuid, codice_lotto").single();

    if (error) throw error;
    const luuid = nuovo?.lotto_uuid || lottoUuid;

    // 2) salva TUTTE le fasi HACCP (incluse porzionatura/confezionamento/conservazione sintetiche)
    //    con le eventuali firme già apposte in questa schermata
    await salvaLogHaccpConLotto(luuid, aziendaId, false);

    // 3) aggancio lo stato locale: la produzione è ora "aperta" e stampabile
    // Il lotto e' APERTO, non chiuso: la scheda resta modificabile (resa, confezioni, firme)
    // e ogni modifica si salva da sola sul lotto. Si blocca solo quando viene chiuso/firmato.
    savedLotto = null;
    savedLottoUUID = luuid;
    resumeLottoUUID = luuid;
    lottoApertoCodice = nuovo.codice_lotto || String(luuid).slice(0, 8);
    // il lavoro partito a voce diventa questo lotto: sparisce da "lavoro in corso"
    if (window.__rfLavoroVoce) {
      supabase.from("voce_lavori_aperti").update({ chiuso_at: new Date().toISOString(), lotto_id: nuovo?.id || null })
        .eq("id", window.__rfLavoroVoce).then(() => {}, () => {});
      window.__rfLavoroVoce = null;
    }
    aggiornaAbilitazioneStampe();
    setEsito("✅ Produzione aperta. Lotto: " + lottoApertoCodice + ". Resa e confezioni si salvano da sole.", false);
    if (btn) { btn.disabled = false; btn.textContent = "💾 Salva avanzamento"; }
    if (btnTop) { btnTop.disabled = false; btnTop.textContent = "💾 Salva avanzamento"; }
  } catch (e) {
    console.error("salvaProduzione:", e);
    setEsito("❌ Errore: " + (e.message || "salvataggio non riuscito"), true);
    if (btn) { btn.disabled = false; btn.textContent = "💾 Registra / apri in Produzioni"; }
    if (btnTop) { btnTop.disabled = false; btnTop.textContent = "💾 Registra / apri in Produzioni"; }
  }
}

// Costruisce il JSON confezionamento dai row correnti (per la stampa etichette dopo)
function getConservazioneStandardLabel() {
  return (document.getElementById("prod-conservazione-libera")?.value || "").trim();
}

function buildDettaglioConfezionamento() {
  try {
    return (confezioniRows || [])
      .filter(c => (Number(c.pezzi_per_confezione) || 1) > 0 && Number(c.numero_confezioni) > 0
                   && (c.porzione_id || c.confezione_label || Number(c.peso_kg) > 0))
      .map(c => {
        const porz = porzioniCache.find(p => String(p.id) === String(c.porzione_id))
                  || porzioniCache.find(p => p.label === c.confezione_label);
        const pesoKg = Number(c.peso_kg) > 0
          ? Number(c.peso_kg)
          : toKg(porz?.peso_porzione, porz?.unita_misura);
        return {
          porzione_id: porz ? String(porz.id) : null,
          label: c.confezione_label || porz?.label || (Number(c.peso_kg) > 0 ? "Confezione " + String(Number(c.peso_kg)).replace(".", ",") + " kg" : ""),
          pezzi_per_confezione: Number(c.pezzi_per_confezione) || 1,
          numero_confezioni: Number(c.numero_confezioni),
          peso_porzione_kg: pesoKg,
          kg_per_confezione: Number(c.peso_kg) > 0 ? Number(c.peso_kg) : pesoKg * (Number(c.pezzi_per_confezione) || 1),
          kg_totali_riga: (Number(c.peso_kg) > 0 ? Number(c.peso_kg) : pesoKg * (Number(c.pezzi_per_confezione) || 1)) * Number(c.numero_confezioni),
          note: c.note || "",
          stampata: !!c.stampata,
          _rowId: c.id,
        };
      });
  } catch (e) { return []; }
}

async function salvaLogHaccpConLotto(lottoUUID, aziendaId, resume) {
  const supabase = window.supabaseClient || window.supabase;
  if (!logHaccp.length || !lottoUUID) return;

  // In resume le righe fase esistono già (create all'apertura): le aggiorno.
  if (resume) {
    for (const log of logHaccp) {
      if (!log.fase_id) continue;
      try {
        await supabase.from("produzione_log_haccp").update({
          operatore_id: log.operatore_id || operatoreRisolto?.id || null,
          operatore_nome: log.operatore_nome || operatoreRisolto?.nome || null,
          temperatura_rilevata: log.temperatura_rilevata !== "" ? Number(log.temperatura_rilevata) : null,
          temperatura_ok: log.temperatura_ok ?? null,
          ora_inizio: log.ora_inizio ? new Date(log.ora_inizio).toISOString() : null,
          ora_fine: log.ora_fine ? new Date(log.ora_fine).toISOString() : null,
        valore_misurato: log.valore_misurato ?? null, valore_um: log.valore_um || null,
          durata_reale_min: log.durata_reale_min ?? null,
          esito: log.esito || "ok",
          note: log.note || null,
          firmato_da: log.firmato_da || null,
          firmato_il: log.firmato_il || (log.firmato ? new Date().toISOString() : null),
          firme: log.firme || [],
          gia_svolta: log.gia_svolta || false, svolta_da: log.svolta_da || null, svolta_foto_url: log.svolta_foto_url || null
        }).eq("lotto_id", lottoUUID).eq("fase_id", log.fase_id);
      } catch (e) { console.warn("Update log HACCP fase non riuscito:", e); }
    }
    return;
  }

  const rows = logHaccp.map(log => ({
    azienda_id: aziendaId,
    lotto_id: lottoUUID,
    ricetta_id: ricettaSelezionata?.id || null,
    fase_id: log.fase_id || null,
    fase_ordine: log.fase_ordine,
    fase_nome: log.fase_nome,
    fase_tipo: log.fase_tipo,
    dispositivo_id: log.dispositivo_id || null,
    fonte_dato: log.fonte_dato || "manuale",
    tecnologia_prevista: log.tecnologia_prevista || null,
    temperatura_prevista: log.temperatura_prevista ?? null,
    operatore_id: log.operatore_id || operatoreRisolto?.id || null,
    operatore_nome: log.operatore_nome || operatoreRisolto?.nome || null,
    temperatura_rilevata: log.temperatura_rilevata !== "" ? Number(log.temperatura_rilevata) : null,
    temperatura_ok: log.temperatura_ok ?? null,
    ora_inizio: log.ora_inizio ? new Date(log.ora_inizio).toISOString() : null,
    ora_fine: log.ora_fine ? new Date(log.ora_fine).toISOString() : null,
        valore_misurato: log.valore_misurato ?? null, valore_um: log.valore_um || null,
    durata_reale_min: log.durata_reale_min ?? null,
    esito: log.esito || "ok",
    note: log.note || null,
    firmato_da: log.firmato_da || null,
    firmato_il: log.firmato_il || (log.firmato ? new Date().toISOString() : null),
    firme: log.firme || [],
    gia_svolta: log.gia_svolta || false, svolta_da: log.svolta_da || null, svolta_foto_url: log.svolta_foto_url || null
  }));

  // Alla registrazione il database crea gia' da solo le righe delle fasi del lotto:
  // l'inserimento allora va in conflitto e le firme gia' fatte sulla pagina andavano perse.
  // Se le righe esistono, le aggiorno con firme, orari e note.
  let errIns = null;
  try {
    const r = await supabase.from("produzione_log_haccp").insert(rows);
    errIns = r?.error || null;
  } catch (e) { errIns = e; }
  if (errIns) {
    console.warn("Fasi gia' create, aggiorno le righe:", errIns?.message || errIns);
    await salvaLogHaccpConLotto(lottoUUID, aziendaId, true);
  }
}

async function stampaRegistroHaccp() {
  const azienda = window.state?.azienda;
  const supabase = window.supabaseClient || window.supabase;
  const nomeRicetta = ricettaSelezionata?.nome || "—";
  const codLotto = document.getElementById("prod-lotto")?.value || savedLotto?.codice_lotto || "—";
  const dataOggi = new Date().toLocaleDateString("it-IT", { day: "2-digit", month: "long", year: "numeric" });
  const operatore = operatoreRisolto?.nome || "—";

  // ── FONTE DATI ──
  // Il registro HACCP e un documento: se porta un numero di lotto deve
  // riportare le firme VERE di quel lotto. Prima, se il lotto non era stato
  // registrato o ripreso in questa sessione, si stampava l'intestazione del
  // lotto scritto a schermo con le fasi non firmate della pagina: un foglio
  // che contraddice il database e che davanti a un controllo non sta in piedi.
  let lottoRef = (typeof resumeLottoUUID !== "undefined" && resumeLottoUUID) || savedLotto?.lotto_uuid || null;

  // se ho il codice ma non l'uuid, il lotto lo cerco a database
  if (!lottoRef && supabase && codLotto && codLotto !== "—" && azienda?.id) {
    const { data: lot } = await supabase.from("produzione_lotti")
      .select("lotto_uuid")
      .eq("azienda_id", azienda.id)
      .eq("codice_lotto", codLotto)
      .maybeSingle();
    if (lot?.lotto_uuid) lottoRef = lot.lotto_uuid;
  }

  let fonte = [];
  let bozza = false;
  if (lottoRef && supabase) {
    const { data } = await supabase.from("produzione_log_haccp")
      .select("*").eq("lotto_id", lottoRef).order("fase_ordine");
    if (data && data.length) fonte = data;
  }
  if (!fonte.length) {
    if (!logHaccp.length) { alert("Nessuna fase da stampare."); return; }
    if (lottoRef) {
      alert("Il lotto " + codLotto + " esiste ma non ha nessuna fase registrata a sistema.\n\n" +
            "Stampo la bozza di lavorazione, che NON vale come registro HACCP.");
    }
    bozza = true;
    fonte = logHaccp.map((log, idx) => Object.assign({}, log, {
      temperatura_prevista: fasiCache[idx]?.temperatura ?? log.temperatura_prevista ?? null,
    }));
  }

  const fmtOra = (v) => v ? new Date(v).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "—";
  const fmtFirmaIl = (v) => {
    if (!v) return "";
    const d = new Date(v);
    return isNaN(d) ? String(v) : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  };

  const totFasi = fonte.length;
  const firmate = fonte.filter(l => l.firmato_da).length;

  const righe = fonte.map((log) => {
    const esitoIcon = { ok: "✅", attenzione: "⚠️", nc: "❌" }[log.esito] || "";
    const tempPrev = log.temperatura_prevista != null ? `${log.temperatura_prevista}°C` : "—";
    const tempRilVal = (log.temperatura_rilevata !== "" && log.temperatura_rilevata != null) ? log.temperatura_rilevata : null;
    const tempRil = tempRilVal != null ? `${tempRilVal}°C` : "—";
    const firmaCell = log.firmato_da
      ? `<div style="font-weight:700;">✍️ ${escapeHtml(log.firmato_da)}</div><div style="font-size:10px;color:#64748b;">${escapeHtml(fmtFirmaIl(log.firmato_il))}</div>`
      : `<span style="color:#dc2626;font-weight:700;font-size:11px;">NON FIRMATA</span>`;
    return `<tr style="border-bottom:1px solid #e5e7eb;${log.firmato_da ? "" : "background:#fef2f2;"}">
      <td style="padding:8px;">${log.fase_ordine ?? ""}</td>
      <td style="padding:8px;">${escapeHtml(log.fase_nome || "")}</td>
      <td style="padding:8px;font-size:12px;color:#64748b;">${escapeHtml(log.tecnologia_prevista || "—")}</td>
      <td style="padding:8px;text-align:center;">${tempPrev}</td>
      <td style="padding:8px;text-align:center;font-weight:700;color:${log.temperatura_ok === false ? "#dc2626" : "#16a34a"}">${tempRil}</td>
      <td style="padding:8px;font-size:12px;">${fmtOra(log.ora_inizio)}</td>
      <td style="padding:8px;font-size:12px;">${fmtOra(log.ora_fine)}</td>
      <td style="padding:8px;font-size:12px;">${log.durata_reale_min != null ? `${log.durata_reale_min}min` : "—"}</td>
      <td style="padding:8px;text-align:center;">${esitoIcon}</td>
      <td style="padding:8px;font-size:11px;color:#64748b;">${escapeHtml(log.note || "")}</td>
      <td style="padding:8px;font-size:11px;">${firmaCell}</td>
    </tr>`;
  }).join("");

  const html = `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
    <title>Registro HACCP — ${escapeHtml(nomeRicetta)}</title>
    <style>
      * { box-sizing:border-box; margin:0; padding:0; font-family:Arial,sans-serif; }
      body { padding:32px; color:#1a1a2e; }
      h1 { font-size:20px; margin-bottom:4px; }
      .sub { font-size:13px; color:#64748b; margin-bottom:20px; }
      .meta { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:24px; }
      .meta-item { background:#f8fafc; border-radius:8px; padding:10px; }
      .meta-label { font-size:10px; text-transform:uppercase; color:#64748b; letter-spacing:1px; }
      .meta-value { font-size:15px; font-weight:700; margin-top:3px; }
      table { width:100%; border-collapse:collapse; font-size:13px; }
      th { background:#0E5A7A; color:white; padding:8px; text-align:left; font-size:11px; text-transform:uppercase; }
      .firma-box { margin-top:44px; display:flex; justify-content:space-between; gap:40px; align-items:flex-end; }
      .firma-line { border-top:1px solid #1a1a2e; width:220px; text-align:center; padding-top:6px; font-size:11px; color:#64748b; }
      .riepilogo { font-size:13px; font-weight:700; color:${firmate === totFasi ? "#16a34a" : "#b45309"}; }
      @media print { .no-print { display:none !important; } body { padding:14px; } }
    </style></head><body>
    <div class="no-print" style="display:flex;justify-content:center;gap:10px;padding:12px;background:#f8fafc;margin-bottom:16px;">
      <button onclick="window.print()" style="background:#0E5A7A;color:white;border:none;padding:10px 24px;border-radius:8px;font-size:14px;cursor:pointer;">🖨️ Stampa / Salva PDF</button>
      <button onclick="window.close()" style="background:#e2e8f0;color:#334155;border:none;padding:10px 24px;border-radius:8px;font-size:14px;cursor:pointer;">✕ Chiudi</button>
    </div>
    <h1>${bozza ? "Bozza di lavorazione" : "Registro HACCP Produzione"}</h1>
    <div class="sub">${escapeHtml(azienda?.nome || "")} — ${dataOggi}</div>
    ${bozza ? `<div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:8px;padding:12px 14px;margin-bottom:18px;font-size:13px;">
      <b>Questo foglio NON e un registro HACCP.</b> Le fasi qui sotto non sono ancora state
      registrate a sistema: nessuna firma e stata salvata. Registra la produzione e firma le
      fasi, poi ristampa per avere il documento valido.
    </div>` : ""}
    <div class="meta">
      <div class="meta-item"><div class="meta-label">Ricetta</div><div class="meta-value">${escapeHtml(nomeRicetta)}</div></div>
      <div class="meta-item"><div class="meta-label">Lotto</div><div class="meta-value">${escapeHtml(codLotto)}</div></div>
      <div class="meta-item"><div class="meta-label">Data</div><div class="meta-value">${dataOggi}</div></div>
      <div class="meta-item"><div class="meta-label">Responsabile</div><div class="meta-value">${escapeHtml(operatore)}</div></div>
    </div>
    <table>
      <thead><tr>
        <th>#</th><th>Fase</th><th>Attrezzatura</th><th>T° prev.</th><th>T° rilev.</th>
        <th>Inizio</th><th>Fine</th><th>Durata</th><th>Esito</th><th>Note</th><th>Firma operatore</th>
      </tr></thead>
      <tbody>${righe}</tbody>
    </table>
    <div class="firma-box">
      <div class="riepilogo">Fasi firmate: ${firmate}/${totFasi} ${firmate === totFasi ? "✅" : "⚠️ registro incompleto"}</div>
      <div style="display:flex;gap:40px;">
        <div class="firma-line">Responsabile qualità (firma)</div>
        <div class="firma-line">Data</div>
      </div>
    </div>
  </body></html>`;

  const win = window.open("", "_blank");
  if (!win) { alert("Consenti i popup per aprire il registro."); return; }
  win.document.open(); win.document.write(html); win.document.close();
}

function calcolaEMostraEconomia({ lotto, ingredienti, moltiplicatore, pesoRealeKg, confezionatoKg, fasiCache, scenario }) {
  const empty = document.getElementById("econ-empty");
  const wrap = document.getElementById("econ-wrap");
  const kpiGrid = document.getElementById("econ-kpi-grid");
  const dettaglio = document.getElementById("econ-dettaglio");
  const programmazione = document.getElementById("econ-programmazione");

  if (!wrap || !kpiGrid) return;

  // ── Costo materie prime ──────────────────────────────────────────
  let costoMP = 0;
  const righeMP = [];
  for (const ing of (ingredienti || [])) {
    const q = toNumber(ing.quantita ?? 0) * moltiplicatore;
    const prod = prodottiCache.find(p => String(p.id) === String(ing.prodotto_id));
    const costoUnitario = toNumber(prod?.costo_medio || prod?.costo_ultimo || 0);
    // costo_medio è €/kg
    const costoRiga = q * costoUnitario;
    costoMP += costoRiga;
    if (prod && q > 0) {
      righeMP.push({ nome: prod.nome || prod.descrizione || "Ingrediente", q, costoUnitario, costoRiga });
    }
  }

  // ── Costo manodopera stimato dalle fasi ──────────────────────────
  let minLavoroTotale = 0;
  for (const f of (fasiCache || [])) {
    minLavoroTotale += toNumber(f.lavoro_umano_min || 0);
  }
  // Scala col moltiplicatore solo se > 1 batch
  const minLavoroScalato = minLavoroTotale * Math.max(1, moltiplicatore);
  const oreLavoro = minLavoroScalato / 60;
  const costoManodopera = oreLavoro * costoOrarioDipendente;

  // ── Totali ───────────────────────────────────────────────────────
  const costoTotale = costoMP + costoManodopera;
  const pesoKg = pesoRealeKg || 1;
  const costoPorKg = costoTotale / pesoKg;

  // ── KPI Grid ─────────────────────────────────────────────────────
  const money = (v) => new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(v || 0);
  const fmt = (v, dec = 2) => Number(v || 0).toFixed(dec);

  kpiGrid.innerHTML = `
    <div class="tb-kpi"><span>Costo materie prime</span><strong>${money(costoMP)}</strong></div>
    <div class="tb-kpi"><span>Manodopera (${fmt(oreLavoro, 1)}h × €${costoOrarioDipendente}/h)</span><strong>${money(costoManodopera)}</strong></div>
    <div class="tb-kpi"><span>Costo totale produzione</span><strong style="color:#0E5A7A;">${money(costoTotale)}</strong></div>
    <div class="tb-kpi"><span>Costo per kg prodotto</span><strong>${money(costoPorKg)}</strong></div>
    <div class="tb-kpi"><span>Peso reale prodotto</span><strong>${fmt(pesoKg, 3)} kg</strong></div>
    <div class="tb-kpi"><span>Resa %</span><strong>${fmt(confezionatoKg / pesoKg * 100, 1)}%</strong></div>
  `;

  // ── Dettaglio ingredienti ─────────────────────────────────────────
  if (dettaglio) {
    const righeHtml = righeMP.map(r =>
      `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #f1f5f9;font-size:12px;">
        <span>${escapeHtml(r.nome)}</span>
        <span style="color:#6b7280;">${fmt(r.q, 3)} kg × ${money(r.costoUnitario)}/kg = <strong>${money(r.costoRiga)}</strong></span>
      </div>`
    ).join("");

    dettaglio.innerHTML = righeHtml
      ? `<div style="font-size:12px;font-weight:600;color:#374151;margin-bottom:6px;">Dettaglio materie prime:</div>${righeHtml}`
      : "";
  }

  // ── Testo programmazione settimanale ─────────────────────────────
  if (programmazione) {
    const shelfGg = scenario?.shelf_life_giorni || 0;
    const dataScad = lotto?.data_scadenza || "";
    const produzioniSettimana = shelfGg >= 7 ? Math.floor(shelfGg / 7) : 1;

    const lines = [
      `<strong>Lotto ${escapeHtml(lotto?.codice_lotto || "")}</strong> — ${fmt(pesoKg, 2)} kg prodotti`,
      shelfGg ? `📅 Shelf life: <strong>${shelfGg} giorni</strong> — scadenza ${dataScad ? new Date(dataScad).toLocaleDateString("it-IT") : "—"}` : "",
      `💰 Costo batch: <strong>${money(costoTotale)}</strong> (MP ${money(costoMP)} + MOD ${money(costoManodopera)})`,
      `⚖️ Costo/kg: <strong>${money(costoPorKg)}</strong>`,
      minLavoroTotale ? `👷 Tempo operatore: <strong>${minLavoroScalato} min</strong> (${fmt(oreLavoro, 1)}h)` : "",
      shelfGg >= 7 ? `🔄 Con questa shelf life puoi produrre <strong>ogni ${produzioniSettimana > 1 ? produzioniSettimana + " settimane" : "settimana"}</strong>` : "⚠️ Shelf life breve — produzione frequente necessaria",
    ].filter(Boolean);

    programmazione.innerHTML = lines.map(l => `<div style="margin-bottom:4px;">${l}</div>`).join("");
  }

  if (empty) empty.style.display = "none";
  wrap.style.display = "";

  // Scroll al riepilogo
  setTimeout(() => wrap.closest(".card, .azienda-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 300);
}

function lockUIAfterSave() {
  const btnSave = document.getElementById("btn-salva-produzione");
  if (btnSave) btnSave.setAttribute("disabled", "disabled");

  const btnAddCop = document.getElementById("btn-add-coprodotto");
  if (btnAddCop) btnAddCop.setAttribute("disabled", "disabled");

  const btnAddConf = document.getElementById("btn-add-confezione");
  if (btnAddConf) btnAddConf.setAttribute("disabled", "disabled");

  const printLotto = document.getElementById("btn-print-lotto");
  const printCop = document.getElementById("btn-print-coprodotti");
  if (printLotto) printLotto.removeAttribute("disabled");
  if (printCop) printCop.removeAttribute("disabled");

  const lockIds = [
    "prod-ricetta-search",
    "prod-data",
    "prod-operatore-pin",
    "prod-note-lotto",
    "prod-conservazione",
    "prod-peso-reale"
  ];

  for (const id of lockIds) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      el.setAttribute("disabled", "disabled");
    }
  }

  renderConfezioniRows();
  renderCoprodottiRows();
}

/* ========================================================= */
/* PRINT */
/* ========================================================= */

/* ========================================================= */
/* STAMPA ETICHETTE – PDF + QR (Orgsta T003)                  */
/* Richiede in index.html:                                    */
/*  - jspdf.umd.min.js  (window.jspdf.jsPDF)                  */
/*  - qrcodejs          (QRCode)                              */
/* Formati: 50x50, 70x40, 100x150 (mm)                        */
/* ========================================================= */

const RF_LABEL_FORMATS = [
  { id: "50x50", label: "50 x 50 mm", w: 50, h: 50 },
  { id: "70x40", label: "70 x 40 mm", w: 70, h: 40 },
  { id: "100x150", label: "100 x 150 mm", w: 100, h: 150 }
];

function rfFormatDateITA(dateISO) {
  const s = (dateISO || "").toString().trim();
  if (!s) return "";
  const d = new Date(s.length === 10 ? s + "T00:00:00" : s);
  if (Number.isNaN(d.getTime())) return s;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  return `${dd}/${mm}/${yy}`;
}

function rfGetLabelFormatById(id) {
  return RF_LABEL_FORMATS.find(f => f.id === id) || RF_LABEL_FORMATS[0];
}

function rfChooseLabelFormat() {
  const last = (localStorage.getItem("rf_label_format") || "50x50").toString();
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.style.cssText =
      "position:fixed; inset:0; background:rgba(0,0,0,.55); z-index:99999; display:flex; align-items:center; justify-content:center; padding:16px;";
    backdrop.innerHTML = `
      <div class="view" style="width:min(520px,100%); border-radius:14px; padding:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <h3 style="margin:0;">🖨️ Formato etichetta</h3>
          <button type="button" id="rf-lbl-close" class="app-button tiny gray">✕</button>
        </div>

        <div class="form-help" style="margin-top:8px;">
          Seleziona la misura dell'etichetta (in millimetri). Il PDF generato avrà esattamente questa dimensione.
        </div>

        <div class="form-group" style="margin-top:14px;">
          <label>Formato</label>
          <select id="rf-lbl-format" class="input">
            ${RF_LABEL_FORMATS.map(f => `<option value="${f.id}">${escapeHtml(f.label)}</option>`).join("")}
          </select>
        </div>

        <div class="form-actions" style="margin-top:14px; display:flex; gap:10px; flex-wrap:wrap;">
          <button type="button" id="rf-lbl-ok" class="app-button">✅ Genera PDF</button>
          <button type="button" id="rf-lbl-cancel" class="app-button gray">Annulla</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const sel = backdrop.querySelector("#rf-lbl-format");
    const btnOk = backdrop.querySelector("#rf-lbl-ok");
    const btnCancel = backdrop.querySelector("#rf-lbl-cancel");
    const btnClose = backdrop.querySelector("#rf-lbl-close");

    if (sel) sel.value = RF_LABEL_FORMATS.some(f => f.id === last) ? last : "50x50";

    const close = (result) => {
      try { document.body.removeChild(backdrop); } catch {}
      resolve(result);
    };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(null);
    });

    btnCancel?.addEventListener("click", () => close(null));
    btnClose?.addEventListener("click", () => close(null));

    btnOk?.addEventListener("click", () => {
      const id = (sel?.value || "50x50").toString();
      localStorage.setItem("rf_label_format", id);
      close(rfGetLabelFormatById(id));
    });
  });
}

async function rfMakeQrDataUrl(text, sizePx = 220) {
  try {
    if (typeof QRCode === "undefined") return null;

    const host = document.createElement("div");
    host.style.cssText = "position:fixed; left:-9999px; top:-9999px; width:0; height:0; overflow:hidden;";
    document.body.appendChild(host);

    // qrcodejs renders either canvas or img depending on browser
    const qr = new QRCode(host, {
      text: (text || "").toString(),
      width: sizePx,
      height: sizePx,
      correctLevel: QRCode.CorrectLevel.M
    });

    // qrcodejs disegna in modo asincrono: con un'attesa di 0 ms su iPhone il
    // canvas e' ancora vuoto, la funzione tornava null e l'etichetta usciva
    // senza QR. Aspetto che ci sia davvero, fino a un secondo.
    let dataUrl = null;
    for (let tentativo = 0; tentativo < 20 && !dataUrl; tentativo++) {
      await new Promise(r => setTimeout(r, 50));
      const img = host.querySelector("img");
      const canvas = host.querySelector("canvas");
      if (img?.src && img.src.indexOf("data:") === 0) dataUrl = img.src;
      else if (canvas?.toDataURL) {
        try {
          const prova = canvas.toDataURL("image/png");
          // un canvas vuoto produce una stringa cortissima
          if (prova && prova.length > 500) dataUrl = prova;
        } catch (_e) { /* riprovo */ }
      }
    }

    try { qr.clear(); } catch {}
    document.body.removeChild(host);

    return dataUrl;
  } catch (e) {
    console.warn("QR generation failed:", e);
    return null;
  }
}

async function rfPrintLabelsPdf({ format, title, labels }) {
  if (!labels?.length) return;

  if (!window.jspdf?.jsPDF) {
    alert("Libreria jsPDF non disponibile. Controlla index.html (cdn jspdf).");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: [format.w, format.h] });

  for (let i = 0; i < labels.length; i++) {
    if (i > 0) doc.addPage([format.w, format.h]);
    await rfRenderLabelPdfPage(doc, format, labels[i]);
  }

  const nomeFile = `${(title || "etichette").toString().replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.pdf`;

  // ANTEPRIMA a schermo prima di stampare/scaricare
  const blobUrl = doc.output("bloburl");
  mostraAnteprimaStampa(blobUrl, nomeFile, title, labels.length, () => doc.save(nomeFile));
}

// Overlay di anteprima: mostra il PDF e offre Stampa / Scarica / Chiudi
function mostraAnteprimaStampa(blobUrl, nomeFile, title, count, onScarica) {
  const back = document.createElement("div");
  back.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100000;display:flex;align-items:center;justify-content:center;padding:14px;";
  back.innerHTML = `
    <div style="background:#fff;border-radius:14px;width:min(760px,100%);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #e5e7eb;">
        <div>
          <div style="font-weight:800;font-size:16px;">🖨️ Anteprima stampa</div>
          <div style="font-size:12px;color:#64748b;">${escapeHtml(String(title || "Etichette"))} — ${count} etichett${count === 1 ? "a" : "e"}</div>
        </div>
        <button id="rf-prev-close" class="app-button tiny gray">✕</button>
      </div>
      <div style="flex:1;overflow:auto;background:#f1f5f9;">
        <iframe src="${blobUrl}" style="width:100%;height:58vh;border:none;background:#fff;"></iframe>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;padding:12px 16px;border-top:1px solid #e5e7eb;">
        <button id="rf-prev-print" class="app-button">🖨️ Stampa</button>
        <button id="rf-prev-save" class="app-button secondary">⬇️ Scarica PDF</button>
        <button id="rf-prev-cancel" class="app-button gray">Annulla</button>
      </div>
    </div>`;
  document.body.appendChild(back);

  const chiudi = () => { try { document.body.removeChild(back); } catch {} try { URL.revokeObjectURL(blobUrl); } catch {} };
  back.querySelector("#rf-prev-close").onclick = chiudi;
  back.querySelector("#rf-prev-cancel").onclick = chiudi;
  back.querySelector("#rf-prev-save").onclick = () => { onScarica(); };
  back.querySelector("#rf-prev-print").onclick = () => {
    const ifr = back.querySelector("iframe");
    try { ifr.contentWindow.focus(); ifr.contentWindow.print(); }
    catch { window.open(blobUrl, "_blank"); }
  };
  back.addEventListener("click", (e) => { if (e.target === back) chiudi(); });
}

async function rfRenderLabelPdfPage(doc, format, label) {
  const w = Number(format.w || 50);
  const h = Number(format.h || 50);

  const margin = w >= 100 ? 6 : 3;
  const qrSize = w >= 100 ? 26 : w >= 70 ? 18 : 16;

  const headerMaxW = w - margin * 2 - qrSize - 2;

  const payload = JSON.stringify({
    lotto: label.lotto || "",
    lotto_uuid: label.lotto_uuid || "",
    titolo: label.titolo || "",
    produzione: label.dataProduzione || "",
    scadenza: label.dataScadenza || "",
    azienda_id: window.state?.azienda?.id || "",
    azienda: window.state?.azienda?.nome || "",
    ts: new Date().toISOString()
  });

  const qrDataUrl = await rfMakeQrDataUrl(payload, 220);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(w >= 100 ? 16 : 12);

  const headerLines = doc.splitTextToSize((label.titolo || "").toString(), headerMaxW);
  doc.text(headerLines.slice(0, w >= 100 ? 3 : 2), margin, margin + (w >= 100 ? 6 : 5));

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, "PNG", w - margin - qrSize, margin, qrSize, qrSize);
  }

  let y = w >= 100 ? margin + 24 : margin + 18;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(w >= 100 ? 14 : 11);
  /* Il codice lotto finiva sotto il QR e si leggeva a meta': e' il dato piu'
     importante dell'etichetta. Lo mando a capo entro la larghezza libera,
     cioe' quella che resta togliendo il quadrato del QR. */
  const largLotto = (qrDataUrl ? (w - margin * 2 - qrSize - 2) : (w - margin * 2));
  const righeLotto = doc.splitTextToSize(`LOTTO: ${(label.lotto || "").toString()}`, Math.max(largLotto, 20));
  doc.text(righeLotto, margin, y);
  y += (righeLotto.length * (w >= 100 ? 6 : 5)) + (w >= 100 ? 3 : 2);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(w >= 100 ? 11 : 9);

  const lineDate = `Prod: ${(label.dataProduzione || "").toString()}   Scad: ${(label.dataScadenza || "").toString()}`;
  doc.text(doc.splitTextToSize(lineDate, w - margin * 2), margin, y);
  y += w >= 100 ? 8 : 6;

  for (const r of (label.rows || [])) {
    if (!r) continue;
    const k = (r.k || "").toString().trim();
    const v = (r.v || "").toString();
    if (!k && !v) continue;

    const txt = k ? `${k}: ${v}` : v;
    const lines = doc.splitTextToSize(txt, w - margin * 2);
    doc.text(lines, margin, y);
    y += lines.length * (w >= 100 ? 5 : 4.5);
    if (y > h - margin - 10) break;
  }

  if (label.footer) {
    doc.setFontSize(w >= 100 ? 9 : 7.5);
    doc.text(doc.splitTextToSize(label.footer, w - margin * 2), margin, h - margin);
  }
}


/* ── Testo conservazione da passaggi reali ───────────────────────────────── */
function buildTestoConservazione(scenarioId) {
  const passaggi = passaggiConservazioneMap[String(scenarioId)] || [];
  if (!passaggi.length) return "";

  const TIPO_ETICH = {
    abbattimento: "❄️ Abbatt.",
    raffreddamento: "🌡 Raffr.",
    sottovuoto: "🧴 Sottovuoto",
    confezionamento: "📦 Conf.",
    etichettatura: "🏷 Etich.",
    stoccaggio: "🏠 Stocc.",
    congelamento: "🧊 Congel.",
    surgelamento: "🧊 Surgel.",
    pastorizzazione: "🔥 Pastor.",
    sterilizzazione: "🔥 Steril.",
    altro: "📋"
  };

  return passaggi.map(p => {
    const tipo = TIPO_ETICH[p.tipo_passaggio] || "📋";
    const temp = p.temperatura_c != null ? ` ${p.temperatura_c}°C` : "";
    const durata = p.durata_min ? ` ${p.durata_min}min` : "";
    return `${tipo}${temp}${durata}`;
  }).join(" → ");
}
const ALLERGENI_UE = ["glutine", "crostacei", "uova", "pesce", "arachidi", "soia", "latte", "frutta a guscio", "sedano", "senape", "sesamo", "solfiti", "lupini", "molluschi"];

/* Scheda etichetta di legge compilata al momento della stampa: denominazione, ingredienti,
   allergeni e conservazione, gia' proposti dalla ricetta. Salvata e confermata, vale per sempre. */
// Nei testi di legge: nomi generici (uova, zucchero, farina di grano tenero...), mai marche o formati di confezione
function nomeIngredienteGenerico(nome) {
  const s = String(nome || "").trim().toLowerCase();
  if (!s) return "";
  const regole = [
    [/^mix aromi/, "miele, vaniglia, scorza di arancia, scorza di limone"],
    [/^(tuorl|uov|albume)/, "uova"],
    [/^zucchero.*(canna|muscovado)/, "zucchero di canna"], [/^zucchero/, "zucchero"],
    [/^burro/, "burro"],
    [/hell[oò].*festa|mix festa/, "farina di grano tenero"],
    [/^semola/, "semola di grano duro"], [/^farina/, "farina di grano tenero"],
    [/^lievito madre/, "lievito madre"], [/^lievito.*birra/, "lievito di birra"], [/^lievito/, "lievito"],
    [/^sale/, "sale"], [/^acqua/, "acqua"], [/^latte/, "latte"], [/^panna/, "panna"], [/^miele/, "miele"], [/^vaniglia/, "vaniglia"], [/^cacao/, "cacao amaro"],
    [/(arancio|arancia).*candit/, "arancia candita"], [/^cedro.*candit/, "cedro candito"], [/uvetta|sultanin/, "uvetta"], [/pistacch/, "pistacchio"],
    [/cioccolato bianco/, "cioccolato bianco"], [/^caff/, "caffè"], [/amaren/, "amarene"], [/moscato/, "Moscato di Pantelleria"], [/^albicocc/, "albicocche"],
  ];
  for (const [re, g] of regole) if (re.test(s)) return g;
  return String(nome).replace(/\s*\*\s*\d+/g, "").replace(/\s*@\s*\d+([.,]\d+)?/g, "")
    .replace(/\s+(kg|gr|g|lt|l|ml|cl)\.?\s*\d+([.,]\d+)?(?![\w])/gi, "")
    .replace(/\s+\d+([.,]\d+)?\s*(kg|gr|g|lt|l|ml|cl)(?![\w])\.?/gi, "").replace(/\s{2,}/g, " ").trim();
}

function schedaEtichettaRapida(esistente) {
  return new Promise(async (risolvi) => {
    const supabase = window.supabaseClient || window.supabase;
    const aziendaId = window.state?.azienda?.id;
    const { data: ing } = await supabase.from("ricetta_ingredienti").select("nome_prodotto, quantita, prodotti(nome)")
      .eq("ricetta_id", ricettaSelezionata?.id).order("quantita", { ascending: false });
    const nomi = [...new Set((ing || []).flatMap((i) => nomeIngredienteGenerico(String(i.prodotti?.nome || i.nome_prodotto || "").trim()).split(", ")).filter(Boolean))];
    const ingredienti = esistente?.ingredienti || nomi.join(", ");
    const testo = (ingredienti + " " + (ricettaSelezionata?.nome || "")).toLowerCase();
    const indovina = { glutine: /farin|pane|pasta|semola|savoiard|grano|orzo/, uova: /uov|tuorl|album/, latte: /latte|burro|panna|mascarpone|formagg|parmigian|reggian|ricott|mozzarell|pecorin/,
      pesce: /alic|tonno|salmon|pesce|acciug/, molluschi: /cozz|vongol|calamar|polp|seppi/, crostacei: /gamber|scamp|astic/, "frutta a guscio": /noci|nocciol|mandorl|pistacch/,
      sedano: /sedano|mirepoix/, senape: /senape/, sesamo: /sesamo/, soia: /soia/, solfiti: /vino|aceto|solfit/, arachidi: /arachid/, lupini: /lupin/ };
    const scelti = new Set(esistente?.allergeni?.length ? esistente.allergeni : ALLERGENI_UE.filter((a) => indovina[a]?.test(testo)));
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center;";
    ov.innerHTML = `
      <div style="background:#fff;width:100%;max-width:560px;border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));max-height:90vh;overflow:auto;">
        <div style="font-size:17px;font-weight:800;">🏷 Etichetta di legge</div>
        <div style="font-size:12.5px;color:#64748b;margin:4px 0 10px;">Questa ricetta non ha ancora la scheda etichetta. Controlla, correggi e salva: poi si stampa e vale anche le prossime volte.</div>
        <label style="font-size:12px;font-weight:700;">Denominazione</label>
        <input id="et-den" class="input" style="width:100%;margin-bottom:8px;" value="${escapeAttr(esistente?.denominazione || ricettaSelezionata?.nome || "")}">
        <label style="font-size:12px;font-weight:700;">Ingredienti (in ordine di quantità)</label>
        <textarea id="et-ing" class="input" rows="3" style="width:100%;margin-bottom:8px;">${escapeHtml(ingredienti)}</textarea>
        <label style="font-size:12px;font-weight:700;">Allergeni</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px;">
          ${ALLERGENI_UE.map((a) => `<label style="display:flex;align-items:center;gap:4px;font-size:13px;background:#f1f5f9;border-radius:8px;padding:5px 8px;">
            <input type="checkbox" value="${escapeAttr(a)}" ${scelti.has(a) ? "checked" : ""}> ${escapeHtml(a)}</label>`).join("")}
        </div>
        <label style="font-size:12px;font-weight:700;">Conservazione</label>
        <input id="et-cons" class="input" style="width:100%;" value="${escapeAttr(esistente?.conservazione || "Conservare in frigorifero tra 0 e +4 °C")}">
        <label style="font-size:12px;font-weight:700;display:block;margin-top:8px;">Note in etichetta (facoltativo)</label>
        <input id="et-note" class="input" style="width:100%;" value="${escapeAttr(esistente?.istruzioni_uso || "")}" placeholder="Es. Consiglio: prima di consumarlo tenerlo vicino a una fonte di calore">
        <div style="display:flex;gap:8px;margin-top:14px;">
          <button type="button" data-no class="app-button gray" style="flex:1;">Annulla</button>
          <button type="button" data-si class="app-button" style="flex:2;">Salva e stampa 🏷</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    ov.querySelector("[data-no]").onclick = () => { ov.remove(); risolvi(null); };
    ov.querySelector("[data-si]").onclick = async () => {
      const riga = {
        azienda_id: aziendaId, ricetta_id: ricettaSelezionata?.id,
        denominazione: ov.querySelector("#et-den").value.trim(),
        ingredienti: ov.querySelector("#et-ing").value.trim(),
        allergeni: Array.from(ov.querySelectorAll("input[type=checkbox]:checked")).map((c) => c.value),
        conservazione: ov.querySelector("#et-cons").value.trim(),
        istruzioni_uso: ov.querySelector("#et-note").value.trim() || null,
        tmc_dicitura: esistente?.tmc_dicitura || "Da consumarsi entro",
        nutrizionale_esente: true, confermata: true,
      };
      if (!riga.denominazione || !riga.ingredienti) return alert("Servono almeno denominazione e ingredienti.");
      const q = esistente?.id
        ? supabase.from("etichette").update(riga).eq("id", esistente.id).select().single()
        : supabase.from("etichette").insert(riga).select().single();
      const { data, error } = await q;
      if (error) return alert("Non salvata: " + error.message);
      ov.remove();
      risolvi(data);
    };
  });
}

async function stampaEtichetteBrother() {
  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const btn = document.getElementById("btn-print-etichettatrice");
  let [{ data: etichetta }, { data: produttore }] = await Promise.all([
    supabase.from("etichette").select("*").eq("azienda_id", aziendaId).eq("ricetta_id", ricettaSelezionata?.id).order("id", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("etichette_produttore").select("ragione_sociale, indirizzo, partita_iva").eq("azienda_id", aziendaId).limit(1).maybeSingle(),
  ]);
  // porzionatura carne: l'etichetta e' quella del taglio scelto
  if (document.getElementById("rf-taglio")) {
    const tg = window.__rfTaglio;
    if (!tg?.nome) return alert("Scegli prima il taglio (es. lombo di maiale) nel riquadro 🥩 Taglio e provenienza.");
    const nome = tg.nome.charAt(0).toUpperCase() + tg.nome.slice(1);
    etichetta = { denominazione: nome + " porzionato", ingredienti: nome, allergeni: tg.allergeni || [],
                  conservazione: "Conservare in frigorifero tra 0 e +4 °C", tmc_dicitura: "Da consumarsi entro", confermata: true };
  }
  // scheda etichetta mancante o da confermare: si compila subito qui, poi si stampa
  if (!etichetta || etichetta.confermata === false) {
    etichetta = await schedaEtichettaRapida(etichetta);
    if (!etichetta) return;
  }
  // la conservazione scritta in etichetta segue lo scenario scelto per questo lotto (es. abbattuto a -18)
  try {
    const scSel = (scenariConservazione || []).find((x) => String(x.id) === String(document.getElementById("prod-conservazione")?.value || ""));
    const t = (String(scSel?.scenario_label || "") + " " + String(scSel?.temperatura || "")).toLowerCase();
    if (/-\s?18|negativ|congel|surgel/.test(t)) {
      etichetta = { ...etichetta, conservazione: "Conservare in congelatore a -18 °C. Una volta scongelato conservare in frigorifero tra 0 e +4 °C e non ricongelare." };
    }
  } catch (_) {}
  // fase che finisce in frigo (mini-ricetta): l'etichetta e' quella del semilavorato
  const fSemi = faseSemilavoratoCorrente();
  if (fSemi) etichetta = { ...etichetta, confermata: true,
    denominazione: fSemi.semilavorato_nome + " — semilavorato per " + String(ricettaSelezionata?.nome || window.__rfProdottoPlanning || "") };
  // senza scadenza la stampa non partiva in silenzio (o con un avviso su un campo nascosto):
  // ora si sceglie la conservazione al volo e la scadenza si calcola da sola
  let scadenza = document.getElementById("prod-scadenza")?.value || null;
  if (!scadenza) scadenza = await scegliConservazioneAlVolo();
  if (!scadenza) return;
  // basta il numero di confezioni: se il peso non c'e' (es. crocchette a pezzi) l'etichetta riporta i pezzi
  const tutte = buildDettaglioConfezionamento().filter((r) => r.numero_confezioni > 0);
  if (!tutte.length) return alert("Nessuna confezione: nel confezionamento scrivi quante confezioni hai fatto.");
  // si stampano solo le confezioni nuove: quelle gia' stampate non escono di nuovo
  let righe = tutte.filter((r) => !r.stampata);
  if (!righe.length) {
    if (!confirm("Le etichette di tutte queste confezioni sono già state stampate. Le ristampo?")) return;
    righe = tutte;
  } else if (righe.length < tutte.length) {
    const n = righe.reduce((a, r) => a + r.numero_confezioni, 0);
    if (!confirm("Stampo solo le confezioni nuove: " + n + " etichette (" + righe.map((r) => r.label + (r.note ? " · " + r.note : "")).join(", ") + "). Le altre sono già state stampate.")) return;
  }
  // il codice lotto deve esserci SEMPRE sull'etichetta: se in memoria manca, lo prendo dal database
  let codiceLotto = lottoCorrente().codice_lotto || "";
  if (!codiceLotto && lottoCorrente().lotto_uuid) {
    const { data: lc } = await supabase.from("produzione_lotti").select("codice_lotto").eq("lotto_uuid", lottoCorrente().lotto_uuid).maybeSingle();
    codiceLotto = lc?.codice_lotto || "";
    if (codiceLotto) lottoApertoCodice = codiceLotto;
  }
  if (!codiceLotto) return alert("Questo lotto non ha ancora un codice: premi prima 💾 Registra / apri, poi stampa.");
  const info = { codice_lotto: codiceLotto, data_scadenza: scadenza, operatore: operatoriDelLotto() };
  let formato = await scegliFormatoEtichetta();
  if (!formato) return;
  if (btn) { btn.disabled = true; btn.textContent = "🖨️ Invio..."; }
  let tot = 0;
  try {
    for (const r of righe) {
      const peso = Number(r.kg_per_confezione) > 0 ? Math.round(r.kg_per_confezione * 1000) : null;
      const pz = Number(r.pezzi_per_confezione) || 0;
      // 17/10/2026: il nome della confezione (es. "Busta straccetti") va in etichetta sotto la ricetta,
      // cosi' righe diverse dello stesso lotto (filetti / straccetti) si distinguono; contenitori generici no
      const nomeConf = String(r.label || "").replace(/^(sacchetto|sacco|busta|buste|vaschetta|vaso|teglia|gastronorm|contenitore|secchio|barattolo)\s*(sottovuoto)?\s*/i, "")
        .replace(/\b\d+([.,]\d+)?\s*(kg|g|gr|l|lt|ml)\b/gi, "").trim();
      let den = String(etichetta.denominazione || "");
      if (nomeConf.length >= 3) den += " · " + nomeConf.charAt(0).toUpperCase() + nomeConf.slice(1);
      if (pz > 1) den += " · " + pz + " pz";
      const et = den !== String(etichetta.denominazione || "") ? { ...etichetta, denominazione: den } : etichetta;
      // la nota della confezione (banchetto, ristorante, evento...) va in etichetta come "PER: ..."
      const dest = String(r.note || "").trim();
      let esito = await inviaEtichetteLotto({ etichetta: et, produttore: produttore || {}, info: dest ? { ...info, destinazione: dest } : info, peso, copie: r.numero_confezioni, formato });
      // 16/10/2026: se il testo non entra, sui rotoli continui si cerca la lunghezza piu' corta in cui ci sta
      // (62 mm: di solito 50; 29 mm: anche 90-120) e si chiede se stamparla cosi'
      if (esito.motivo === "troppo_lungo" && FORMATI_ETICHETTA[formato.id]?.continuo) {
        const infoR = dest ? { ...info, destinazione: dest } : info;
        let lungOk = null;
        for (let L = Math.max(50, Number(formato.lunghezzaMm) + 10); L <= 200; L += 10) {
          const prova = disegnaEtichetta({ etichetta: et, produttore: produttore || {}, info: infoR, peso, formato: misureEtichetta(formato.id, L) });
          if (prova?.png) { lungOk = L; break; }
        }
        if (lungOk) {
          if (!confirm("Il testo non entra nell'etichetta " + formato.descr + " mm.\n\nLa stampo da " + formato.larghezzaMm + "x" + lungOk + " mm?")) return;
          formato = misureEtichetta(formato.id, lungOk);
          esito = await inviaEtichetteLotto({ etichetta: et, produttore: produttore || {}, info: infoR, peso, copie: r.numero_confezioni, formato });
        }
      }
      if (esito.motivo === "troppo_lungo") return alert("Il testo della scheda etichetta non entra nel " + formato.larghezzaMm + "x" + formato.lunghezzaMm + " a norma: allunga l'etichetta oppure accorcia ingredienti o conservazione.");
      if (!esito.ok) return alert("Errore invio etichette: " + esito.motivo);
      tot += r.numero_confezioni;
      const riga = (confezioniRows || []).find((c) => c.id === r._rowId);
      if (riga) riga.stampata = true;
    }
    try { renderConfezioniRows(); pianificaSalvataggioLottoAperto(); } catch (_) {}
    // semilavorato in frigo: resta registrato finche' la fase dopo non lo preleva
    if (fSemi) {
      try {
        const kg = righe.reduce((a, r) => a + (Number(r.kg_per_confezione) || 0) * (Number(r.numero_confezioni) || 0), 0);
        const lt = lottoCorrente();
        await supabase.from("produzione_semilavorati_fase").insert({
          azienda_id: aziendaId, lotto_uuid: lt?.lotto_uuid, codice_lotto: lt?.codice_lotto || null,
          fase_id: fSemi.id, fase_ordine: fSemi.ordine, nome: fSemi.semilavorato_nome,
          quantita: kg > 0 ? Math.round(kg * 1000) / 1000 : null, unita: kg > 0 ? "kg" : null,
          confezioni: righe.reduce((a, r) => a + (Number(r.numero_confezioni) || 0), 0),
          data_scadenza: scadenza, creato_da: operatoriDelLotto() || window.state?.dipendente?.nome || null,
        });
      } catch (e) { console.warn("semilavorato non registrato:", e); }
    }
    // Il lotto si chiude da solo sul server quando TUTTE le fasi risultano firmate nel registro
    // e le etichette sono stampate (prima lo decideva la pagina, che poteva credere firmate
    // fasi mai salvate). Qui si chiede solo com'e' andata.
    let chiusa = "";
    try {
      const lt = lottoCorrente();
      if (lt?.lotto_uuid) {
        await supabase.rpc("chiudi_lotto_se_completo", { p_lotto_uuid: lt.lotto_uuid });
        const { data: st } = await supabase.from("produzione_lotti").select("stato").eq("lotto_uuid", lt.lotto_uuid).maybeSingle();
        if (st?.stato === "firmato") chiusa = "\n✓ Lotto chiuso.";
        else {
          // dico QUALI fasi mancano (es. abbattimento), cosi' si sa cosa firmare per chiudere
          const { data: man } = await supabase.from("produzione_log_haccp").select("fase_nome, firmato_da, firme, fase_id")
            .eq("lotto_id", lt.lotto_uuid).is("firmato_da", null).order("fase_ordine");
          const nomi = (man || []).filter((h) => !(Array.isArray(h.firme) && h.firme.length))
            .filter((h) => !eFaseDelServizio(fasiCache.find((f) => String(f.id) === String(h.fase_id))))
            .filter((h) => !/stoccag/i.test(String(h.fase_nome || ""))).map((h) => h.fase_nome);
          chiusa = nomi.length ? "\nIl lotto resta aperto: manca la firma di " + nomi.join(", ") + "." : "\nIl lotto resta aperto.";
        }
      }
    } catch (_) {}
    if (window.__rfPlannerIdCorrente) {
      try {
        const { error: eF } = await supabase.rpc("lavorazione_finita", { p_id: window.__rfPlannerIdCorrente });
        if (!eF) chiusa += "\n✓ Lavorazione chiusa nel planning.";
      } catch (_) {}
    }
    alert("🏷 " + tot + " etichette inviate alla Brother." + chiusa);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🖨️ Stampa su etichettatrice"; }
  }
}

async function stampaEtichetteSuEtichettatrice() {
  if (!lottoCorrente()) return alert("Registra o riprendi prima la produzione.");

  // Brother 62x40 (via Raspberry): etichetta di legge, una per confezione, col peso della confezione
  // un errore a meta' stampa prima finiva nel nulla (nessun messaggio, nessuna etichetta): ora si vede
  if (await stampanteEtichetteBrother()) {
    try { await stampaEtichetteBrother(); }
    catch (e) {
      console.error("stampa etichette:", e);
      alert("Stampa non riuscita: " + (e?.message || e) + "\n\nFai uno screenshot di questo messaggio.");
      try { await (window.supabaseClient || window.supabase).from("tony_registro").insert({ azienda_id: window.state?.azienda?.id, tipo: "errore_stampa_etichette", dati: { messaggio: String(e?.message || e), stack: String(e?.stack || "").slice(0, 1500), lotto: lottoCorrente()?.codice_lotto || null }, esito: "errore", ok: false }); } catch (_) {}
    }
    return;
  }

  const stampante = await getStampanteEtichette();
  // nessuna etichettatrice in questa sede: si stampano in PDF, senza chiedere niente
  if (!stampante) { await stampaEtichetteConfezioni(); return; }

  // costruisco le label riusando i dati delle confezioni
  const dataProdISO = document.getElementById("prod-data")?.value || "";
  const scadenzaISO = document.getElementById("prod-scadenza")?.value || "";
  const noteLotto = document.getElementById("prod-note-lotto")?.value || "";
  const operatoreNome = operatoreRisolto?.nome || "";
  const scenarioId = document.getElementById("prod-conservazione")?.value || "";
  const scenario = scenariConservazione.find((s) => String(s.id) === String(scenarioId)) || null;
  const scenarioLabel = scenario?.scenario_label || getConservazioneStandardLabel() || "";

  /* Il campo confezione dice "scegli dall'elenco o scrivine una nuova", ma qui
     la riga veniva buttata via se non corrispondeva a una porzionatura della
     ricetta: chi scriveva un formato nuovo (es. "Iqf") compilava tutto e poi
     si sentiva dire che non c'era niente da stampare.
     Ora il formato libero vale quanto quello dell'elenco: bastano un nome,
     un peso e un numero di confezioni. */
  const rows = confezioniRows
    .map((r) => {
      const porz = porzioniCache.find((p) => String(p.id) === String(r.porzione_id)) || null;
      const pezzi = Math.max(0, Math.floor(toNumber(r.pezzi_per_confezione) || 1));
      const numConf = Math.max(0, Math.floor(toNumber(r.numero_confezioni) || 0));
      if (pezzi <= 0 || numConf <= 0) return null;
      const label = String(r.confezione_label || porz?.label || (toNumber(r.peso_kg) > 0 ? "Confezione " + String(toNumber(r.peso_kg)).replace(".", ",") + " kg" : "")).trim();
      const pesoPorzKg = toNumber(r.peso_kg) > 0
                       ? toNumber(r.peso_kg)
                       : toKg(porz?.peso_porzione, porz?.unita_misura);
      if (!label || pesoPorzKg <= 0) return null;
      return { label, pezzi, numConf, kgConf: pesoPorzKg * pezzi, note: (r.note || "").toString() };
    })
    .filter(Boolean);

  if (!rows.length) return alert("Nessuna confezione valida da stampare. Aggiungi le confezioni nella sezione Confezionamento.");

  const labels = [];
  for (const r of rows) {
    for (let i = 0; i < r.numConf; i++) {
      labels.push({
        titolo: (ricettaSelezionata?.nome || "Ricetta").toString(),
        lotto: lottoCorrente().codice_lotto || ("LOTTO-" + String(lottoCorrente().lotto_uuid || "").slice(0, 8)),
        lotto_uuid: savedLottoUUID || lottoCorrente().lotto_uuid || null,
        dataProduzione: rfFormatDateITA(dataProdISO),
        dataScadenza: rfFormatDateITA(scadenzaISO),
        rows: [
          { k: "Porz.", v: r.label || "" },
          { k: "Peso", v: `${formatNumber(r.kgConf)} kg` },
          scenarioLabel ? { k: "Conserv.", v: scenarioLabel } : null,
          operatoreNome ? { k: "Op.", v: operatoreNome } : null,
          noteLotto ? { k: "Note", v: noteLotto } : null,
        ].filter(Boolean),
      });
    }
  }

  const btn = document.getElementById("btn-print-etichettatrice");
  if (btn) { btn.disabled = true; btn.textContent = "🖨️ Stampa in corso..."; }
  try {
    const res = await stampaEtichetteEpos(labels, stampante);
    if (res.ok === res.totale) {
      alert(`✅ Stampate ${res.ok} etichette su ${stampante.nome}.`);
    } else {
      alert(`⚠️ Stampate ${res.ok}/${res.totale}. Alcune non riuscite.\n\nControlla che la stampante ${stampante.nome} (${stampante.ip_address}) sia accesa e sulla stessa rete.\n\nDettaglio: ${(res.errori[0] || "").slice(0, 100)}`);
    }
  } catch (e) {
    alert("❌ Errore stampa: " + (e.message || "sconosciuto") + "\n\nVerifica IP e rete della stampante.");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🖨️ Stampa su etichettatrice"; }
  }
}

function stampaEtichetteConfezioni() {
  if (!lottoCorrente()) return alert("Registra o riprendi prima la produzione.");

  rfChooseLabelFormat().then(async (format) => {
    if (!format) return;

    const dataProdISO = document.getElementById("prod-data")?.value || "";
    const scadenzaISO = document.getElementById("prod-scadenza")?.value || "";
    const noteLotto = document.getElementById("prod-note-lotto")?.value || "";
    const operatoreNome = operatoreRisolto?.nome || "";

    const scenarioId = document.getElementById("prod-conservazione")?.value || "";
    const scenario = scenariConservazione.find((s) => String(s.id) === String(scenarioId)) || null;
    const scenarioLabel = scenario?.scenario_label || getConservazioneStandardLabel() || "";
    const temperatura = (scenario?.temperatura ?? "").toString();
    const fasiText = buildTestoConservazione(scenarioId) || compactText((scenario?.fasi_operativo ?? "").toString(), 260);

    const rows = confezioniRows
      .map((r) => {
        const porz = porzioniCache.find((p) => String(p.id) === String(r.porzione_id)) || null;
        const pezzi = Math.max(0, Math.floor(toNumber(r.pezzi_per_confezione) || 1));
        const numConf = Math.max(0, Math.floor(toNumber(r.numero_confezioni) || 0));
        if (pezzi <= 0 || numConf <= 0) return null;

        const _label = String(r.confezione_label || porz?.label || (toNumber(r.peso_kg) > 0 ? "Confezione " + String(toNumber(r.peso_kg)).replace(".", ",") + " kg" : "")).trim();
        const pesoPorzKg = toNumber(r.peso_kg) > 0
                         ? toNumber(r.peso_kg)
                         : toKg(porz?.peso_porzione, porz?.unita_misura);
        if (!_label || pesoPorzKg <= 0) return null;
        const kgConf = pesoPorzKg * pezzi;

        return {
          label: _label,
          pezzi_per_confezione: pezzi,
          numero_confezioni: numConf,
          kg_per_confezione: kgConf,
          note: (r.note || "").toString()
        };
      })
      .filter(Boolean);

    if (!rows.length) return alert("Nessuna confezione valida da stampare.");

    const labels = [];
    for (const r of rows) {
      for (let i = 0; i < r.numero_confezioni; i++) {
        labels.push({
          titolo: (ricettaSelezionata?.nome || "Ricetta").toString(),
          lotto: lottoCorrente().codice_lotto || ("LOTTO-" + String(lottoCorrente().lotto_uuid || "").slice(0, 8)),
          lotto_uuid: savedLottoUUID || lottoCorrente().lotto_uuid || null,
          dataProduzione: rfFormatDateITA(dataProdISO),
          dataScadenza: rfFormatDateITA(scadenzaISO),
          /* L'ordine conta: il renderer smette di scrivere quando finisce lo
             spazio sull'etichetta (break su y > h - margin), e su un formato
             piccolo entravano solo le prime righe. Peso e porzionatura sono i
             due dati che servono in cella: vanno per primi. */
          rows: [
            { k: "Peso", v: `${formatNumber(r.kg_per_confezione)} kg` },
            { k: "Porz.", v: r.label || "" },
            { k: "Pezzi", v: String(r.pezzi_per_confezione) },
            scenarioLabel ? { k: "Scenario", v: scenarioLabel } : null,
            temperatura ? { k: "Temperatura", v: temperatura } : null,
            fasiText ? { k: "Conservazione", v: fasiText } : null,
            operatoreNome ? { k: "Operatore", v: operatoreNome } : null,
            noteLotto ? { k: "Note lotto", v: noteLotto } : null,
            r.note ? { k: "Note confezione", v: r.note } : null
          ],
          footer: "Generato da Ristoflow — Produzione"
        });
      }
    }

    await rfPrintLabelsPdf({
      format,
      title: "Etichette Confezioni",
      labels
    });
  });
}

function stampaEtichetteCoprodotti() {
  if (!lottoCorrente()) return alert("Registra o riprendi prima la produzione.");

  rfChooseLabelFormat().then(async (format) => {
    if (!format) return;

    const dataProdISO = document.getElementById("prod-data")?.value || "";
    const scadenzaLottoISO = document.getElementById("prod-scadenza")?.value || "";

    const scenarioId = document.getElementById("prod-conservazione")?.value || "";
    const scenario = scenariConservazione.find((s) => String(s.id) === String(scenarioId)) || null;
    const scenarioLabel = scenario?.scenario_label || getConservazioneStandardLabel() || "";
    const temperatura = (scenario?.temperatura ?? "").toString();
    const fasiText = buildTestoConservazione(scenarioId) || compactText((scenario?.fasi_operativo ?? "").toString(), 260);

    const coprodottiValidi = coprodottiRows
      .map((c) => ({
        ...c,
        q: toNumber(c.quantita),
        prod: prodottiCache.find((p) => String(p.id) === String(c.prodotto_id)) || null
      }))
      .filter((c) => c.prodotto_id && c.q > 0);

    if (!coprodottiValidi.length) return alert("Nessun coprodotto valido da stampare.");

    const labels = coprodottiValidi.map((c) => {
      const nomeProd = c.prod?.nome || "Coprodotto";
      const unita = c.unita_misura || c.prod?.unita_misura || "kg";
      const scadISO = c.data_scadenza || scadenzaLottoISO;

      return {
        titolo: (nomeProd || "Coprodotto").toString(),
        lotto: lottoCorrente().codice_lotto || ("LOTTO-" + String(lottoCorrente().lotto_uuid || "").slice(0, 8)),
        lotto_uuid: savedLottoUUID || null,
        dataProduzione: rfFormatDateITA(dataProdISO),
        dataScadenza: rfFormatDateITA(scadISO),
        rows: [
          { k: "Quantità", v: `${formatNumber(c.q)} ${unita}` },
          scenarioLabel ? { k: "Scenario", v: scenarioLabel } : null,
          temperatura ? { k: "Temperatura", v: temperatura } : null,
          fasiText ? { k: "Conservazione", v: fasiText } : null,
          { k: "", v: "Coprodotto da lavorazione" },
          c.note ? { k: "Note", v: c.note } : null
        ],
        footer: "Generato da Ristoflow — Produzione"
      };
    });

    await rfPrintLabelsPdf({
      format,
      title: "Etichette Coprodotti",
      labels
    });
  });
}

function buildPrintHtml({ title, labels }) {
  const labelsHtml = (labels || [])
    .map((l, i) => `<div class="label">${l}</div>${i < labels.length - 1 ? `<div class="pagebreak"></div>` : ""}`)
    .join("");

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title || "Stampa")}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 0; padding: 12mm; color:#111; background:#fff; }
    .label { border: 2px solid #000; padding: 10mm; border-radius: 6mm; }
    .title { font-size: 18pt; font-weight: 700; margin-bottom: 6mm; }
    .row { font-size: 12.5pt; margin: 2.5mm 0; }
    .muted { font-size: 10.5pt; color: #333; margin-top: 6mm; }
    .big { font-size: 15pt; font-weight: 700; }
    .kv { display:flex; gap:8px; flex-wrap:wrap; }
    .k { font-weight:700; }
    .pagebreak { page-break-after: always; height: 0; }
    @media print {
      body { padding: 0; }
      .label { border: 2px solid #000; border-radius: 6mm; margin: 0; }
    }
  </style>
</head>
<body>
  ${labelsHtml}
  <script>
    window.onload = () => window.print();
  </script>
</body>
</html>`;
}

function buildLabelHtml({ header, rows, footer }) {
  const rowsHtml = (rows || [])
    .filter((r) => r && (r.k || r.v))
    .map((r) => {
      const v = escapeHtml(String(r.v ?? ""));
      if (r.big) {
        return `<div class="row big">${escapeHtml(r.k || "")}: ${v}</div>`;
      }
      if (!r.k) return `<div class="row">${v}</div>`;
      return `<div class="row kv"><span class="k">${escapeHtml(r.k)}:</span> <span>${v}</span></div>`;
    })
    .join("");

  return `
    <div class="title">${header || ""}</div>
    ${rowsHtml}
    ${footer ? `<div class="muted">${escapeHtml(footer)}</div>` : ""}
  `;
}

function openPrintWindow(html) {
  const w = window.open("about:blank", "_blank");
  if (!w) return alert("Popup bloccato dal browser. Consenti i popup per stampare.");
  w.document.open();
  w.document.write(html);
  w.document.close();
}

/* ========================================================= */
/* HELPERS */
/* ========================================================= */

function addDaysISO(dateISO, days) {
  const d = new Date(dateISO);
  if (Number.isFinite(days)) d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function toNumber(v) {
  const n = parseFloat((v ?? "").toString().replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

function toKg(value, unita) {
  const v = toNumber(value);
  const u = (unita || "kg").toString().toLowerCase().trim();
  if (u === "g" || u === "gr" || u === "grammi") return v / 1000;
  return v;
}

function formatNumber(n) {
  const x = toNumber(n);
  return String(Math.round(x * 1000) / 1000).replace(".", ",");
}

function compactText(text, maxLen) {
  const t = (text || "").toString().replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (!maxLen || t.length <= maxLen) return t;
  return t.slice(0, Math.max(0, maxLen - 1)).trimEnd() + "…";
}

function escapeHtml(str) {
  return (str ?? "")
    .toString()
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(str) {
  return escapeHtml(str).replaceAll("`", "&#096;");
}

function cryptoRandomId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `id_${Math.random().toString(16).slice(2)}_${Date.now()}`;
  }
}
// =========================
// 🔥 PRELOAD DA PLANNER
// =========================
async function preloadFromPlanner(plannerId){

  const supabase = window.supabaseClient

  const { data } = await supabase
    .from("produzioni_settimanali")
    .select(`
      id,
      data,
      quantita,
      ricetta_id,
      note
    `)
    .eq("id", plannerId)
    .single()

  if(!data) return

  // la riga appartiene a un lotto di evento (EV...) e lavora la stessa ricetta: apro QUEL lotto
  // (ricetta, fasi HACCP, firme gia' fatte, kg previsti). Se lavora un componente (es. il ripieno)
  // si parte dalla ricetta del componente.
  const codiceLotto = (String(data.note || "").match(/lotto ([A-Za-z0-9-]+)/) || [])[1]
  if (codiceLotto) {
    const { data: lt } = await supabase.from("produzione_lotti")
      .select("lotto_uuid, ricetta_id, stato").eq("codice_lotto", codiceLotto).eq("azienda_id", window.state?.azienda?.id).maybeSingle()
    if (lt?.lotto_uuid && String(lt.ricetta_id) === String(data.ricetta_id) && lt.stato !== "annullato") {
      await resumeDaLotto(lt.lotto_uuid)
      if (typeof setRicettaInfo === "function") setRicettaInfo("Lotto " + codiceLotto + " aperto dal planning ✔")
      return
    }
  }

  // DATA
  const dataEl = document.getElementById("prod-data")
  if(dataEl && data.data){
    dataEl.value = data.data
  }

  // RICETTA
  if(data.ricetta_id){

    // confronto come stringhe: l'id arriva numerico dal database ma puo
    // tornare come testo, e con === non combaciava mai
    const ricetta = ricetteCache.find(r => String(r.id) === String(data.ricetta_id))

    if(ricetta){

      ricettaSelezionata = ricetta

      const input = document.getElementById("prod-ricetta-search")
      const hidden = document.getElementById("prod-ricetta-id")
      const btn = document.getElementById("btn-vedi-ricetta")

      if(input) input.value = ricetta.nome
      if(hidden) hidden.value = ricetta.id
      if(btn) btn.disabled = false

      if(typeof setRicettaInfo === "function"){
        setRicettaInfo("Caricata da planner ✔")
      }

      if(typeof loadPorzioniRicetta === "function"){
        await loadPorzioniRicetta(ricetta.id)
      }

      if(typeof loadConservazioni === "function"){
        await loadConservazioni(ricetta.id)
      }

      // anche le fasi HACCP e gli stadi della ricetta (prima mancavano: "Seleziona una ricetta...")
      await Promise.all([
        typeof loadFasiHaccp === "function" ? loadFasiHaccp(ricetta.id) : null,
        typeof loadStadiRicetta === "function" ? loadStadiRicetta(ricetta.id) : null,
      ])

    }
  }

  // DOSI: le porzioni della riga del planning (anche quelle ricavate dai kg di carne) -> dosi di ogni ingrediente
  window.__rfDosiPlanning = null
  if (data.ricetta_id && Number(data.quantita) > 0) {
    try {
      // se la riga del planning e' in kg (es. "ripieno 2,3 kg") si scala sul peso della ricetta, non sulle porzioni
      let modoPl = "porzioni", valorePl = Number(data.quantita);
      if (String(data.unita || "").toLowerCase() === "kg") {
        const { data: rp } = await (window.supabaseClient || window.supabase).from("ricette").select("peso_output_kg").eq("id", Number(data.ricetta_id)).maybeSingle();
        if (Number(rp?.peso_output_kg) > 0) { modoPl = "fattore"; valorePl = Number(data.quantita) / Number(rp.peso_output_kg); }
      }
      const { data: sc } = await (window.supabaseClient || window.supabase).rpc("scala_ricetta", {
        p_ricetta_id: Number(data.ricetta_id), p_modo: modoPl, p_valore: valorePl, p_ingrediente: null, p_um: null })
      if (sc && sc.ok === true) {
        window.__rfDosiPlanning = sc
        const v = document.getElementById("scala-valore"); if (v) v.value = Number(data.quantita)
        mostraEsitoScala(document.getElementById("scala-esito"), sc, "Dosi per la quantità del planning")
      }
    } catch (e) { console.warn("dosi dal planning:", e) }
  }

  // QUANTITÀ: nel planning sono pezzi/porzioni, non kg: la mostro come promemoria, il peso reale lo scrive chi pesa
  if(data.quantita){
    const pesoEl = document.getElementById("prod-peso-reale")
    if(pesoEl && !pesoEl.value){
      pesoEl.placeholder = "Previsti " + Number(data.quantita).toLocaleString("it-IT") + " (dal planning): pesa e scrivi il reale in kg"
    }
  }

  // NOTE
  const noteEl = document.getElementById("prod-note-lotto")
  if(noteEl){
    noteEl.value = `Da planner\n${data.note || ""}`
  }

  console.log("Planner collegato:", plannerId)
}

// =========================================================
// RESUME: riprende un lotto aperto dal monitor "Produzioni aperte"
// =========================================================
function applicaStadiDalLotto(lotto) {
  const selDa = document.getElementById("stadio-da");
  const selA = document.getElementById("stadio-a");
  if (selDa && lotto?.stadio_ingresso) selDa.value = String(lotto.stadio_ingresso);
  if (selA && lotto?.stadio_chiusura) selA.value = String(lotto.stadio_chiusura);
  if (typeof aggiornaHelpQuantita === "function") aggiornaHelpQuantita();
}

async function resumeDaLotto(lottoUuid) {
  const supabase = window.supabaseClient
  const aziendaId = window.state?.azienda?.id
  if (!supabase || !aziendaId) return
  // ogni fase della ricetta deve avere la sua riga nel lotto, altrimenti la firma non ha dove salvarsi
  try { await supabase.rpc("crea_fasi_mancanti_lotto", { p_lotto_uuid: lottoUuid }) } catch (_) {}

  const { data: lotto } = await supabase
    .from("produzione_lotti")
    .select("*")
    .eq("lotto_uuid", lottoUuid)
    .eq("azienda_id", aziendaId)
    .maybeSingle()
  if (!lotto) { console.warn("Lotto da riprendere non trovato:", lottoUuid); return }

  resumeLottoId = lotto.id
  resumeLottoUUID = lotto.lotto_uuid

  // Preseleziona la ricetta e carica porzioni/conservazioni/fasi
  const ricetta = ricetteCache.find(r => r.id === lotto.ricetta_id)
  if (ricetta) {
    ricettaSelezionata = ricetta
    const input = document.getElementById("prod-ricetta-search")
    const hidden = document.getElementById("prod-ricetta-id")
    const btn = document.getElementById("btn-vedi-ricetta")
    if (input) input.value = ricetta.nome
    if (hidden) hidden.value = ricetta.id
    if (btn) btn.disabled = false
    if (typeof setRicettaInfo === "function") setRicettaInfo("Ripresa da produzioni aperte ✔")
    await Promise.all([
      loadPorzioniRicetta(ricetta.id),
      loadConservazioni(ricetta.id),
      loadFasiHaccp(ricetta.id),
      loadStadiRicetta(ricetta.id)
    ])
    applicaStadiDalLotto(lotto)
  }

  // Sovrappone le firme/temperature già registrate sulle fasi
  const { data: haccp } = await supabase
    .from("produzione_log_haccp")
    .select("*")
    .eq("lotto_id", lottoUuid)
  if (haccp && haccp.length && logHaccp.length) {
    haccp.forEach(h => {
      const log = logHaccp.find(l => (h.fase_id != null && String(l.fase_id) === String(h.fase_id)) || (h.fase_id == null && l.fase_id == null && l.fase_nome === h.fase_nome))
      if (!log) return
      if (h.firmato_da) {
        log.firmato = true
        log.firmato_da = h.firmato_da
        log.firmato_il = h.firmato_il
        log.operatore_id = h.operatore_id
        log.operatore_nome = h.operatore_nome
        log.firme = Array.isArray(h.firme) && h.firme.length
          ? h.firme
          : [{ operatore_id: h.operatore_id, operatore_nome: h.operatore_nome, firmato_il: h.firmato_il }]
      }
      if (h.temperatura_rilevata != null) log.temperatura_rilevata = h.temperatura_rilevata
      if (h.temperatura_ok != null) log.temperatura_ok = h.temperatura_ok
      if (h.ora_inizio) log.ora_inizio = h.ora_inizio
      if (h.ora_fine) log.ora_fine = h.ora_fine
      if (h.valore_misurato != null) { log.valore_misurato = Number(h.valore_misurato); log.valore_um = h.valore_um || "pH"; }
      if (h.esito) log.esito = h.esito
      if (h.gia_svolta) { log.gia_svolta = true; log.svolta_da = h.svolta_da; log.svolta_foto_url = h.svolta_foto_url; log.salto_chiesto = true }
    })
    renderFasiHaccp()
  }

  // il tempo parte con "▶ Inizia fase" (aprire la lavorazione non basta: magari si guarda soltanto)

  // Prefill data / peso / note
  const dataEl = document.getElementById("prod-data")
  if (dataEl && lotto.data_produzione) dataEl.value = lotto.data_produzione
  // la scadenza non veniva ripristinata: riprendendo un lotto le etichette
  // uscivano con "Scad:" vuoto anche se a database la data c'era
  const scadRipEl = document.getElementById("prod-scadenza")
  if (scadRipEl && lotto.data_scadenza) scadRipEl.value = lotto.data_scadenza
  const pesoEl = document.getElementById("prod-peso-reale")
  if (pesoEl && lotto.quantita_output) {
    // i lotti degli eventi contano pezzi/porzioni, non kg: non li metto nel peso reale
    const umL = String(lotto.unita_misura || "").toLowerCase()
    if (["pz", "pezzi", "porzioni", "porz"].includes(umL)) {
      pesoEl.value = ""
      let kgPrev = null
      try {
        const { data: rp } = await supabase.from("ricette").select("peso_porzionatura_g").eq("id", lotto.ricetta_id).maybeSingle()
        const g = Number(rp?.peso_porzionatura_g) || 0
        const porz = Number(lotto.porzioni_equivalenti) || Number(lotto.quantita_output) || 0
        if (g > 0 && porz > 0) kgPrev = Math.round(porz * g / 100) / 10
      } catch (_) {}
      const pz = Number(lotto.quantita_output).toLocaleString("it-IT")
      pesoEl.placeholder = "Previsti " + pz + " pz" + (kgPrev ? " · circa " + String(kgPrev).replace(".", ",") + " kg" : "") + ": pesa e scrivi il reale"
    } else {
      pesoEl.value = lotto.quantita_output
    }
  }
  const noteEl = document.getElementById("prod-note-lotto")
  if (noteEl && lotto.note) noteEl.value = lotto.note
  const consLibEl = document.getElementById("prod-conservazione-libera")
  if (consLibEl && lotto.conservazione_libera) consLibEl.value = lotto.conservazione_libera

  // Ripristino le confezioni salvate (per la stampa etichette) dal dettaglio JSON del lotto
  try {
    const det = Array.isArray(lotto.dettaglio_confezionamento) ? lotto.dettaglio_confezionamento : [];
    if (det.length) {
      /* Il nome della confezione e il peso venivano persi nel ripristino:
         si recuperavano solo pezzi, numero e note. Riaprendo un lotto salvato
         le righe tornavano senza nome e senza peso, e la stampa le scartava
         dicendo che non c'era nessuna confezione valida. */
      confezioniRows = det.map((d) => ({
        id: cryptoRandomId(),
        porzione_id: (d.porzione_id ?? "").toString(),
        confezione_label: d.label ?? d.confezione_label ?? "",
        peso_kg: d.peso_porzione_kg ?? d.peso_kg ?? "",
        pezzi_per_confezione: d.pezzi_per_confezione ?? 1,
        numero_confezioni: d.numero_confezioni ?? "",
        note: d.note ?? "",
        stampata: !!d.stampata
      }));
      renderConfezioniRows();
    }
  } catch (e) { console.warn("Ripristino confezioni:", e); }

  // Le stampe etichette diventano disponibili perche' il lotto esiste gia'.
  // Ma se il lotto e' ancora APERTO la scheda resta modificabile: e' in lavorazione,
  // e servono confezioni, firme e pesi. Si blocca solo quando e' chiuso o firmato.
  savedLottoUUID = lotto.lotto_uuid;
  lottoApertoCodice = lotto.codice_lotto || null;
  // "bozza" = lotto di un evento in programma: si lavora anche quello (prima restava bloccato)
  const lottoInLavorazione = ["aperta", "bozza"].includes(String(lotto.stato || "").toLowerCase());
  savedLotto = lottoInLavorazione
    ? null
    : { lotto_uuid: lotto.lotto_uuid, id: lotto.id, codice_lotto: lotto.codice_lotto };
  const pL = document.getElementById("btn-print-lotto");
  const pC = document.getElementById("btn-print-coprodotti");
  const pE = document.getElementById("btn-print-etichettatrice");
  if (pL) pL.removeAttribute("disabled");
  if (pC) pC.removeAttribute("disabled");
  if (pE) pE.removeAttribute("disabled");

  recalcResaUI()

  // Porta l'operatore alla PROSSIMA FASE MANCANTE (prima non firmata) ed evidenziala
  setTimeout(() => vaiAllaProssimaFaseMancante(), 400)
}

// Trova la prima fase HACCP non firmata, ci scrolla sopra e la evidenzia
function vaiAllaProssimaFaseMancante() {
  const idx = logHaccp.findIndex(l => !l.firmato);
  const list = document.getElementById("haccp-fasi-list");
  if (!list) return;
  if (idx < 0) {
    // tutte firmate: porto al blocco stampa/azioni
    document.getElementById("btn-print-haccp")?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const card = list.querySelector(`[data-idx="${idx}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  // flash di evidenziazione
  const bg0 = card.style.background;
  card.style.transition = "background .4s";
  card.style.background = "#fff7ed";
  card.style.boxShadow = "0 0 0 3px #fdba74";
  setTimeout(() => { card.style.background = bg0; card.style.boxShadow = ""; }, 2200);
  // badge "prossima fase"
  if (!card.querySelector(".rf-next-badge")) {
    const b = document.createElement("span");
    b.className = "rf-next-badge";
    b.textContent = "👉 Prossima fase da firmare";
    b.style.cssText = "display:inline-block;margin-left:8px;background:#fdba74;color:#7c2d12;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;";
    const head = card.querySelector("div");
    if (head) head.appendChild(b);
  }
}

/* ============================================================
   COME DEVE VENIRE IL PIATTO
   In cucina serve vedere il risultato, non solo leggere le fasi.
   Mostra foto reale, disegno e schema di montaggio.
============================================================ */

function renderComeDeveVenire(ric) {
  if (!ric) return "";
  const imp = ric.impiattamento && typeof ric.impiattamento === "object" ? ric.impiattamento : null;
  const elementi = imp && Array.isArray(imp.elementi) ? imp.elementi : [];
  const seq = imp && Array.isArray(imp.sequenza) ? imp.sequenza : [];
  // La foto vera vince sempre: e' il piatto uscito davvero.
  const risultato = ric.foto_url || ric.disegno_url || null;
  const schizzo = ric.schizzo_url || null;
  if (!elementi.length && !seq.length && !risultato && !schizzo) return "";

  const zonaLeggibile = {
    "centro": "al centro", "alto": "in alto", "basso": "in basso",
    "sinistra": "a sinistra", "destra": "a destra",
    "alto-sinistra": "in alto a sinistra", "alto-destra": "in alto a destra",
    "basso-sinistra": "in basso a sinistra", "basso-destra": "in basso a destra",
  };

  function img(url, titolo) {
    return '<div style="flex:1;min-width:200px;max-width:300px;">'
      + '<div style="font-size:11px;font-weight:700;color:#64748b;margin-bottom:5px;">' + titolo + '</div>'
      + '<img src="' + escapeHtml(url) + '" alt="' + titolo + '" style="width:100%;border-radius:10px;display:block;background:#f8fafc;">'
      + '</div>';
  }

  const immagini = (risultato || schizzo)
    ? '<div style="display:flex;gap:10px;flex-wrap:wrap;margin:8px 0 14px;">'
      + (risultato ? img(risultato, ric.foto_url ? "Il piatto" : "Come deve venire") : "")
      + (schizzo ? img(schizzo, "Schizzo di progetto") : "")
      + '</div>'
    : "";

  const cosaVaDove = elementi.length
    ? '<div style="font-size:12px;font-weight:700;color:#334155;margin-bottom:6px;">Cosa va dove</div>'
      + elementi.map(function (el, i) {
          const zona = zonaLeggibile[String(el?.zona || "").toLowerCase()] || el?.zona || "";
          return '<div style="display:flex;gap:8px;margin:5px 0;font-size:13px;align-items:baseline;">'
            + '<span style="flex:none;color:#0E5A7A;font-weight:700;min-width:16px;">' + (i + 1) + '.</span>'
            + '<span><strong>' + escapeHtml(el?.nome || "") + '</strong>'
            + (zona ? ' <span style="color:#64748b;">' + escapeHtml(zona) + '</span>' : "")
            + (el?.quantita ? ' <span style="color:#94a3b8;">— ' + escapeHtml(el.quantita) + '</span>' : "")
            + (el?.note ? '<br><span style="color:#64748b;font-size:12px;">' + escapeHtml(el.note) + '</span>' : "")
            + '</span></div>';
        }).join("")
    : "";

  const ordine = seq.length
    ? '<div style="font-size:12px;font-weight:700;color:#334155;margin:14px 0 6px;">Ordine di posa</div>'
      + seq.map(function (p, i) {
          return '<div style="font-size:13px;margin:4px 0;"><strong style="color:#0E5A7A;">' + (i + 1) + '.</strong> ' + escapeHtml(p) + '</div>';
        }).join("")
    : "";

  return '<div class="card" style="border:2px solid #0E5A7A;">'
    + '<div class="form-group">'
    +   '<label style="color:#0E5A7A;font-weight:800;">🍽️ Come deve venire</label>'
    +   immagini + cosaVaDove + ordine
    +   (imp?.note_finali ? '<div style="margin-top:12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:9px 11px;font-size:12.5px;color:#78350f;">⚠️ ' + escapeHtml(imp.note_finali) + '</div>' : "")
    + '</div></div>';
}


/* ========================================================= */
/* 🍰 STAMPO DI OGGI — dosi ricalcolate sul volume dello stampo */
/* rispetto a quello per cui e' scritta la ricetta              */
/* ========================================================= */
let stampoOggi = null;

// ➕ Aggiungi pezzatura: righe "N pz da X g" nello stesso lotto
window.__rfPezzatureScala = [{ pz: "", g: "" }];
async function pesoPorzioneRicetta(ricId) {
  const cli = window.supabaseClient || window.supabase;
  const [{ data: r }, { data: o }] = await Promise.all([
    cli.from("ricette").select("porzioni").eq("id", ricId).maybeSingle(),
    cli.from("ricette_output").select("peso_finale, unita_misura").eq("ricetta_id", ricId).maybeSingle()
  ]);
  const porz = Number(r?.porzioni) || 0, pf = Number(o?.peso_finale) || 0;
  if (!porz || !pf) return null;
  const u = String(o.unita_misura || "kg").toLowerCase();
  const g = ["g", "gr", "grammi"].includes(u) ? pf : ["kg", "l", "lt"].includes(u) ? pf * 1000 : null;
  return g ? g / porz : null;
}
function disegnaPezzatureScala() {
  const box = document.getElementById("scala-pezzature"); if (!box) return;
  const righe = window.__rfPezzatureScala;
  box.innerHTML = righe.map((r, i) => '<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">'
    + '<input class="input" type="number" inputmode="numeric" min="0" step="1" data-spz="' + i + '" value="' + escapeAttr(r.pz ?? "") + '" placeholder="pezzi" style="flex:1;min-width:0;">'
    + '<span style="white-space:nowrap;font-size:13px;">pz da</span>'
    + '<input class="input" type="number" inputmode="decimal" min="0" step="0.1" data-sgp="' + i + '" value="' + escapeAttr(r.g ?? "") + '" placeholder="grammi" style="flex:1;min-width:0;">'
    + '<span style="font-size:13px;">g</span>'
    + (righe.length > 1 ? '<button type="button" data-srm="' + i + '" style="border:0;background:#fee2e2;color:#b91c1c;border-radius:8px;padding:8px 11px;">✕</button>' : "")
    + '</div>').join("")
    + '<button type="button" id="btn-add-pezzatura" class="app-button secondary" style="width:100%;">➕ Aggiungi pezzatura</button>';
  box.querySelectorAll("[data-spz]").forEach((el) => el.addEventListener("input", () => { righe[Number(el.dataset.spz)].pz = el.value; }));
  box.querySelectorAll("[data-sgp]").forEach((el) => el.addEventListener("input", () => { righe[Number(el.dataset.sgp)].g = el.value; }));
  box.querySelectorAll("[data-srm]").forEach((el) => el.addEventListener("click", () => { righe.splice(Number(el.dataset.srm), 1); disegnaPezzatureScala(); }));
  box.querySelector("#btn-add-pezzatura").addEventListener("click", () => { righe.push({ pz: "", g: "" }); disegnaPezzatureScala(); });
}

function mostraEsitoScala(esito, data, testoExtra) {
  // ricordo il peso atteso delle dosi calcolate: a fine lavorazione, confrontato col peso reale, da' la resa vera
  if (Number(data?.resa_kg) > 0) window.__rfScalaResa = { ricetta: ricettaSelezionata?.id ?? null, kg: Number(data.resa_kg) };
  if (!esito) return;
  const righe = (data.ingredienti || []).map((r) =>
    '<tr><td style="padding:4px 0;font-size:13px;">' + escapeHtml(r.ingrediente) + '</td>'
    + '<td style="padding:4px 0;font-size:13px;font-weight:700;text-align:right;white-space:nowrap;">' + escapeHtml(r.dose || "") + '</td></tr>').join("");
  const testa = (data.porzioni_risultanti ? data.porzioni_risultanti + " porzioni" : "")
    + (data.resa_kg ? (data.porzioni_risultanti ? " · " : "") + "resa " + data.resa_kg + " kg" : "");
  esito.innerHTML = '<div style="border-top:1px solid #e2e8f0;padding-top:9px;">'
    + (testoExtra ? '<div style="font-size:13px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:8px;padding:8px 10px;margin-bottom:8px;">' + testoExtra + '</div>' : "")
    + (testa ? '<div style="font-size:12.5px;color:#475569;margin-bottom:6px;">' + escapeHtml(testa) + '</div>' : "")
    + '<table style="width:100%;border-collapse:collapse;">' + righe + '</table>'
    + '<div style="margin-top:8px;font-size:13px;font-weight:700;color:#0f2b3d;">Materia prima: € ' + Number(data.costo_totale || 0).toFixed(2) + '</div></div>';
}

function stampoVolume(s) {
  if (!s) return 0;
  const d = Number(s.diametro_cm) || 0, l1 = Number(s.lato1_cm) || 0, l2 = Number(s.lato2_cm) || 0;
  let area = 0;
  if (s.forma === "tonda" || s.forma === "anello") area = Math.PI * (d / 2) * (d / 2);
  else if (s.forma === "quadrata") area = l1 * l1;
  else area = l1 * (l2 || l1);
  return area;
}

function stampoTesto(s) {
  const n = (x) => String(Number(x)).replace(".", ",");
  let m = (s.forma === "tonda" || s.forma === "anello") ? "Ø " + n(s.diametro_cm) : s.forma === "quadrata" ? n(s.lato1_cm) + "×" + n(s.lato1_cm) : n(s.lato1_cm) + "×" + n(s.lato2_cm);
  if (Number(s.altezza_cm) > 0) m += " · h " + n(s.altezza_cm);
  return m;
}

function stampoLeggiForm() {
  const v = (id) => { const x = Number(String(document.getElementById(id)?.value || "").replace(",", ".")); return x > 0 ? x : null; };
  const forma = document.getElementById("sp-forma")?.value || "tonda";
  const tonda = forma === "tonda" || forma === "anello";
  return {
    forma,
    diametro_cm: tonda ? v("sp-diametro") : null,
    lato1_cm: tonda ? null : v("sp-lato1"),
    lato2_cm: forma === "rettangolare" ? v("sp-lato2") : (forma === "quadrata" ? v("sp-lato1") : null),
    altezza_cm: v("sp-altezza"),
    pezzi: Math.max(1, Math.round(v("sp-pezzi") || 1)),
  };
}

function stampoScriviForm(s) {
  const set = (id, x) => { const el = document.getElementById(id); if (el) el.value = x == null ? "" : x; };
  set("sp-forma", s.forma || "tonda");
  set("sp-diametro", s.diametro_cm); set("sp-lato1", s.lato1_cm); set("sp-lato2", s.lato2_cm);
  set("sp-altezza", s.altezza_cm); set("sp-pezzi", s.pezzi || 1);
  stampoFormaUI();
}

function stampoFormaUI() {
  const f = document.getElementById("sp-forma")?.value || "tonda";
  const tonda = f === "tonda" || f === "anello";
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none"; };
  show("sp-d-w", tonda); show("sp-l1-w", !tonda); show("sp-l2-w", f === "rettangolare");
}

async function stampoProdInit(r) {
  const box = document.getElementById("stampo-prod");
  stampoOggi = null;
  if (!box) return;
  if (!r || !r.stampo_attivo) { box.style.display = "none"; return; }
  box.style.display = "block";
  const rif = r.stampo_forma && (r.stampo_diametro_cm || r.stampo_lato1_cm)
    ? { forma: r.stampo_forma, diametro_cm: r.stampo_diametro_cm, lato1_cm: r.stampo_lato1_cm, lato2_cm: r.stampo_lato2_cm, altezza_cm: r.stampo_altezza_cm, pezzi: r.stampo_pezzi || 1 }
    : null;
  document.getElementById("sp-rif").textContent = rif
    ? "La ricetta è scritta per " + (rif.pezzi > 1 ? rif.pezzi + " × " : "") + stampoTesto(rif) + (r.stampo_porzioni ? " (" + r.stampo_porzioni + " porzioni a stampo)" : "") + "."
    : "La ricetta non ha ancora uno stampo: quello che segni oggi diventa il riferimento.";

  const cli = window.supabaseClient || window.supabase;
  const aziendaId = window.state?.azienda?.id;
  const [{ data: ultimi }, { data: usati }] = await Promise.all([
    cli.from("produzione_lotti").select("stampo").eq("ricetta_id", r.id).not("stampo", "is", null).order("created_at", { ascending: false }).limit(5),
    cli.from("stampi_usati").select("*").eq("azienda_id", aziendaId).gte("ultimo_uso", new Date(Date.now() - 180 * 864e5).toISOString()).order("usi", { ascending: false }).limit(10),
  ]);
  const proposte = [];
  const chiave = (s) => [s.forma, s.diametro_cm, s.lato1_cm, s.lato2_cm, s.altezza_cm, s.pezzi || 1].join("|");
  const visti = new Set();
  const aggiungi = (s, nota) => { const k = chiave(s); if (visti.has(k)) return; visti.add(k); proposte.push({ s, nota }); };
  (ultimi || []).forEach((x, i) => x.stampo && aggiungi(x.stampo, i === 0 ? "ultimo usato" : ""));
  if (rif) aggiungi(rif, "ricetta");
  (usati || []).forEach((u) => aggiungi({ forma: u.forma, diametro_cm: u.diametro_cm, lato1_cm: u.lato1_cm, lato2_cm: u.lato2_cm, altezza_cm: u.altezza_cm, pezzi: 1 }, ""));

  const chips = document.getElementById("sp-chips");
  chips.innerHTML = proposte.map((p, i) => '<button type="button" class="sp-chip" data-i="' + i + '" style="border:1.5px solid #e9d5ff;background:#fff;border-radius:20px;padding:6px 11px;font-size:12.5px;cursor:pointer;">'
    + ((p.s.pezzi || 1) > 1 ? (p.s.pezzi + " × ") : "") + escapeHtml(stampoTesto(p.s)) + (p.nota ? ' <span style="color:#7e22ce;">· ' + p.nota + '</span>' : "") + '</button>').join("");
  chips.querySelectorAll(".sp-chip").forEach((b) => b.addEventListener("click", () => {
    chips.querySelectorAll(".sp-chip").forEach((x) => { x.style.background = "#fff"; x.style.fontWeight = "400"; });
    b.style.background = "#faf5ff"; b.style.fontWeight = "700";
    stampoScriviForm(proposte[+b.dataset.i].s);
  }));
  if (proposte.length) { stampoScriviForm(proposte[0].s); chips.querySelector(".sp-chip").style.background = "#faf5ff"; chips.querySelector(".sp-chip").style.fontWeight = "700"; }
  else stampoScriviForm({ forma: "tonda", pezzi: 1 });

  const formaSel = document.getElementById("sp-forma");
  if (formaSel && !formaSel.dataset.init) { formaSel.dataset.init = "1"; formaSel.addEventListener("change", stampoFormaUI); }

  const btn = document.getElementById("btn-sp-calcola");
  btn.onclick = async () => {
    const esito = document.getElementById("scala-esito");
    const oggi = stampoLeggiForm();
    if (!stampoVolume(oggi)) { esito.textContent = "Scrivi le misure dello stampo."; return; }
    let fattore = 1, testo = "";
    if (rif && stampoVolume(rif)) {
      const hOk = Number(oggi.altezza_cm) > 0 && Number(rif.altezza_cm) > 0;
      const volOggi = stampoVolume(oggi) * (hOk ? Number(oggi.altezza_cm) : 1) * oggi.pezzi;
      const volRif = stampoVolume(rif) * (hOk ? Number(rif.altezza_cm) : 1) * (rif.pezzi || 1);
      fattore = volOggi / volRif;
      testo = (oggi.pezzi > 1 ? oggi.pezzi + " × " : "") + stampoTesto(oggi) + " rispetto a " + ((rif.pezzi || 1) > 1 ? rif.pezzi + " × " : "") + stampoTesto(rif)
        + " → <b>dose × " + fattore.toFixed(2).replace(".", ",") + "</b>";
    } else {
      // primo stampo: diventa quello della ricetta
      await cli.from("ricette").update({ stampo_forma: oggi.forma, stampo_diametro_cm: oggi.diametro_cm, stampo_lato1_cm: oggi.lato1_cm, stampo_lato2_cm: oggi.lato2_cm, stampo_altezza_cm: oggi.altezza_cm, stampo_pezzi: oggi.pezzi }).eq("id", r.id);
      r.stampo_forma = oggi.forma; r.stampo_diametro_cm = oggi.diametro_cm; r.stampo_lato1_cm = oggi.lato1_cm; r.stampo_lato2_cm = oggi.lato2_cm; r.stampo_altezza_cm = oggi.altezza_cm; r.stampo_pezzi = oggi.pezzi;
      testo = "Stampo salvato come riferimento della ricetta: dose come da ricetta.";
    }
    stampoOggi = Object.assign({}, oggi, { fattore: Math.round(fattore * 1000) / 1000 });
    cli.rpc("registra_stampo", { p_azienda: aziendaId, p_forma: oggi.forma, p_diametro: oggi.diametro_cm, p_lato1: oggi.lato1_cm, p_lato2: oggi.lato2_cm, p_altezza: oggi.altezza_cm });
    btn.disabled = true;
    try {
      const { data, error } = await cli.rpc("scala_ricetta", { p_ricetta_id: r.id, p_modo: "fattore", p_valore: fattore });
      if (error) throw error;
      if (!data || data.ok !== true) { esito.textContent = data?.errore || "Non riesco a calcolare le dosi."; return; }
      if (r.stampo_porzioni && data.porzioni_risultanti == null) data.porzioni_risultanti = Math.round(r.stampo_porzioni * stampoVolume(oggi) * oggi.pezzi / (stampoVolume(rif || oggi) * ((rif && rif.pezzi) || 1)));
      mostraEsitoScala(esito, data, testo);
    } catch (e) {
      esito.textContent = "Errore nel calcolo: " + (e?.message || e);
    } finally { btn.disabled = false; }
  };
}
