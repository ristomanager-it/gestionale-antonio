// js/views/bo/bo-comande.js
// Sistema comande completo — tavoli, ordini, up-sell, cross-sell, cucina, cassa
// v2 — PIN cameriere, modal upsell/cross-sell, tracciamento vendite, apertura tavolo con coperti+nominativo

// ATTENZIONE: import statico, il ?v=APP_V del router non lo raggiunge.
// Ad ogni modifica di cassa-hardware.js bumpare a mano il ?v=N qui sotto.
import { emettiDocumento, emettiPreconto, tokenTablet, MSG_SOLO_TABLET } from '../cassa/cassa-hardware.js?v=11';

const supa = () => window.supabaseClient || window.supabase;

async function waitForAuth(maxWait = 3000) {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const s = supa();
    if (s) {
      const { data } = await s.auth.getSession();
      if (data?.session) return true;
    }
    await new Promise(r => setTimeout(r, 200));
  }
  return false;
}

// ── Camerieri: caricati da DB (tabella dipendenti, campo pin) ──
// Niente piu' PIN fisso 0000: apriva come manager e 81 righe su 123 finivano a "Admin".
// Il PIN si controlla nel database (verifica_pin_dipendente); qui resta solo il colore.
const ADMIN_PIN = { nome: 'Admin', ruolo: 'manager', colore: '#dc2626' };
const CATEGORIE_LIMITED = ['Bevande', 'Acqua', 'Vini rossi', 'Vini bianchi', 'Le bollicine', 'Caffetteria', 'Dolci', 'Dessert', 'Amari'];

// ── Regole upsell per categoria ──
// abbinamenti: array di { prodotto (stringa ricerca per nome), frase }
const UPSELL_RULES = {
  'primi':      { frase: 'Un calice di vino per accompagnare?', catTarget: 'Vini rossi', catCross: 'Contorni' },
  'secondi':    { frase: 'Aggiungo un contorno? Abbiamo verdure di stagione.', catTarget: 'Contorni', catCross: 'Dolci' },
  'antipasti':  { frase: 'Posso abbinare un calice di bollicine per iniziare?', catTarget: 'Le bollicine', catCross: 'Vini bianchi' },
  'dessert':    { frase: 'Un caffè o un amaro per concludere?', catTarget: 'Caffetteria', catCross: 'Amari' },
  'dolci':      { frase: 'Un caffè o un amaro per concludere?', catTarget: 'Caffetteria', catCross: 'Amari' },
  'pizza':      { frase: 'Aggiungo una birra artigianale?', catTarget: 'Bevande', catCross: 'Dolci' },
};

// Portata del menu del giorno -> uscita in cucina
const USCITA_PORTATA = { antipasti: 1, primi: 2, secondi: 3, dessert: 4 };

const CROSS_SELL_FINE_PASTO = [
  { msg: '☕ Caffè?', cat: 'Caffetteria' },
  { msg: '🥃 Amaro digestivo?', cat: 'Amari' },
  { msg: '🍰 Dolce?', cat: 'Dolci' },
];

export async function render(container) {
  // Aspetta auth prima di leggere il contesto
  const authOk = await waitForAuth();
  if (!authOk) {
    container.innerHTML = '<section class="view"><h2>Sessione non disponibile. Ricarica la pagina.</h2></section>';
    return;
  }

  // Aspetta che sedeAttiva sia disponibile (router può chiamare render prima del contesto)
  await (async () => {
    const start = Date.now();
    while (Date.now() - start < 4000) {
      if (window.state?.azienda?.id) return;
      await new Promise(r => setTimeout(r, 150));
    }
  })();

  const aziendaId = window.state?.azienda?.id;

  if (!aziendaId) {
    container.innerHTML = '<section class="view"><h2>Azienda non selezionata</h2></section>';
    return;
  }

  // Leggi sedeId DOPO auth — così è sempre aggiornato
  let sedeId = window.state?.sedeAttiva?.id || null;

  // Nascondi footer globale — la comanda usa tutta l'altezza dello schermo
  const _footerEl = document.getElementById('footer-root');
  if (_footerEl) _footerEl.style.display = 'none';
  // Ripristina alla distruzione del componente (navigazione via hashchange)
  const _ripristinaFooter = () => { if (_footerEl) _footerEl.style.display = ''; };
  window.addEventListener('hashchange', _ripristinaFooter, { once: true });

  // ── Stato locale ──
  let sale = [];
  let tavoli = [];
  let comande = [];
  let prodottiVendita = [];
  let abbinamentiVino = {};   // ricetta_id -> abbinamento gia' deciso
  let categorieVendita = [];
  let tuttiProdottiVendita = [];
  let tutteCategorieVendita = [];
  let prenotazioniOggi = [];
  let comandaAttiva = null;
  let righeComanda = [];
  let categoriaSelezionata = null;
  let menuProdSet = null;    // Set prodotto_vendita_id presenti nel menu attivo
  let menuCatOrdine = null;  // Map categoria_vendita_id -> ordine nel menu
  let settori = [];
  let settoreSelezionato = null;
  let settoreDefaultId = null; // settore "Tavolo": include anche i prodotti senza settore
  let menuGiornoOggi = null;   // menu del giorno di oggi (prezzo fisso) da vendere in cassa
  let salaSelezionata = null;
  let viewMode = 'pin'; // pin | tavoli | comanda | cucina
  let cameriereAttivo = null; // { pin, nome, ruolo, colore }
  let uscitaCorrente = 1; // numero uscita attiva (1=prima uscita, 2=seconda, ecc.)

  // ── Shell HTML ──
  container.innerHTML = `
    <div class="comande-shell" style="display:flex;flex-direction:column;height:100vh;overflow:hidden;background:#f1f5f9;">

      <!-- Topbar -->
      <div style="background:#0E5A7A;color:white;padding:10px 16px;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
        <div style="display:flex;gap:8px;align-items:center;">
          <button id="btn-view-tavoli" style="background:rgba(255,255,255,0.2);border:none;color:white;padding:6px 14px;border-radius:8px;cursor:pointer;font-size:13px;">🪑 Tavoli</button>
          <button id="btn-view-cucina" style="background:rgba(255,255,255,0.1);border:none;color:white;padding:6px 14px;border-radius:8px;cursor:pointer;font-size:13px;">👨‍🍳 Cucina</button>
        </div>
        <div style="font-size:13px;opacity:0.85;" id="top-sede">${window.state?.sedeAttiva?.nome || 'Tutte le sedi'}</div>
        <div style="display:flex;gap:8px;align-items:center;">
          <div id="badge-cameriere" style="display:none;background:rgba(255,255,255,0.15);border-radius:20px;padding:4px 12px;font-size:12px;cursor:pointer;" title="Cambia cameriere"></div>
          <button id="btn-refresh" style="background:rgba(255,255,255,0.1);border:none;color:white;padding:6px 10px;border-radius:8px;cursor:pointer;">🔄</button>
          <div id="top-ora" style="font-size:13px;opacity:0.85;padding:6px 0;"></div>
        </div>
      </div>

      <!-- Body -->
      <div style="flex:1;overflow:hidden;display:flex;position:relative;">

        <!-- 🔐 Vista PIN -->
        <div id="view-pin" style="flex:1;display:flex;align-items:flex-start;justify-content:center;overflow-y:auto;padding:12px 0 170px;box-sizing:border-box;background:linear-gradient(135deg,#0E5A7A 0%,#0a3d52 100%);">
          <div style="background:white;border-radius:24px;padding:20px 28px;width:320px;max-width:92%;box-shadow:0 20px 60px rgba(0,0,0,0.3);text-align:center;">
            <div style="font-size:36px;margin-bottom:4px;">🍽️</div>
            <div style="font-size:20px;font-weight:700;color:#0f172a;margin-bottom:4px;">Ristoflow Comande</div>
            <div style="font-size:13px;color:#64748b;margin-bottom:12px;">Inserisci il tuo PIN per accedere</div>

            <!-- Display PIN -->
            <div id="pin-display" style="font-size:32px;letter-spacing:12px;height:40px;margin-bottom:10px;color:#0E5A7A;font-weight:700;">____</div>

            <!-- Tastierino -->
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px;">
              ${[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map(n => `
                <button data-key="${n}" style="
                  height:54px;border-radius:14px;border:none;font-size:20px;font-weight:600;cursor:pointer;
                  background:${n==='' ? 'transparent' : '#f1f5f9'};color:#0f172a;
                  transition:background 0.1s;
                  ${n==='' ? 'pointer-events:none;' : ''}
                " ${n==='' ? 'disabled' : ''}>${n}</button>
              `).join('')}
            </div>

            <div id="pin-error" style="color:#dc2626;font-size:13px;min-height:20px;"></div>
          </div>
        </div>

        <!-- 🪑 Vista tavoli -->
        <div id="view-tavoli" style="flex:1;overflow-y:auto;padding:16px;display:none;">
          <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center;">
            <div id="sale-tabs" style="display:flex;gap:6px;flex-wrap:wrap;"></div>
            <button id="btn-nuova-sala" style="padding:6px 12px;background:#e2e8f0;border:none;border-radius:8px;cursor:pointer;font-size:12px;">+ Sala</button>
            <button id="btn-nuovo-tavolo" style="padding:6px 12px;background:#e2e8f0;border:none;border-radius:8px;cursor:pointer;font-size:12px;">+ Tavolo</button>
            <button id="btn-cassa" style="padding:6px 14px;background:#0E5A7A;color:white;border:none;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;">💶 Cassa</button>
          </div>
          <div id="ordini-anticipati"></div>
          <div id="mappa-tavoli" style="display:flex;flex-wrap:wrap;gap:12px;"></div>
        </div>

        <!-- 🧾 Vista comanda -->
        <div id="view-comanda" style="flex:1;overflow:hidden;display:none;flex-direction:column;">

          <div style="background:white;border-bottom:1px solid #e5e7eb;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">
            <div style="display:flex;align-items:center;gap:10px;">
              <button id="btn-back-tavoli" style="background:#f1f5f9;border:none;padding:6px 12px;border-radius:8px;cursor:pointer;">← Tavoli</button>
              <div>
                <strong id="comanda-tavolo-nome" style="font-size:16px;">Tavolo</strong>
                <div id="comanda-cliente-info" style="font-size:12px;color:#64748b;"></div>
              </div>
            </div>
            <div style="display:flex;gap:8px;">
              <div id="badge-uscita" style="background:#f1f5f9;border:1px solid #e5e7eb;border-radius:8px;padding:5px 10px;font-size:12px;color:#374151;font-weight:600;white-space:nowrap;">🍽️ Uscita 1</div>
              <button id="btn-nuova-uscita" style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;padding:6px 12px;border-radius:10px;cursor:pointer;font-size:12px;font-weight:600;">+ Nuova uscita</button>
              <button id="btn-invia-cucina" style="background:#16a34a;color:white;border:none;padding:8px 16px;border-radius:10px;cursor:pointer;font-weight:600;">📤 Invia</button>
              <button id="btn-via-uscita" style="display:none;background:#7c3aed;color:white;border:none;padding:8px 16px;border-radius:10px;cursor:pointer;font-weight:700;">🔔 Via</button>
              <button id="btn-azioni-tavolo" style="background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;padding:8px 14px;border-radius:10px;cursor:pointer;font-weight:600;">⋯ Tavolo</button>
              <button id="btn-preconto" style="background:#f59e0b;color:white;border:none;padding:8px 16px;border-radius:10px;cursor:pointer;font-weight:600;">🧾 Conto</button>
              <button id="btn-chiudi-comanda" style="background:#dc2626;color:white;border:none;padding:8px 16px;border-radius:10px;cursor:pointer;font-weight:600;">✅ Chiudi</button>
            </div>
          </div>

          <style>#btn-via-uscita,#btn-nuova-uscita,#badge-uscita{display:none!important;}</style>
          <div id="comanda-grid" style="flex:1;overflow:hidden;display:grid;grid-template-columns:1fr 400px;">
            <style>
              /* La riga della griglia cresceva quanto la lista dei piatti: con un ordine lungo il fondo
                 della colonna (pulsante Invia comanda e totale) finiva tagliato fuori dallo schermo del tablet.
                 Riga alta quanto lo spazio libero: la lista scorre dentro e il fondo resta visibile. */
              #comanda-grid { grid-template-rows:minmax(0,1fr); }
              #comanda-grid > div { min-height:0; }
              /* categorie sempre in footer, su ogni schermo: si cambia categoria senza cercarle */
              #cat-tabs { position:fixed; left:0; right:0; bottom:0; z-index:9001; border-top:1px solid #e5e7eb; padding:8px 12px calc(8px + env(safe-area-inset-bottom,0px))!important; box-shadow:0 -4px 16px rgba(2,60,89,.08); }
              #view-comanda { padding-bottom:calc(56px + env(safe-area-inset-bottom,0px)); box-sizing:border-box; }
              @media(pointer:coarse){
                /* tablet: la shell è alta 100vh sotto l'header dell'app e la riga finiva fuori schermo → fissa al bordo */
                #cat-tabs { position:fixed; left:0; right:0; bottom:0; z-index:9001; border-top:1px solid #e5e7eb; padding:8px 12px calc(8px + env(safe-area-inset-bottom,0px))!important; box-shadow:0 -4px 16px rgba(2,60,89,.08); }
                #view-comanda { padding-bottom:calc(70px + env(safe-area-inset-bottom,0px)); box-sizing:border-box; }
                #cat-tabs { scrollbar-width:none; -webkit-overflow-scrolling:touch; }
                #cat-tabs::-webkit-scrollbar { display:none; }
                #cat-tabs button { padding:12px 18px!important; font-size:15px!important; font-weight:700; }
              }
              @media(max-width:700px),(max-height:520px){
                #cat-tabs { position:fixed; left:0; right:0; bottom:0; z-index:9001; border-top:1px solid #e5e7eb; padding:8px 10px calc(8px + env(safe-area-inset-bottom,0px))!important; box-shadow:0 -4px 16px rgba(2,60,89,.08); -webkit-overflow-scrolling:touch; scrollbar-width:none; }
                #cat-tabs::-webkit-scrollbar { display:none; }
                #cat-tabs button { padding:10px 16px!important; font-size:14px!important; font-weight:700; }
                #view-comanda { padding-bottom:calc(58px + env(safe-area-inset-bottom,0px)); box-sizing:border-box; }
                #griglia-prodotti { grid-template-columns:repeat(auto-fill,minmax(110px,1fr))!important; gap:6px!important; padding:8px!important; }
                #griglia-prodotti > button { padding:8px 6px!important; gap:3px!important; min-height:64px; justify-content:center; }
                #griglia-prodotti .cmd-foto { width:40px!important; height:40px!important; }
                #comanda-grid > div:last-child > div:nth-of-type(1),
                #comanda-grid > div:last-child > div:nth-of-type(2) { padding:6px 10px!important; }
                #comanda-ritmo button { padding:4px 6px!important; font-size:11px!important; }
              }
              @media(max-height:520px) and (min-width:701px){
                #comanda-grid { grid-template-columns:1fr 300px!important; }
              }
              @media(max-width:700px){
                #comanda-grid { grid-template-columns:1fr!important; grid-template-rows:1fr auto; }
                #comanda-grid > div:first-child { border-right:none!important; border-bottom:1px solid #e5e7eb; min-height:0; }
                /* telefono verticale: lo spazio va ai piatti. Il conto si chiude in una barra e si apre col dito */
                #comanda-grid > div:last-child { max-height:70vh; }
                #comanda-grid > div:last-child:not(.aperto) > div { display:none!important; }
                #pannello-toggle { display:flex!important; }
                .comande-shell > div:first-child { padding:6px 10px!important; }
                .comande-shell > div:first-child button { padding:5px 10px!important; }
                #top-sede, #top-ora { display:none!important; }
                #badge-cameriere { white-space:nowrap; max-width:120px; overflow:hidden; text-overflow:ellipsis; }
                #view-comanda > div:first-child { padding:6px 8px!important; gap:6px; flex-wrap:nowrap; }
                #view-comanda > div:first-child > div:first-child { flex-shrink:0; gap:6px!important; }
                #comanda-cliente-info { display:none; }
                #view-comanda > div:first-child > div:last-child { overflow-x:auto; flex-wrap:nowrap; gap:6px!important; scrollbar-width:none; }
                #view-comanda > div:first-child > div:last-child::-webkit-scrollbar { display:none; }
                #view-comanda > div:first-child > div:last-child > * { flex-shrink:0; white-space:nowrap; padding:6px 10px!important; font-size:12px!important; }
                #settore-tabs { padding:4px 8px!important; }
                #settore-tabs button { padding:6px 12px!important; font-size:13px!important; }
                #settore-tabs + div { padding:4px 8px!important; }
                #search-prodotto { padding:6px 10px!important; font-size:15px!important; }
              }
            </style>

            <div style="overflow:hidden;display:flex;flex-direction:column;border-right:1px solid #e5e7eb;">
              <div style="overflow-x:auto;white-space:nowrap;padding:8px 12px;background:white;border-bottom:1px solid #e5e7eb;flex-shrink:0;" id="settore-tabs"></div>
              <div style="padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e5e7eb;flex-shrink:0;">
                <input id="search-prodotto" class="input" placeholder="🔍 Cerca nel menu..." style="width:100%;box-sizing:border-box;">
              </div>
              <div id="griglia-prodotti" style="flex:1;overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;align-content:start;"></div>
              <div style="overflow-x:auto;white-space:nowrap;padding:8px 12px;background:white;border-top:1px solid #e5e7eb;flex-shrink:0;" id="cat-tabs"></div>
            </div>

            <div style="overflow:hidden;display:flex;flex-direction:column;background:white;">
              <button id="pannello-toggle" style="display:none;align-items:center;justify-content:space-between;gap:8px;width:100%;border:none;border-top:2px solid #0E5A7A;background:#EFF6FA;padding:10px 14px;font-size:15px;font-weight:700;color:#0E5A7A;cursor:pointer;flex-shrink:0;"></button>
              <div style="padding:10px 12px;border-bottom:1px solid #e5e7eb;display:flex;gap:8px;align-items:center;flex-shrink:0;">
                <div style="font-size:13px;color:#64748b;">Coperti:</div>
                <input id="comanda-coperti" type="number" min="1" max="30" value="2" style="width:60px;padding:4px 8px;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;">
                <input id="comanda-note" class="input" placeholder="Note tavolo..." style="flex:1;font-size:13px;">
              </div>
              <div style="padding:8px 12px;border-bottom:1px solid #e5e7eb;flex-shrink:0;">
                <div style="display:flex;gap:6px;align-items:center;">
                  <div style="font-size:13px;color:#64748b;white-space:nowrap;">Ritmo:</div>
                  <div id="comanda-ritmo" style="display:flex;gap:6px;flex:1;"></div>
                  <button id="btn-ritmi-impostazioni" title="Minuti dei ritmi" style="display:none;background:none;border:1px solid #e5e7eb;border-radius:6px;padding:4px 8px;cursor:pointer;">⚙️</button>
                </div>
                <div id="ritmi-impostazioni" style="display:none;margin-top:8px;padding:8px;background:#f8fafc;border-radius:8px;font-size:13px;">
                  <div style="color:#64748b;margin-bottom:6px;">Minuti medi al tavolo tra un'uscita e l'altra (valgono per tutta la sede)</div>
                  <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    <label>⚡ Veloce <input id="ritmo-min-veloce" type="number" min="1" max="120" style="width:56px;padding:3px 6px;border:1px solid #e5e7eb;border-radius:6px;"></label>
                    <label>🕒 Normale <input id="ritmo-min-normale" type="number" min="1" max="120" style="width:56px;padding:3px 6px;border:1px solid #e5e7eb;border-radius:6px;"></label>
                    <label>🛋️ Relax <input id="ritmo-min-relax" type="number" min="1" max="120" style="width:56px;padding:3px 6px;border:1px solid #e5e7eb;border-radius:6px;"></label>
                    <button id="btn-ritmi-salva" class="btn btn-primary" style="padding:4px 12px;font-size:13px;">Salva</button>
                  </div>
                </div>
              </div>
              <div id="righe-comanda" style="flex:1;overflow-y:auto;padding:8px;"></div>
              <div style="border-top:1px solid #e5e7eb;padding:12px;flex-shrink:0;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                  <strong style="font-size:16px;">Totale</strong>
                  <strong style="font-size:20px;color:#0E5A7A;" id="comanda-totale">€ 0,00</strong>
                </div>
                <div id="crosssell-box" style="display:none;margin-bottom:10px;"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- 👨‍🍳 Vista cucina -->
        <div id="view-cucina" style="flex:1;overflow-y:auto;padding:16px;display:none;">
          <h3 style="margin:0 0 12px;">👨‍🍳 Display cucina</h3>
          <div id="cucina-righe" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;"></div>
        </div>

      </div>
    </div>

    <!-- ── MODAL: Apertura tavolo ── -->
    <div id="modal-apertura" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9100;align-items:flex-end;justify-content:center;padding-bottom:env(safe-area-inset-bottom);">
      <div style="background:white;border-radius:20px 20px 0 0;padding:24px 20px 32px;width:100%;max-width:480px;max-height:92vh;overflow-y:auto;box-shadow:0 -10px 40px rgba(0,0,0,0.2);">
        <div style="width:40px;height:4px;background:#e5e7eb;border-radius:2px;margin:0 auto 20px;"></div>
        <div style="font-size:22px;font-weight:700;color:#0f172a;margin-bottom:4px;">🪑 Apri tavolo</div>
        <div id="apertura-tavolo-nome" style="font-size:14px;color:#64748b;margin-bottom:24px;"></div>

        <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:6px;">Coperti *</label>
        <div style="display:flex;gap:8px;margin-bottom:20px;">
          ${[1,2,3,4,5,6,7,8,10,12].map(n => `
            <button data-coperti="${n}" style="
              flex:1;min-width:36px;height:44px;border-radius:10px;border:2px solid #e5e7eb;
              background:white;font-size:15px;font-weight:700;cursor:pointer;color:#374151;
              transition:all 0.15s;
            ">${n}</button>
          `).join('')}
        </div>

        <!-- Frase guida nominativo -->
        <div style="background:#f0f9ff;border-radius:12px;padding:12px 14px;margin-bottom:14px;border-left:3px solid #0E5A7A;">
          <div style="font-size:11px;font-weight:600;color:#0E5A7A;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">💬 Suggerisci al cliente</div>
          <div id="apertura-frase" style="font-size:13px;color:#0f172a;font-style:italic;">"Benvenuti! Come posso intestare il tavolo?"</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">Se preferisce non dirlo, va bene — procedi lo stesso.</div>
        </div>

        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <div style="flex:1;min-width:0;">
            <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:6px;">Nome <span style="font-weight:400;color:#94a3b8;">— opzionale</span></label>
            <input id="apertura-nominativo" class="input" placeholder="es. Mario" autocapitalize="words" style="width:100%;box-sizing:border-box;font-size:14px;padding:10px 12px;">
          </div>
          <div style="flex:1;min-width:0;">
            <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:6px;">Cognome <span style="font-weight:400;color:#94a3b8;">— opzionale</span></label>
            <input id="apertura-cognome" class="input" placeholder="es. Rossi" autocapitalize="words" style="width:100%;box-sizing:border-box;font-size:14px;padding:10px 12px;">
          </div>
        </div>

        <label style="font-size:13px;font-weight:600;color:#374151;display:block;margin-bottom:6px;">Telefono <span style="font-weight:400;color:#94a3b8;">— opzionale</span></label>
        <input id="apertura-telefono" class="input" placeholder="es. 333 123 4567" style="width:100%;box-sizing:border-box;margin-bottom:24px;font-size:14px;padding:10px 12px;" type="tel">

        <label id="apertura-coperto-box" style="display:none;align-items:center;gap:10px;margin:-10px 0 20px;font-size:15px;cursor:pointer;">
          <input type="checkbox" id="apertura-coperto-gratis" style="width:22px;height:22px;"> Coperto gratis <span id="apertura-coperto-prezzo" style="color:#64748b;font-size:13px;"></span>
        </label>
        <div style="display:flex;gap:10px;">
          <button id="btn-apertura-annulla" style="flex:1;padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:white;cursor:pointer;font-size:14px;">Annulla</button>
          <button id="btn-apertura-conferma" style="flex:2;padding:12px;border:none;border-radius:12px;background:#0E5A7A;color:white;cursor:pointer;font-size:14px;font-weight:600;">Apri tavolo →</button>
        </div>
      </div>
    </div>

    <!-- ── MODAL: Upsell/Cross-sell ── -->
    <div id="modal-upsell" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9100;align-items:flex-end;justify-content:center;">
      <div style="background:white;border-radius:24px 24px 0 0;padding:28px 24px;width:100%;max-width:600px;box-shadow:0 -10px 40px rgba(0,0,0,0.2);animation:slideUp 0.3s ease;">
        <style>@keyframes slideUp{from{transform:translateY(100%)}to{transform:translateY(0)}}</style>

        <!-- Handle -->
        <div style="width:40px;height:4px;background:#e5e7eb;border-radius:2px;margin:0 auto 20px;"></div>

        <div style="display:flex;align-items:center;gap:12px;margin-bottom:6px;">
          <div style="font-size:28px;" id="upsell-emoji">🍷</div>
          <div>
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#94a3b8;font-weight:600;">Hai appena aggiunto</div>
            <div style="font-size:17px;font-weight:700;color:#0f172a;" id="upsell-prodotto-nome"></div>
          </div>
        </div>

        <!-- Frase da dire -->
        <div style="background:#fef3c7;border-radius:12px;padding:14px 16px;margin:16px 0;border-left:4px solid #f59e0b;">
          <div style="font-size:11px;font-weight:600;color:#92400e;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">💬 Suggerisci al cliente</div>
          <div style="font-size:15px;color:#78350f;font-style:italic;" id="upsell-frase"></div>
        </div>

        <!-- Prodotti upsell -->
        <div style="margin-bottom:16px;">
          <div style="font-size:12px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;" id="upsell-label-1">⬆️ Abbinamento principale</div>
          <div id="upsell-prodotti-1" style="display:flex;gap:8px;flex-wrap:wrap;"></div>
        </div>

        <div style="margin-bottom:20px;">
          <div style="font-size:12px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;" id="upsell-label-2">➕ Potrebbe interessare</div>
          <div id="upsell-prodotti-2" style="display:flex;gap:8px;flex-wrap:wrap;"></div>
        </div>

        <!-- CTA -->
        <div style="display:flex;gap:10px;">
          <button id="btn-upsell-non-int" style="flex:1;padding:13px;border:1px solid #e5e7eb;border-radius:12px;background:white;cursor:pointer;font-size:13px;color:#64748b;">Non interessato</button>
          <button id="btn-upsell-chiudi" style="flex:1;padding:13px;border:none;border-radius:12px;background:#f1f5f9;cursor:pointer;font-size:13px;font-weight:600;color:#374151;">Continua ordine →</button>
        </div>
      </div>
    </div>

    <!-- ── MODAL: Tessera fidelity (nel conto o dopo la chiusura) ── -->
    <div id="modal-fidelity" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9300;align-items:center;justify-content:center;">
      <div style="background:#fff;border-radius:20px;padding:24px;width:min(440px,95vw);max-height:90vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.2);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <div style="font-size:17px;font-weight:800;">🎁 Tessera Fidelity</div>
          <button id="fi-popup-chiudi" style="background:#f1f5f9;border:none;border-radius:10px;width:36px;height:36px;cursor:pointer;font-size:18px;">✕</button>
        </div>
        <div style="background:#f0f9ff;border-radius:12px;padding:10px 12px;margin-bottom:12px;border-left:3px solid #0E5A7A;">
          <div style="font-size:11px;font-weight:600;color:#0E5A7A;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;">💬 Suggerisci al cliente</div>
          <div id="fi-frase" style="font-size:13px;color:#0f172a;font-style:italic;"></div>
        </div>
        <div style="background:linear-gradient(135deg,#059669,#10b981);border-radius:14px;padding:16px;margin-bottom:16px;color:#fff;text-align:center;">
          <div style="font-size:22px;font-weight:800;" id="fi-popup-sconto"></div>
          <div style="font-size:13px;opacity:.9;margin-top:4px;" id="fi-popup-sotto"></div>
        </div>
        <div style="margin-bottom:12px;">
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:6px;">Telefono cliente</div>
          <div style="display:flex;gap:8px;">
            <input id="fi-popup-tel" style="flex:1;padding:10px 14px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:15px;outline:none;" placeholder="Es. 3391234567" type="tel">
            <button id="fi-popup-cerca" style="background:#0E5A7A;color:#fff;border:none;border-radius:10px;padding:10px 14px;font-weight:700;cursor:pointer;">🔍</button>
          </div>
          <div id="fi-popup-trovato" style="display:none;margin-top:8px;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:10px;font-size:13px;"></div>
        </div>
        <div id="fi-popup-form-nuovo" style="display:none;margin-bottom:12px;">
          <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:6px;">Nuovo cliente</div>
          <input id="fi-popup-nome" style="width:100%;box-sizing:border-box;padding:10px 14px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:14px;outline:none;margin-bottom:8px;" placeholder="Nome *" autocapitalize="words">
          <input id="fi-popup-cognome" style="width:100%;box-sizing:border-box;padding:10px 14px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:14px;outline:none;margin-bottom:8px;" placeholder="Cognome" autocapitalize="words">
          <input id="fi-popup-email" type="email" inputmode="email" style="width:100%;box-sizing:border-box;padding:10px 14px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:14px;outline:none;margin-bottom:8px;" placeholder="Email">
          <div id="fi-nascita-box"><div style="font-size:12px;color:#64748b;margin-bottom:4px;">Data di nascita (per gli auguri)</div>
            <input id="fi-popup-nascita" type="date" style="width:100%;box-sizing:border-box;padding:10px 14px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:14px;outline:none;"></div>
        </div>
        <div id="fi-popup-calcolo" style="font-size:13px;color:#374151;background:#f8fafc;border-radius:10px;padding:10px;margin-bottom:12px;display:none;"></div>
        <div style="display:flex;gap:8px;">
          <button id="fi-popup-emetti" style="flex:1;background:#0E5A7A;color:#fff;border:none;border-radius:12px;padding:12px;font-size:14px;font-weight:800;cursor:pointer;">✅ Emetti tessera</button>
          <button id="fi-popup-salta" style="background:#f1f5f9;color:#374151;border:none;border-radius:12px;padding:12px;font-size:14px;font-weight:700;cursor:pointer;">Salta</button>
        </div>
        <div id="fi-popup-msg" style="margin-top:10px;font-size:13px;text-align:center;"></div>
      </div>
    </div>

    <!-- ── MODAL: Chiusura conto ── -->
    <div id="modal-conto" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9200;align-items:center;justify-content:center;">
      <div style="background:white;border-radius:24px;width:min(480px,94vw);max-height:90vh;max-height:90dvh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.3);overflow:hidden;">

        <!-- Header -->
        <div style="padding:24px 24px 16px;border-bottom:1px solid #f1f5f9;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="font-size:20px;font-weight:700;color:#0f172a;">🧾 Conto</div>
              <div id="conto-tavolo-info" style="font-size:13px;color:#64748b;margin-top:2px;"></div>
            </div>
            <button id="btn-conto-chiudi-x" style="background:#f1f5f9;border:none;width:36px;height:36px;border-radius:10px;cursor:pointer;font-size:18px;">✕</button>
          </div>
        </div>

        <!-- Tipo documento -->
        <div style="padding:0 24px 14px;border-bottom:1px solid #f1f5f9;">
          <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Tipo documento</div>
          <div style="display:flex;gap:8px;">
            <button data-doc="preconto"  style="flex:1;padding:9px 4px;border:2px solid #0E5A7A;border-radius:10px;background:#f0f9ff;cursor:pointer;font-size:12px;font-weight:600;color:#0E5A7A;">📋 Preconto</button>
            <button data-doc="scontrino" style="flex:1;padding:9px 4px;border:2px solid #e5e7eb;border-radius:10px;background:white;cursor:pointer;font-size:12px;font-weight:600;color:#374151;">🧾 Scontrino</button>
            <!-- la fattura si fa dalla Cassa: va allo SDI e la copia di cortesia esce dai preconti (qui andava alla stampante fiscale) -->
            <a href="#/cassa-libera" style="flex:1;padding:9px 4px;border:2px dashed #cbd5e1;border-radius:10px;background:white;font-size:12px;font-weight:600;color:#0E5A7A;text-align:center;text-decoration:none;">📄 Fattura: dalla Cassa</a>
          </div>
          <!-- Dati fattura -->
          <div id="fattura-box" style="display:none;margin-top:10px;">
            <input id="fattura-cf"  class="input" placeholder="CF / P.IVA *" style="width:100%;box-sizing:border-box;margin-bottom:6px;padding:8px 12px;font-size:13px;">
            <input id="fattura-rag" class="input" placeholder="Ragione sociale / Nome" style="width:100%;box-sizing:border-box;padding:8px 12px;font-size:13px;">
          </div>
          <!-- Scontrino per mail: il cliente da' la mail = consenso. La copia parte dopo la registrazione sul registratore -->
          <div id="email-scontrino-box" style="display:none;margin-top:10px;">
            <input id="email-scontrino" class="input" type="email" inputmode="email" autocomplete="off" placeholder="📧 Mail del cliente per lo scontrino (facoltativo)" style="width:100%;box-sizing:border-box;padding:8px 12px;font-size:13px;">
          </div>
        </div>

        <!-- Righe editabili -->
        <div id="conto-righe" style="flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:16px 24px;"></div>

        <!-- Totale -->
        <div style="padding:16px 24px;border-top:1px solid #f1f5f9;background:#f8fafc;">
          <!-- Sezione PROMO -->
          <div id="conto-promo-box" style="margin-bottom:12px;">
            <div id="promo-applicata" style="display:none;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:10px 12px;margin-bottom:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <div style="font-size:13px;font-weight:700;color:#065f46;" id="promo-nome"></div>
                  <div style="font-size:12px;color:#047857;" id="promo-sconto-txt"></div>
                </div>
                <button id="btn-promo-rimuovi" style="background:white;border:1px solid #a7f3d0;border-radius:8px;padding:4px 10px;font-size:12px;color:#065f46;cursor:pointer;">Rimuovi</button>
              </div>
            </div>
            <button id="btn-scansiona-promo" style="width:100%;padding:11px;border:2px dashed #cbd5e1;border-radius:12px;background:white;color:#475569;font-size:13px;font-weight:600;cursor:pointer;">📷 Scansiona promo del cliente</button>
            <div id="promo-stato" style="font-size:12px;color:#64748b;margin-top:6px;min-height:16px;text-align:center;"></div>
            <button id="btn-fidelity-conto" style="display:none;width:100%;padding:11px;border:2px dashed #a7f3d0;border-radius:12px;background:#f0fdf4;color:#065f46;font-size:13px;font-weight:600;cursor:pointer;margin-top:4px;">🎁 Tessera fidelity</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <div style="font-size:15px;color:#64748b;">Totale</div>
            <div style="font-size:28px;font-weight:800;color:#0E5A7A;" id="conto-totale-display">€ 0,00</div>
          </div>
          <button id="btn-apri-pagamento" style="width:100%;padding:15px;border:none;border-radius:14px;background:#0E5A7A;color:white;font-size:16px;font-weight:700;cursor:pointer;">💳 Paga →</button>
        </div>
      </div>
    </div>

    <!-- ── MODAL: Pagamento ── -->
    <div id="modal-pagamento" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9250;align-items:center;justify-content:center;">
      <div style="background:white;border-radius:24px;width:min(560px,96vw);max-height:92vh;max-height:92dvh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.35);overflow:hidden;">

        <div style="padding:20px 24px 14px;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;">
          <div style="font-size:18px;font-weight:700;color:#0f172a;">💳 Pagamento</div>
          <button id="btn-pag-x" style="background:#f1f5f9;border:none;width:36px;height:36px;border-radius:10px;cursor:pointer;font-size:18px;">✕</button>
        </div>

        <!-- Come dividere -->
        <div style="padding:14px 24px;border-bottom:1px solid #f1f5f9;">
          <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">Come dividere</div>
          <div style="display:flex;gap:8px;">
            <button data-divmod="unico"  style="flex:1;padding:9px;border:2px solid #0E5A7A;border-radius:10px;background:#f0f9ff;cursor:pointer;font-size:12px;font-weight:600;color:#0E5A7A;">👤 Conto unico</button>
            <button data-divmod="piatti" style="flex:1;padding:9px;border:2px solid #e5e7eb;border-radius:10px;background:white;cursor:pointer;font-size:12px;font-weight:600;color:#374151;">🍽️ Per piatto</button>
            <button data-divmod="romana" style="flex:1;padding:9px;border:2px solid #e5e7eb;border-radius:10px;background:white;cursor:pointer;font-size:12px;font-weight:600;color:#374151;">⚖️ Alla romana</button>
          </div>
        </div>

        <!-- Numero persone (hidden se unico) -->
        <div id="pag-persone-row" style="display:none;padding:12px 24px;border-bottom:1px solid #f1f5f9;align-items:center;gap:10px;">
          <div style="font-size:13px;color:#64748b;white-space:nowrap;">Persone:</div>
          <div style="display:flex;gap:6px;">
            ${[2,3,4,5,6,7,8].map(n => `<button data-np="${n}" style="width:36px;height:36px;border-radius:9px;border:2px solid #e5e7eb;background:white;font-size:14px;font-weight:700;cursor:pointer;color:#374151;">${n}</button>`).join('')}
          </div>
        </div>

        <!-- Contenuto (divisione + metodi) -->
        <div id="pag-contenuto" style="flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:16px 24px;"></div>

        <!-- Footer -->
        <div style="padding:16px 24px;border-top:1px solid #f1f5f9;background:#f8fafc;display:flex;gap:10px;">
          <button id="btn-pag-indietro" style="flex:1;padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:white;cursor:pointer;font-size:14px;">← Conto</button>
          <button id="btn-pag-conferma" style="flex:2;padding:12px;border:none;border-radius:12px;background:#16a34a;color:white;cursor:pointer;font-size:15px;font-weight:700;">✅ Chiudi tavolo</button>
        </div>
      </div>
    </div>
  `;

  // ── Orologio ──
  function aggiornaOra() {
    const el = container.querySelector('#top-ora');
    if (el) el.textContent = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  aggiornaOra();
  setInterval(aggiornaOra, 30000);

  // ══════════════════════════════════════════
  // PIN LOGIC — carica camerieri da DB
  // ══════════════════════════════════════════
  let pinInput = '';
  let camerieriDB = []; // caricati da dipendenti

  async function loadCamerieri() {
    try {
      // I PIN operativi sono nella tabella dipendenti.
      // La tabella profili non contiene azienda_id/ruolo, quindi non va usata qui.
      const { data, error } = await supa()
        .from('dipendenti')
        .select('id, user_id, nome, cognome, ruolo, azienda_id, sede_id, attivo')   // i PIN non si scaricano piu'
        .eq('azienda_id', aziendaId)
        .eq('attivo', true);

      if (error) {
        console.warn('Caricamento camerieri fallito:', error);
        camerieriDB = [];
        return;
      }

      camerieriDB = (data || []).map(d => ({
        nome: [d.nome, d.cognome].filter(Boolean).join(' ') || d.nome || 'Cameriere',
        ruolo: d.ruolo === 'admin' || d.ruolo === 'manager'
          ? 'manager'
          : d.ruolo === 'limited'
            ? 'limited'
            : 'full',
        colore: '#0E5A7A',
        dipendenteId: d.id,
        userId: d.user_id || null,
      }));
    } catch (e) {
      console.warn('Caricamento camerieri fallito, uso solo admin:', e);
      camerieriDB = [];
    }
  }

  function renderPinDisplay() {
    const el = container.querySelector('#pin-display');
    if (!el) return;
    const filled = pinInput.length;
    el.textContent = '●'.repeat(filled) + '_'.repeat(Math.max(0, 4 - filled));
  }

  // Il PIN lo controlla il database: torna solo chi e' (o niente). Dopo 8 errori si ferma.
  async function verificaPin(pin) {
    const { data, error } = await supa().rpc('verifica_pin_dipendente', { p_azienda: aziendaId, p_pin: pin });
    if (error) return { errore: error.message };
    if (!data) return null;
    return {
      nome: data.nome || 'Cameriere',
      ruolo: data.ruolo === 'admin' || data.ruolo === 'manager' ? 'manager' : data.ruolo === 'limited' ? 'limited' : 'full',
      colore: '#0E5A7A',
      dipendenteId: data.dipendente_id,
    };
  }

  // Tablet bloccato = usato da piu' persone: sempre PIN, e dopo ogni invio o 90" fermo si torna al PIN.
  const tabletCondiviso = !!localStorage.getItem('rf_tablet_token_' + aziendaId);
  let _timerPin = null;
  function tornaAlPin() {
    cameriereAttivo = null;
    pinInput = '';
    renderPinDisplay();
    const badge = container.querySelector('#badge-cameriere');
    if (badge) badge.style.display = 'none';
    switchView('pin');
  }
  // Tablet fermo 3 minuti -> torna al PIN. Ogni tocco riparte da capo.
  function rinviaTimerPin(ms) {
    if (!tabletCondiviso) return;
    clearTimeout(_timerPin);
    _timerPin = setTimeout(function () { if (cameriereAttivo) tornaAlPin(); }, typeof ms === 'number' ? ms : 180000);
  }
  if (tabletCondiviso) {
    ['pointerdown', 'keydown'].forEach(function (ev) { container.addEventListener(ev, function () { rinviaTimerPin(); }, { passive: true }); });
  }

  function accediConPin(cameriere) {
    cameriereAttivo = cameriere;
    const badge = container.querySelector('#badge-cameriere');
    if (badge) {
      badge.style.display = 'block';
      badge.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${cameriere.colore};display:inline-block;margin-right:6px;"></span>${cameriere.nome} ${cameriere.ruolo === 'limited' ? '(limitato)' : ''}`;
    }
    switchView('tavoli');
    rinviaTimerPin();
  }

  // Mail personale = account legato a un dipendente, oppure admin/manager con mail non generica.
  // Le mail di reparto (info@, sala@, cassa@...) restano sul PIN: quel telefono lo usano in tanti.
  const MAIL_CONDIVISE = ['info','sala','cassa','bar','banco','cucina','tablet','comande','ordini','ristorante','trattoria','staff','admin','servizio'];
  function utenteDaMailPersonale() {
    const u = window.state?.user;
    if (!u?.id || tabletCondiviso) return null;   // sul tablet condiviso vale solo il PIN
    const dip = camerieriDB.find(c => c.userId === u.id);
    if (dip) return dip;
    const locale = String(u.email || '').split('@')[0].toLowerCase();
    if (!locale || MAIL_CONDIVISE.includes(locale)) return null;
    const r = String(window.state?.ruolo || '').toLowerCase();
    if (!['admin','superadmin','manager'].includes(r)) return null;
    const nome = u.user_metadata?.nome || u.user_metadata?.full_name || locale;
    return { nome, ruolo: 'manager', colore: ADMIN_PIN.colore };
  }

  // Binding tastierino PIN
  container.querySelectorAll('[data-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key;
      if (key === '⌫') {
        pinInput = pinInput.slice(0, -1);
        renderPinDisplay();
        container.querySelector('#pin-error').textContent = '';
        return;
      }
      if (pinInput.length >= 4) return;
      pinInput += key;
      renderPinDisplay();

      if (pinInput.length === 4) {
        verificaPin(pinInput).then(function (cam) {
        if (cam && cam.errore) {
          container.querySelector('#pin-error').textContent = '❌ ' + cam.errore;
          setTimeout(() => { pinInput = ''; renderPinDisplay(); container.querySelector('#pin-error').textContent = ''; }, 2500);
          return;
        }
        if (cam) {
          container.querySelector('#pin-error').textContent = '';
          setTimeout(() => accediConPin(cam), 150);
        } else {
          container.querySelector('#pin-error').textContent = '❌ PIN non riconosciuto';
          setTimeout(() => {
            pinInput = '';
            renderPinDisplay();
            container.querySelector('#pin-error').textContent = '';
          }, 1200);
        }
        });
      }
    });
  });

  // Badge: click per cambiare cameriere
  container.querySelector('#badge-cameriere').addEventListener('click', () => {
    cameriereAttivo = null;
    pinInput = '';
    renderPinDisplay();
    switchView('pin');
  });

  // ══════════════════════════════════════════
  // CARICA DATI
  // ══════════════════════════════════════════
  async function loadAll() {
    await Promise.all([
      loadSale(), loadTavoli(), loadComande(),
      loadProdotti(), loadCategorie(), loadPrenotazioniOggi(),
      loadCamerieri(), loadMenuFiltro(), loadSettori(), loadMenuGiornoOggi(),
    ]);
    applicaFiltroMenu();
    renderSaleTabs();
    renderMapTavoli();
  }

  async function loadSale() {
    try {
      let q = supa().from('sale').select('*').eq('azienda_id', aziendaId);
      if (sedeId) q = q.eq('sede_id', sedeId);
      const { data } = await q.order('nome');
      sale = data || [];
    } catch(e) { console.warn('loadSale:', e); }
  }

  async function loadTavoli() {
    try {
      let q = supa().from('tavoli').select('*').eq('azienda_id', aziendaId).eq('attivo', true);
      if (sedeId) q = q.eq('sede_id', sedeId);
      if (salaSelezionata) q = q.eq('sala_id', salaSelezionata);
      const { data } = await q.order('nome');
      tavoli = data || [];
    } catch(e) { console.warn('loadTavoli:', e); }
  }

  async function loadComande() {
    try {
      const { data, error } = await supa()
        .from('comande').select('*')
        .eq('azienda_id', aziendaId)
        .neq('stato', 'chiusa')
        .order('created_at', { ascending: false });
      if (error) { console.warn('loadComande error:', error.message); comande = []; return; }
      comande = data || [];
    } catch(e) { console.warn('loadComande:', e); comande = []; }
  }

  async function loadProdotti() {
    let q = supa().from('prodotti_vendita').select('*').eq('azienda_id', aziendaId);
    if (sedeId) q = q.eq('sede_id', sedeId);
    const { data } = await q.order('nome');
    // Fallback: se la sede non ha prodotti propri, carica quelli azienda-wide
    if (sedeId && (!data || !data.length)) {
      const { data: fallback } = await supa()
        .from('prodotti_vendita')
        .select('*')
        .eq('azienda_id', aziendaId)
        .order('nome');
      prodottiVendita = fallback || [];
    } else {
      prodottiVendita = data || [];
    }
    await loadAbbinamentiVino();
  }

  // Abbinamenti vino gia' decisi sulla ricetta: servono al cameriere al tavolo.
  async function loadAbbinamentiVino() {
    abbinamentiVino = {};
    try {
      const ricetteIds = [...new Set(prodottiVendita.map(p => p.ricetta_id).filter(Boolean))];
      if (!ricetteIds.length) return;
      const { data } = await supa()
        .from('ricette')
        .select('id, abbinamento_vini')
        .in('id', ricetteIds)
        .not('abbinamento_vini', 'is', null);
      (data || []).forEach(r => {
        if (r.abbinamento_vini?.proposte?.length) abbinamentiVino[String(r.id)] = r.abbinamento_vini;
      });
    } catch (e) { console.warn('abbinamenti vino non caricati:', e); }
  }

  async function loadCategorie() {
    let q = supa().from('categorie_vendita').select('*').eq('azienda_id', aziendaId);
    if (sedeId) q = q.eq('sede_id', sedeId);
    const { data } = await q.order('ordine', { ascending: true, nullsFirst: false }).order('nome');
    // Fallback: se la sede non ha categorie proprie, carica quelle azienda-wide
    if (sedeId && (!data || !data.length)) {
      const { data: fallback } = await supa()
        .from('categorie_vendita')
        .select('*')
        .eq('azienda_id', aziendaId)
        .order('nome');
      categorieVendita = fallback || [];
    } else {
      categorieVendita = data || [];
    }
  }

  async function loadSettori() {
    try {
      let q = supa().from('settori').select('*').eq('azienda_id', aziendaId);
      if (sedeId) q = q.eq('sede_id', sedeId);
      let { data } = await q.order('ordine');
      if (sedeId && (!data || !data.length)) {
        const r = await supa().from('settori').select('*').eq('azienda_id', aziendaId).order('ordine');
        data = r.data;
      }
      settori = data || [];
      settoreDefaultId = settori.length ? settori[0].id : null;
    } catch (e) { console.warn('loadSettori:', e); settori = []; }
  }

  async function loadMenuGiornoOggi() {
    menuGiornoOggi = null;
    if (!sedeId) return; // il menu del giorno è per sede
    try {
      const oggi = new Date().toISOString().slice(0, 10);
      const { data } = await supa().from('menu_giorno')
        .select('id, titolo, prezzo_fisso, pubblicato, voci, inclusi')
        .eq('azienda_id', aziendaId).eq('sede_id', sedeId).eq('data', oggi).maybeSingle();
      if (data && Array.isArray(data.voci) && data.voci.length) menuGiornoOggi = data;
    } catch (e) { console.warn('loadMenuGiornoOggi:', e); }
  }

  let menuPrincipaleId = null;
  async function loadMenuFiltro() {
    menuProdSet = null; menuCatOrdine = null; menuPrincipaleId = null;
    try {
      // In comande compare solo cio' che e' nei menu ATTIVI della sede (alla carta e del giorno).
      let mq = supa().from('menu').select('id').eq('azienda_id', aziendaId).eq('attivo', true);
      if (sedeId) mq = mq.eq('sede_id', sedeId);
      const { data: menus } = await mq;
      const ids = (menus || []).map(m => m.id);
      if (!ids.length) return;
      const [{ data: cats }, { data: voci }] = await Promise.all([
        supa().from('menu_categorie').select('menu_id, categoria_vendita_id, ordine').in('menu_id', ids),
        supa().from('menu_voci').select('menu_id, prodotto_vendita_id').in('menu_id', ids).eq('attivo', true),
      ]);
      // menu principale = quello con piu' voci: comanda l'ordine delle categorie
      const conta = {};
      (voci || []).forEach(v => { conta[v.menu_id] = (conta[v.menu_id] || 0) + 1; });
      menuPrincipaleId = ids.slice().sort((a, b) => (conta[b] || 0) - (conta[a] || 0))[0];
      const ord = new Map();
      (cats || []).filter(c => c.menu_id === menuPrincipaleId).forEach(c => { if (c.categoria_vendita_id != null) ord.set(String(c.categoria_vendita_id), c.ordine == null ? 999 : c.ordine); });
      (cats || []).filter(c => c.menu_id !== menuPrincipaleId).forEach(c => { if (c.categoria_vendita_id != null && !ord.has(String(c.categoria_vendita_id))) ord.set(String(c.categoria_vendita_id), 900 + (c.ordine || 0)); });
      const prods = new Set();
      (voci || []).forEach(v => { if (v.prodotto_vendita_id) prods.add(String(v.prodotto_vendita_id)); });
      // le categorie dei prodotti nel menu restano anche se non sono elencate tra le categorie del menu
      if (ord.size) menuCatOrdine = ord;
      if (prods.size) menuProdSet = prods;
    } catch (e) { console.warn('loadMenuFiltro:', e); }
  }

  // Regola fissa: in comande compare solo ciò che è nel menu, categorie in ordine menu.
  // Fallback: se non c'è un menu attivo con voci, resta tutto come prima.
  function applicaFiltroMenu() {
    // copia completa: i piatti del menu del giorno si cercano anche fuori dal menu alla carta
    tuttiProdottiVendita = prodottiVendita.slice();
    tutteCategorieVendita = categorieVendita.slice();
    if (menuProdSet && menuProdSet.size) {
      prodottiVendita = prodottiVendita.filter(p => menuProdSet.has(String(p.id)));
    }
    if (menuCatOrdine && menuCatOrdine.size) {
      const catConProdotti = new Set(prodottiVendita.map(p => String(p.categoria_vendita_id)));
      categorieVendita = categorieVendita
        .filter(c => menuCatOrdine.has(String(c.id)) || catConProdotti.has(String(c.id)))
        .sort((a, b) => (menuCatOrdine.get(String(a.id)) ?? 999) - (menuCatOrdine.get(String(b.id)) ?? 999));
    }
  }

  async function loadPrenotazioniOggi() {    const oggi = new Date().toISOString().slice(0, 10);
    const { data } = await supa()
      .from('prenotazioni_tavoli').select('*')
      .eq('azienda_id', aziendaId).eq('data', oggi)
      .in('stato', ['confermata', 'arrivata']);
    prenotazioniOggi = data || [];
  }

  async function loadRigheComanda(comandaId) {
    const { data } = await supa()
      .from('comanda_righe').select('*')
      .eq('comanda_id', comandaId).order('created_at');
    righeComanda = data || [];
  }

  // ══════════════════════════════════════════
  // RENDER SALE + TAVOLI
  // ══════════════════════════════════════════
  function renderSaleTabs() {
    const box = container.querySelector('#sale-tabs');
    const all = [{ id: null, nome: 'Tutte' }, ...sale];
    box.innerHTML = all.map(s => `
      <button data-sala="${s.id || ''}" style="
        padding:6px 14px;border:none;border-radius:8px;cursor:pointer;font-size:13px;
        background:${salaSelezionata === s.id ? '#0E5A7A' : '#e2e8f0'};
        color:${salaSelezionata === s.id ? 'white' : '#374151'};
      ">${esc(s.nome)}</button>
    `).join('');
    box.querySelectorAll('[data-sala]').forEach(btn => {
      btn.onclick = async () => {
        salaSelezionata = btn.dataset.sala || null;
        await loadTavoli(); renderSaleTabs(); renderMapTavoli();
      };
    });
  }

  function renderMapTavoli() {
    const box = container.querySelector('#mappa-tavoli');
    if (!tavoli.length) {
      box.innerHTML = `<div style="color:#64748b;padding:20px;">Nessun tavolo. Clicca "+ Tavolo" per aggiungerne uno.</div>`;
      renderAnticipati(); // gli ordini anticipati si vedono anche nelle sedi senza tavoli (es. Centro cottura)
      return;
    }
    // Tablet e PC: piantina come in Cassa, ogni tavolo dove sta in sala (posizioni di Mappa Sala).
    // Telefono, o tavoli mai posizionati: griglia in ordine di numero (1, 2, 3 ... non 1, 10, 11).
    const piantina = !(window.matchMedia ? window.matchMedia('(max-width: 760px)').matches : window.innerWidth <= 760)
      && tavoli.some(t => t.pos_x != null && t.pos_y != null);
    box.style.cssText = piantina
      ? 'position:relative;display:block;background:#fff;border-radius:14px;aspect-ratio:4/3;min-height:340px;box-shadow:0 1px 2px rgba(0,0,0,.06);overflow:hidden;'
      : 'display:flex;flex-wrap:wrap;gap:12px;';
    const ordinati = tavoli.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'it', { numeric: true }));
    box.innerHTML = ordinati.map(t => {
      const comanda = comande.find(c => String(c.tavolo_id) === String(t.id));
      const prenotazione = prenotazioniOggi.find(p => String(p.tavolo_id) === String(t.id));
      const isOccupato = !!comanda;
      const haPrenotazione = !!prenotazione && !isOccupato;
      const hasDessert = isOccupato && righeComanda.some(r =>
        String(r.comanda_id) === String(comanda?.id) && r.stato !== 'annullato' && r.stato !== 'servito' &&
        (r.nome_snapshot || '').match(/dessert|dolce|caffè|caffe|amaro|gelato|tiramisù/i)
      );
      const borderColor = isOccupato ? (hasDessert ? '#f59e0b' : '#dc2626') : haPrenotazione ? '#3b82f6' : '#22c55e';
      const bgColor = isOccupato ? (hasDessert ? '#fef3c7' : '#fee2e2') : haPrenotazione ? '#eff6ff' : '#f0fdf4';
      if (piantina) {
        const tondo = /tond|rotond/i.test(String(t.forma || ''));
        return `
        <button data-tavolo="${t.id}" style="position:absolute;left:${Number(t.pos_x) || 0}%;top:${Number(t.pos_y) || 0}%;
          width:clamp(64px,10%,104px);aspect-ratio:1;border-radius:${tondo ? '50%' : '14px'};border:3px solid ${borderColor};
          background:${bgColor};cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;
          gap:1px;padding:4px;line-height:1.15;overflow:hidden;">
          <strong style="font-size:15px;">${esc(t.nome)}</strong>
          ${isOccupato ? `<div style="font-size:11px;color:#dc2626;font-weight:700;">€${Number(comanda.totale||0).toFixed(2)}</div>` : `<div style="font-size:10px;color:#64748b;">${t.coperti_max || ''} cop.</div>`}
          ${haPrenotazione ? `<div style="font-size:10px;color:#92400e;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(prenotazione.cliente_nome||'')}</div>` : ''}
        </button>`;
      }
      return `
        <button data-tavolo="${t.id}" style="
          width:120px;height:120px;border-radius:16px;border:3px solid ${borderColor};
          background:${bgColor};cursor:pointer;display:flex;flex-direction:column;
          align-items:center;justify-content:center;gap:4px;transition:transform 0.1s;padding:8px;
        ">
          <div style="font-size:28px;">${isOccupato ? '🔴' : haPrenotazione ? '🟡' : '🟢'}</div>
          <strong style="font-size:14px;">${esc(t.nome)}</strong>
          <div style="font-size:11px;color:#64748b;">${t.coperti_max || ''} coperti</div>
          ${isOccupato ? `<div style="font-size:11px;color:#dc2626;font-weight:700;">€${Number(comanda.totale||0).toFixed(2)}</div>` : ''}
          ${isOccupato && (comanda.cliente_nome || comanda.cliente_cognome) ? `<div style="font-size:10px;color:#374151;">${esc([comanda.cliente_nome, comanda.cliente_cognome].filter(Boolean).join(' '))}</div>` : ''}
          ${haPrenotazione ? `<div style="font-size:11px;color:#92400e;">${esc(prenotazione.cliente_nome||'')}</div>` : ''}
        </button>
      `;
    }).join('');
    box.querySelectorAll('[data-tavolo]').forEach(btn => {
      btn.onclick = () => tapTavolo(btn.dataset.tavolo);
    });
    renderAnticipati();
  }

  // ══════════════════════════════════════════
  // ORDINI ANTICIPATI (preordine, mezza pensione, asporto, domicilio)
  // Arrivano come comande aperte senza tavolo, gia' confermate dal cliente
  // (WhatsApp o carta), con le note per piatto. Si accomodano a un tavolo
  // quando il cliente arriva, poi si mandano in cucina come sempre.
  // ══════════════════════════════════════════
  const ICONE_ANTICIPATI = { ordine_mezza_pensione: '🛏', ordine_preordine: '⏱', ordine_asporto: '🛍', ordine_domicilio: '🛵' };
  async function renderAnticipati() {
    const box = container.querySelector('#ordini-anticipati');
    if (!box) return;
    const tutti = comande.filter(c => !c.tavolo_id && String(c.origine || '').startsWith('ordine_') &&
      (!sedeId || String(c.sede_id) === String(sedeId)));
    // 03/12: asporto e domicilio hanno la loro pagina con il planning (🛍 Asporto e Delivery)
    const fuori = tutti.filter(c => c.origine === 'ordine_asporto' || c.origine === 'ordine_domicilio');
    const lista = tutti.filter(c => !fuori.includes(c));
    const rimando = fuori.length ? `<a href="#/ordini-asporto" style="display:block;background:#eff6ff;border:1.5px solid #93c5fd;border-radius:12px;padding:10px 12px;margin-bottom:12px;font-weight:800;font-size:14px;color:#1e40af;text-decoration:none;">🛍 ${fuori.length} ${fuori.length === 1 ? 'ordine' : 'ordini'} asporto e delivery aperti → apri il planning</a>` : '';
    if (!lista.length) { box.innerHTML = rimando; return; }
    const { data: righe } = await supa().from('comanda_righe')
      .select('comanda_id, nome_snapshot, quantita, note').in('comanda_id', lista.map(c => c.id));
    box.innerHTML = rimando + `
      <div style="background:#fff7ed;border:1.5px solid #fdba74;border-radius:14px;padding:12px;margin-bottom:14px;">
        <div style="font-weight:800;font-size:14px;color:#9a3412;margin-bottom:8px;">📥 Ordini anticipati (${lista.length}) · già confermati dal cliente</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
        ${lista.map(c => {
          const r = (righe || []).filter(x => String(x.comanda_id) === String(c.id));
          return `<div style="background:white;border-radius:10px;padding:10px;display:flex;gap:10px;align-items:flex-start;">
            <div style="font-size:24px;">${ICONE_ANTICIPATI[c.origine] || '📥'}</div>
            <div style="flex:1;min-width:0;">
              <div style="font-weight:800;font-size:14px;">${esc([c.cliente_nome, c.cliente_cognome].filter(Boolean).join(' ') || 'Cliente')}${c.coperti ? ` · ${c.coperti} pers.` : ''}</div>
              <div style="font-size:12px;color:#475569;">${esc(c.note || '')}</div>
              <div style="font-size:12.5px;margin-top:4px;">${r.map(x => `${x.quantita}× ${esc(x.nome_snapshot)}${x.note ? ` <b style="color:#b45309;">(${esc(x.note)})</b>` : ''}`).join(' · ')}</div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${c.stato === 'in_corso'
                ? `<span style="padding:8px 12px;background:#fef3c7;color:#92400e;border-radius:8px;font-size:12px;font-weight:700;white-space:nowrap;">🔥 In cucina</span><button data-ristampa="${c.id}" style="padding:8px 12px;background:#e2e8f0;border:none;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;white-space:nowrap;">🖨 Ristampa</button>`
                : `<button data-cucina="${c.id}" style="padding:8px 12px;background:#b45309;color:white;border:none;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;white-space:nowrap;">🔥 Manda in cucina</button>`}
              ${tavoli.length ? `<button data-accomoda="${c.id}" style="padding:8px 12px;background:#0E5A7A;color:white;border:none;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;white-space:nowrap;">🍽 Accomoda al tavolo</button>` : ''}
            </div>
          </div>`;
        }).join('')}
        </div>
      </div>`;
    box.querySelectorAll('[data-accomoda]').forEach(b => { b.onclick = () => scegliTavoloAnticipato(b.dataset.accomoda); });
    // ordini che non si servono a un tavolo (mezza pensione portata in camera, Centro cottura): in cucina direttamente
    box.querySelectorAll('[data-cucina]').forEach(b => { b.onclick = async () => {
      const id = b.dataset.cucina; b.disabled = true; b.textContent = '…';
      const { error: e1 } = await supa().from('comanda_righe').update({ stato: 'in_preparazione' }).eq('comanda_id', id).eq('stato', 'in_attesa');
      const { error: e2 } = await supa().from('comande').update({ stato: 'in_corso' }).eq('id', id);
      if (e1 || e2) { mostraToast('Errore: ' + (e1 || e2).message, 'error'); b.disabled = false; b.textContent = '🔥 Manda in cucina'; return; }
      const c = comande.find(x => String(x.id) === String(id)); if (c) c.stato = 'in_corso';
      mostraToast('✅ Ordine mandato in cucina', 'success');
      await stampaOrdineAnticipato(id, false);
      renderAnticipati();
    }; });
    box.querySelectorAll('[data-ristampa]').forEach(b => { b.onclick = () => stampaOrdineAnticipato(b.dataset.ristampa, true); });
  }

  // stampa la comanda dell'ordine divisa per uscite (antipasti, primi, secondi...), con "per {nome}" su ogni piatto.
  // Stampa sulle stampanti comande dell'azienda (quelle senza sede valgono per tutte le sedi), attraverso il ponte del locale.
  async function stampaOrdineAnticipato(comandaId, ristampa) {
    const st = await stampantiComande();
    if (!st.some(x => x.reparto === 'cucina')) { mostraToast('Nessuna stampante cucina configurata: la comanda è nella vista 👨‍🍳 Cucina, divisa per uscite', 'warning'); return; }
    const { data: righe } = await supa().from('comanda_righe').select('*').eq('comanda_id', comandaId).neq('stato', 'annullato');
    const c = comande.find(x => String(x.id) === String(comandaId));
    const prima = comandaAttiva; comandaAttiva = c || prima;
    try { await stampaComandaReparti((righe || []).sort((x, y) => (x.uscita_numero || 1) - (y.uscita_numero || 1)), ristampa); }
    finally { comandaAttiva = prima; }
  }

  function scegliTavoloAnticipato(comandaId) {
    const liberi = tavoli.filter(t => !comande.some(c => String(c.tavolo_id) === String(t.id)));
    if (!liberi.length) { mostraToast('Nessun tavolo libero in questa sala', 'error'); return; }
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = `<div style="background:white;border-radius:16px;padding:16px;max-width:420px;width:100%;max-height:80vh;overflow:auto;">
      <div style="font-weight:800;font-size:15px;margin-bottom:10px;">A che tavolo lo accomodi?</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;">${liberi.map(t => `<button data-sc="${t.id}" style="padding:12px 14px;border:2px solid #22c55e;background:#f0fdf4;border-radius:10px;font-weight:800;cursor:pointer;">${esc(t.nome)}</button>`).join('')}</div>
      <button data-chiudi style="margin-top:12px;width:100%;padding:10px;border:none;background:#e2e8f0;border-radius:10px;cursor:pointer;">Annulla</button></div>`;
    document.body.appendChild(ov);
    ov.querySelector('[data-chiudi]').onclick = () => ov.remove();
    ov.querySelectorAll('[data-sc]').forEach(b => {
      b.onclick = async () => {
        const tavoloId = b.dataset.sc;
        ov.remove();
        const { error } = await supa().from('comande').update({ tavolo_id: tavoloId, sede_id: sedeId || undefined }).eq('id', comandaId);
        if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
        const c = comande.find(x => String(x.id) === String(comandaId));
        if (c) c.tavolo_id = tavoloId;
        renderMapTavoli();
        await apriComanda(tavoloId);
        mostraToast('Ordine al tavolo: controlla e manda in cucina', 'success');
      };
    });
  }

  // ══════════════════════════════════════════
  // APERTURA TAVOLO — con modal coperti + nominativo
  // ══════════════════════════════════════════
  let _tavoloInApertura = null;
  let _copertSelezionati = 2;

  function tapTavolo(tavoloId) {
    // Controlla permessi cameriere limited
    if (cameriereAttivo?.ruolo === 'limited') {
      // Il limited può accedere solo ai tavoli dove è già stata aperta una comanda
      const comanda = comande.find(c => String(c.tavolo_id) === String(tavoloId));
      if (!comanda) {
        mostraToast('⛔ Non hai il permesso di aprire nuovi tavoli', 'error');
        return;
      }
    }

    const comanda = comande.find(c => String(c.tavolo_id) === String(tavoloId));
    if (comanda) {
      // Tavolo già aperto: vai diretto alla comanda
      apriComanda(tavoloId);
    } else {
      // Tavolo libero: mostra modal apertura
      _tavoloInApertura = tavoloId;
      _copertSelezionati = 2;
      const tavolo = tavoli.find(t => String(t.id) === String(tavoloId));
      const prenotazione = prenotazioniOggi.find(p => String(p.tavolo_id) === String(tavoloId));

      const modal = container.querySelector('#modal-apertura');
      container.querySelector('#apertura-tavolo-nome').textContent =
        `${tavolo?.nome || 'Tavolo'}${prenotazione ? ` — Prenotazione: ${prenotazione.cliente_nome}` : ''}`;
      container.querySelector('#apertura-nominativo').value = prenotazione?.cliente_nome || '';
      container.querySelector('#apertura-cognome').value = prenotazione?.cognome || '';
      fraseAperturaTavolo().then((f) => { const el = container.querySelector('#apertura-frase'); if (el) el.textContent = '"' + f + '"'; });
      container.querySelector('#apertura-telefono').value = prenotazione?.telefono || '';

      // Reset selezione coperti
      _copertSelezionati = prenotazione?.coperti || tavolo?.coperti_min || 2;
      aggiornaCopertiBtns();
      const cpP = trovaCoperto();
      container.querySelector('#apertura-coperto-box').style.display = cpP ? 'flex' : 'none';
      container.querySelector('#apertura-coperto-gratis').checked = false;
      container.querySelector('#apertura-coperto-prezzo').textContent = cpP ? '(€ ' + Number(cpP.prezzo_base).toFixed(2).replace('.', ',') + ' a persona)' : '';

      modal.style.display = 'flex';
      setTimeout(() => container.querySelector('#apertura-nominativo').focus(), 100);
    }
  }

  function aggiornaCopertiBtns() {
    container.querySelectorAll('[data-coperti]').forEach(btn => {
      const n = parseInt(btn.dataset.coperti);
      btn.style.background = n === _copertSelezionati ? '#0E5A7A' : 'white';
      btn.style.color = n === _copertSelezionati ? 'white' : '#374151';
      btn.style.borderColor = n === _copertSelezionati ? '#0E5A7A' : '#e5e7eb';
    });
  }

  container.querySelectorAll('[data-coperti]').forEach(btn => {
    btn.onclick = () => {
      _copertSelezionati = parseInt(btn.dataset.coperti);
      aggiornaCopertiBtns();
    };
  });

  // Frase da suggerire a chi apre il tavolo: si sceglie per sede in Configurazione > Sala
  const FRASE_APERTURA_DEFAULT = 'Benvenuti! Come posso intestare il tavolo?';
  let _fraseApertura = null;
  async function fraseAperturaTavolo() {
    if (_fraseApertura !== null) return _fraseApertura || FRASE_APERTURA_DEFAULT;
    _fraseApertura = '';
    if (sedeId) {
      try {
        const { data } = await supa().from('sedi').select('frase_apertura_tavolo').eq('id', sedeId).maybeSingle();
        _fraseApertura = (data?.frase_apertura_tavolo || '').trim();
      } catch (e) { /* predefinita */ }
    }
    return _fraseApertura || FRASE_APERTURA_DEFAULT;
  }

  container.querySelector('#btn-apertura-annulla').onclick = () => {
    container.querySelector('#modal-apertura').style.display = 'none';
    _tavoloInApertura = null;
  };

  container.querySelector('#btn-apertura-conferma').onclick = async () => {
    if (!_tavoloInApertura) return;
    const nominativo = container.querySelector('#apertura-nominativo').value.trim();
    const telefono = container.querySelector('#apertura-telefono').value.trim();
    const cognome = container.querySelector('#apertura-cognome').value.trim();
    container.querySelector('#modal-apertura').style.display = 'none';
    const copertoGratis = !!container.querySelector('#apertura-coperto-gratis')?.checked;
    await apriComanda(_tavoloInApertura, { coperti: _copertSelezionati, nominativo, cognome, telefono, copertoGratis });
    _tavoloInApertura = null;
  };

  // ══════════════════════════════════════════
  // APRI COMANDA
  // ══════════════════════════════════════════
  // ── COPERTO: prodotto "Coperto" della sede (prezzo a persona). Si addebita all'apertura,
  // segue il numero dei coperti, non va in cucina. "Coperto gratis" all'apertura lo salta.
  function eCoperto(p) { return /^coperto$/i.test(String(p?.nome || p?.nome_snapshot || '').trim()); }
  function trovaCoperto() { return (tuttiProdottiVendita.length ? tuttiProdottiVendita : prodottiVendita).find(p => eCoperto(p) && Number(p.prezzo_base) > 0) || null; }
  async function addebitaCoperto(comanda) {
    const cp = trovaCoperto();
    if (!cp) return;
    await supa().from('comanda_righe').insert({
      azienda_id: aziendaId, comanda_id: comanda.id, prodotto_vendita_id: cp.id,
      nome_snapshot: 'Coperto', prezzo_snapshot: Number(cp.prezzo_base), quantita: Math.max(1, Number(comanda.coperti) || 1),
      stato: 'servito', stampante: 'nessuna', uscita_numero: 1, cameriere: cameriereAttivo?.nome || null,
    });
    const tot = Number(cp.prezzo_base) * Math.max(1, Number(comanda.coperti) || 1);
    await supa().from('comande').update({ totale: tot }).eq('id', comanda.id);
    comanda.totale = tot;
  }
  async function aggiornaCopertoRiga(coperti) {
    const r = righeComanda.find(x => eCoperto(x) && x.stato !== 'annullato');
    if (!r) return;
    const { error } = await supa().from('comanda_righe').update({ quantita: coperti }).eq('id', r.id);
    if (!error) { r.quantita = coperti; await aggiornaTotale(); renderRighe(); renderTotale(); }
  }

  async function apriComanda(tavoloId, opzioni = {}) {
    const tavolo = tavoli.find(t => String(t.id) === String(tavoloId));
    if (!tavolo) return;

    let comanda = comande.find(c => String(c.tavolo_id) === String(tavoloId));

    if (!comanda) {
      const prenotazione = prenotazioniOggi.find(p => String(p.tavolo_id) === String(tavoloId));

      // Costruisco il record base — senza colonne opzionali che potrebbero non esistere
      const nuovaComanda = {
        azienda_id: aziendaId,
        sede_id: sedeId,
        tavolo_id: tavoloId,
        stato: 'aperta',
        totale: 0,
        coperti: opzioni.coperti || prenotazione?.coperti || tavolo.coperti_min || 1,
        prenotazione_id: prenotazione?.id || null,
        cliente_id: prenotazione?.cliente_id || null,
      };

      // Colonne opzionali: le aggiungo solo se il valore esiste
      // (se la colonna non c'è in DB, Supabase le ignora silenziosamente
      //  solo se non è dichiarata NOT NULL — altrimenti va in errore)
      if (opzioni.nominativo || prenotazione?.cliente_nome)
        nuovaComanda.cliente_nome = opzioni.nominativo || prenotazione?.cliente_nome;
      if (opzioni.cognome || prenotazione?.cognome)
        nuovaComanda.cliente_cognome = opzioni.cognome || prenotazione?.cognome;
      if (opzioni.telefono || prenotazione?.telefono)
        nuovaComanda.cliente_telefono = opzioni.telefono || prenotazione?.telefono;
      if (cameriereAttivo?.nome)
        nuovaComanda.cameriere_apertura = cameriereAttivo.nome;

      const { data, error } = await supa().from('comande').insert(nuovaComanda).select('*').single();

      if (error) { mostraToast('Errore apertura comanda: ' + error.message, 'error'); return; }
      comanda = data;
      comande.push(comanda);
      if (!opzioni.copertoGratis) await addebitaCoperto(comanda);
    }

    comandaAttiva = comanda;
    await loadRigheComanda(comanda.id);

    const clienteInfo = container.querySelector('#comanda-cliente-info');
    if (clienteInfo) {
      const info = [
        comanda.cliente_nome,
        comanda.coperti ? `${comanda.coperti} coperti` : null,
        cameriereAttivo ? `— ${cameriereAttivo.nome}` : null,
      ].filter(Boolean).join(' · ');
      clienteInfo.textContent = info;
    }

    container.querySelector('#comanda-tavolo-nome').textContent = tavolo.nome;
    container.querySelector('#comanda-coperti').value = comanda.coperti || 2;
    container.querySelector('#comanda-note').value = comanda.note || '';
    await caricaRitmi();
    renderRitmo();

    uscitaCorrente = 1;
    aggiornaLabelUscita();
    switchView('comanda');
    categoriaSelezionata = menuGiornoOggi ? '__mdg__' : null;
    // Se cameriere limited: pre-filtra su categorie accessibili
    if (cameriereAttivo?.ruolo === 'limited') {
      const catLimitata = categorieVendita.find(c =>
        CATEGORIE_LIMITED.some(cl => c.nome.toLowerCase().includes(cl.toLowerCase()))
      );
      if (catLimitata) categoriaSelezionata = catLimitata.id;
    }
    renderSettoreTabs();
    renderCategorieTabs();
    renderGrigliaProdotti();
    renderRighe();
    renderTotale();
  }

  // ══════════════════════════════════════════
  // RENDER CATEGORIE + GRIGLIA PRODOTTI
  // ══════════════════════════════════════════
  function renderSettoreTabs() {
    const box = container.querySelector('#settore-tabs');
    if (!box) return;
    if (!settori.length) { box.style.display = 'none'; return; }
    box.style.display = '';
    const all = [{ id: null, nome: 'Tutti', colore: '#334155' }, ...settori];
    box.innerHTML = all.map(s => `
      <button data-settore="${s.id || ''}" style="
        display:inline-block;padding:8px 16px;margin-right:6px;
        border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;
        background:${String(settoreSelezionato) === String(s.id) ? (s.colore || '#0E5A7A') : '#f1f5f9'};
        color:${String(settoreSelezionato) === String(s.id) ? 'white' : '#374151'};
        white-space:nowrap;
      ">${esc(s.nome)}</button>
    `).join('');
    box.querySelectorAll('[data-settore]').forEach(btn => {
      btn.onclick = () => {
        settoreSelezionato = btn.dataset.settore || null;
        renderSettoreTabs();
        renderGrigliaProdotti(container.querySelector('#search-prodotto')?.value || '');
      };
    });
  }

  // Ordine delle categorie: finestra con maniglie da trascinare e frecce. Si salva nel menu principale
  // (e sulla categoria), cosi' vale per tutti i tablet della sede.
  function ordinaCategorie() {
    const lista = categorieVendita.slice();
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:12000;display:flex;align-items:center;justify-content:center;padding:16px;';
    const disegna = () => {
      ov.innerHTML = '<div style="background:white;border-radius:16px;width:100%;max-width:440px;max-height:86vh;display:flex;flex-direction:column;">'
        + '<div style="padding:16px 18px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;"><b style="font-size:17px;">⇅ Ordine delle categorie</b>'
        + '<button data-x style="background:#f1f5f9;border:none;width:36px;height:36px;border-radius:10px;font-size:16px;cursor:pointer;">✕</button></div>'
        + '<div id="oc-lista" style="overflow:auto;padding:8px 12px;flex:1;">'
        + lista.map((c, k) => '<div data-k="' + k + '" style="display:flex;align-items:center;gap:8px;padding:10px;margin-bottom:6px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;">'
          + '<span data-man="' + k + '" style="touch-action:none;cursor:grab;font-size:22px;color:#94a3b8;padding:0 6px;user-select:none;">⠿</span>'
          + '<span style="flex:1;font-size:15px;font-weight:600;">' + esc(c.nome) + '</span>'
          + '<button data-su="' + k + '" style="width:40px;height:40px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;font-size:16px;cursor:pointer;"' + (k === 0 ? ' disabled' : '') + '>↑</button>'
          + '<button data-giu="' + k + '" style="width:40px;height:40px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;font-size:16px;cursor:pointer;"' + (k === lista.length - 1 ? ' disabled' : '') + '>↓</button></div>').join('')
        + '</div><div style="padding:12px 16px;border-top:1px solid #e2e8f0;"><button data-salva style="width:100%;padding:14px;border:none;border-radius:12px;background:#0E5A7A;color:white;font-size:15px;font-weight:700;cursor:pointer;">Salva ordine</button></div></div>';
      ov.querySelector('[data-x]').onclick = () => ov.remove();
      ov.querySelectorAll('[data-su]').forEach(b => b.onclick = () => { const k = +b.dataset.su; [lista[k - 1], lista[k]] = [lista[k], lista[k - 1]]; disegna(); });
      ov.querySelectorAll('[data-giu]').forEach(b => b.onclick = () => { const k = +b.dataset.giu; [lista[k + 1], lista[k]] = [lista[k], lista[k + 1]]; disegna(); });
      ov.querySelectorAll('[data-man]').forEach(m => m.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const da = +m.dataset.man;
        const righe = [...ov.querySelectorAll('#oc-lista [data-k]')];
        const el = righe[da]; el.style.background = '#e0f2fe'; el.style.boxShadow = '0 6px 18px rgba(0,0,0,.15)';
        let a = da;
        const muovi = (ev) => {
          righe.forEach(r => r.style.borderTop = '');
          const sotto = document.elementFromPoint(ev.clientX, ev.clientY);
          const r = sotto && sotto.closest('#oc-lista [data-k]');
          if (r) { a = +r.dataset.k; r.style.borderTop = '3px solid #0E5A7A'; }
        };
        const fine = () => {
          document.removeEventListener('pointermove', muovi); document.removeEventListener('pointerup', fine); document.removeEventListener('pointercancel', fine);
          if (a !== da) { const [x] = lista.splice(da, 1); lista.splice(a, 0, x); }
          disegna();
        };
        document.addEventListener('pointermove', muovi); document.addEventListener('pointerup', fine); document.addEventListener('pointercancel', fine);
      }));
      ov.querySelector('[data-salva]').onclick = async () => {
        const b = ov.querySelector('[data-salva]'); b.disabled = true; b.textContent = 'Salvo…';
        for (let k = 0; k < lista.length; k++) {
          const c = lista[k];
          await supa().from('categorie_vendita').update({ ordine: k }).eq('id', c.id);
          if (menuPrincipaleId) await supa().from('menu_categorie').update({ ordine: k }).eq('menu_id', menuPrincipaleId).eq('categoria_vendita_id', c.id);
          c.ordine = k;
          if (menuCatOrdine) menuCatOrdine.set(String(c.id), k);
        }
        categorieVendita = lista;
        ov.remove();
        renderCategorieTabs();
        mostraToast('⇅ Ordine delle categorie salvato per tutti i tablet', 'success');
      };
    };
    disegna();
    document.body.appendChild(ov);
  }

  function renderCategorieTabs() {
    const box = container.querySelector('#cat-tabs');
    let cats = categorieVendita;
    // Limited: mostra solo categorie accessibili
    if (cameriereAttivo?.ruolo === 'limited') {
      cats = cats.filter(c => CATEGORIE_LIMITED.some(cl => c.nome.toLowerCase().includes(cl.toLowerCase())));
    }
    const all = [{ id: null, nome: 'Tutti' }];
    if (menuGiornoOggi) all.push({ id: '__mdg__', nome: '🍽️ ' + (menuGiornoOggi.titolo || 'Menu del Giorno') });
    all.push(...cats);
    box.innerHTML = `<button data-ordina-cat style="position:sticky;left:0;z-index:2;display:inline-block;padding:8px 12px;margin-right:6px;border:1.5px solid #0E5A7A;border-radius:8px;cursor:pointer;font-size:13px;font-weight:700;background:#fff;color:#0E5A7A;white-space:nowrap;box-shadow:6px 0 8px -4px rgba(0,0,0,.15);" title="Ordina categorie">⇅ Ordina</button>` + all.map(c => `
      <button data-cat="${c.id || ''}" style="
        display:inline-block;padding:8px 14px;margin-right:4px;
        border:none;border-radius:8px;cursor:pointer;font-size:13px;
        background:${String(categoriaSelezionata) === String(c.id) ? '#0E5A7A' : '#f1f5f9'};
        color:${String(categoriaSelezionata) === String(c.id) ? 'white' : '#374151'};
        white-space:nowrap;
      ">${esc(c.nome)}</button>
    `).join('');
    const oc = box.querySelector('[data-ordina-cat]'); if (oc) oc.onclick = () => ordinaCategorie();
    box.querySelectorAll('[data-cat]').forEach(btn => {
      btn.onclick = () => {
        categoriaSelezionata = btn.dataset.cat || null;
        renderCategorieTabs(); renderGrigliaProdotti();
        // barra scorrevole: la categoria scelta resta in vista e i piatti ripartono dall'alto
        const on = box.querySelector('[data-cat="' + (categoriaSelezionata || '') + '"]');
        if (on) on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
        const g = container.querySelector('#griglia-prodotti'); if (g) g.scrollTop = 0;
      };
    });
  }

  function renderGrigliaProdotti(searchTerm = '') {
    const box = container.querySelector('#griglia-prodotti');
    let list = prodottiVendita.filter(p => !eCoperto(p));

    // Limited: filtra solo prodotti delle sue categorie
    if (cameriereAttivo?.ruolo === 'limited') {
      const catIds = categorieVendita
        .filter(c => CATEGORIE_LIMITED.some(cl => c.nome.toLowerCase().includes(cl.toLowerCase())))
        .map(c => c.id);
      list = list.filter(p => catIds.includes(p.categoria_vendita_id));
    }

    if (categoriaSelezionata) list = list.filter(p => String(p.categoria_vendita_id) === String(categoriaSelezionata));
    if (settoreSelezionato) {
      if (String(settoreSelezionato) === String(settoreDefaultId)) {
        list = list.filter(p => !p.settore_id || String(p.settore_id) === String(settoreSelezionato));
      } else {
        list = list.filter(p => String(p.settore_id) === String(settoreSelezionato));
      }
    }
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      list = list.filter(p => (p.nome || '').toLowerCase().includes(q));
    }

    // Tile speciale "Menu del Giorno" — nella sua categoria dedicata
    let specialHtml = '';
    const mgScheda = menuGiornoOggi && String(categoriaSelezionata) === '__mdg__';
    const mgOk = mgScheda && Number(menuGiornoOggi.prezzo_fisso) > 0;
    if (mgOk) {
      const pf = Number(menuGiornoOggi.prezzo_fisso);
      specialHtml = `
        <button data-menugiorno="1" style="
          background:linear-gradient(135deg,#0E5A7A,#0b455e);border:none;border-radius:12px;padding:12px 8px;cursor:pointer;text-align:center;
          display:flex;flex-direction:column;align-items:center;gap:6px;color:white;position:relative;">
          <div style="font-size:32px;">🍽️</div>
          <div style="font-size:12px;font-weight:700;line-height:1.3;">Menu del Giorno</div>
          <div style="font-size:13px;font-weight:800;">€${pf.toFixed(2).replace('.', ',')}</div>
        </button>`;
    }
    // Piatti del menu del giorno presi alla carta: stanno nella loro categoria, con il prezzo.
    // Senza prezzo si vedono in rosso e non si possono prendere finche' non c'e' il prezzo.
    if (menuGiornoOggi && categoriaSelezionata && String(categoriaSelezionata) !== '__mdg__') {
      const vociCat = (menuGiornoOggi.voci || []).map((v, i) => ({ v, i }))
        .filter(x => !prodottoPerVoce(x.v) && String(categoriaPerVoce(x.v)?.id || '') === String(categoriaSelezionata));
      specialHtml += vociCat.map(x => {
        const pr = Number(x.v.prezzo) || 0;
        return `<button data-mdg-voce="${x.i}" style="background:white;border:${pr > 0 ? '1px solid #e5e7eb' : '2px solid #dc2626'};border-radius:12px;padding:12px 8px;cursor:pointer;text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px;position:relative;">
          <div style="position:absolute;top:6px;left:6px;font-size:9px;font-weight:700;color:#7c3aed;background:#f5f3ff;border-radius:6px;padding:1px 5px;">DEL GIORNO</div>
          <div style="font-size:12px;font-weight:600;line-height:1.3;color:#0f172a;margin-top:10px;">${esc(x.v.nome || 'Piatto')}</div>
          <div style="font-size:13px;color:${pr > 0 ? '#0E5A7A' : '#dc2626'};font-weight:800;">${pr > 0 ? '€' + pr.toFixed(2).replace('.', ',') : 'MANCA IL PREZZO'}</div>
        </button>`;
      }).join('');
    }
    if (mgScheda) {
      list = [];
    }

    if (!list.length && !specialHtml) {
      box.innerHTML = `<div style="color:#64748b;font-size:13px;grid-column:1/-1;">Nessun prodotto.</div>`;
      return;
    }

    box.innerHTML = specialHtml + list.map(p => {
      const esaurito = p.disponibile === false;
      const pochePortate = !esaurito && p.porzioni_disponibili != null && p.porzioni_disponibili <= 3 && p.porzioni_disponibili > 0;
      return `
        <button data-prodotto="${p.id}" data-esaurito="${esaurito ? 1 : ''}" style="
          background:${esaurito ? '#f8fafc' : 'white'};
          border:1px solid ${esaurito ? '#e5e7eb' : pochePortate ? '#f59e0b' : '#e5e7eb'};
          border-radius:12px;padding:12px 8px;cursor:pointer;text-align:center;
          display:flex;flex-direction:column;align-items:center;gap:6px;
          transition:background 0.1s;position:relative;
          ${esaurito ? 'opacity:0.55;' : ''}
        ">
          ${esaurito ? `<div style="position:absolute;top:6px;right:6px;background:#ef4444;color:white;font-size:9px;font-weight:700;padding:2px 6px;border-radius:6px;letter-spacing:0.3px;">ESAURITO</div>` : ''}
          ${pochePortate ? `<div style="position:absolute;top:6px;right:6px;background:#f59e0b;color:white;font-size:9px;font-weight:700;padding:2px 6px;border-radius:6px;">ULTIME ${p.porzioni_disponibili}</div>` : ''}
          ${(p.foto_url || p.foto_pubblica_url) ? `<img class="cmd-foto" src="${esc(p.foto_url || p.foto_pubblica_url)}" loading="lazy" style="width:60px;height:60px;object-fit:cover;border-radius:8px;${esaurito?'filter:grayscale(1);':''}">` : ''}
          <div style="font-size:12px;font-weight:600;line-height:1.3;color:${esaurito?'#94a3b8':'#0f172a'};">${esc(p.nome)}</div>
          <div style="font-size:13px;color:${esaurito?'#94a3b8':'#0E5A7A'};font-weight:700;">€${Number(p.prezzo_base||0).toFixed(2).replace('.',',')}</div>
        </button>
      `;
    }).join('');

    box.querySelectorAll('[data-prodotto]').forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.esaurito) mostraToast('⚠️ Segnato come esaurito: aggiunto comunque, controlla con la cucina', 'warning');
        aggiungiProdotto(btn.dataset.prodotto);
      };
    });
    const mgBtn = box.querySelector('[data-menugiorno]');
    if (mgBtn) mgBtn.onclick = () => aggiungiMenuGiorno();
    box.querySelectorAll('[data-mdg-voce]').forEach(btn => {
      btn.onclick = () => aggiungiPiattoMenuGiorno(Number(btn.dataset.mdgVoce));
    });
  }

  function aggiungiMenuGiorno() {
    if (!comandaAttiva || !menuGiornoOggi) return;
    const voci = Array.isArray(menuGiornoOggi.voci) ? menuGiornoOggi.voci : [];
    const anti = voci.filter(v => v.portata === 'antipasti');
    const primi = voci.filter(v => v.portata === 'primi');
    const secondi = voci.filter(v => v.portata === 'secondi');
    const prezzo = Number(menuGiornoOggi.prezzo_fisso) || 0;
    const NOTE_MDG = ['Abbondante', 'Senza formaggio', 'Senza pecorino', 'Salta portata'];
    const sel = (arr, id, label) => `<div style="margin-bottom:14px;"><div style="font-size:12px;color:#64748b;margin-bottom:4px;">${label}</div>`
      + `<select id="${id}" style="width:100%;padding:11px;border:1px solid #d1d5db;border-radius:8px;font-size:15px;">`
      + (arr.length ? arr.map(v => `<option value="${esc(v.nome)}">${esc(v.nome)}</option>`).join('') : '<option value="">— nessuna scelta —</option>')
      + `</select>`
      + `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">` + NOTE_MDG.map(n => `<button type="button" class="mdg-nota" data-per="${id}" data-n="${n}" style="padding:7px 11px;border-radius:16px;border:1.5px solid #cbd5e1;background:#fff;font-size:13px;cursor:pointer;">${n}</button>`).join('') + `</div>`
      + `<input id="${id}-nota" placeholder="Altra nota…" style="width:100%;box-sizing:border-box;margin-top:6px;padding:9px;border:1px solid #e2e8f0;border-radius:8px;font-size:14px;"></div>`;
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = `<div style="background:white;border-radius:16px;padding:20px;max-width:420px;width:100%;box-sizing:border-box;">
      <div style="font-size:18px;font-weight:700;">🍽️ Menu del Giorno</div>
      <div style="font-size:13px;color:#64748b;margin-bottom:16px;">3 portate in 3 uscite — € ${prezzo.toFixed(2).replace('.', ',')}</div>
      ${sel(anti, 'mdg-anti', 'Antipasto (uscita 1)')}
      ${sel(primi, 'mdg-primo', 'Primo (uscita 2)')}
      ${sel(secondi, 'mdg-secondo', 'Secondo (uscita 3)')}
      <div style="display:flex;gap:10px;margin-top:8px;">
        <button id="mdg-annulla" style="flex:1;padding:12px;border:1px solid #cbd5e1;background:#f1f5f9;border-radius:10px;font-weight:600;cursor:pointer;">Annulla</button>
        <button id="mdg-ok" style="flex:2;padding:12px;border:none;background:#0E5A7A;color:white;border-radius:10px;font-weight:700;cursor:pointer;">Aggiungi al tavolo</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
    ov.querySelector('#mdg-annulla').onclick = () => ov.remove();
    const noteMdg = { 'mdg-anti': new Set(), 'mdg-primo': new Set(), 'mdg-secondo': new Set() };
    ov.querySelectorAll('.mdg-nota').forEach(b => b.onclick = () => {
      const set = noteMdg[b.dataset.per]; const n = b.dataset.n;
      if (set.has(n)) set.delete(n); else set.add(n);
      const on = set.has(n);
      b.style.borderColor = on ? '#0E5A7A' : '#cbd5e1'; b.style.background = on ? '#e0f2fe' : '#fff'; b.style.fontWeight = on ? '700' : '400';
    });
    const notaDi = (id) => [...noteMdg[id]].filter(n => n !== 'Salta portata').concat(String(ov.querySelector('#' + id + '-nota')?.value || '').trim() || []).join(', ') || null;
    const salta = (id) => noteMdg[id].has('Salta portata');
    ov.querySelector('#mdg-ok').onclick = async () => {
      const scelta = (id) => salta(id) ? null : { nome: ov.querySelector('#' + id)?.value || '', nota: notaDi(id) };
      const a = scelta('mdg-anti'), p = scelta('mdg-primo'), s = scelta('mdg-secondo');
      ov.remove();
      await inserisciMenuGiorno(a, p, s, prezzo);
    };
  }

  // ── Menu del giorno → catalogo: il piatto prende categoria (reparto, aggiunte, abbinamenti)
  // 1) prodotto con la stessa ricetta  2) prodotto con lo stesso nome  3) categoria collegata alla portata
  function voceMdgDaRiga(riga) {
    if (!menuGiornoOggi || riga.prodotto_vendita_id) return null;
    const nome = String(riga.nome_snapshot || '').toLowerCase().trim();
    return (menuGiornoOggi.voci || []).find(v => String(v.nome || '').toLowerCase().trim() === nome) || null;
  }
  function prodottoPerVoce(v) {
    const prods = tuttiProdottiVendita.length ? tuttiProdottiVendita : prodottiVendita;
    if (v.ricetta_id) {
      const p = prods.find(x => String(x.ricetta_id) === String(v.ricetta_id));
      if (p) return p;
    }
    const nome = String(v.nome || '').toLowerCase().trim();
    return prods.find(x => String(x.nome || '').toLowerCase().trim() === nome) || null;
  }
  function categoriaPerVoce(v) {
    const cats = tutteCategorieVendita.length ? tutteCategorieVendita : categorieVendita;
    const p = prodottoPerVoce(v);
    if (p) { const c = cats.find(c => String(c.id) === String(p.categoria_vendita_id)); if (c) return c; }
    return cats.find(c => c.portata_menu_giorno === v.portata) || null;
  }
  function categoriaDiRiga(riga) {
    const cats = tutteCategorieVendita.length ? tutteCategorieVendita : categorieVendita;
    const prods = tuttiProdottiVendita.length ? tuttiProdottiVendita : prodottiVendita;
    if (riga.prodotto_vendita_id) {
      const p = prods.find(x => String(x.id) === String(riga.prodotto_vendita_id));
      return p ? (cats.find(c => String(c.id) === String(p.categoria_vendita_id)) || null) : null;
    }
    const v = voceMdgDaRiga(riga);
    return v ? categoriaPerVoce(v) : null;
  }

  // Piatto singolo del menu del giorno al prezzo alla carta, nella uscita della sua portata
  async function aggiungiPiattoMenuGiorno(idx) {
    if (!comandaAttiva || !menuGiornoOggi) return;
    const v = (menuGiornoOggi.voci || [])[idx];
    if (!v) return;
    const prezzo = Number(v.prezzo) || 0;
    if (!(prezzo > 0)) { mostraToast('⛔ ' + (v.nome || 'Piatto') + ': manca il prezzo alla carta. Mettilo in Menu del giorno', 'error'); return; }
    const cat = categoriaPerVoce(v);
    const riga = {
      azienda_id: aziendaId, comanda_id: comandaAttiva.id, prodotto_vendita_id: null,
      nome_snapshot: v.nome || 'Piatto', prezzo_snapshot: prezzo, quantita: 1,
      uscita_numero: USCITA_PORTATA[v.portata] || 1, stato: 'in_attesa',
      stampante: cat?.reparto_stampa || (v.portata === 'dessert' ? 'pasticceria' : 'cucina'),
      cameriere: cameriereAttivo?.nome || null,
    };
    const { data, error } = await supa().from('comanda_righe').insert(riga).select('*').single();
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    righeComanda.push(data);
    _rigaDaMostrare = data.id;
    await aggiornaTotale();
    renderRighe();
    renderTotale();
    if (prezzo > 0) mostraToast('✅ ' + (v.nome || 'Piatto') + ' — ' + (USCITA_PORTATA[v.portata] || 1) + 'ª uscita', 'success');
    else mostraToast('⚠️ ' + (v.nome || 'Piatto') + ' senza prezzo alla carta: impostalo nel Menu del giorno', 'warning');
    // Abbinamenti come per i piatti alla carta: vino della ricetta, poi regola della categoria
    const pv = prodottoPerVoce(v);
    const perProposte = { id: pv?.id || null, nome: v.nome || 'Piatto', categoria_vendita_id: cat?.id || null, ricetta_id: v.ricetta_id || pv?.ricetta_id || null };
    if (perProposte.ricetta_id && abbinamentiVino[String(perProposte.ricetta_id)]) mostraSuggerimentoVino(perProposte);
    else if (perProposte.categoria_vendita_id) mostraModalUpsell(perProposte);
  }

  // anti/primo/secondo: { nome, nota } oppure null se il cliente salta la portata.
  // Il prezzo del menu sta sulla prima portata servita; acqua e caffe' (inclusi) a 0 euro al bar.
  async function inserisciMenuGiorno(anti, primo, secondo, prezzo) {
    const base = { azienda_id: aziendaId, comanda_id: comandaAttiva.id, prodotto_vendita_id: null, stato: 'in_attesa', stampante: 'cucina', cameriere: cameriereAttivo?.nome || null };
    const portate = [[anti, 1, 'Antipasto'], [primo, 2, 'Primo'], [secondo, 3, 'Secondo']].filter(x => x[0]);
    const righe = portate.map((x, k) => ({ ...base,
      nome_snapshot: k === 0 ? 'Menu del Giorno: ' + (x[0].nome || x[2]) : (x[0].nome || x[2]),
      note: x[0].nota || null, prezzo_snapshot: k === 0 ? prezzo : 0, quantita: 1, uscita_numero: x[1] }));
    if (!righe.length) righe.push({ ...base, nome_snapshot: 'Menu del Giorno', prezzo_snapshot: prezzo, quantita: 1, uscita_numero: 1 });
    const inclusi = Array.isArray(menuGiornoOggi?.inclusi) ? menuGiornoOggi.inclusi : [];
    inclusi.forEach((nome, k) => {
      const caffe = /caff/i.test(nome);
      righe.push({ ...base, stampante: 'bar', nome_snapshot: nome + ' (menu)', prezzo_snapshot: 0, quantita: 1,
        uscita_numero: caffe ? Math.max(...righe.map(r => r.uscita_numero)) : 1 });
    });
    const { data, error } = await supa().from('comanda_righe').insert(righe).select('*');
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    if (data) {
      data.forEach(r => righeComanda.push(r));
      if (data.length) _rigaDaMostrare = data[data.length - 1].id;
      await aggiornaTotale();
      renderRighe();
      renderTotale();
      mostraToast('🍽️ Menu del Giorno aggiunto (3 uscite)', 'success');
    }
  }

  // ══════════════════════════════════════════
  // AGGIUNGI PRODOTTO + SCARICO MAGAZZINO + MODAL UPSELL
  // ══════════════════════════════════════════
  async function aggiungiProdotto(prodottoId, pesoKg = null, skipUpsell = false) {
    if (!comandaAttiva) return;
    const prodotto = prodottiVendita.find(p => String(p.id) === String(prodottoId));
    if (!prodotto) return;

    // Esaurito: si puo' prendere lo stesso (l'avviso compare nella griglia)

    if (prodotto.unita_porzione === 'kg' || prodotto.unita_porzione === 'g' || prodotto.tags?.peso) {
      const input = prompt(`Peso per "${prodotto.nome}" (in kg, es. 0.800):`, '');
      if (!input) return;
      const peso = parseFloat(input.replace(',', '.'));
      if (isNaN(peso) || peso <= 0) { mostraToast('Peso non valido', 'error'); return; }
      pesoKg = peso;
    }

    // Stesso piatto, stessa uscita, senza note: si somma. La carne no (ogni pezzo ha la sua cottura).
    const carne = eCarne(prodotto);
    const rigaEsistente = carne ? null : righeComanda.find(r =>
      String(r.prodotto_vendita_id) === String(prodottoId) && r.stato === 'in_attesa'
      && Number(r.uscita_numero || 1) === Number(uscitaCorrente || 1) && !r.note && !(r.aggiunte || []).length
    );
    let nuovaRiga = null;

    if (rigaEsistente) {
      const { error } = await supa().from('comanda_righe')
        .update({ quantita: rigaEsistente.quantita + 1 }).eq('id', rigaEsistente.id);
      if (!error) { rigaEsistente.quantita += 1; _rigaDaMostrare = rigaEsistente.id; }
    } else {
      const cat = categorieVendita.find(c => String(c.id) === String(prodotto.categoria_vendita_id));
      const catNome = (cat?.nome || '').toLowerCase();
      // Reparto di stampa: impostato sulla categoria (Menu › Categorie); se manca, regola storica
      const stampante = cat?.reparto_stampa || (['bevande','vini rossi','vini bianchi','le bollicine','amari','caffetteria']
        .some(c => catNome.includes(c)) ? 'bar' : 'cucina');

      const prezzoFinale = pesoKg ? (prodotto.prezzo_base || 0) * pesoKg : (prodotto.prezzo_base || 0);
      const nomeFinale = pesoKg ? `${prodotto.nome} (${pesoKg}kg)` : prodotto.nome;

      const { data, error } = await supa().from('comanda_righe').insert({
        azienda_id: aziendaId,
        comanda_id: comandaAttiva.id,
        prodotto_vendita_id: prodotto.id,
        nome_snapshot: nomeFinale,
        prezzo_snapshot: prezzoFinale,
        quantita: 1,
        stato: 'in_attesa',
        stampante,
        cameriere: cameriereAttivo?.nome || null,
        uscita_numero: uscitaCorrente,
      }).select('*').single();

      if (!error && data) { righeComanda.push(data); nuovaRiga = data; _rigaDaMostrare = data.id; }
    }

    // ── SCARICO MAGAZZINO IN TEMPO REALE ──
    await scaricoMagazzino(prodotto, pesoKg);

    await aggiornaTotale();
    renderRighe();
    renderTotale();
    renderGrigliaProdotti(container.querySelector('#search-prodotto')?.value || '');

    // Carne: si apre subito la scelta di cottura e peso
    if (carne && nuovaRiga) aggiungiNoteRiga(nuovaRiga.id);
    else if (!skipUpsell) mostraModalUpsell(prodotto);
    checkCrossSell();
    if (!skipUpsell) mostraSuggerimentoVino(prodotto);
  }

  // ── Scarico magazzino al tap ──
  async function scaricoMagazzino(prodotto, pesoKg = null) {
    try {
      // Scarico non bloccante.
      // Nel DB attuale non esiste la tabella public.giacenze e alcune ricette non sono collegate ai prodotti vendita.
      // Per evitare errori in sala, qui scaliamo solo porzioni_disponibili quando il prodotto le usa.
      if (prodotto.porzioni_disponibili == null) return;

      const nuovePorzioni = Math.max(0, (prodotto.porzioni_disponibili || 0) - 1);
      const esaurito = nuovePorzioni === 0;

      const { error } = await supa().from('prodotti_vendita')
        .update({
          porzioni_disponibili: nuovePorzioni,
          disponibile: !esaurito,
        })
        .eq('id', prodotto.id);

      if (error) {
        console.warn('Aggiornamento porzioni fallito:', error);
        return;
      }

      prodotto.porzioni_disponibili = nuovePorzioni;
      prodotto.disponibile = !esaurito;

      if (esaurito) {
        mostraToast(`⚠️ ${prodotto.nome} — ultima porzione! Ora esaurito.`, 'warning');
      } else if (nuovePorzioni <= 3) {
        mostraToast(`⚠️ ${prodotto.nome} — rimangono solo ${nuovePorzioni} porzioni`, 'warning');
      }
    } catch (err) {
      console.warn('Scarico magazzino warning:', err);
    }
  }

  // ── Modal upsell al tap prodotto ──
  // ── SUGGERIMENTO VINO AL TAVOLO ──
  // Compare quando il cameriere aggiunge un piatto che ha un abbinamento deciso.
  // Non e' un upsell generico: sono le etichette scelte per QUEL piatto, con la frase da dire.
  function mostraSuggerimentoVino(prodotto) {
    if (!prodotto?.ricetta_id) return;
    const abb = abbinamentiVino[String(prodotto.ricetta_id)];
    if (!abb?.proposte?.length) return;

    // Se al tavolo il vino l'hanno gia' preso, non insisto.
    const haGiaVino = righeComanda.some(r => {
      if (r.stato === 'annullato') return false;
      const pv = prodottiVendita.find(p => String(p.id) === String(r.prodotto_vendita_id));
      if (!pv) return false;
      const cat = categorieVendita.find(c => String(c.id) === String(pv.categoria_vendita_id));
      return /vin|bollicin|champagne|spumant/i.test(cat?.nome || '');
    });
    if (haGiaVino) return;

    const vecchio = document.getElementById('modal-vino-abbinato');
    if (vecchio) vecchio.remove();

    const coloriFascia = { calice: '#6d28d9', accessibile: '#15803d', intermedia: '#b45309', importante: '#7f1d1d' };
    const tutte = abb.proposte.slice(0, 5);
    // Il calice viene prima: molti tavoli non vogliono la bottiglia intera.
    const calici = tutte.filter(p => p.al_calice);
    const bottiglie = tutte.filter(p => !p.al_calice).slice(0, 3);

    function euro(n) { return (Number(n) || 0).toFixed(2).replace('.', ','); }

    function bloccoProposte(lista) {
      return lista.map(function (p) {
        const col = coloriFascia[String(p.fascia || '').toLowerCase()] || (p.al_calice ? '#6d28d9' : '#334155');
        const soloCalice = !!p.al_calice;
        const pCalice = Number(p.prezzo_calice) || 0;
        return `<div style="border:1px solid #e2e8f0;border-left:5px solid ${col};border-radius:12px;padding:12px 14px;margin-bottom:9px;background:#fff;">
            <strong style="font-size:14.5px;color:#0f172a;display:block;">${esc(p.vino || '')}</strong>
            <div style="font-size:11px;color:#94a3b8;margin:3px 0 6px;">${esc(p.categoria || '')}${p.fascia ? ' · ' + esc(p.fascia) : ''}</div>
            <div style="font-size:12.5px;color:#334155;line-height:1.45;margin-bottom:9px;">${esc(p.perche || '')}</div>
            <div style="display:flex;gap:7px;flex-wrap:wrap;">
              ${(soloCalice || pCalice > 0) ? `
                <button class="vino-scelta" data-vino="${esc(p.vino)}" data-calice="1" data-prezzo="${soloCalice ? p.prezzo : pCalice}" style="
                  flex:1;min-width:120px;background:#f5f3ff;border:1.5px solid #ddd6fe;color:#6d28d9;
                  border-radius:10px;padding:10px;font-size:13px;font-weight:700;cursor:pointer;">
                  🍷 Calice € ${euro(soloCalice ? p.prezzo : pCalice)}
                </button>` : ''}
              ${!soloCalice ? `
                <button class="vino-scelta" data-vino="${esc(p.vino)}" data-calice="0" data-prezzo="${p.prezzo}" style="
                  flex:1;min-width:120px;background:#fff;border:1.5px solid #e2e8f0;color:#0f172a;
                  border-radius:10px;padding:10px;font-size:13px;font-weight:700;cursor:pointer;">
                  🍾 Bottiglia € ${euro(p.prezzo)}
                </button>` : ''}
            </div>
          </div>`;
      }).join('');
    }

    const ov = document.createElement('div');
    ov.id = 'modal-vino-abbinato';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:11000;display:flex;align-items:flex-end;justify-content:center;';
    ov.innerHTML = `
      <div style="background:#fff;border-radius:20px 20px 0 0;width:100%;max-width:560px;max-height:82vh;overflow:auto;box-shadow:0 -8px 40px rgba(0,0,0,.25);">
        <div style="padding:16px 20px 10px;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;gap:10px;">
          <span style="font-size:26px;">🍷</span>
          <div style="flex:1;">
            <div style="font-weight:800;font-size:16px;color:#0f172a;">Vino per ${esc(prodotto.nome)}</div>
            <div style="font-size:12px;color:#64748b;">Proponilo al tavolo — tocca per aggiungerlo</div>
          </div>
          <button id="vino-chiudi" style="background:#f3f4f6;border:none;border-radius:10px;padding:8px 12px;font-size:16px;cursor:pointer;">✕</button>
        </div>

        ${abb.profilo ? `<div style="margin:12px 16px 4px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:10px 12px;font-size:12.5px;color:#7f1d1d;">${esc(abb.profilo)}</div>` : ''}

        <div style="padding:10px 16px 16px;">
          ${calici.length ? `
            <div style="font-size:12px;font-weight:800;color:#6d28d9;margin:2px 0 7px;letter-spacing:.3px;">🍷 AL CALICE</div>
            ${bloccoProposte(calici)}
          ` : ''}
          ${bottiglie.length ? `
            <div style="font-size:12px;font-weight:800;color:#334155;margin:${calici.length ? '14px' : '2px'} 0 7px;letter-spacing:.3px;">🍾 IN BOTTIGLIA</div>
            ${bloccoProposte(bottiglie)}
          ` : ''}
          <button id="vino-no" style="width:100%;background:#f1f5f9;color:#475569;border:none;border-radius:12px;padding:12px;font-size:13.5px;font-weight:600;cursor:pointer;">Non ora</button>
        </div>
      </div>`;
    document.body.appendChild(ov);

    const chiudi = () => ov.remove();
    ov.querySelector('#vino-chiudi').onclick = chiudi;
    ov.querySelector('#vino-no').onclick = chiudi;
    ov.addEventListener('click', (e) => { if (e.target === ov) chiudi(); });

    ov.querySelectorAll('.vino-scelta').forEach(function (btn) {
      btn.onclick = async function () {
        const nomeVino = btn.getAttribute('data-vino');
        const alCalice = btn.getAttribute('data-calice') === '1';
        const prezzo = Number(btn.getAttribute('data-prezzo')) || 0;
        const vino = prodottiVendita.find(p => (p.nome || '').trim().toLowerCase() === String(nomeVino).trim().toLowerCase());
        if (!vino) {
          mostraToast('Questo vino non e\' in listino su questa sede', 'error');
          return;
        }
        chiudi();

        if (!alCalice) {
          await aggiungiProdotto(vino.id, null, true);
          mostraToast('🍾 ' + vino.nome + ' aggiunto', 'success');
          return;
        }

        // Al calice: stessa etichetta ma riga dedicata col prezzo del bicchiere
        try {
          const { data, error } = await supa().from('comanda_righe').insert({
            azienda_id: aziendaId,
            comanda_id: comandaAttiva.id,
            prodotto_vendita_id: vino.id,
            nome_snapshot: vino.nome + ' (calice)',
            prezzo_snapshot: prezzo,
            quantita: 1,
            stato: 'in_attesa',
            stampante: 'bar',
            cameriere: cameriereAttivo?.nome || null,
            uscita_numero: uscitaCorrente,
          }).select('*').single();
          if (error) throw error;
          if (data) righeComanda.push(data);
          await aggiornaTotale();
          renderRighe();
          renderTotale();
          mostraToast('🍷 Calice di ' + vino.nome + ' aggiunto', 'success');
        } catch (e) {
          console.error('calice non aggiunto:', e);
          mostraToast('Non sono riuscito ad aggiungere il calice', 'error');
        }
      };
    });
  }

  function mostraModalUpsell(prodotto) {
    const cat = categorieVendita.find(c => String(c.id) === String(prodotto.categoria_vendita_id))
      || tutteCategorieVendita.find(c => String(c.id) === String(prodotto.categoria_vendita_id));
    const catNome = (cat?.nome || '').toLowerCase();

    let frase, catTarget, catCross, catT, catC;
    const configurate = Array.isArray(cat?.upsell_categorie) ? cat.upsell_categorie.map(String) : [];
    if (configurate.length) {
      // Regola decisa dal ristoratore in Menu › Categorie
      catT = categorieVendita.find(c => String(c.id) === configurate[0]) || null;
      catC = configurate[1] ? (categorieVendita.find(c => String(c.id) === configurate[1]) || null) : null;
      frase = cat.upsell_frase || 'Posso proporre anche…';
      catTarget = catT?.nome || ''; catCross = catC?.nome || '';
    } else {
      const rule = Object.entries(UPSELL_RULES).find(([k]) => catNome.includes(k));
      if (!rule) return; // nessuna regola → non mostrare
      ({ frase, catTarget, catCross } = rule[1]);
      catT = categorieVendita.find(c => c.nome === catTarget);
      catC = categorieVendita.find(c => c.nome === catCross);
    }

    const prodUp1 = catT ? prodottiVendita.filter(p => String(p.categoria_vendita_id) === String(catT.id) && p.disponibile !== false).slice(0, 4) : [];
    const prodUp2 = catC ? prodottiVendita.filter(p => String(p.categoria_vendita_id) === String(catC.id) && p.disponibile !== false).slice(0, 3) : [];

    if (!prodUp1.length && !prodUp2.length) return;

    const modal = container.querySelector('#modal-upsell');
    container.querySelector('#upsell-prodotto-nome').textContent = prodotto.nome;
    container.querySelector('#upsell-frase').textContent = `"${frase}"`;
    container.querySelector('#upsell-label-1').textContent = `⬆️ ${catTarget}`;
    container.querySelector('#upsell-label-2').textContent = `➕ ${catCross}`;

    // Emoji in base alla categoria
    const emojiMap = { 'vini': '🍷', 'bollicine': '🥂', 'bevande': '🍺', 'caffetteria': '☕', 'amari': '🥃', 'contorni': '🥗', 'dolci': '🍰' };
    const emoji = Object.entries(emojiMap).find(([k]) => catNome.includes(k))?.[1] || '✨';
    container.querySelector('#upsell-emoji').textContent = emoji;

    function renderProdUpsell(containerId, prods) {
      const el = container.querySelector(`#${containerId}`);
      el.innerHTML = prods.map(p => `
        <button data-upsell-prod="${p.id}" style="
          background:white;border:2px solid #e5e7eb;border-radius:12px;
          padding:10px 14px;cursor:pointer;font-size:13px;
          display:flex;flex-direction:column;align-items:center;gap:4px;min-width:90px;
          transition:all 0.15s;
        ">
          <div style="font-weight:600;color:#0f172a;">${esc(p.nome)}</div>
          <div style="color:#0E5A7A;font-weight:700;">€${Number(p.prezzo_base||0).toFixed(2).replace('.',',')}</div>
        </button>
      `).join('');

      el.querySelectorAll('[data-upsell-prod]').forEach(btn => {
        btn.onclick = async () => {
          await tracciaSuggerimento(prodotto.id, btn.dataset.upsellProd, 'accettato');
          chiudiModalUpsell();
          await aggiungiProdotto(btn.dataset.upsellProd, null, true); // skipUpsell=true evita loop
        };
        btn.onmouseenter = () => { btn.style.borderColor = '#0E5A7A'; btn.style.background = '#f0f9ff'; };
        btn.onmouseleave = () => { btn.style.borderColor = '#e5e7eb'; btn.style.background = 'white'; };
      });
    }

    renderProdUpsell('upsell-prodotti-1', prodUp1);
    renderProdUpsell('upsell-prodotti-2', prodUp2);

    modal.style.display = 'flex';
  }

  function chiudiModalUpsell() {
    container.querySelector('#modal-upsell').style.display = 'none';
  }

  container.querySelector('#btn-upsell-chiudi').onclick = chiudiModalUpsell;
  container.querySelector('#btn-upsell-non-int').onclick = async () => {
    // Traccia: non interessato
    chiudiModalUpsell();
  };

  // Chiudi modal upsell cliccando fuori
  container.querySelector('#modal-upsell').addEventListener('click', e => {
    if (e.target === container.querySelector('#modal-upsell')) chiudiModalUpsell();
  });
  container.querySelector('#modal-apertura').addEventListener('click', e => {
    if (e.target === container.querySelector('#modal-apertura')) {
      container.querySelector('#modal-apertura').style.display = 'none';
    }
  });

  // ── Traccia suggerimenti (per analytics futuri) ──
  async function tracciaSuggerimento(prodottoOrigineId, prodottoSuggerito, esito) {
    try {
      await supa().from('upsell_log').insert({
        azienda_id: aziendaId,
        comanda_id: comandaAttiva?.id,
        prodotto_origine_id: prodottoOrigineId,
        prodotto_suggerito_id: prodottoSuggerito,
        esito, // 'accettato' | 'rifiutato'
        cameriere: cameriereAttivo?.nome || null,
        created_at: new Date().toISOString(),
      });
    } catch (_) { /* silent — tabella opzionale */ }
  }

  // ══════════════════════════════════════════
  // RIGHE + TOTALE
  // ══════════════════════════════════════════
  async function aggiornaTotale() {
    const totale = righeComanda
      .filter(r => r.stato !== 'annullato')
      .reduce((s, r) => s + (Number(r.prezzo_snapshot || 0) * Number(r.quantita || 1)), 0);

    if (!comandaAttiva?.id) {
      return totale;
    }

    const { error } = await supa()
      .from('comande')
      .update({ totale })
      .eq('id', comandaAttiva.id);

    if (error) {
      console.warn('aggiornaTotale error:', error);
      return totale;
    }

    comandaAttiva.totale = totale;
    return totale;
  }

  const COLORI_USCITA = ['#0E5A7A','#7c3aed','#16a34a','#dc2626','#f59e0b','#0891b2','#be185d'];

  let _rigaDaMostrare = null;
  function renderRighe() {
    aggiornaBottoneVia();
    const box = container.querySelector('#righe-comanda');
    const righeAttive = righeComanda.filter(r => r.stato !== 'annullato');
    const coperto = righeAttive.find(r => eCoperto(r));
    const piatti = righeAttive.filter(r => !eCoperto(r));
    const statoColori = { 'in_attesa':'#64748b','in_preparazione':'#f59e0b','pronto':'#16a34a','servito':'#94a3b8' };
    const statoLabel  = { 'in_attesa':'⏳','in_preparazione':'🔥','pronto':'✅','servito':'🍽️' };
    const euro = (n) => '€' + Number(n || 0).toFixed(2).replace('.', ',');

    // Uscite: quelle con piatti piu' quella attiva
    const nums = new Set(piatti.map(r => Number(r.uscita_numero || 1)));
    nums.add(Number(uscitaCorrente || 1));
    const elenco = [...nums].sort((a, b) => a - b);
    const chiamata = Number(comandaAttiva?.uscita_chiamata || 0);
    const BTN = 'border:none;border-radius:10px;padding:10px 12px;font-size:14px;font-weight:700;cursor:pointer;';

    let html = '';
    if (coperto) {
      html += `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e5e7eb;font-size:13px;color:#475569;">
        <span>🪑 Coperto × ${coperto.quantita}</span><b>${euro(Number(coperto.prezzo_snapshot) * Number(coperto.quantita))}</b></div>`;
    }
    html += elenco.map(u => {
      const righe = piatti.filter(r => Number(r.uscita_numero || 1) === u);
      const colore = COLORI_USCITA[(u - 1) % COLORI_USCITA.length];
      const attiva = u === Number(uscitaCorrente || 1);
      const daInviare = righe.filter(r => r.stato === 'in_attesa').length;
      const inviate = righe.filter(r => r.stato && r.stato !== 'in_attesa').length;
      const titolo = u === 1 ? 'Prima uscita' : u === 2 ? 'Seconda uscita' : u === 3 ? 'Terza uscita' : `Uscita ${u}`;
      return `
        <div data-uscita-box="${u}" style="border:2px solid ${attiva ? colore : 'transparent'};border-left:4px solid ${colore};border-radius:10px;margin:8px 6px;background:white;">
          <div data-uscita-head="${u}" style="padding:10px 12px;background:${colore}14;display:flex;justify-content:space-between;align-items:center;cursor:pointer;border-radius:8px 8px 0 0;">
            <span style="font-size:13px;font-weight:800;color:${colore};text-transform:uppercase;letter-spacing:.4px;">${titolo}</span>
            ${attiva ? `<span style="background:${colore};color:white;border-radius:6px;padding:2px 8px;font-size:11px;font-weight:700;">QUI I NUOVI PIATTI</span>` : `<span style="font-size:11px;color:#94a3b8;">tocca per aggiungere qui</span>`}
          </div>
          ${righe.length ? righe.map(r => `
            <div data-riga="${r.id}" style="display:flex;align-items:flex-start;gap:6px;padding:8px 8px 8px 4px;border-bottom:1px solid #f1f5f9;">
              <div data-trascina="${r.id}" title="Trascina in un'altra uscita" style="touch-action:none;cursor:grab;padding:6px 6px;color:#94a3b8;font-size:18px;user-select:none;">⠿</div>
              <div style="flex:1;min-width:0;">
              <div data-apri="${r.id}" style="cursor:pointer;">
                <div style="font-size:15px;font-weight:700;color:#0f172a;line-height:1.25;">${r.quantita > 1 ? `<span style="color:${colore};">${r.quantita}×</span> ` : ''}${esc(r.nome_snapshot)}</div>
                ${r.note ? `<div style="font-size:12.5px;color:#b45309;margin-top:2px;">${esc(r.note)}</div>` : ''}
                ${(r.aggiunte || []).length ? `<div style="font-size:12.5px;color:#15803d;">${r.aggiunte.map(a => '+ ' + esc(a.nome)).join(', ')}</div>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;margin-top:6px;justify-content:flex-end;">
              <div style="display:flex;align-items:center;gap:4px;margin-right:auto;">
                <button data-decr="${r.id}" style="width:34px;height:34px;border:1px solid #e5e7eb;border-radius:8px;background:white;cursor:pointer;font-size:18px;">−</button>
                <span style="min-width:22px;text-align:center;font-size:15px;font-weight:700;">${r.quantita}</span>
                <button data-incr="${r.id}" style="width:34px;height:34px;border:1px solid #e5e7eb;border-radius:8px;background:white;cursor:pointer;font-size:18px;">+</button>
              </div>
              <div style="font-size:14px;font-weight:700;color:#0E5A7A;min-width:58px;text-align:right;">${euro(Number(r.prezzo_snapshot || 0) * Number(r.quantita || 1))}</div>
              <span style="color:${statoColori[r.stato] || '#64748b'};font-size:16px;" title="${r.stato}">${statoLabel[r.stato] || '⏳'}</span>
              <button data-annulla="${r.id}" style="background:#fee2e2;border:none;border-radius:8px;width:30px;height:30px;cursor:pointer;font-size:13px;color:#dc2626;">✕</button>
              </div>
              </div>
            </div>`).join('') : `<div style="padding:12px;font-size:13px;color:#94a3b8;">Nessun piatto: tocca i prodotti o trascina qui</div>`}
          <div style="display:flex;gap:6px;flex-wrap:wrap;padding:8px;">
            ${daInviare ? `<span style="font-size:12px;color:#64748b;padding:6px 4px;">⏳ ${daInviare} da inviare</span>` : ''}
            ${inviate && u > 1 && chiamata < u ? `<button data-via-uscita="${u}" style="${BTN}flex:1;background:#7c3aed;color:white;">🔔 Via</button>` : ''}
            ${inviate && (u === 1 || chiamata >= u) ? `<button data-sollecito-uscita="${u}" style="${BTN}flex:1;background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;">⏰ Sollecito</button>` : ''}
          </div>
        </div>`;
    }).join('');
    const totDaInviare = piatti.filter(r => r.stato === 'in_attesa').length;
    html += `<div data-uscita-box="nuova" style="margin:8px 6px 6px;"><button id="btn-nuova-uscita-lista" style="${BTN}width:100%;background:#e0f2fe;color:#0369a1;border:1px dashed #7dd3fc;">＋ Nuova uscita</button></div>`;
    // sempre in vista in fondo alla lista, anche con un ordine lungo
    if (totDaInviare) html += `<div style="position:sticky;bottom:0;z-index:2;background:white;padding:6px 6px 10px;margin:6px 0 0;box-shadow:0 -6px 12px rgba(255,255,255,.95);"><button id="btn-invia-comanda-lista" style="${BTN}width:100%;padding:16px;font-size:17px;background:#16a34a;color:white;">📤 Invia comanda · ${totDaInviare} ${totDaInviare === 1 ? 'piatto' : 'piatti'}</button>
      <div style="font-size:12px;color:#64748b;text-align:center;margin-top:4px;">La cucina riceve tutto; le uscite dopo la prima aspettano il tuo 🔔 Via</div></div>`;
    box.innerHTML = html;
    // Invia anche in alto, sempre in vista: sul tablet il fondo della lista puo' restare fuori schermo
    const invTop = container.querySelector('#btn-invia-cucina');
    if (invTop) { invTop.style.display = totDaInviare ? '' : 'none'; invTop.textContent = '📤 Invia · ' + totDaInviare; }

    box.querySelectorAll('[data-incr]').forEach(btn => btn.onclick = () => cambiaQuantita(btn.dataset.incr, 1));
    box.querySelectorAll('[data-decr]').forEach(btn => btn.onclick = () => cambiaQuantita(btn.dataset.decr, -1));
    box.querySelectorAll('[data-annulla]').forEach(btn => btn.onclick = () => annullaRiga(btn.dataset.annulla));
    box.querySelectorAll('[data-apri]').forEach(el => el.onclick = () => aggiungiNoteRiga(el.dataset.apri));
    box.querySelectorAll('[data-uscita-head]').forEach(el => el.onclick = () => { uscitaCorrente = Number(el.dataset.uscitaHead); aggiornaLabelUscita(); renderRighe(); });
    box.querySelectorAll('[data-invia-uscita]').forEach(b => b.onclick = () => inviaUscita(Number(b.dataset.inviaUscita), false));
    box.querySelectorAll('[data-attendi-uscita]').forEach(b => b.onclick = () => inviaUscita(Number(b.dataset.attendiUscita), true));
    box.querySelectorAll('[data-via-uscita]').forEach(b => b.onclick = () => chiamaUscitaN(Number(b.dataset.viaUscita)));
    box.querySelectorAll('[data-sollecito-uscita]').forEach(b => b.onclick = () => sollecitaUscita(Number(b.dataset.sollecitoUscita)));
    const nu = box.querySelector('#btn-nuova-uscita-lista'); if (nu) nu.onclick = () => nuovaUscita();
    const ic = box.querySelector('#btn-invia-comanda-lista'); if (ic) ic.onclick = () => inviaInCucina();
    // man mano che si ordina la lista scorre sull'ultimo piatto preso
    if (_rigaDaMostrare) {
      const el = box.querySelector('[data-riga="' + _rigaDaMostrare + '"]');
      _rigaDaMostrare = null;
      if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
    box.querySelectorAll('[data-trascina]').forEach(h => attivaTrascinamento(h, box));
  }

  // ── TRASCINA un piatto in un'altra uscita (dito o mouse) ──
  function attivaTrascinamento(maniglia, box) {
    maniglia.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const rigaEl = maniglia.closest('[data-riga]');
      const id = maniglia.dataset.trascina;
      const r = rigaEl.getBoundingClientRect();
      const ghost = rigaEl.cloneNode(true);
      ghost.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;z-index:12000;opacity:.9;background:white;box-shadow:0 10px 30px rgba(0,0,0,.25);border-radius:10px;pointer-events:none;';
      document.body.appendChild(ghost);
      rigaEl.style.opacity = '.3';
      const dy = e.clientY - r.top;
      let bersaglio = null;
      const evidenzia = (el) => {
        box.querySelectorAll('[data-uscita-box]').forEach(b => b.style.outline = '');
        if (el) el.style.outline = '3px dashed #0E5A7A';
      };
      const muovi = (ev) => {
        ghost.style.top = (ev.clientY - dy) + 'px';
        const sotto = document.elementFromPoint(ev.clientX, ev.clientY);
        bersaglio = sotto ? sotto.closest('[data-uscita-box]') : null;
        evidenzia(bersaglio);
      };
      const fine = async () => {
        document.removeEventListener('pointermove', muovi);
        document.removeEventListener('pointerup', fine);
        document.removeEventListener('pointercancel', fine);
        ghost.remove(); rigaEl.style.opacity = ''; evidenzia(null);
        if (!bersaglio) return;
        const dest = bersaglio.dataset.uscitaBox === 'nuova'
          ? Math.max(...righeComanda.map(x => Number(x.uscita_numero || 1)), Number(uscitaCorrente || 1)) + 1
          : Number(bersaglio.dataset.uscitaBox);
        await spostaRigaInUscita(id, dest);
      };
      document.addEventListener('pointermove', muovi);
      document.addEventListener('pointerup', fine);
      document.addEventListener('pointercancel', fine);
    });
  }

  // Sposta il piatto; se nell'uscita c'e' gia' lo stesso piatto (stesse note, non ancora inviato) si uniscono
  async function spostaRigaInUscita(id, dest) {
    const riga = righeComanda.find(r => String(r.id) === String(id));
    if (!riga || Number(riga.uscita_numero || 1) === dest) return;
    const stessa = (a, b) => (a.prodotto_vendita_id ? String(a.prodotto_vendita_id) === String(b.prodotto_vendita_id) : a.nome_snapshot === b.nome_snapshot)
      && (a.note || '') === (b.note || '') && JSON.stringify(a.aggiunte || []) === JSON.stringify(b.aggiunte || [])
      && Number(a.prezzo_snapshot) === Number(b.prezzo_snapshot);
    const gemella = riga.stato === 'in_attesa' && !eCarne(riga) ? righeComanda.find(r => r !== riga && r.stato === 'in_attesa'
      && Number(r.uscita_numero || 1) === dest && stessa(r, riga)) : null;
    if (gemella) {
      const q = Number(gemella.quantita || 1) + Number(riga.quantita || 1);
      await supa().from('comanda_righe').update({ quantita: q }).eq('id', gemella.id);
      await supa().from('comanda_righe').update({ stato: 'annullato', note: [riga.note, 'unita'].filter(Boolean).join(' · ') }).eq('id', riga.id);
      gemella.quantita = q; riga.stato = 'annullato';
      mostraToast('🔗 Unito: ' + q + '× ' + riga.nome_snapshot + ' nella ' + dest + 'ª uscita', 'success');
    } else {
      const { error } = await supa().from('comanda_righe').update({ uscita_numero: dest }).eq('id', riga.id);
      if (error) { mostraToast('Spostamento non riuscito: ' + error.message, 'error'); return; }
      riga.uscita_numero = dest;
      // gia' in cucina: esce il foglio con lo spostamento
      if (riga.stato !== 'in_attesa') stampaComandaReparti([riga], false, { note: '*** SPOSTATO ALLA ' + dest + 'a USCITA ***' });
      mostraToast('↕️ ' + riga.nome_snapshot + ' → ' + dest + 'ª uscita', 'success');
    }
    await aggiornaTotale();
    renderRighe(); renderTotale();
  }

  // Invia in cucina una sola uscita. "Attendi": la cucina la riceve ma aspetta il VIA.
  async function inviaUscita(u, attendi) {
    const righeNuove = righeComanda.filter(r => r.stato === 'in_attesa' && Number(r.uscita_numero || 1) === u);
    if (!righeNuove.length) return;
    for (const r of righeNuove) {
      await supa().from('comanda_righe').update({ stato: 'in_preparazione' }).eq('id', r.id);
      r.stato = 'in_preparazione';
    }
    await supa().from('comande').update({ stato: 'in_corso' }).eq('id', comandaAttiva.id);
    comandaAttiva.stato = 'in_corso';
    renderRighe();
    stampaComandaReparti(righeNuove, false, attendi ? { note: '*** ' + u + 'a USCITA: ATTENDERE IL VIA ***' } : undefined);
    mostraToast((attendi ? '⏸ ' : '✅ ') + righeNuove.length + ' piatti della ' + u + 'ª uscita ' + (attendi ? 'in cucina, in attesa del Via' : 'inviati'), 'success');
    rinviaTimerPin(180000);
  }

  async function chiamaUscitaN(n) {
    if (!comandaAttiva) return;
    const { error } = await supa().from('comande').update({ uscita_chiamata: n }).eq('id', comandaAttiva.id);
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    comandaAttiva.uscita_chiamata = n;
    const righe = righeComanda.filter(r => Number(r.uscita_numero || 1) === n && r.stato && r.stato !== 'in_attesa' && r.stato !== 'annullato');
    stampaComandaReparti(righe, false, { via: n, note: '*** VIA ' + n + 'a USCITA ***' });
    mostraToast('🔔 Via la ' + n + 'ª uscita', 'success');
    renderRighe();
  }

  async function sollecitaUscita(n) {
    const righe = righeComanda.filter(r => Number(r.uscita_numero || 1) === n && r.stato && r.stato !== 'in_attesa' && r.stato !== 'annullato' && !eCoperto(r));
    if (!righe.length) return;
    stampaComandaReparti(righe, false, { note: '*** SOLLECITO ' + n + 'a USCITA ***' });
    mostraToast('⏰ Sollecito della ' + n + 'ª uscita mandato', 'success');
  }

  function renderTotale() {
    const totale = righeComanda
      .filter(r => r.stato !== 'annullato')
      .reduce((s, r) => s + (Number(r.prezzo_snapshot||0) * Number(r.quantita||1)), 0);
    container.querySelector('#comanda-totale').textContent = `€ ${totale.toFixed(2).replace('.',',')}`;
    aggiornaPannelloToggle(totale);
  }

  // Telefono: barra del conto chiusa di default, un tocco la apre/chiude
  function aggiornaPannelloToggle(totale) {
    const btn = container.querySelector('#pannello-toggle');
    if (!btn) return;
    const pann = btn.parentElement;
    const att = righeComanda.filter(r => r.stato !== 'annullato');
    const pezzi = att.reduce((s, r) => s + Number(r.quantita || 1), 0);
    if (totale == null) totale = att.reduce((s, r) => s + (Number(r.prezzo_snapshot||0) * Number(r.quantita||1)), 0);
    const euro = '€ ' + totale.toFixed(2).replace('.', ',');
    const aperto = pann.classList.contains('aperto');
    btn.innerHTML = aperto
      ? '<span>▼ Chiudi conto</span><span>' + euro + '</span>'
      : '<span>🧾 ' + pezzi + (pezzi === 1 ? ' piatto' : ' piatti') + ' · Coperti, ritmo ▲</span><span>' + euro + '</span>';
    if (!btn._ok) {
      btn._ok = true;
      btn.onclick = () => { pann.classList.toggle('aperto'); aggiornaPannelloToggle(); };
    }
  }

  async function cambiaQuantita(rigaId, delta) {
    const riga = righeComanda.find(r => String(r.id) === String(rigaId));
    if (!riga) return;

    // Piatto già mandato in cucina: il "+" non può gonfiare la riga inviata (la cucina non lo saprebbe)
    const giaInviata = riga.stato && riga.stato !== 'in_attesa';
    if (giaInviata && delta > 0) {
      const { data, error } = await supa().from('comanda_righe').insert({
        azienda_id: aziendaId, comanda_id: riga.comanda_id, prodotto_vendita_id: riga.prodotto_vendita_id,
        nome_snapshot: riga.nome_snapshot, prezzo_snapshot: riga.prezzo_snapshot, quantita: delta,
        stato: 'in_attesa', stampante: riga.stampante || 'cucina', cameriere: cameriereAttivo?.nome || null,
        uscita_numero: riga.uscita_numero || 1, note: riga.note || null,
      }).select('*').single();
      if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
      righeComanda.push(data);
      await aggiornaTotale(); renderRighe(); renderTotale();
      mostraToast('➕ Aggiunto: premi Invia per mandarlo in cucina', 'info');
      return;
    }

    const nuova = Number(riga.quantita || 1) + delta;
    if (nuova <= 0) {
      await annullaRiga(rigaId);
      return;
    }

    const { error } = await supa()
      .from('comanda_righe')
      .update({ quantita: nuova })
      .eq('id', rigaId);

    if (error) {
      mostraToast('Errore aggiornamento quantità: ' + error.message, 'error');
      return;
    }

    riga.quantita = nuova;
    await aggiornaTotale();
    renderRighe();
    renderTotale();
    if (giaInviata && delta < 0) stampaVariazione(riga, -delta, 'ANNULLARE');
  }

  // Foglio al reparto per un piatto già inviato: annullo o variazione della nota
  function stampaVariazione(riga, qta, tipo) {
    const r = Object.assign({}, riga, { quantita: qta,
      note: tipo === 'ANNULLARE' ? 'ANNULLARE' : ('VARIAZIONE: ' + (riga.note || '')) });
    stampaComandaReparti([r], false, { note: tipo === 'ANNULLARE' ? '*** ANNULLARE QUESTO PIATTO ***' : '*** VARIAZIONE ***' });
  }

  async function annullaRiga(rigaId) {
    const prima = righeComanda.find(r => String(r.id) === String(rigaId));
    const eraInviata = prima && prima.stato && prima.stato !== 'in_attesa' && prima.stato !== 'annullato';
    const { error } = await supa()
      .from('comanda_righe')
      .update({ stato: 'annullato' })
      .eq('id', rigaId);

    if (error) {
      mostraToast('Errore eliminazione portata: ' + error.message, 'error');
      return;
    }

    const riga = righeComanda.find(r => String(r.id) === String(rigaId));
    if (riga) riga.stato = 'annullato';

    await aggiornaTotale();
    renderRighe();
    renderTotale();
    if (eraInviata) stampaVariazione(prima, Number(prima.quantita || 1), 'ANNULLARE');
  }

  // ── SCHEDA MODIFICA PIATTO ──
  // Le modifiche usate restano in memoria (comande_note_frequenti): prima quelle di QUEL piatto,
  // poi le più usate in generale. "Togli" arriva dagli ingredienti della ricetta quando c'è.
  // Piatti di carne: cottura e peso al tocco
  const COTTURE = ['Al sangue', 'Media al sangue', 'Media', 'Ben cotta'];
  const RE_CARNE_NOME = /fiorentin|bistecc|tagliat|filett|costat|entrecote|hamburger|braciol|t-bone|picanha|chianina|scottadit|agnell|maial|manzo|vitell|controfilett|lombat|tomahawk|carne/i;
  function eCarne(x) {
    if (!x) return false;
    if (RE_CARNE_NOME.test(String(x.nome || x.nome_snapshot || ''))) return true;
    const cats = tutteCategorieVendita.length ? tutteCategorieVendita : categorieVendita;
    const c = x.categoria_vendita_id ? cats.find(k => String(k.id) === String(x.categoria_vendita_id)) : (x.nome_snapshot ? categoriaDiRiga(x) : null);
    return /griglia|carn|brace/i.test(String(c?.nome || ''));
  }

  const NOTE_BASE = ['Senza sale', 'Poco sale', 'Senza glutine', 'Ben cotta', 'Al sangue', 'Senza cipolla', 'Senza aglio', 'Piccante', 'Porzione bimbo', 'Diviso in due'];

  function chiavePiatto(riga) {
    return riga.prodotto_vendita_id ? String(riga.prodotto_vendita_id) : ('nome:' + String(riga.nome_snapshot || '').toLowerCase().trim());
  }

  async function ingredientiRiga(riga) {
    let rid = null;
    if (riga.prodotto_vendita_id) {
      const pv = prodottiVendita.find(p => String(p.id) === String(riga.prodotto_vendita_id));
      rid = pv?.ricetta_id || null;
    } else if (menuGiornoOggi) {
      const v = (menuGiornoOggi.voci || []).find(x => String(x.nome || '').toLowerCase() === String(riga.nome_snapshot || '').toLowerCase());
      rid = v?.ricetta_id || (v ? prodottoPerVoce(v)?.ricetta_id : null) || null;
    }
    if (!rid) return [];
    const { data } = await supa().from('ricetta_ingredienti').select('nome_prodotto, ordine').eq('ricetta_id', rid).order('ordine');
    const visti = new Set();
    return (data || []).map(x => String(x.nome_prodotto || '').trim()).filter(n => {
      const k = n.toLowerCase();
      if (!n || visti.has(k) || /^(acqua|sale fino|sale grosso)$/.test(k)) return false;
      visti.add(k); return true;
    }).slice(0, 10);
  }

  async function aggiungiNoteRiga(rigaId) {
    const riga = righeComanda.find(r => String(r.id) === String(rigaId));
    if (!riga) return;
    const chiave = chiavePiatto(riga);
    const inviata = riga.stato && riga.stato !== 'in_attesa' && riga.stato !== 'annullato';

    const [{ data: freq }, ingredienti] = await Promise.all([
      supa().from('comande_note_frequenti').select('chiave_piatto, testo, usi')
        .eq('azienda_id', aziendaId).in('chiave_piatto', ['', chiave])
        .order('usi', { ascending: false }).order('ultimo_uso', { ascending: false }).limit(60),
      ingredientiRiga(riga),
    ]);
    const vistiF = new Set();
    const prendi = (arr, n) => arr.filter(t => { const k = t.toLowerCase(); if (vistiF.has(k)) return false; vistiF.add(k); return true; }).slice(0, n);
    const togli = ingredienti.map(n => 'Senza ' + n.toLowerCase());
    togli.forEach(t => vistiF.add(t.toLowerCase()));
    const suPiatto = prendi((freq || []).filter(f => f.chiave_piatto === chiave).map(f => f.testo), 8);
    let generali = prendi((freq || []).filter(f => f.chiave_piatto === '').map(f => f.testo), 12);
    if (generali.length < 6) generali = generali.concat(prendi(NOTE_BASE, 10 - generali.length));

    const carneRiga = eCarne(riga.prodotto_vendita_id ? (prodottiVendita.find(p => String(p.id) === String(riga.prodotto_vendita_id)) || riga) : riga);
    const tutteNote = String(riga.note || '').split(',').map(x => x.trim()).filter(Boolean);
    const pesoIniziale = (tutteNote.find(x => /^peso /i.test(x)) || '').replace(/^peso\s*/i, '').replace(/\s*kg$/i, '');
    const scelte = new Set(tutteNote.filter(x => !/^peso /i.test(x)));
    const cottureRiga = carneRiga ? COTTURE : [];
    const tutteChip = new Set([...cottureRiga, ...togli, ...suPiatto, ...generali].map(x => x.toLowerCase()));
    const liberaIniziale = [...scelte].filter(x => !tutteChip.has(x.toLowerCase())).join(', ');
    let uscitaScelta = Number(riga.uscita_numero || 1);

    // Aggiunte a pagamento: quelle della categoria del piatto + quelle già sulla riga
    const catRiga = categoriaDiRiga(riga);
    const aggiunteDisp = [];
    const pushAgg = (a) => { if (a && a.nome && !aggiunteDisp.some(x => x.nome.toLowerCase() === String(a.nome).toLowerCase())) aggiunteDisp.push({ nome: String(a.nome), prezzo: Number(a.prezzo) || 0 }); };
    (Array.isArray(catRiga?.aggiunte) ? catRiga.aggiunte : []).forEach(pushAgg);
    const aggiunteRiga = Array.isArray(riga.aggiunte) ? riga.aggiunte : [];
    aggiunteRiga.forEach(pushAgg);
    const aggScelte = new Set(aggiunteRiga.map(a => String(a.nome).toLowerCase()));
    const euroAgg = (n) => '€ ' + (Number(n) || 0).toFixed(2).replace('.', ',');

    const chip = (t, colore) => `<button type="button" class="nm-chip" data-t="${esc(t)}" style="padding:9px 13px;border-radius:20px;border:1.5px solid #cbd5e1;background:#fff;font-size:13.5px;cursor:pointer;" data-col="${colore}">${esc(t)}</button>`;
    const gruppo = (titolo, arr, colore) => arr.length ? `<div style="font-size:12.5px;font-weight:700;color:#334155;margin:10px 0 6px;">${titolo}</div><div style="display:flex;flex-wrap:wrap;gap:7px;">${arr.map(t => chip(t, colore)).join('')}</div>` : '';

    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:flex-end;justify-content:center;';
    ov.innerHTML = `<div style="background:#fff;border-radius:18px 18px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));width:100%;max-width:520px;max-height:88vh;overflow-y:auto;box-sizing:border-box;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
          <div><div style="font-size:17px;font-weight:700;">${esc(riga.nome_snapshot || 'Piatto')}</div>
          <div style="font-size:12.5px;color:#64748b;">${inviata ? 'Già inviato: salvando esce il foglio VARIAZIONE' : uscitaScelta + 'ª uscita'}</div></div>
          <button type="button" id="nm-x" style="border:none;background:#f1f5f9;border-radius:10px;padding:8px 12px;font-size:15px;cursor:pointer;">✕</button>
        </div>
        ${gruppo('Cottura', cottureRiga, 'cottura')}
        ${carneRiga ? `<div style="font-size:12.5px;font-weight:700;color:#334155;margin:10px 0 6px;">Peso <span style="font-weight:400;color:#94a3b8;">(kg, se si vende a peso)</span></div>
        <input id="nm-peso" value="${esc(pesoIniziale)}" inputmode="decimal" placeholder="es. 1,2" style="width:140px;padding:11px;border:1px solid #cbd5e1;border-radius:10px;font-size:16px;">` : ''}
        ${gruppo('Togli', togli, 'rosso')}
        ${gruppo('Richieste su questo piatto', suPiatto, 'blu')}
        ${gruppo('Richieste frequenti', generali, 'blu')}
        <div style="font-size:12.5px;font-weight:700;color:#334155;margin:12px 0 6px;">Aggiunte a pagamento</div>
        <div id="nm-agg" style="display:flex;flex-wrap:wrap;gap:7px;"></div>
        <div style="display:flex;gap:6px;margin-top:7px;">
          <input id="nm-agg-nome" placeholder="Nuova aggiunta" style="flex:1;min-width:0;padding:9px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;">
          <input id="nm-agg-prezzo" type="number" step="0.5" min="0" inputmode="decimal" placeholder="€" style="width:70px;padding:9px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;">
          <button type="button" id="nm-agg-add" style="padding:9px 13px;border:none;border-radius:10px;background:#16a34a;color:#fff;font-weight:700;cursor:pointer;">＋</button>
        </div>
        <div style="font-size:12.5px;font-weight:700;color:#334155;margin:12px 0 6px;">Nota libera <span style="font-weight:400;color:#94a3b8;">(la prossima volta la trovi tra i pulsanti)</span></div>
        <input id="nm-libera" value="${esc(liberaIniziale)}" placeholder="Scrivi una richiesta…" style="width:100%;box-sizing:border-box;padding:11px;border:1px solid #cbd5e1;border-radius:10px;font-size:15px;">
        ${inviata ? '' : `<div style="font-size:12.5px;font-weight:700;color:#334155;margin:12px 0 6px;">Uscita</div>
        <div style="display:flex;gap:7px;">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="nm-us" data-u="${n}" style="flex:1;padding:10px 0;border-radius:10px;border:1.5px solid #cbd5e1;background:#fff;font-size:14px;font-weight:600;cursor:pointer;">${n}ª</button>`).join('')}</div>`}
        <button type="button" id="nm-salva" style="width:100%;margin-top:16px;padding:14px;border:none;border-radius:12px;background:#0E5A7A;color:#fff;font-weight:700;font-size:15px;cursor:pointer;">Salva modifica</button>
      </div>`;
    document.body.appendChild(ov);

    const disegnaChip = () => {
      ov.querySelectorAll('.nm-chip').forEach(b => {
        const on = [...scelte].some(x => x.toLowerCase() === b.dataset.t.toLowerCase());
        const rosso = b.dataset.col === 'rosso';
        b.style.borderColor = on ? (rosso ? '#dc2626' : '#0E5A7A') : '#cbd5e1';
        b.style.background = on ? (rosso ? '#fef2f2' : '#e0f2fe') : '#fff';
        b.style.color = on ? (rosso ? '#b91c1c' : '#0E5A7A') : '#0f172a';
        b.style.fontWeight = on ? '700' : '400';
      });
      ov.querySelectorAll('.nm-us').forEach(b => {
        const on = Number(b.dataset.u) === uscitaScelta;
        b.style.borderColor = on ? '#7c3aed' : '#cbd5e1';
        b.style.background = on ? '#f5f3ff' : '#fff';
        b.style.color = on ? '#7c3aed' : '#0f172a';
      });
    };
    disegnaChip();
    const disegnaAgg = () => {
      const box = ov.querySelector('#nm-agg');
      box.innerHTML = aggiunteDisp.length ? aggiunteDisp.map((a, i) => {
        const on = aggScelte.has(a.nome.toLowerCase());
        return `<button type="button" data-agg="${i}" style="padding:9px 13px;border-radius:20px;border:1.5px solid ${on ? '#16a34a' : '#bbf7d0'};background:${on ? '#dcfce7' : '#f0fdf4'};color:#15803d;font-size:13.5px;font-weight:${on ? '700' : '500'};cursor:pointer;">+ ${esc(a.nome)} ${euroAgg(a.prezzo)}</button>`;
      }).join('') : '<span style="font-size:12.5px;color:#94a3b8;">Nessuna aggiunta per questa categoria: scrivila qui sotto.</span>';
      box.querySelectorAll('[data-agg]').forEach(b => b.onclick = () => {
        const k = aggiunteDisp[Number(b.dataset.agg)].nome.toLowerCase();
        if (aggScelte.has(k)) aggScelte.delete(k); else aggScelte.add(k);
        disegnaAgg();
      });
    };
    disegnaAgg();
    ov.querySelector('#nm-agg-add').onclick = async () => {
      const nome = String(ov.querySelector('#nm-agg-nome').value || '').trim();
      const prezzo = Number(String(ov.querySelector('#nm-agg-prezzo').value || '0').replace(',', '.')) || 0;
      if (!nome) return;
      pushAgg({ nome, prezzo });
      aggScelte.add(nome.toLowerCase());
      ov.querySelector('#nm-agg-nome').value = ''; ov.querySelector('#nm-agg-prezzo').value = '';
      disegnaAgg();
      // Resta in memoria sulla categoria: la prossima volta è già un pulsante
      if (catRiga && !(catRiga.aggiunte || []).some(a => String(a.nome).toLowerCase() === nome.toLowerCase())) {
        const nuove = (Array.isArray(catRiga.aggiunte) ? catRiga.aggiunte : []).concat([{ nome, prezzo }]);
        const { error } = await supa().from('categorie_vendita').update({ aggiunte: nuove }).eq('id', catRiga.id);
        if (!error) catRiga.aggiunte = nuove;
      }
    };
    ov.querySelectorAll('.nm-chip').forEach(b => b.onclick = () => {
      const esiste = [...scelte].find(x => x.toLowerCase() === b.dataset.t.toLowerCase());
      if (esiste) scelte.delete(esiste);
      else {
        // cottura: una sola
        if (b.dataset.col === 'cottura') COTTURE.forEach(c => { const g = [...scelte].find(x => x.toLowerCase() === c.toLowerCase()); if (g) scelte.delete(g); });
        scelte.add(b.dataset.t);
      }
      disegnaChip();
    });
    ov.querySelectorAll('.nm-us').forEach(b => b.onclick = () => { uscitaScelta = Number(b.dataset.u); disegnaChip(); });
    const chiudi = () => ov.remove();
    ov.onclick = (e) => { if (e.target === ov) chiudi(); };
    ov.querySelector('#nm-x').onclick = chiudi;

    ov.querySelector('#nm-salva').onclick = async () => {
      const libere = String(ov.querySelector('#nm-libera').value || '').split(',').map(x => x.trim()).filter(Boolean);
      const daChip = [...scelte].filter(x => tutteChip.has(x.toLowerCase()));
      const pesoV = String(ov.querySelector('#nm-peso')?.value || '').trim().replace('.', ',');
      const elenco = [...daChip, ...libere, ...(pesoV ? ['Peso ' + pesoV + ' kg'] : [])];
      const nota = elenco.join(', ') || null;
      const upd = { note: nota };
      if (!inviata) upd.uscita_numero = uscitaScelta;
      // Prezzo: base del piatto + aggiunte scelte (le vecchie aggiunte si tolgono prima)
      const nuoveAgg = aggiunteDisp.filter(a => aggScelte.has(a.nome.toLowerCase()));
      const sommaVecchie = aggiunteRiga.reduce((t, a) => t + (Number(a.prezzo) || 0), 0);
      const sommaNuove = nuoveAgg.reduce((t, a) => t + (Number(a.prezzo) || 0), 0);
      const base = Math.max(0, (Number(riga.prezzo_snapshot) || 0) - sommaVecchie);
      const cambiateAgg = JSON.stringify(aggiunteRiga.map(a => a.nome.toLowerCase()).sort()) !== JSON.stringify(nuoveAgg.map(a => a.nome.toLowerCase()).sort());
      upd.aggiunte = nuoveAgg;
      upd.prezzo_snapshot = Math.round((base + sommaNuove) * 100) / 100;
      const btn = ov.querySelector('#nm-salva'); btn.disabled = true; btn.textContent = 'Salvo…';
      const { error } = await supa().from('comanda_righe').update(upd).eq('id', rigaId);
      if (error) { btn.disabled = false; btn.textContent = 'Salva modifica'; mostraToast('Errore: ' + error.message, 'error'); return; }
      const cambiataNota = (riga.note || null) !== nota || cambiateAgg;
      riga.note = nota;
      riga.aggiunte = nuoveAgg;
      riga.prezzo_snapshot = upd.prezzo_snapshot;
      if (!inviata) riga.uscita_numero = uscitaScelta;
      chiudi();
      if (elenco.length) supa().rpc('registra_note_frequenti', { p_azienda: aziendaId, p_piatto: chiave, p_testi: elenco }).then(() => {}, () => {});
      if (inviata && cambiataNota) stampaVariazione(riga, Number(riga.quantita || 1), 'VARIAZIONE');
      if (cambiateAgg) { await aggiornaTotale(); renderTotale(); }
      renderRighe();
    };
  }

  // ══════════════════════════════════════════
  // CROSS-SELL FINE PASTO
  // ══════════════════════════════════════════
  function checkCrossSell() {
    const haSecondo = righeComanda.some(r => {
      const p = prodottiVendita.find(x => String(x.id) === String(r.prodotto_vendita_id));
      const cat = categorieVendita.find(c => String(c.id) === String(p?.categoria_vendita_id));
      return cat && (cat.nome === 'Secondi piatti' || cat.nome === 'La Griglia');
    });
    if (!haSecondo) return;

    const box = container.querySelector('#crosssell-box');
    box.style.display = 'block';
    box.innerHTML = `
      <div style="font-size:12px;color:#64748b;margin-bottom:6px;">Completa il pasto:</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${CROSS_SELL_FINE_PASTO.map(cs => {
          const catObj = categorieVendita.find(c => c.nome === cs.cat);
          if (!catObj) return '';
          return `<button data-cs="${catObj.id}" style="
            background:#f0fdf4;border:1px solid #86efac;border-radius:8px;
            padding:5px 10px;cursor:pointer;font-size:12px;
          ">${cs.msg}</button>`;
        }).join('')}
      </div>
    `;
    box.querySelectorAll('[data-cs]').forEach(btn => {
      btn.onclick = () => {
        categoriaSelezionata = btn.dataset.cs;
        renderCategorieTabs(); renderGrigliaProdotti();
      };
    });
  }

  // ══════════════════════════════════════════
  // INVIA CUCINA + PRECONTO + CHIUDI
  // ══════════════════════════════════════════
  function aggiornaLabelUscita() {
    const badge = container.querySelector('#badge-uscita');
    if (badge) {
      const labels = ['Prima','Seconda','Terza','Quarta','Quinta','Sesta','Settima','Ottava'];
      const label = labels[uscitaCorrente-1] || `Uscita ${uscitaCorrente}`;
      badge.textContent = `🍽️ ${label} uscita`;
    }
  }

  // ── VIA USCITA: il cameriere chiama in cucina la prossima uscita quando il tavolo è pronto ──
  function prossimaUscitaDaChiamare() {
    if (!comandaAttiva) return null;
    const chiamata = Number(comandaAttiva.uscita_chiamata || 1);
    const uscite = righeComanda
      .filter(r => r.stato && r.stato !== 'in_attesa' && r.stato !== 'annullato')
      .map(r => Number(r.uscita_numero || 1))
      .filter(u => u > chiamata);
    return uscite.length ? Math.min(...uscite) : null;
  }

  function aggiornaBottoneVia() {
    const b = container.querySelector('#btn-via-uscita');
    if (!b) return;
    const n = prossimaUscitaDaChiamare();
    b.style.display = n ? '' : 'none';
    if (n) b.textContent = '🔔 Via ' + n + 'ª uscita';
  }

  async function chiamaUscita() {
    const n = prossimaUscitaDaChiamare();
    if (!n || !comandaAttiva) return;
    const b = container.querySelector('#btn-via-uscita');
    if (b) b.disabled = true;
    const { error } = await supa().from('comande').update({ uscita_chiamata: n }).eq('id', comandaAttiva.id);
    if (b) b.disabled = false;
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    comandaAttiva.uscita_chiamata = n;
    const righe = righeComanda.filter(r => Number(r.uscita_numero || 1) === n && r.stato && r.stato !== 'in_attesa' && r.stato !== 'annullato');
    stampaComandaReparti(righe, false, { via: n, note: '*** VIA ' + n + 'a USCITA ***' });
    mostraToast('🔔 Chiamata la ' + n + 'ª uscita in cucina', 'success');
    aggiornaBottoneVia();
  }

  async function inviaInCucina() {
    // Invia TUTTE le righe non ancora inviate, di qualsiasi uscita: la cucina riceve la comanda
    // completa e il foglio la divide per uscite (1a, 2a, …) nell'ordine giusto.
    const righeNuove = righeComanda.filter(r => r.stato === 'in_attesa')
      .sort((x, y) => (x.uscita_numero || 1) - (y.uscita_numero || 1));
    if (!righeNuove.length) {
      mostraToast('Nessun prodotto da inviare', 'warning');
      return;
    }
    for (const r of righeNuove) {
      await supa().from('comanda_righe').update({ stato: 'in_preparazione' }).eq('id', r.id);
      r.stato = 'in_preparazione';
    }
    await supa().from('comande').update({ stato: 'in_corso' }).eq('id', comandaAttiva.id);
    comandaAttiva.stato = 'in_corso';
    renderRighe();
    const uscite = [...new Set(righeNuove.map(r => r.uscita_numero || 1))].sort((x, y) => x - y);
    mostraToast(`✅ Comanda inviata: ${righeNuove.length} piatti` + (uscite.some(u => u > 1) ? ' — le uscite ' + uscite.filter(u => u > 1).join(', ') + ' aspettano il Via' : ''), 'success');
    stampaComandaReparti(righeNuove, false);
    // Tablet condiviso: chi ha inviato puo' passare subito al tavolo dopo senza PIN;
    // se appoggia il tablet, dopo 20" torna al PIN per il collega
    rinviaTimerPin(180000);
  }

  // ── STAMPA COMANDE DI REPARTO (Raspberry del locale → stampanti termiche) ──
  let _stampantiComande = null;
  async function stampantiComande() {
    if (_stampantiComande) return _stampantiComande;
    // Se la sede ha stampanti sue (anche spente) usa solo quelle: le stampanti "senza sede"
    // servono solo alle sedi che non ne hanno, cosi' una comanda non esce nel locale sbagliato.
    const { data } = await supa().from('stampanti_comande').select('id, reparto, ip, porta, larghezza, sede_id, nome, attiva')
      .eq('azienda_id', aziendaId);
    const tutte = data || [];
    const proprie = sedeId ? tutte.filter(s => String(s.sede_id) === String(sedeId)) : [];
    const base = proprie.length ? proprie : tutte.filter(s => !sedeId || !s.sede_id);
    _stampantiComande = base.filter(s => s.attiva);
    return _stampantiComande;
  }

  // Testo stampabile: le termiche non hanno emoji, togliamo tutto cio' che non e' testo latino
  function perStampa(x) {
    return String(x || '').replace(/[^\x20-\x7E\u00A0-\u00FF\u20AC\n]/g, '').replace(/\s+/g, ' ').trim();
  }

  // Nome della prenotazione e cose che ogni reparto deve sapere del tavolo
  // (allergie, bambini, occasione, richieste), piu' le note scritte sulla comanda.
  async function infoPerComanda() {
    let p = null;
    if (comandaAttiva?.prenotazione_id) {
      const { data } = await supa().from('prenotazioni_tavoli')
        .select('cliente_nome, cognome, note, occasione, richieste_speciali')
        .eq('id', comandaAttiva.prenotazione_id).maybeSingle();
      p = data || null;
    }
    const nome = perStampa(p?.cognome || p?.cliente_nome || comandaAttiva?.cliente_cognome || comandaAttiva?.cliente_nome) || null;
    const voci = [];
    if (p?.occasione) voci.push('Occasione: ' + p.occasione);
    [p?.richieste_speciali, p?.note, comandaAttiva?.note].forEach(testo => {
      String(testo || '').split(/\n|;/).forEach(v => voci.push(v));
    });
    const viste = new Set();
    const info = voci.map(perStampa).filter(v => {
      const k = v.toLowerCase();
      if (!v || viste.has(k)) return false;
      viste.add(k); return true;
    });
    return { nome, info };
  }

  // Allergie del tavolo lette dalle note (prenotazione e comanda) -> i 14 allergeni di legge
  const PAROLE_ALLERGENI = {
    'glutine': ['glutin', 'celiac', 'frumento'],
    'crostacei': ['crostace', 'gamber', 'scamp', 'astic', 'aragost', 'granchi'],
    'uova': ['uova', 'uovo'],
    'pesce': ['pesce'],
    'arachidi': ['arachid'],
    'soia': ['soia'],
    'latte': ['latte', 'lattosio', 'latticin'],
    'frutta a guscio': ['frutta a guscio', 'frutta secca', 'noci', 'nocciol', 'mandorl', 'pistacch', 'anacard'],
    'sedano': ['sedano'],
    'senape': ['senape'],
    'sesamo': ['sesamo'],
    'solfiti': ['solfit'],
    'lupini': ['lupin'],
    'molluschi': ['mollusch', 'cozz', 'vongol', 'calamar', 'polp', 'seppi', 'ostric'],
  };
  const normA = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/_/g, ' ').trim();
  function allergeniDaTesto(righeInfo) {
    const testo = ' ' + (righeInfo || []).map(normA).join(' | ') + ' ';
    return Object.keys(PAROLE_ALLERGENI).filter(a => PAROLE_ALLERGENI[a].some(p => testo.includes(p)));
  }
  async function allergeniDeiPiatti(ids) {
    const lista = [...new Set(ids.filter(Boolean))];
    if (!lista.length) return {};
    const { data, error } = await supa().rpc('allergeni_piatti', { p_ids: lista });
    if (error) return {};
    const m = {};
    (data || []).forEach(x => { m[x.prodotto_vendita_id] = { allergeni: (x.allergeni || []).map(normA), censito: !!x.censito }; });
    return m;
  }
  // Per ogni piatto: quali allergie del tavolo contiene, oppure se i suoi allergeni non sono mai stati segnati
  function avvisoAllergeni(allergieTavolo, piatto) {
    if (!allergieTavolo.length) return {};
    if (!piatto || !piatto.censito) return { allergeni_ignoti: true };
    const contiene = allergieTavolo.filter(a => piatto.allergeni.includes(a));
    return contiene.length ? { allergeni_contiene: contiene.map(a => a.toUpperCase()) } : {};
  }

  let _minutaggi = {};
  async function minutaggiProdotti(ids) {
    const mancano = [...new Set(ids.filter(id => id && !(id in _minutaggi)))];
    if (mancano.length) {
      const { data } = await supa().from('prodotti_vendita').select('id, minutaggio_servizio').in('id', mancano);
      mancano.forEach(id => { _minutaggi[id] = null; });
      (data || []).forEach(p => { _minutaggi[p.id] = p.minutaggio_servizio || null; });
    }
    return _minutaggi;
  }

  // Orario previsto di ogni uscita: la prima = adesso + piatto piu' lungo; le successive =
  // uscita prima + tempo medio al tavolo + piatto piu' lungo della nuova. Lo vedono tutti i reparti.
  // Ritmo del tavolo: minuti medi al tavolo tra un'uscita e l'altra. Default per sede, scelta per tavolo.
  const RITMI = [
    { id: 'veloce', etichetta: '⚡ Veloce', stampa: 'VELOCE' },
    { id: 'normale', etichetta: '🕒 Normale', stampa: 'NORMALE' },
    { id: 'relax', etichetta: '🛋️ Relax', stampa: 'RELAX' },
  ];
  let minutiRitmi = { veloce: 10, normale: 15, relax: 25 };
  let _ritmiCaricati = false;
  async function caricaRitmi(forza) {
    if (_ritmiCaricati && !forza) return;
    _ritmiCaricati = true;
    if (!sedeId) return;
    const { data } = await supa().from('sedi').select('ritmo_veloce_min, ritmo_normale_min, ritmo_relax_min').eq('id', sedeId).maybeSingle();
    if (data) minutiRitmi = {
      veloce: data.ritmo_veloce_min || 10, normale: data.ritmo_normale_min || 15, relax: data.ritmo_relax_min || 25,
    };
  }
  function ritmoAttivo() { return comandaAttiva?.ritmo || 'normale'; }
  function renderRitmo() {
    const box = container.querySelector('#comanda-ritmo');
    if (!box) return;
    const att = ritmoAttivo();
    box.innerHTML = RITMI.map(r => `
      <button data-ritmo="${r.id}" style="flex:1;padding:5px 6px;border-radius:8px;cursor:pointer;font-size:13px;
        border:${r.id === att ? '2px solid #0E5A7A' : '1px solid #e5e7eb'};
        background:${r.id === att ? '#e0f2fe' : 'white'};color:${r.id === att ? '#0E5A7A' : '#334155'};font-weight:${r.id === att ? '600' : '400'};">
        ${r.etichetta} <span style="font-size:11px;opacity:.75;">${minutiRitmi[r.id]}'</span></button>`).join('');
    box.querySelectorAll('[data-ritmo]').forEach(b => b.onclick = () => impostaRitmo(b.dataset.ritmo));
    const gear = container.querySelector('#btn-ritmi-impostazioni');
    if (gear) gear.style.display = cameriereAttivo?.ruolo === 'manager' ? '' : 'none';
  }
  async function impostaRitmo(r) {
    if (!comandaAttiva || r === ritmoAttivo()) return;
    const { error } = await supa().from('comande').update({ ritmo: r }).eq('id', comandaAttiva.id);
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    comandaAttiva.ritmo = r;
    renderRitmo();
    mostraToast('Ritmo del tavolo: ' + RITMI.find(x => x.id === r).etichetta + ' (' + minutiRitmi[r] + ' min tra le uscite)', 'success');
  }
  async function salvaRitmiSede() {
    const v = id => Math.max(1, Math.min(120, parseInt(container.querySelector(id).value, 10) || 0));
    const nuovi = { veloce: v('#ritmo-min-veloce'), normale: v('#ritmo-min-normale'), relax: v('#ritmo-min-relax') };
    if (!sedeId) { mostraToast('Scegli prima una sede', 'warning'); return; }
    const { error } = await supa().from('sedi').update({
      ritmo_veloce_min: nuovi.veloce, ritmo_normale_min: nuovi.normale, ritmo_relax_min: nuovi.relax,
    }).eq('id', sedeId);
    if (error) { mostraToast('Errore: ' + error.message, 'error'); return; }
    minutiRitmi = nuovi;
    container.querySelector('#ritmi-impostazioni').style.display = 'none';
    renderRitmo();
    mostraToast('Minuti dei ritmi salvati per la sede', 'success');
  }

  function uscitePreviste(minuti, daUscita) {
    const TEMPO_MEDIO_TAVOLO_MIN = minutiRitmi[ritmoAttivo()] || 15;
    const prep = {};
    (righeComanda || []).filter(r => r.stato !== 'annullato').forEach(r => {
      const u = Number(r.uscita_numero || 1);
      prep[u] = Math.max(prep[u] || 0, Number(minuti[r.prodotto_vendita_id] || 0));
    });
    const uscite = Object.keys(prep).map(Number).filter(u => u >= (daUscita || 1)).sort((a, b) => a - b);
    const out = {};
    let t = Date.now();
    uscite.forEach((u, i) => {
      t += ((i ? TEMPO_MEDIO_TAVOLO_MIN : 0) + prep[u]) * 60000;
      out[u] = new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    });
    return out;
  }

  // La stampante termica non ha emoji ne' apostrofi tipografici: diventavano "??".
  function testoStampa(t) {
    return String(t == null ? '' : t)
      .replace(/[\u2018\u2019\u201A\u201B\u00B4`]/g, "'").replace(/[\u201C\u201D\u201E]/g, '"')
      .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
      .replace(/[^\u0000-\u00FF]/g, '').replace(/\s{2,}/g, ' ').trim();
  }

  async function stampaComandaReparti(righe, ristampa, extra) {
    try {
      const stampanti = await stampantiComande();
      if (!stampanti.length) return; // nessuna stampante configurata: solo schermo cucina
      const tavolo = tavoli.find(t => String(t.id) === String(comandaAttiva?.tavolo_id));
      const { nome: nomeTavolo, info: infoTavolo } = await infoPerComanda();
      const minuti = await minutaggiProdotti(righe.concat(righeComanda || []).map(r => r.prodotto_vendita_id));
      const allergieTavolo = allergeniDaTesto(infoTavolo);
      const allergeniPiatti = allergieTavolo.length ? await allergeniDeiPiatti(righe.map(r => r.prodotto_vendita_id)) : {};
      const previste = uscitePreviste(minuti, extra?.via || Math.min(...righe.map(r => Number(r.uscita_numero || 1))));
      const perReparto = {};
      righe.forEach(r => {
        const rep = r.stampante || 'cucina';
        if (rep === 'nessuna') return;
        const voce = {
          qta: Number(r.quantita || 1), nome: testoStampa(r.nome_snapshot), uscita: r.uscita_numero || 1,
          note: testoStampa([r.note].concat((r.aggiunte || []).map(a => '+ ' + a.nome)).filter(Boolean).join(', ')) || null,
          min: minuti[r.prodotto_vendita_id] || null,
          ...avvisoAllergeni(allergieTavolo, allergeniPiatti[r.prodotto_vendita_id]),
        };
        // stesso piatto, stessa uscita, stesse note: una riga sola con la quantita' sommata
        const lista = (perReparto[rep] = perReparto[rep] || []);
        const gia = lista.find(x => x.nome === voce.nome && x.uscita === voce.uscita && (x.note || '') === (voce.note || '') && !x.allergene && !voce.allergene);
        if (gia) gia.qta += voce.qta; else lista.push(voce);
      });
      const lavori = [];
      Object.keys(perReparto).forEach(rep => {
        const st = stampanti.find(s => s.reparto === rep);
        if (!st) { mostraToast('⚠️ Nessuna stampante per il reparto ' + rep, 'warning'); return; }
        lavori.push({
          azienda_id: aziendaId, sede_id: sedeId || null, stampante_id: st.id,
          stampante_ip: st.ip, stampante_porta: st.porta || 9100, larghezza: st.larghezza || 42,
          tipo: 'comanda', reparto: rep, comanda_uuid: comandaAttiva?.id || null,
          contenuto: {
            tavolo: tavolo?.nome || tavolo?.numero || null, coperti: comandaAttiva?.coperti || null,
            nome: nomeTavolo, info_tavolo: infoTavolo, uscite_previste: previste,
            ritmo: ritmoAttivo() !== 'normale'
              ? { nome: RITMI.find(x => x.id === ritmoAttivo()).stampa, min: minutiRitmi[ritmoAttivo()] } : null,
            cameriere: cameriereAttivo?.nome || null, ristampa: !!ristampa, righe: perReparto[rep],
            note: extra?.note || null,
            via: extra?.via || null,
          },
        });
      });
      if (!lavori.length) return;
      // Solo i tablet assegnati stampano: da telefono la comanda arriva in cucina a schermo, senza foglio
      // tablet assegnati e admin (da qualsiasi dispositivo): decide il database (accoda_stampa)
      const tok = tokenTablet(aziendaId) || '';
      const { data: ins, error } = await supa().rpc('accoda_stampa', { p_token: tok, p_lavori: lavori });
      if (error) {
        const soloTablet = /tablet assegnati/i.test(error.message || '');
        mostraToast(soloTablet ? '🖨 ' + MSG_SOLO_TABLET + ': la comanda è in cucina a schermo' : '⚠️ Comanda non mandata in stampa: ' + error.message, soloTablet ? 'warning' : 'error');
        return;
      }
      // controllo esito dopo qualche secondo: il cameriere deve sapere se un reparto non ha stampato
      setTimeout(async () => {
        const { data: esiti } = await supa().from('coda_stampe').select('id, reparto, stato, errore_msg').in('id', (ins || []).map(x => x.id));
        const ko = (esiti || []).filter(e => e.stato !== 'completato');
        if (ko.length) {
          mostraToast('⚠️ Non stampata in ' + ko.map(e => e.reparto).join(', ') + ' — controlla la stampante', 'error');
        }
      }, 8000);
    } catch (e) {
      console.warn('stampaComandaReparti', e);
    }
  }

  function nuovaUscita() {
    // Verifica che ci siano righe nell'uscita corrente già inviate o almeno una
    const righeUscita = righeComanda.filter(r => r.stato !== 'annullato' && (r.uscita_numero||1) === uscitaCorrente);
    if (!righeUscita.length) {
      mostraToast(`Aggiungi almeno un prodotto all'uscita ${uscitaCorrente} prima di crearne una nuova`, 'warning');
      return;
    }
    uscitaCorrente = Math.max(...righeComanda.filter(r => r.stato !== 'annullato').map(r => Number(r.uscita_numero || 1)), Number(uscitaCorrente || 1)) + 1;
    aggiornaLabelUscita();
    renderRighe();
    const labels = ['Prima','Seconda','Terza','Quarta','Quinta'];
    const label = labels[uscitaCorrente-1] || `Uscita ${uscitaCorrente}`;
    mostraToast(`🍽️ ${label} uscita attiva — aggiungi i prossimi piatti`, 'info');
  }

  // ══════════════════════════════════════════
  // MODAL CONTO — tipo documento + righe editabili
  // ══════════════════════════════════════════
  let _tipoDoc = 'preconto';
  let _righeContoLocali = [];

  function mostraPreconto() { apriModalConto(); }
  function chiudiComanda()   { apriModalConto(); }

  function chiudiModalConto() {
    const modalConto = container.querySelector('#modal-conto');
    if (modalConto) modalConto.style.display = 'none';

    const modalPagamento = container.querySelector('#modal-pagamento');
    if (modalPagamento) modalPagamento.style.display = 'none';
  }

  function apriModalConto() {
    // Aggiorna schermo cliente con righe correnti
    const righeAttive = righeComanda.filter(r => r.stato !== 'annullato');
    const totConto = righeAttive.reduce((s,r) => s + (Number(r.prezzo_snapshot||0)*Number(r.quantita||1)), 0);
    const nomeTavolo = comandaAttiva?.tavolo_nome || comandaAttiva?.tavolo_id || null;
    aggiornaCassaDisplay('aperta', righeAttive, totConto, nomeTavolo, null);
    if (!comandaAttiva) return;
    _righeContoLocali = righeComanda.filter(r => r.stato !== 'annullato').map(r => ({ ...r }));
    _tipoDoc = 'preconto';
    aggiornaTipoDocBtns();
    // Mail per lo scontrino: se il tavolo e' prenotato e la mail c'e', e' gia' scritta
    const campoMail = container.querySelector('#email-scontrino');
    if (campoMail) {
      campoMail.value = '';
      if (comandaAttiva.prenotazione_id) {
        supa().from('prenotazioni_tavoli').select('cliente_email').eq('id', comandaAttiva.prenotazione_id).maybeSingle()
          .then(function (r) { if (r && r.data && r.data.cliente_email && !campoMail.value) campoMail.value = r.data.cliente_email; });
      }
    }

    const tavolo = tavoli.find(t => String(t.id) === String(comandaAttiva.tavolo_id));
    container.querySelector('#conto-tavolo-info').textContent =
      [tavolo?.nome, [comandaAttiva.cliente_nome, comandaAttiva.cliente_cognome].filter(Boolean).join(' ') || null, comandaAttiva.coperti ? `${comandaAttiva.coperti} coperti` : null]
        .filter(Boolean).join(' · ');

    renderContoRighe();
    aggiornaContoTotale();
    // Reset e collegamento sezione promo
    _promoApplicata = null;
    if (_promoPollTimer) clearInterval(_promoPollTimer);
    renderPromoApplicata();
    const stp = container.querySelector('#promo-stato'); if (stp) stp.textContent = '';
    const btnScan = container.querySelector('#btn-scansiona-promo');
    if (btnScan) btnScan.onclick = () => richiediScannerPromo();
    const btnRim = container.querySelector('#btn-promo-rimuovi');
    if (btnRim) btnRim.onclick = () => rimuoviPromo();
    _fiConto = null;
    const btnFi = container.querySelector('#btn-fidelity-conto');
    if (btnFi) {
      btnFi.style.display = 'none';
      btnFi.textContent = '🎁 Tessera fidelity';
      btnFi.onclick = () => apriFidelity('conto', totaleContoLordo(), {
        telefono: comandaAttiva?.cliente_telefono || '', nome: comandaAttiva?.cliente_nome || '', cognome: comandaAttiva?.cliente_cognome || '' });
      caricaFiCfg().then((c) => { if (c.in_cassa) btnFi.style.display = 'block'; });
    }
    container.querySelector('#modal-conto').style.display = 'flex';
  }

  function aggiornaTipoDocBtns() {
    container.querySelectorAll('[data-doc]').forEach(btn => {
      const att = btn.dataset.doc === _tipoDoc;
      btn.style.background   = att ? '#f0f9ff' : 'white';
      btn.style.borderColor  = att ? '#0E5A7A' : '#e5e7eb';
      btn.style.color        = att ? '#0E5A7A' : '#374151';
    });
    container.querySelector('#fattura-box').style.display = _tipoDoc === 'fattura' ? 'block' : 'none';
    const eb = container.querySelector('#email-scontrino-box');
    if (eb) eb.style.display = _tipoDoc === 'scontrino' ? 'block' : 'none';
    const bp = container.querySelector('#btn-apri-pagamento');
    if (bp) bp.textContent = _tipoDoc === 'preconto' ? '📋 Stampa preconto · tieni premuto per chiudere' : '💳 Paga →';
  }

  container.querySelectorAll('[data-doc]').forEach(btn => {
    btn.onclick = () => { _tipoDoc = btn.dataset.doc; aggiornaTipoDocBtns(); };
  });

  container.querySelector('#btn-conto-chiudi-x').onclick = () => {
    container.querySelector('#modal-conto').style.display = 'none';
  };

  function renderContoRighe() {
    const box = container.querySelector('#conto-righe');
    if (!_righeContoLocali.length) {
      box.innerHTML = `<div style="color:#94a3b8;text-align:center;padding:20px;">Nessun prodotto</div>`;
      return;
    }
    box.innerHTML = _righeContoLocali.map((r, i) => `
      <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #f1f5f9;">
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;font-weight:500;color:#0f172a;">${esc(r.nome_snapshot)}</div>
          ${r.note ? `<div style="font-size:11px;color:#94a3b8;">${esc(r.note)}</div>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <button data-conto-decr="${i}" style="width:28px;height:28px;border:1px solid #e5e7eb;border-radius:8px;background:white;cursor:pointer;font-size:15px;color:#374151;">−</button>
          <span style="min-width:22px;text-align:center;font-size:15px;font-weight:700;">${r.quantita}</span>
          <button data-conto-incr="${i}" style="width:28px;height:28px;border:1px solid #e5e7eb;border-radius:8px;background:white;cursor:pointer;font-size:15px;color:#374151;">+</button>
        </div>
        <div style="font-size:15px;font-weight:700;color:#0E5A7A;min-width:64px;text-align:right;">
          €${(Number(r.prezzo_snapshot||0)*Number(r.quantita||1)).toFixed(2).replace('.',',')}
        </div>
        <button data-conto-rm="${i}" style="background:#fee2e2;border:none;border-radius:8px;padding:5px 8px;cursor:pointer;font-size:12px;color:#dc2626;" title="Rimuovi">✕</button>
      </div>
    `).join('');

    box.querySelectorAll('[data-conto-incr]').forEach(btn => {
      btn.onclick = () => { _righeContoLocali[+btn.dataset.contoIncr].quantita++; renderContoRighe(); aggiornaContoTotale(); };
    });
    box.querySelectorAll('[data-conto-decr]').forEach(btn => {
      btn.onclick = () => {
        const i = +btn.dataset.contoDecr;
        if (_righeContoLocali[i].quantita <= 1) _righeContoLocali.splice(i, 1);
        else _righeContoLocali[i].quantita--;
        renderContoRighe(); aggiornaContoTotale();
      };
    });
    box.querySelectorAll('[data-conto-rm]').forEach(btn => {
      btn.onclick = () => { _righeContoLocali.splice(+btn.dataset.contoRm, 1); renderContoRighe(); aggiornaContoTotale(); };
    });
  }

  function aggiornaContoTotale() {
    const base = _righeContoLocali.reduce((s, r) => s + (Number(r.prezzo_snapshot||0) * Number(r.quantita||1)), 0);
    const sconto = _promoApplicata ? Number(_promoApplicata.sconto||0) : 0;
    const tot = Math.max(0, Math.round((base - sconto)*100)/100);
    container.querySelector('#conto-totale-display').textContent = `€ ${tot.toFixed(2).replace('.',',')}`;
    return tot;
  }
  // Totale lordo (senza promo) — base per calcolare lo sconto
  function totaleContoLordo() {
    return _righeContoLocali.reduce((s, r) => s + (Number(r.prezzo_snapshot||0) * Number(r.quantita||1)), 0);
  }

  // Tocco breve su Preconto: stampa e il tavolo resta aperto.
  // Pressione lunga (3 s): chiusura senza scontrino, solo con motivo (addebito, omaggio, personale).
  (function () {
    const btn = container.querySelector('#btn-apri-pagamento');
    let timer = null, lungo = false;
    btn.style.touchAction = 'none';
    btn.style.userSelect = 'none';
    btn.addEventListener('pointerdown', () => {
      if (_tipoDoc !== 'preconto') return;
      lungo = false;
      btn.style.opacity = '0.75';
      timer = setTimeout(() => { lungo = true; btn.style.opacity = ''; apriChiusuraNonFiscale(); }, 3000);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, () => { clearTimeout(timer); btn.style.opacity = ''; }));
    btn.oncontextmenu = (e) => e.preventDefault();
    btn.onclick = async () => {
      if (lungo) { lungo = false; return; }
      if (_tipoDoc === 'preconto') return stampaPrecontoTavolo();
      if (_tipoDoc === 'fattura' && !container.querySelector('#fattura-cf').value.trim()) {
        mostraToast('Inserisci CF/P.IVA per la fattura', 'warning'); return;
      }
      container.querySelector('#modal-conto').style.display = 'none';
      apriModalPagamento();
    };
  })();

  // Fattura: dalla partita IVA il nome si compila da solo (archivio, poi registro UE)
  (function () {
    const cf = container.querySelector('#fattura-cf');
    if (!cf) return;
    cf.addEventListener('change', async () => {
      const v = cf.value.trim().toUpperCase().replace(/\s+/g, '').replace(/^IT/, '');
      if (!/^\d{11}$/.test(v)) return;
      const rag = container.querySelector('#fattura-rag');
      try {
        const { data } = await supa().functions.invoke('cerca-piva', { body: { azienda_id: aziendaId, partita_iva: v } });
        if (data?.ok && data.cliente?.ragione_sociale) {
          rag.value = data.cliente.ragione_sociale;
          mostraToast('✅ ' + data.cliente.ragione_sociale, 'success');
        } else if (data && !data.ok) {
          mostraToast(data.errore || 'Partita IVA non trovata', 'warning');
        }
      } catch (e) { /* si compila a mano */ }
    });
  })();

  function righeFiscaliConto() {
    return _righeContoLocali
      .filter(r => Number(r.prezzo_snapshot || 0) > 0)
      .map(r => {
        const pv = prodottiVendita.find(p => String(p.id) === String(r.prodotto_vendita_id));
        return { descrizione: r.nome_snapshot, quantita: Number(r.quantita || 1), prezzo_unitario: Number(r.prezzo_snapshot || 0), aliquota_iva: Number(pv?.iva ?? 10) };
      });
  }
  function nomeTavoloAttivo() {
    const t = tavoli.find(x => String(x.id) === String(comandaAttiva?.tavolo_id));
    return t?.nome || t?.numero || null;
  }

  async function stampaPrecontoTavolo() {
    if (!comandaAttiva) return;
    mostraToast('⏳ Stampo il preconto…', 'info');
    const r = await emettiPreconto({
      righe: righeFiscaliConto(), totale: totaleConPromo(),
      sconto: _promoApplicata ? Number(_promoApplicata.sconto || 0) : 0,
      numero_tavolo: nomeTavoloAttivo(), coperti: comandaAttiva.coperti, comanda_uuid: comandaAttiva.id,
      azienda: aziendaId, sede: sedeId,
    });
    mostraToast(r.ok ? '✅ Preconto stampato' : '❌ Preconto non stampato: ' + (r.errore || 'errore'), r.ok ? 'success' : 'error');
  }

  function apriChiusuraNonFiscale() {
    if (!comandaAttiva) return;
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9400;display:flex;align-items:center;justify-content:center;';
    const b = 'flex:1;min-width:120px;padding:12px 6px;border:2px solid #e2e8f0;border-radius:12px;background:#fff;font-weight:700;font-size:13px;color:#334155;cursor:pointer;';
    ov.innerHTML =
      '<div style="background:#fff;border-radius:20px;padding:22px;width:min(420px,92vw);">'
      + '<div style="font-weight:800;font-size:18px;">Chiudi il tavolo senza scontrino</div>'
      + '<div style="font-size:12px;color:#64748b;margin:4px 0 12px;">Stampa il preconto e registra il motivo. Se il cliente ha pagato, va fatto lo scontrino.</div>'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap;">'
      + '<button data-m="addebito" style="' + b + '">🏨 Addebito / fattura dopo</button>'
      + '<button data-m="omaggio" style="' + b + '">🎁 Omaggio</button>'
      + '<button data-m="personale" style="' + b + '">🍽️ Personale</button></div>'
      + '<input id="nf-intest" class="input" placeholder="A chi addebitare (nome o azienda) *" style="display:none;width:100%;box-sizing:border-box;margin-top:8px;">'
      + '<div id="nf-msg" style="font-size:13px;min-height:18px;margin:10px 0;color:#b45309;"></div>'
      + '<button id="nf-ok" style="width:100%;padding:13px;border:none;border-radius:12px;background:#b45309;color:#fff;font-weight:700;cursor:pointer;">Chiudi il tavolo</button>'
      + '<button id="nf-no" style="width:100%;margin-top:8px;padding:11px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;color:#64748b;cursor:pointer;">Annulla</button>'
      + '</div>';
    document.body.appendChild(ov);
    let motivo = null, busy = false;
    ov.querySelectorAll('[data-m]').forEach(x => x.onclick = () => {
      motivo = x.dataset.m;
      ov.querySelectorAll('[data-m]').forEach(y => { y.style.borderColor = y === x ? '#0E5A7A' : '#e2e8f0'; y.style.background = y === x ? '#e0f2fe' : '#fff'; });
      ov.querySelector('#nf-intest').style.display = motivo === 'addebito' ? '' : 'none';
    });
    ov.querySelector('#nf-no').onclick = () => { if (!busy) ov.remove(); };
    ov.querySelector('#nf-ok').onclick = async () => {
      const msg = ov.querySelector('#nf-msg');
      if (busy) return;
      if (!motivo) { msg.textContent = 'Scegli il motivo.'; return; }
      const intest = ov.querySelector('#nf-intest').value.trim();
      if (motivo === 'addebito' && !intest) { msg.textContent = 'Scrivi a chi addebitare.'; return; }
      busy = true;
      msg.textContent = '⏳ Chiudo…';
      const esito = await chiudiTavoloNonFiscale(motivo, intest);
      busy = false;
      if (esito) { ov.remove(); } else { msg.textContent = '❌ Chiusura non riuscita, riprova.'; }
    };
  }

  async function chiudiTavoloNonFiscale(motivo, intestatario) {
    const righe = righeFiscaliConto();
    const lordo = Math.round(totaleContoLordo() * 100) / 100;
    const comandaId = comandaAttiva.id;
    const pre = await emettiPreconto({
      righe: righe, totale: lordo, numero_tavolo: nomeTavoloAttivo(), coperti: comandaAttiva.coperti,
      comanda_uuid: comandaId, azienda: aziendaId, sede: sedeId,
      chiusura: ({ addebito: 'ADDEBITO: ' + (intestatario || ''), omaggio: 'OMAGGIO', personale: 'PASTO PERSONALE' })[motivo] || null,
    });
    const { error: e1 } = await supa().from('comande').update({
      stato: 'chiusa', chiusa_at: new Date().toISOString(), totale: lordo,
      metodo_pagamento: 'non_fiscale', tipo_documento: 'preconto',
      cameriere_chiusura: cameriereAttivo?.nome || null,
    }).eq('id', comandaId);
    if (e1) { mostraToast('Errore chiusura: ' + e1.message, 'error'); return false; }
    const { error: e2 } = await supa().from('chiusure_non_fiscali').insert({
      azienda_id: aziendaId, sede_id: sedeId || null, motivo: motivo,
      intestatario: motivo === 'addebito' ? intestatario : null,
      totale: lordo, righe: righe, comanda_uuid: comandaId, canale: 'tavolo',
      operatore_nome: cameriereAttivo?.nome || null,
    });
    if (e2) mostraToast('Tavolo chiuso ma motivo non salvato: ' + e2.message, 'warning');
    await aggiornaCassaDisplay('pagato', [], lordo, null, 'non_fiscale');
    chiudiModalConto();
    comande = comande.filter(c => String(c.id) !== String(comandaId));
    comandaAttiva = null; righeComanda = []; _righeContoLocali = [];
    switchView('tavoli');
    await loadComande();
    renderMapTavoli();
    mostraToast((pre.ok ? '📋 Preconto stampato · ' : '⚠️ Preconto non stampato · ') + 'tavolo chiuso (' + motivo + ')', pre.ok ? 'success' : 'warning');
    return true;
  }

  // ══════════════════════════════════════════
  // MODAL PAGAMENTO — divisione + metodi misti per persona
  // ══════════════════════════════════════════
  const COLORI_PERSONE = ['#0E5A7A','#7c3aed','#16a34a','#dc2626','#f59e0b','#0891b2','#be185d','#4f46e5'];
  const METODI_PAGA = [
    { id: 'contanti', label: '💵 Contanti', color: '#16a34a' },
    { id: 'carta',    label: '💳 Carta',    color: '#3b82f6' },
    { id: 'buoni_pasto', label: '🎫 Buoni pasto', color: '#0891b2' },
    { id: 'bonifico', label: '🏦 Bonifico', color: '#8b5cf6' },
    { id: 'addebito', label: '🏨 Addebito', color: '#f59e0b' },
  ];

  let _divMode    = 'unico';
  let _divPersone = 2;
  let _divAssegnazioni = {}; // rigaIdx → personaIdx (mode piatti)
  let _divMetodi  = {};      // personaIdx → { metodo, ricevuto, riferimento }

  function apriModalPagamento() {
    _divMode = 'unico';
    _divPersone = comandaAttiva?.coperti || 2;
    _divAssegnazioni = {};
    _divMetodi = {};
    aggiornaDivModeBtns();
    aggiornaDivPersoneBtns();
    container.querySelector('#pag-persone-row').style.display = 'none';
    renderPagContenuto();
    container.querySelector('#modal-pagamento').style.display = 'flex';
  }

  function aggiornaDivModeBtns() {
    container.querySelectorAll('[data-divmod]').forEach(btn => {
      const att = btn.dataset.divmod === _divMode;
      btn.style.background  = att ? '#f0f9ff' : 'white';
      btn.style.borderColor = att ? '#0E5A7A' : '#e5e7eb';
      btn.style.color       = att ? '#0E5A7A' : '#374151';
    });
  }

  function aggiornaDivPersoneBtns() {
    container.querySelectorAll('[data-np]').forEach(btn => {
      const att = +btn.dataset.np === _divPersone;
      btn.style.background  = att ? '#0E5A7A' : 'white';
      btn.style.color       = att ? 'white'   : '#374151';
      btn.style.borderColor = att ? '#0E5A7A' : '#e5e7eb';
    });
  }

  container.querySelectorAll('[data-divmod]').forEach(btn => {
    btn.onclick = () => {
      _divMode = btn.dataset.divmod;
      _divAssegnazioni = {}; _divMetodi = {};
      aggiornaDivModeBtns();
      container.querySelector('#pag-persone-row').style.display = _divMode === 'unico' ? 'none' : 'flex';
      renderPagContenuto();
    };
  });

  container.querySelectorAll('[data-np]').forEach(btn => {
    btn.onclick = () => {
      _divPersone = +btn.dataset.np;
      _divAssegnazioni = {}; _divMetodi = {};
      aggiornaDivPersoneBtns(); renderPagContenuto();
    };
  });

  function totPerPersona() {
    const tot = _righeContoLocali.reduce((s, r) => s + (Number(r.prezzo_snapshot||0)*Number(r.quantita||1)), 0);
    if (_divMode === 'unico') return [tot];
    if (_divMode === 'romana') {
      const q = Math.floor(tot / _divPersone * 100) / 100;
      const arr = Array(_divPersone).fill(q);
      arr[_divPersone - 1] = Math.round((tot - q * (_divPersone - 1)) * 100) / 100;
      return arr;
    }
    // per piatto
    const arr = Array(_divPersone).fill(0);
    _righeContoLocali.forEach((r, i) => {
      const p = _divAssegnazioni[i];
      if (p != null) arr[p] += Number(r.prezzo_snapshot||0) * Number(r.quantita||1);
    });
    return arr;
  }

  function renderMetodoPagamento(personaIdx, tot) {
    const sel = _divMetodi[personaIdx] || {};
    return `
      <div style="margin-top:10px;">
        <div style="font-size:11px;font-weight:600;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;">Come paga</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${METODI_PAGA.map(m => `
            <button data-met="${m.id}" data-mp="${personaIdx}" style="
              padding:7px 12px;border:2px solid ${sel.metodo===m.id ? m.color : '#e5e7eb'};
              border-radius:9px;background:${sel.metodo===m.id ? m.color+'18' : 'white'};
              cursor:pointer;font-size:12px;font-weight:600;color:${sel.metodo===m.id ? m.color : '#374151'};
            ">${m.label}</button>
          `).join('')}
        </div>
        ${sel.metodo === 'contanti' ? `
          <div style="display:flex;align-items:center;gap:8px;margin-top:8px;">
            <span style="font-size:13px;color:#64748b;white-space:nowrap;">Ricevuto €</span>
            <input data-ric="${personaIdx}" type="number" step="0.50" value="${sel.ricevuto||''}" placeholder="0,00"
              style="flex:1;padding:7px 10px;border:1px solid #e5e7eb;border-radius:9px;font-size:15px;font-weight:700;text-align:right;">
            <span style="font-size:13px;color:#64748b;white-space:nowrap;">Resto:</span>
            <strong style="font-size:16px;min-width:56px;text-align:right;color:${(sel.ricevuto||0)>=tot?'#16a34a':'#dc2626'};">
              €${Math.max(0,((sel.ricevuto||0)-tot)).toFixed(2).replace('.',',')}
            </strong>
          </div>
        ` : ''}
        ${sel.metodo === 'addebito' ? `
          <input data-add="${personaIdx}" class="input" placeholder="Nome / Stanza / Riferimento azienda"
            value="${sel.riferimento||''}"
            style="width:100%;box-sizing:border-box;margin-top:8px;padding:8px 12px;font-size:13px;">
        ` : ''}
      </div>
    `;
  }

  function renderPagContenuto() {
    const box = container.querySelector('#pag-contenuto');
    const tots = totPerPersona();

    if (_divMode === 'unico') {
      box.innerHTML = `
        <div style="text-align:center;margin-bottom:16px;">
          <div style="font-size:36px;font-weight:800;color:#0E5A7A;">€${tots[0].toFixed(2).replace('.',',')}</div>
          <div style="font-size:13px;color:#64748b;margin-top:4px;">Totale</div>
        </div>
        ${renderMetodoPagamento(0, tots[0])}
      `;
    } else if (_divMode === 'romana') {
      box.innerHTML = `
        <div style="text-align:center;margin-bottom:12px;font-size:13px;color:#64748b;">
          €${tots.reduce((a,b)=>a+b,0).toFixed(2)} ÷ ${_divPersone} =
          <strong style="color:#0E5A7A;">€${tots[0].toFixed(2)} a testa</strong>
        </div>
        ${Array.from({length:_divPersone},(_,p) => `
          <div style="background:#f8fafc;border-radius:14px;padding:14px;margin-bottom:10px;border-left:4px solid ${COLORI_PERSONE[p%COLORI_PERSONE.length]};">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div style="font-size:14px;font-weight:600;color:${COLORI_PERSONE[p%COLORI_PERSONE.length]};">👤 Persona ${p+1}</div>
              <div style="font-size:20px;font-weight:800;">€${tots[p].toFixed(2).replace('.',',')}</div>
            </div>
            ${renderMetodoPagamento(p, tots[p])}
          </div>
        `).join('')}
      `;
    } else {
      // Per piatto
      const nonAss = _righeContoLocali
        .filter((_,i) => _divAssegnazioni[i] == null)
        .reduce((s,r) => s+(Number(r.prezzo_snapshot||0)*Number(r.quantita||1)), 0);

      box.innerHTML = `
        <div style="font-size:12px;color:#64748b;margin-bottom:10px;">Tocca il numero per assegnare ogni piatto a una persona.</div>
        ${_righeContoLocali.map((r,i) => `
          <div style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid #f1f5f9;">
            <div style="flex:1;min-width:0;font-size:13px;font-weight:500;">
              ${esc(r.nome_snapshot)}
              <span style="color:#94a3b8;font-weight:400;"> ×${r.quantita} — €${(Number(r.prezzo_snapshot||0)*r.quantita).toFixed(2)}</span>
            </div>
            <div style="display:flex;gap:4px;">
              ${Array.from({length:_divPersone},(_,p) => `
                <button data-ar="${i}" data-ap="${p}" style="
                  width:30px;height:30px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;
                  border:2px solid ${_divAssegnazioni[i]===p ? COLORI_PERSONE[p%COLORI_PERSONE.length] : '#e5e7eb'};
                  background:${_divAssegnazioni[i]===p ? COLORI_PERSONE[p%COLORI_PERSONE.length] : 'white'};
                  color:${_divAssegnazioni[i]===p ? 'white' : '#374151'};
                ">${p+1}</button>
              `).join('')}
            </div>
          </div>
        `).join('')}
        ${nonAss > 0 ? `<div style="padding:10px;background:#fef3c7;border-radius:10px;margin-top:10px;font-size:13px;color:#92400e;">⚠️ Non assegnato: €${nonAss.toFixed(2)}</div>` : ''}
        ${Array.from({length:_divPersone},(_,p) => tots[p] > 0 ? `
          <div style="background:#f8fafc;border-radius:14px;padding:14px;margin-top:10px;border-left:4px solid ${COLORI_PERSONE[p%COLORI_PERSONE.length]};">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div style="font-size:13px;font-weight:600;color:${COLORI_PERSONE[p%COLORI_PERSONE.length]};">👤 Persona ${p+1}</div>
              <div style="font-size:18px;font-weight:800;">€${tots[p].toFixed(2).replace('.',',')}</div>
            </div>
            ${renderMetodoPagamento(p, tots[p])}
          </div>
        ` : '').join('')}
      `;
    }

    // Binding metodi
    box.querySelectorAll('[data-met]').forEach(btn => {
      btn.onclick = () => {
        const p = +btn.dataset.mp;
        if (!_divMetodi[p]) _divMetodi[p] = {};
        _divMetodi[p].metodo = btn.dataset.met;
        _divMetodi[p].ricevuto = 0; _divMetodi[p].riferimento = '';
        renderPagContenuto();
      };
    });
    box.querySelectorAll('[data-ric]').forEach(inp => {
      inp.oninput = () => {
        const p = +inp.dataset.ric;
        if (!_divMetodi[p]) _divMetodi[p] = {};
        _divMetodi[p].ricevuto = parseFloat(inp.value) || 0;
        renderPagContenuto();
      };
    });
    box.querySelectorAll('[data-add]').forEach(inp => {
      inp.oninput = () => {
        const p = +inp.dataset.add;
        if (!_divMetodi[p]) _divMetodi[p] = {};
        _divMetodi[p].riferimento = inp.value;
      };
    });
    box.querySelectorAll('[data-ar]').forEach(btn => {
      btn.onclick = () => {
        const ri = +btn.dataset.ar, p = +btn.dataset.ap;
        _divAssegnazioni[ri] = _divAssegnazioni[ri] === p ? undefined : p;
        renderPagContenuto();
      };
    });
  }

  container.querySelector('#btn-pag-x').onclick = () => {
    container.querySelector('#modal-pagamento').style.display = 'none';
  };
  container.querySelector('#btn-pag-indietro').onclick = () => {
    container.querySelector('#modal-pagamento').style.display = 'none';
    apriModalConto();
  };

  container.querySelector('#btn-pag-conferma').onclick = async () => {
    const tots = totPerPersona();
    if (_divMode === 'piatti') {
      const nonAss = _righeContoLocali.some((r, i) => Number(r.prezzo_snapshot || 0) > 0 && _divAssegnazioni[i] == null);
      if (nonAss) { mostraToast('Assegna tutti i piatti a una persona prima di chiudere', 'warning'); return; }
    }
    // Valida: ogni persona con importo > 0 deve avere un metodo
    for (let p = 0; p < tots.length; p++) {
      if (tots[p] > 0 && !_divMetodi[p]?.metodo) {
        mostraToast(`Scegli il metodo di pagamento per Persona ${p+1}`, 'warning'); return;
      }
    }
    const metodoPrincipale = _divMetodi[0]?.metodo || 'vario';
    const subConti = _divMode !== 'unico' ? { modo: _divMode, persone: _divPersone, metodi: _divMetodi, assegnazioni: _divAssegnazioni } : null;
    await eseguiChiusuraConto(metodoPrincipale, subConti);
  };

  // ── CASSA DISPLAY (schermo cliente) ──────────────────────────
  async function aggiornaCassaDisplay(stato, righe, totale, tavolo, metodoPagamento) {
    try {
      await supa().from('cassa_display').upsert({
        azienda_id: aziendaId,
        sede_id: sedeId || null,
        comanda_id: comandaAttiva?.id || null,
        stato,
        righe: JSON.stringify(righe || []),
        totale: totale || 0,
        tavolo: tavolo || null,
        metodo_pagamento: metodoPagamento || null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'azienda_id,sede_id' });
    } catch(e) { console.warn('cassa_display:', e); }
  }

  // ── PROMO in cassa ──
  let _promoApplicata = null;   // { id, codice, nome, sconto }
  let _promoPollTimer = null;

  // Richiede l'apertura dello scanner sullo schermo cliente
  async function richiediScannerPromo() {
    const stato = container.querySelector('#promo-stato');
    if (stato) stato.textContent = '📷 In attesa che il cliente inquadri il QR…';
    try {
      await supa().from('cassa_display').upsert({
        azienda_id: aziendaId, sede_id: sedeId || null,
        comanda_id: comandaAttiva?.id || null,
        scanner_richiesto: true, scanner_codice: null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'azienda_id,sede_id' });
    } catch(e) { console.warn('richiediScanner:', e); }
    // Poll del codice letto (lo schermo cliente lo scrive in scanner_codice)
    if (_promoPollTimer) clearInterval(_promoPollTimer);
    let tentativi = 0;
    _promoPollTimer = setInterval(async () => {
      tentativi++;
      if (tentativi > 40) { clearInterval(_promoPollTimer); if (stato) stato.textContent = 'Scanner annullato (tempo scaduto).'; await resetScanner(); return; }
      try {
        const { data } = await supa().from('cassa_display')
          .select('scanner_codice').eq('azienda_id', aziendaId).eq('sede_id', sedeId || null).maybeSingle();
        if (data?.scanner_codice) {
          clearInterval(_promoPollTimer);
          const codice = data.scanner_codice;
          await resetScanner();
          await applicaPromoCodice(codice);
        }
      } catch(e) { /* continua */ }
    }, 1500);
  }

  async function resetScanner() {
    try {
      await supa().from('cassa_display').update({ scanner_richiesto: false, scanner_codice: null })
        .eq('azienda_id', aziendaId).eq('sede_id', sedeId || null);
    } catch(e) {}
  }

  // Applica un codice promo (via Edge Function sicura)
  async function applicaPromoCodice(codice) {
    const stato = container.querySelector('#promo-stato');
    if (stato) stato.textContent = '⏳ Verifica promo…';
    const totaleCorrente = totaleContoLordo();
    try {
      const { data, error } = await supa().functions.invoke('applica-promo', {
        body: { azienda_id: aziendaId, codice, comanda_id: comandaAttiva?.id || null, totale: totaleCorrente }
      });
      if (error) { if (stato) stato.textContent = '❌ Errore verifica promo'; return; }
      if (!data?.ok) { if (stato) stato.textContent = '❌ ' + (data?.errore || 'Promo non valida'); return; }
      _promoApplicata = { id: data.promo.id, codice: data.promo.codice, nome: data.promo.nome, sconto: data.sconto };
      if (stato) stato.textContent = '';
      renderPromoApplicata();
      aggiornaContoTotale();
    } catch(e) {
      if (stato) stato.textContent = '❌ ' + (e?.message || 'Errore');
    }
  }

  function renderPromoApplicata() {
    const box = container.querySelector('#promo-applicata');
    const btn = container.querySelector('#btn-scansiona-promo');
    if (!box) return;
    if (_promoApplicata) {
      box.style.display = 'block';
      const n = container.querySelector('#promo-nome');
      const s = container.querySelector('#promo-sconto-txt');
      if (n) n.textContent = '🎉 ' + (_promoApplicata.nome || _promoApplicata.codice);
      if (s) s.textContent = '− € ' + Number(_promoApplicata.sconto || 0).toFixed(2) + ' di sconto';
      if (btn) btn.style.display = 'none';
    } else {
      box.style.display = 'none';
      if (btn) btn.style.display = 'block';
    }
  }

  function rimuoviPromo() {
    _promoApplicata = null;
    renderPromoApplicata();
    aggiornaContoTotale();
  }

  // Totale del conto tenendo conto della promo (usata anche per i punti)
  function totaleConPromo() {
    const base = totaleContoLordo();
    const sconto = _promoApplicata ? Number(_promoApplicata.sconto || 0) : 0;
    return Math.max(0, Math.round((base - sconto) * 100) / 100);
  }

  // Copia del documento commerciale per mail (Edge Function scontrino-email)
  async function inviaScontrinoMail(comandaId, email, numero) {
    try {
      const { data, error } = await supa().functions.invoke('scontrino-email', {
        body: { comanda_id: comandaId, email: email, numero_documento: numero || null, cameriere: cameriereAttivo?.nome || null },
      });
      if (error || !data?.ok) { mostraToast('⚠️ Scontrino per mail non inviato: ' + (data?.errore || error?.message || 'errore'), 'error'); return; }
      mostraToast('📧 Scontrino inviato a ' + email, 'success');
    } catch (e) { mostraToast('⚠️ Scontrino per mail non inviato', 'error'); }
  }

  async function eseguiChiusuraConto(metodoPagamento, subConti = null) {
    if (!comandaAttiva) return;

    // Sincronizza le modifiche fatte nel modal alle righe reali
    for (const rl of _righeContoLocali) {
      const originale = righeComanda.find(r => String(r.id) === String(rl.id));
      if (originale && originale.quantita !== rl.quantita) {
        await supa().from('comanda_righe').update({ quantita: rl.quantita }).eq('id', rl.id);
        originale.quantita = rl.quantita;
      }
    }
    // Righe rimosse nel modal → annulla
    const idRimasti = new Set(_righeContoLocali.map(r => String(r.id)));
    for (const r of righeComanda.filter(r => r.stato !== 'annullato' && !idRimasti.has(String(r.id)))) {
      await supa().from('comanda_righe').update({ stato: 'annullato' }).eq('id', r.id);
      r.stato = 'annullato';
    }

    const totaleLordo = _righeContoLocali.reduce((s, r) => s + (Number(r.prezzo_snapshot||0)*Number(r.quantita||1)), 0);
    const scontoPromo = _promoApplicata ? Number(_promoApplicata.sconto||0) : 0;
    const totaleFinale = Math.max(0, Math.round((totaleLordo - scontoPromo)*100)/100);

    const aggiornamento = {
      stato: 'chiusa',
      chiusa_at: new Date().toISOString(),
      totale: totaleFinale,
    };
    // Traccia promo sulla comanda (se applicata)
    if (_promoApplicata) {
      aggiornamento.promo_id = _promoApplicata.id;
      aggiornamento.promo_codice = _promoApplicata.codice;
      aggiornamento.promo_sconto = scontoPromo;
    }
    // Colonne opzionali — includo solo se esistono i valori
    if (metodoPagamento) aggiornamento.metodo_pagamento = metodoPagamento;
    if (cameriereAttivo?.nome) aggiornamento.cameriere_chiusura = cameriereAttivo.nome;
    if (subConti) aggiornamento.sub_conti = JSON.stringify(subConti);
    aggiornamento.tipo_documento = _tipoDoc === 'fattura' ? 'fattura' : 'scontrino';
    const _fattCf = (container.querySelector('#fattura-cf')?.value || '').trim().toUpperCase().replace(/\s+/g, '').replace(/^IT/, '');
    const _fattRag = (container.querySelector('#fattura-rag')?.value || '').trim();
    if (_tipoDoc === 'fattura') { aggiornamento.fattura_cf = _fattCf || null; aggiornamento.fattura_ragione_sociale = _fattRag || null; }

    // Documento fiscale: righe a prezzo pieno + sconto promo; pagamenti per persona
    // riproporzionati sul totale scontato (l'agente fa quadrare l'ultimo centesimo).
    const _righeDoc = righeFiscaliConto();
    const _perPersona = totPerPersona();
    const _fatt = totaleLordo > 0 ? totaleFinale / totaleLordo : 1;
    const _pagamenti = _perPersona.map((imp, i) => ({ metodo: (_divMetodi[i]?.metodo || metodoPagamento || 'contanti'), importo: Math.round(imp * _fatt * 100) / 100 }))
      .filter(p => p.importo > 0);
    const _docFiscale = {
      tipo: _tipoDoc === 'fattura' ? 'fattura' : 'scontrino',
      righe: _righeDoc, totale: totaleFinale, sconto: scontoPromo,
      pagamenti: _pagamenti.length ? _pagamenti : [{ metodo: metodoPagamento || 'contanti', importo: totaleFinale }],
      numero_tavolo: nomeTavoloAttivo(), coperti: comandaAttiva.coperti, comanda_uuid: comandaAttiva.id,
      cliente: _tipoDoc === 'fattura' ? { partita_iva: /^\d{11}$/.test(_fattCf) ? _fattCf : null, codice_fiscale: /^\d{11}$/.test(_fattCf) ? null : _fattCf, ragione_sociale: _fattRag } : null,
      azienda: aziendaId, sede: sedeId,
    };

    // Mail per lo scontrino: letta prima che il modulo si chiuda
    const _mailScontrino = _tipoDoc === 'scontrino' && !subConti
      ? (container.querySelector('#email-scontrino')?.value || '').trim() : '';

    const { error: chiusuraError } = await supa()
      .from('comande')
      .update(aggiornamento)
      .eq('id', comandaAttiva.id);

    if (chiusuraError) {
      mostraToast('Errore chiusura conto: ' + chiusuraError.message, 'error');
      return;
    }

    // Aggiorna schermo cliente → PAGATO
    await aggiornaCassaDisplay('pagato', [], totaleFinale, null, metodoPagamento);

    // Conto diviso (per piatto o alla romana): un documento per persona col suo pagamento
    if (subConti && _tipoDoc !== 'fattura' && _righeDoc.length) {
      emettiDocumentiPerPersona({
        modo: _divMode, persone: _divPersone, assegnazioni: Object.assign({}, _divAssegnazioni),
        metodi: JSON.parse(JSON.stringify(_divMetodi)), righe: _righeContoLocali.slice(),
        totaleLordo: totaleLordo, sconto: scontoPromo, tavolo: nomeTavoloAttivo(),
        coperti: comandaAttiva.coperti, comanda: comandaAttiva.id,
      });
    } else
    // Stampa in background: il cameriere non resta bloccato, ma vede l'esito
    if (_righeDoc.length) {
      const _idPerMail = comandaAttiva.id;
      emettiDocumento(_docFiscale).then(r => {
        if (r.ok) mostraToast('🧾 Scontrino ' + (r.numero_documento || '') + ' stampato', 'success');
        else mostraToast('⚠️ Conto chiuso ma scontrino NON stampato: ' + (r.errore || 'errore') + ' — lo trovi in Chiusura cassa', 'error');
        // La copia per mail parte solo dopo che il registratore ha registrato il documento
        if (r.ok && _mailScontrino) inviaScontrinoMail(_idPerMail, _mailScontrino, r.numero_documento);
        // nessuna mail scritta: se il conto viene da una prenotazione con l'email, la copia parte da sola
        else if (r.ok) supa().functions.invoke('scontrino-email', { body: { comanda_id: _idPerMail, numero_documento: r.numero_documento || null, auto: true, cameriere: cameriereAttivo?.nome || null } })
          .then(({ data }) => { if (data && data.a) mostraToast('📧 Copia dello scontrino a ' + data.a, 'success'); }).catch(() => {});
      });
    }

    const _fiPre = { telefono: comandaAttiva.cliente_telefono || '', nome: comandaAttiva.cliente_nome || '', cognome: comandaAttiva.cliente_cognome || '' };
    const comandaChiusaId = comandaAttiva.id;
    chiudiModalConto();

    comande = comande.filter(c => String(c.id) !== String(comandaChiusaId));
    comandaAttiva = null;
    righeComanda = [];
    _righeContoLocali = [];

    switchView('tavoli');
    await loadComande();
    renderMapTavoli();
    mostraToast(`✅ Conto chiuso — €${totaleFinale.toFixed(2)} (${metodoPagamento})`, 'success');

    // Tessera fidelity: se fatta nel conto si danno i punti; se no si propone ora (solo punti, lo scontrino e' uscito)
    const fiFatta = _fiConto; _fiConto = null;
    if (fiFatta) {
      fiRegistra(fiFatta.cliente, totaleFinale)
        .then((r) => mostraToast('🎁 ' + fiFatta.nome + ': +' + (r.bonus + r.punti) + ' punti (totale ' + r.totale + ')', 'success'))
        .catch((e) => mostraToast('⚠️ Punti fidelity non registrati: ' + e.message, 'error'));
    } else {
      caricaFiCfg().then((c) => {
        if (c.in_cassa && c.dopo_conto && (c.usa_punti || c.usa_bonus)) setTimeout(() => apriFidelity('dopo', totaleFinale, _fiPre), 400);
      });
    }
  }

  // ── Uno scontrino per persona ──
  // Per piatto: ognuno i suoi piatti. Alla romana: la sua quota, una riga per aliquota IVA
  // (cosi' i corrispettivi per aliquota restano giusti). Sconto promo diviso in proporzione.
  // Addebito: niente scontrino, preconto col nome e chiusura non fiscale registrata.
  // In sequenza, uno dopo l'altro, per non accavallarsi sulla cassa.
  async function emettiDocumentiPerPersona(d) {
    const cent = x => Math.round(x * 100) / 100;
    const aliq = r => {
      const pv = prodottiVendita.find(p => String(p.id) === String(r.prodotto_vendita_id));
      return Number(pv?.iva ?? 10);
    };
    const conPrezzo = d.righe.map((r, i) => ({ r, i })).filter(x => Number(x.r.prezzo_snapshot || 0) > 0);
    const perAliquota = {};
    conPrezzo.forEach(x => { const a = aliq(x.r); perAliquota[a] = (perAliquota[a] || 0) + Number(x.r.prezzo_snapshot) * Number(x.r.quantita || 1); });
    const aliquote = Object.keys(perAliquota);
    const usato = {};      // per aliquota, quanto gia' messo nelle quote precedenti (romana)
    let scontoUsato = 0;
    const n = d.persone;
    const persone = [];
    for (let p = 0; p < n; p++) {
      let righe = [];
      if (d.modo === 'piatti') {
        righe = conPrezzo.filter(x => d.assegnazioni[x.i] === p).map(x => ({
          descrizione: x.r.nome_snapshot, quantita: Number(x.r.quantita || 1),
          prezzo_unitario: Number(x.r.prezzo_snapshot), aliquota_iva: aliq(x.r),
        }));
      } else {
        aliquote.forEach(a => {
          const tot = perAliquota[a];
          const imp = p === n - 1 ? cent(tot - (usato[a] || 0)) : Math.floor(tot / n * 100) / 100;
          usato[a] = cent((usato[a] || 0) + imp);
          if (imp > 0) righe.push({ descrizione: 'Quota ' + (p + 1) + '/' + n + (d.tavolo ? ' tavolo ' + d.tavolo : ''), quantita: 1, prezzo_unitario: imp, aliquota_iva: Number(a) });
        });
      }
      const lordo = cent(righe.reduce((s, r) => s + r.prezzo_unitario * r.quantita, 0));
      if (lordo <= 0) continue;
      persone.push({ p: p, righe: righe, lordo: lordo });
    }
    persone.forEach((x, k) => {
      x.sconto = d.sconto > 0 ? (k === persone.length - 1 ? cent(d.sconto - scontoUsato) : cent(d.sconto * x.lordo / (d.totaleLordo || 1))) : 0;
      scontoUsato = cent(scontoUsato + x.sconto);
      x.netto = Math.max(0, cent(x.lordo - x.sconto));
    });
    for (const x of persone) {
      const m = d.metodi[x.p] || {};
      const chi = 'Persona ' + (x.p + 1);
      const base = { righe: x.righe, numero_tavolo: d.tavolo, coperti: d.coperti, comanda_uuid: d.comanda, azienda: aziendaId, sede: sedeId };
      if (m.metodo === 'addebito') {
        const pre = await emettiPreconto(Object.assign({}, base, { totale: x.netto, sconto: x.sconto, chiusura: 'ADDEBITO: ' + (m.riferimento || chi) }));
        const { error } = await supa().from('chiusure_non_fiscali').insert({
          azienda_id: aziendaId, sede_id: sedeId || null, motivo: 'addebito', intestatario: m.riferimento || chi,
          totale: x.netto, righe: x.righe, comanda_uuid: d.comanda, canale: 'tavolo', operatore_nome: cameriereAttivo?.nome || null,
        });
        mostraToast(chi + ': ' + (pre.ok ? 'preconto stampato' : 'preconto NON stampato') + ', addebito' + (error ? ' (motivo non salvato)' : ' registrato'), pre.ok && !error ? 'success' : 'warning');
        continue;
      }
      const r = await emettiDocumento(Object.assign({}, base, {
        tipo: 'scontrino', totale: x.netto, sconto: x.sconto,
        pagamenti: [{ metodo: m.metodo || 'contanti', importo: x.netto }],
      }));
      if (r.ok) mostraToast('🧾 ' + chi + ': scontrino ' + (r.numero_documento || '') + ' stampato', 'success');
      else mostraToast('⚠️ ' + chi + ': scontrino NON stampato (' + (r.errore || 'errore') + ') — lo trovi in Chiusura cassa', 'error');
    }
  }

  // ══════════════════════════════════════════
  // TESSERA FIDELITY IN CASSA
  // Si regola in Fidelity › Configurazione › In cassa: accesa/spenta e cosa offre
  // (sconto di benvenuto, punti di iscrizione, punti sul conto), quali dati chiedere e la frase.
  // - nel conto (🎁 Tessera fidelity): lo sconto di benvenuto entra davvero nello scontrino
  // - dopo la chiusura, se non fatta nel conto: solo punti (lo scontrino e' gia' uscito)
  // ══════════════════════════════════════════
  const FI_DEFAULT = { punti_per_euro: 1, sconto_benvenuto_perc: 10, bonus_benvenuto_punti: 50, soglia_argento: 500, soglia_oro: 1500,
    in_cassa: true, usa_sconto: true, usa_bonus: true, usa_punti: true, chiedi_cognome: true, chiedi_email: false, chiedi_nascita: false,
    dopo_conto: true, frase_cassa: null };
  let _fiCfg = null;
  let _fiMode = 'dopo';           // 'conto' | 'dopo'
  let _fiCliente = null;          // cliente trovato per telefono
  let _fiTesseraEsiste = false;   // ha gia' la tessera di questo locale
  let _fiTotale = 0;              // conto lordo (nel conto) o pagato (dopo)
  let _fiConto = null;            // tessera scelta nel conto: { cliente, nome } → punti dopo la chiusura
  const fq = (s) => container.querySelector(s);

  async function caricaFiCfg() {
    try {
      const { data } = await supa().from('fidelity_config').select('*').eq('azienda_id', aziendaId).maybeSingle();
      _fiCfg = Object.assign({}, FI_DEFAULT, data || {});
    } catch (e) { _fiCfg = Object.assign({}, FI_DEFAULT); }
    return _fiCfg;
  }
  const fiPerc = () => Number(_fiCfg?.sconto_benvenuto_perc) || 0;
  // lo sconto di benvenuto vale solo nel conto, se acceso, senza un'altra promo, per chi non ha gia' la tessera
  const fiScontoPossibile = () => _fiMode === 'conto' && _fiCfg.usa_sconto && fiPerc() > 0 && !(_promoApplicata && !_promoApplicata.fidelity);

  async function apriFidelity(mode, totale, pre) {
    await caricaFiCfg();
    _fiMode = mode; _fiTotale = totale; _fiCliente = null; _fiTesseraEsiste = false;
    pre = pre || {};
    const c = _fiCfg;
    const sconto = fiScontoPossibile();
    fq('#fi-popup-sconto').textContent = sconto ? '-' + fiPerc() + '% SUBITO'
      : (c.usa_bonus && Number(c.bonus_benvenuto_punti) > 0) ? '+' + c.bonus_benvenuto_punti + ' punti di benvenuto'
      : c.usa_punti ? 'Accumuli punti a ogni visita' : 'Tessera del locale';
    fq('#fi-popup-sotto').textContent = sconto ? 'sul conto di oggi, per chi fa la tessera' : (c.usa_punti ? c.punti_per_euro + ' punti per ogni €' : '');
    const fraseDef = sconto ? 'Vuole la nostra tessera? Oggi ha subito il ' + fiPerc() + '% di sconto e accumula punti.'
      : 'Vuole la nostra tessera? Accumula punti a ogni visita.';
    fq('#fi-frase').textContent = '"' + String(c.frase_cassa || fraseDef).replace(/\{sconto\}/g, fiPerc() + '%') + '"';
    fq('#fi-popup-tel').value = pre.telefono || '';
    fq('#fi-popup-nome').value = pre.nome || '';
    fq('#fi-popup-cognome').value = pre.cognome || '';
    fq('#fi-popup-email').value = pre.email || '';
    fq('#fi-popup-nascita').value = '';
    fq('#fi-popup-cognome').style.display = c.chiedi_cognome ? 'block' : 'none';
    fq('#fi-popup-email').style.display = c.chiedi_email ? 'block' : 'none';
    fq('#fi-nascita-box').style.display = c.chiedi_nascita ? 'block' : 'none';
    fq('#fi-popup-trovato').style.display = 'none';
    fq('#fi-popup-form-nuovo').style.display = 'none';
    fq('#fi-popup-calcolo').style.display = 'none';
    fq('#fi-popup-msg').textContent = '';
    const btn = fq('#fi-popup-emetti');
    btn.disabled = false;
    btn.textContent = mode === 'conto' ? '✅ Applica al conto' : '✅ Emetti tessera';
    fq('#modal-fidelity').style.display = 'flex';
    if (pre.telefono) fiFindCliente();
  }

  fq('#fi-popup-chiudi').onclick = () => { fq('#modal-fidelity').style.display = 'none'; };
  fq('#fi-popup-salta').onclick = () => { fq('#modal-fidelity').style.display = 'none'; };
  fq('#fi-popup-cerca').onclick = fiFindCliente;
  fq('#fi-popup-tel').addEventListener('keydown', e => { if (e.key === 'Enter') fiFindCliente(); });
  fq('#fi-popup-emetti').onclick = fiConferma;

  async function fiFindCliente() {
    const tel = fq('#fi-popup-tel').value.trim();
    if (!tel) return;
    const { data } = await supa().from('fidelity_clienti').select('*').eq('telefono', tel).maybeSingle();
    _fiCliente = data || null;
    _fiTesseraEsiste = false;
    if (data) {
      const { data: t } = await supa().from('fidelity_tessere').select('id').eq('cliente_id', data.id).eq('azienda_id', aziendaId).maybeSingle();
      _fiTesseraEsiste = !!t;
      fq('#fi-popup-trovato').style.display = 'block';
      fq('#fi-popup-trovato').innerHTML = '✅ <strong>' + esc([data.nome, data.cognome].filter(Boolean).join(' ')) + '</strong> — ' + (data.punti_totali || 0) + ' punti'
        + (_fiTesseraEsiste ? ' · ha già la tessera di questo locale' : ' · nuovo per questo locale');
      fq('#fi-popup-form-nuovo').style.display = 'none';
    } else {
      fq('#fi-popup-trovato').style.display = 'none';
      fq('#fi-popup-form-nuovo').style.display = 'block';
    }
    fiAggiornaCalcolo();
  }

  function fiCalcolo() {
    const c = _fiCfg;
    const sconto = (fiScontoPossibile() && !_fiTesseraEsiste) ? Math.round(_fiTotale * fiPerc()) / 100 : 0;
    const pagato = Math.max(0, _fiTotale - sconto - (_fiMode === 'conto' && _promoApplicata && !_promoApplicata.fidelity ? Number(_promoApplicata.sconto || 0) : 0));
    const bonus = (c.usa_bonus && !_fiTesseraEsiste) ? (Number(c.bonus_benvenuto_punti) || 0) : 0;
    const punti = c.usa_punti ? Math.round((Number(c.punti_per_euro) || 0) * pagato) : 0;
    return { sconto, pagato, bonus, punti };
  }

  function fiAggiornaCalcolo() {
    const k = fiCalcolo();
    const righe = [];
    if (k.sconto) righe.push('💸 Sconto di benvenuto: <strong>€' + k.sconto.toFixed(2) + '</strong> → totale <strong>€' + k.pagato.toFixed(2) + '</strong>');
    if (k.bonus) righe.push('🎁 Punti di benvenuto: <strong>+' + k.bonus + '</strong>');
    if (k.punti) righe.push('⭐ Punti sul conto: <strong>+' + k.punti + '</strong>');
    const el = fq('#fi-popup-calcolo');
    el.style.display = righe.length ? 'block' : 'none';
    el.innerHTML = righe.join('<br>');
  }

  async function fiClienteDaForm() {
    const tel = fq('#fi-popup-tel').value.trim();
    if (!tel) throw new Error('Scrivi il telefono del cliente');
    if (!_fiCliente) {
      // il telefono puo' essere stato scritto senza premere 🔍
      const { data } = await supa().from('fidelity_clienti').select('*').eq('telefono', tel).maybeSingle();
      if (data) { _fiCliente = data; const { data: t } = await supa().from('fidelity_tessere').select('id').eq('cliente_id', data.id).eq('azienda_id', aziendaId).maybeSingle(); _fiTesseraEsiste = !!t; }
    }
    if (_fiCliente) return _fiCliente;
    const nome = fq('#fi-popup-nome').value.trim();
    if (!nome) { fq('#fi-popup-form-nuovo').style.display = 'block'; throw new Error('Scrivi il nome del cliente'); }
    const nuovo = { nome, telefono: tel, punti_totali: 0 };
    if (_fiCfg.chiedi_cognome && fq('#fi-popup-cognome').value.trim()) nuovo.cognome = fq('#fi-popup-cognome').value.trim();
    if (_fiCfg.chiedi_email && fq('#fi-popup-email').value.trim()) nuovo.email = fq('#fi-popup-email').value.trim();
    if (_fiCfg.chiedi_nascita && fq('#fi-popup-nascita').value) nuovo.data_nascita = fq('#fi-popup-nascita').value;
    const { data, error } = await supa().from('fidelity_clienti').insert(nuovo).select().single();
    if (error) throw new Error(error.message);
    _fiCliente = data;
    return data;
  }

  async function fiConferma() {
    const btn = fq('#fi-popup-emetti');
    const msg = fq('#fi-popup-msg');
    const etichetta = btn.textContent;
    btn.disabled = true; btn.textContent = '…';
    try {
      const cliente = await fiClienteDaForm();
      const nome = [cliente.nome, cliente.cognome].filter(Boolean).join(' ');
      if (_fiMode === 'conto') {
        const k = fiCalcolo();
        _fiConto = { cliente, nome };
        if (k.sconto > 0) {
          _promoApplicata = { id: null, codice: 'FIDELITY', nome: 'Tessera fidelity −' + fiPerc() + '%', sconto: k.sconto, fidelity: true };
          renderPromoApplicata();
          aggiornaContoTotale();
        }
        const b = fq('#btn-fidelity-conto');
        if (b) b.textContent = '🎁 Tessera: ' + nome + ' · punti alla chiusura';
        fq('#modal-fidelity').style.display = 'none';
        return;
      }
      const r = await fiRegistra(cliente, _fiTotale);
      msg.innerHTML = '<div style="background:#f0fdf4;border-radius:10px;padding:12px;text-align:left;">'
        + '<div style="font-weight:800;color:#16a34a;margin-bottom:6px;">✅ Tessera di ' + esc(nome) + '</div>'
        + '<div>⭐ Punti: <strong>+' + (r.bonus + r.punti) + '</strong> (totale ' + r.totale + ')</div>'
        + '<div>🏅 Livello: <strong>' + r.livello.charAt(0).toUpperCase() + r.livello.slice(1) + '</strong></div></div>';
      setTimeout(() => { fq('#modal-fidelity').style.display = 'none'; }, 3000);
    } catch (err) {
      msg.innerHTML = '<span style="color:#dc2626;">' + esc(err.message) + '</span>';
    }
    btn.disabled = false; btn.textContent = etichetta;
  }

  // Punti sulla tessera dopo che il conto e' chiuso (pagato = totale dello scontrino)
  async function fiRegistra(cliente, pagato) {
    const c = _fiCfg || await caricaFiCfg();
    const { data: tess } = await supa().from('fidelity_tessere').select('*').eq('cliente_id', cliente.id).eq('azienda_id', aziendaId).maybeSingle();
    const bonus = (c.usa_bonus && !tess) ? (Number(c.bonus_benvenuto_punti) || 0) : 0;
    const punti = c.usa_punti ? Math.round((Number(c.punti_per_euro) || 0) * pagato) : 0;
    const totale = (tess?.punti_locali || 0) + bonus + punti;
    const livello = totale >= (c.soglia_oro || 1500) ? 'oro' : totale >= (c.soglia_argento || 500) ? 'argento' : 'bronzo';
    if (!tess) {
      const { error } = await supa().from('fidelity_tessere').insert({ cliente_id: cliente.id, azienda_id: aziendaId, sede_id: sedeId || null,
        punti_locali: totale, livello, visite: 1, importo_speso: pagato, ultimo_accesso: new Date().toISOString() });
      if (error) throw new Error(error.message);
    } else {
      const { error } = await supa().from('fidelity_tessere').update({ punti_locali: totale, livello, visite: (tess.visite || 0) + 1,
        importo_speso: Math.round(((Number(tess.importo_speso) || 0) + pagato) * 100) / 100, ultimo_accesso: new Date().toISOString() }).eq('id', tess.id);
      if (error) throw new Error(error.message);
    }
    const mov = [];
    if (bonus) mov.push({ cliente_id: cliente.id, azienda_id: aziendaId, tipo: 'benvenuto', punti: bonus, descrizione: 'Bonus iscrizione fidelity' });
    mov.push({ cliente_id: cliente.id, azienda_id: aziendaId, tipo: 'acquisto', punti: punti, importo_speso: pagato, descrizione: 'Conto €' + pagato.toFixed(2) });
    await supa().from('fidelity_movimenti').insert(mov);
    await supa().from('fidelity_clienti').update({ punti_totali: (cliente.punti_totali || 0) + bonus + punti }).eq('id', cliente.id);
    return { bonus, punti, totale, livello };
  }

  // ══════════════════════════════════════════
  // DISPLAY CUCINA
  // ══════════════════════════════════════════
  async function loadCucinaDisplay() {
    const { data: righeIn } = await supa().from('comanda_righe').select('*')
      .eq('azienda_id', aziendaId).eq('stato', 'in_preparazione').eq('stampante', 'cucina').order('created_at');
    const { data: righePronte } = await supa().from('comanda_righe').select('*')
      .eq('azienda_id', aziendaId).eq('stato', 'pronto').eq('stampante', 'cucina').order('created_at');

    const data = [...(righeIn||[]), ...(righePronte||[])];
    const comandaIds = [...new Set(data.map(r => r.comanda_id).filter(Boolean))];
    let tavoliMap = {};
    if (comandaIds.length) {
      const { data: comandeData } = await supa().from('comande').select('id, tavolo_id').in('id', comandaIds);
      const tavoloIds = [...new Set((comandeData||[]).map(c => c.tavolo_id).filter(Boolean))];
      if (tavoloIds.length) {
        const { data: tavoliData } = await supa().from('tavoli').select('id, nome').in('id', tavoloIds);
        const tavMap = {};
        (tavoliData||[]).forEach(t => tavMap[t.id] = t.nome);
        (comandeData||[]).forEach(c => tavoliMap[c.id] = tavMap[c.tavolo_id] || '?');
      }
    }

    const box = container.querySelector('#cucina-righe');
    if (!data?.length) { box.innerHTML = '<div style="color:#64748b;">Nessun ordine in cucina.</div>'; return; }

    box.innerHTML = data.map(r => `
      <div style="background:white;border-radius:12px;padding:14px;border-left:4px solid ${r.stato==='pronto'?'#16a34a':'#f59e0b'};">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="font-size:15px;">${esc(r.nome_snapshot)}</strong>
          <span style="background:${r.stato==='pronto'?'#f0fdf4':'#fef3c7'};padding:3px 8px;border-radius:6px;font-size:12px;">
            ${r.stato === 'pronto' ? '✅ Pronto' : '🔥 In prep.'}
          </span>
        </div>
        <div style="font-size:13px;color:#64748b;">
          Tavolo: <strong>${tavoliMap[r.comanda_id] || '?'}</strong> — Qtà: <strong>${r.quantita}</strong>
          ${r.note ? `— Note: ${esc(r.note)}` : ''}
          ${r.cameriere ? `— ${esc(r.cameriere)}` : ''}
        </div>
        <div style="margin-top:8px;display:flex;gap:6px;">
          ${r.stato === 'in_preparazione' ? `
            <button data-pronto="${r.id}" style="background:#16a34a;color:white;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;font-size:13px;">✅ Pronto</button>
          ` : `
            <button data-servito="${r.id}" style="background:#64748b;color:white;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;font-size:13px;">🍽️ Servito</button>
          `}
        </div>
      </div>
    `).join('');

    box.querySelectorAll('[data-pronto]').forEach(btn => {
      btn.onclick = async () => { await supa().from('comanda_righe').update({ stato: 'pronto' }).eq('id', btn.dataset.pronto); loadCucinaDisplay(); };
    });
    box.querySelectorAll('[data-servito]').forEach(btn => {
      btn.onclick = async () => { await supa().from('comanda_righe').update({ stato: 'servito' }).eq('id', btn.dataset.servito); loadCucinaDisplay(); };
    });
  }

  // ══════════════════════════════════════════
  // CREA SALA / TAVOLO
  // ══════════════════════════════════════════
  async function creaNuovaSala() {
    if (cameriereAttivo?.ruolo !== 'manager' && cameriereAttivo?.ruolo !== 'full') {
      mostraToast('Solo manager e camerieri full possono creare sale', 'error'); return;
    }
    const nome = prompt('Nome sala (es. Interno, Terrazza, Privé):');
    if (!nome?.trim()) return;
    const { data } = await supa().from('sale').insert({ azienda_id: aziendaId, sede_id: sedeId, nome: nome.trim(), attiva: true }).select('*').single();
    if (data) { sale.push(data); renderSaleTabs(); }
  }

  // 🛒 Banco: la cassa per chi paga al volo (caffe', asporto, bar) senza aprire un tavolo vero.
  // Usa un tavolo speciale chiamato "Banco", creato la prima volta e poi riusato.
  async function apriBanco() {
    if (cameriereAttivo?.ruolo === 'limited') { mostraToast('⛔ Non hai il permesso di aprire nuovi tavoli', 'error'); return; }
    if (!sedeId) { mostraToast('Scegli prima la sede', 'error'); return; }
    let banco = tavoli.find(t => /^banco$/i.test(String(t.nome || '').trim()));
    if (!banco) {
      const { data: esiste } = await supa().from('tavoli').select('*')
        .eq('azienda_id', aziendaId).eq('sede_id', sedeId).ilike('nome', 'banco').limit(1);
      banco = (esiste || [])[0] || null;
      if (!banco) {
        const { data, error } = await supa().from('tavoli').insert({
          azienda_id: aziendaId, sede_id: sedeId, sala_id: sale[0]?.id || null,
          nome: 'Banco', coperti_min: 1, coperti_max: 1, attivo: true,
        }).select('*').single();
        if (error) { mostraToast('Errore creazione Banco: ' + error.message, 'error'); return; }
        banco = data;
      }
      tavoli.push(banco);
      renderMapTavoli();
    }
    await apriComanda(banco.id, { coperti: 1 });
  }

  async function creaNuovoTavolo() {
    if (cameriereAttivo?.ruolo !== 'manager' && cameriereAttivo?.ruolo !== 'full') {
      mostraToast('Solo manager e camerieri full possono creare tavoli', 'error'); return;
    }
    const nome = prompt('Numero/nome tavolo:');
    if (!nome?.trim()) return;
    const coperti = parseInt(prompt('Coperti massimi:', '4') || '4');
    const { data } = await supa().from('tavoli').insert({
      azienda_id: aziendaId, sede_id: sedeId,
      sala_id: salaSelezionata || sale[0]?.id || null,
      nome: nome.trim(), coperti_min: 1, coperti_max: coperti, attivo: true,
    }).select('*').single();
    if (data) { tavoli.push(data); renderMapTavoli(); }
  }

  // ══════════════════════════════════════════
  // SWITCH VIEW
  // ══════════════════════════════════════════
  function switchView(view) {
    viewMode = view;
    container.querySelector('#view-pin').style.display = view === 'pin' ? 'flex' : 'none';
    container.querySelector('#view-tavoli').style.display = view === 'tavoli' ? 'block' : 'none';
    container.querySelector('#view-comanda').style.display = view === 'comanda' ? 'flex' : 'none';
    container.querySelector('#view-cucina').style.display = view === 'cucina' ? 'block' : 'none';
  }

  // ══════════════════════════════════════════
  // TOAST NOTIFICATION
  // ══════════════════════════════════════════
  function mostraToast(msg, tipo = 'info') {
    const colori = { success: '#16a34a', error: '#dc2626', warning: '#f59e0b', info: '#0E5A7A' };
    const toast = document.createElement('div');
    toast.style.cssText = `
      position:fixed;bottom:24px;left:50%;transform:translateX(-50%);
      background:${colori[tipo]};color:white;padding:12px 24px;border-radius:12px;
      font-size:14px;font-weight:600;z-index:9999;
      box-shadow:0 4px 20px rgba(0,0,0,0.2);
      animation:fadeIn 0.3s ease;
    `;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  // ══════════════════════════════════════════
  // BINDING EVENTI
  // ══════════════════════════════════════════
  container.querySelector('#btn-view-tavoli').onclick = () => {
    if (!cameriereAttivo) { switchView('pin'); return; }
    switchView('tavoli');
  };
  container.querySelector('#btn-view-cucina').onclick = () => {
    if (!cameriereAttivo) { switchView('pin'); return; }
    switchView('cucina'); loadCucinaDisplay();
  };
  container.querySelector('#btn-refresh').onclick = () => loadAll();
  container.querySelector('#btn-back-tavoli').onclick = () => switchView('tavoli');
  try { document.documentElement.style.overscrollBehavior = 'none'; document.body.style.overscrollBehavior = 'none'; } catch (e) {}
  container.querySelector('#btn-azioni-tavolo').onclick = () => azioniTavolo();

  // ── NUOVE PRENOTAZIONI: avviso con suono sul tablet (funziona senza notifiche del sistema) ──
  let _prenVisteDa = new Date().toISOString();
  const _prenGiaViste = new Set();
  function suonoAvviso() {
    try {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
      const ctx = window.__rfAudio || (window.__rfAudio = new C());
      [0, 0.25, 0.5].forEach((t, k) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = k === 2 ? 1175 : 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.22);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.24);
      });
    } catch (e) {}
  }
  document.addEventListener('pointerdown', () => { try { if (window.__rfAudio && window.__rfAudio.state === 'suspended') window.__rfAudio.resume(); else if (!window.__rfAudio) { const C = window.AudioContext || window.webkitAudioContext; if (C) window.__rfAudio = new C(); } } catch (e) {} }, { passive: true });
  async function controllaNuovePrenotazioni() {
    if (!container.isConnected) { clearInterval(window.__rfPrenTimer); return; }
    try {
      let q = supa().from('prenotazioni_tavoli').select('id, cliente_nome, cognome, coperti, data, ora, canale, note, created_at, stato')
        .eq('azienda_id', aziendaId).gt('created_at', _prenVisteDa).order('created_at', { ascending: true }).limit(20);
      if (sedeId) q = q.eq('sede_id', sedeId);
      const { data } = await q;
      const nuove = (data || []).filter(p => !_prenGiaViste.has(p.id) && !['annullata', 'rifiutata', 'cancellata'].includes(p.stato));
      (data || []).forEach(p => { _prenGiaViste.add(p.id); if (p.created_at > _prenVisteDa) _prenVisteDa = p.created_at; });
      if (!nuove.length) return;
      suonoAvviso();
      const oggi = new Date().toISOString().slice(0, 10);
      if (nuove.some(p => p.data === oggi)) { await loadPrenotazioniOggi(); if (viewMode === 'tavoli') renderMapTavoli(); }
      document.getElementById('avviso-prenotazioni')?.remove();
      const ov = document.createElement('div');
      ov.id = 'avviso-prenotazioni';
      ov.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:13000;width:min(560px,94vw);background:#0E5A7A;color:white;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);padding:16px 18px;';
      const quando = (p) => { const d = new Date(p.data + 'T12:00:00'); return (p.data === oggi ? 'OGGI' : d.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: '2-digit' })) + ' ' + String(p.ora || '').slice(0, 5); };
      ov.innerHTML = '<div style="font-size:13px;font-weight:700;opacity:.85;margin-bottom:6px;">📅 ' + (nuove.length > 1 ? nuove.length + ' NUOVE PRENOTAZIONI' : 'NUOVA PRENOTAZIONE') + '</div>'
        + nuove.map(p => '<div style="font-size:17px;font-weight:800;margin:4px 0;">' + esc([p.cliente_nome, p.cognome].filter(Boolean).join(' ') || 'Cliente') + ' · ' + (p.coperti || '?') + ' pers. · ' + quando(p) + '</div>'
          + (p.note ? '<div style="font-size:13px;opacity:.9;">' + esc(p.note) + '</div>' : '')).join('')
        + '<button style="margin-top:10px;width:100%;padding:12px;border:none;border-radius:10px;background:white;color:#0E5A7A;font-weight:800;font-size:15px;cursor:pointer;">Ho visto</button>';
      ov.querySelector('button').onclick = () => ov.remove();
      document.body.appendChild(ov);
    } catch (e) { /* senza rete si riprova */ }
  }
  clearInterval(window.__rfPrenTimer);
  window.__rfPrenTimer = setInterval(controllaNuovePrenotazioni, 30000);

  // ══════════════════════════════════════════
  // AZIONI SUL TAVOLO: libera, sposta conto, abbina tavolo
  // ══════════════════════════════════════════
  function nomeTavolo(id) { const t = tavoli.find(x => String(x.id) === String(id)); return t ? t.nome : '?'; }
  function chiudiFoglio() { document.getElementById('foglio-tavolo')?.remove(); }
  function foglio(titolo, corpo) {
    chiudiFoglio();
    const ov = document.createElement('div');
    ov.id = 'foglio-tavolo';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = '<div style="background:white;border-radius:16px;width:100%;max-width:560px;max-height:85vh;overflow:auto;padding:18px;">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;"><strong style="font-size:17px;">' + titolo + '</strong>'
      + '<button data-x style="background:#f1f5f9;border:none;width:36px;height:36px;border-radius:10px;cursor:pointer;font-size:16px;">✕</button></div>'
      + corpo + '</div>';
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-x]')) chiudiFoglio(); });
    document.body.appendChild(ov);
    return ov;
  }
  const BTN_AZ = 'display:block;width:100%;text-align:left;padding:14px 16px;margin-bottom:8px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;cursor:pointer;font-size:15px;';

  function azioniTavolo() {
    if (!comandaAttiva) return;
    if (cameriereAttivo?.ruolo === 'limited') { mostraToast('⛔ Non hai il permesso di spostare o liberare tavoli', 'error'); return; }
    const ov = foglio('Tavolo ' + esc(nomeTavolo(comandaAttiva.tavolo_id)),
      '<button data-az="sposta" style="' + BTN_AZ + '">↔️ <b>Sposta conto</b><div style="font-size:12px;color:#64748b;margin-top:2px;">Porta tutta la comanda su un tavolo libero</div></button>'
      + '<button data-az="abbina" style="' + BTN_AZ + '">🔗 <b>Abbina tavolo</b><div style="font-size:12px;color:#64748b;margin-top:2px;">Unisce qui il conto di un altro tavolo occupato</div></button>'
      + '<button data-az="libera" style="' + BTN_AZ + '">🔓 <b>Libera tavolo</b><div style="font-size:12px;color:#64748b;margin-top:2px;">Per un tavolo aperto per sbaglio o rimasto vuoto</div></button>');
    ov.querySelector('[data-az="sposta"]').onclick = () => scegliTavolo('sposta');
    ov.querySelector('[data-az="abbina"]').onclick = () => scegliTavolo('abbina');
    ov.querySelector('[data-az="libera"]').onclick = () => liberaTavolo();
  }

  function scegliTavolo(modo) {
    const occupati = new Set(comande.filter(c => c.tavolo_id).map(c => String(c.tavolo_id)));
    const lista = tavoli.filter(t => String(t.id) !== String(comandaAttiva.tavolo_id) && (modo === 'sposta' ? !occupati.has(String(t.id)) : occupati.has(String(t.id))));
    const titolo = modo === 'sposta' ? 'Sposta su quale tavolo libero?' : 'Quale tavolo unire a questo?';
    if (!lista.length) { mostraToast(modo === 'sposta' ? 'Nessun tavolo libero' : 'Nessun altro tavolo occupato', 'warning'); return; }
    const ov = foglio(titolo, '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px;">'
      + lista.map(t => {
          const c = comande.find(x => String(x.tavolo_id) === String(t.id));
          return '<button data-t="' + t.id + '" style="padding:12px 6px;border-radius:12px;cursor:pointer;border:2px solid ' + (c ? '#dc2626' : '#22c55e') + ';background:' + (c ? '#fee2e2' : '#f0fdf4') + ';">'
            + '<div style="font-weight:800;font-size:16px;">' + esc(t.nome) + '</div>'
            + (c ? '<div style="font-size:11px;color:#dc2626;">€' + Number(c.totale || 0).toFixed(2) + '</div>' : '<div style="font-size:11px;color:#64748b;">libero</div>')
            + '</button>';
        }).join('') + '</div>');
    ov.querySelectorAll('[data-t]').forEach(b => {
      b.onclick = () => (modo === 'sposta' ? spostaConto(b.dataset.t) : abbinaTavolo(b.dataset.t));
    });
  }

  // Sposta conto: la comanda (piatti, coperti, conto) passa sul tavolo scelto
  async function spostaConto(tavoloId) {
    const da = nomeTavolo(comandaAttiva.tavolo_id), a = nomeTavolo(tavoloId);
    const gia = comande.find(c => String(c.tavolo_id) === String(tavoloId));
    if (gia) { mostraToast('Il tavolo ' + a + ' è occupato: usa Abbina tavolo', 'warning'); return; }
    const { error } = await supa().from('comande').update({ tavolo_id: tavoloId }).eq('id', comandaAttiva.id);
    if (error) { mostraToast('Spostamento non riuscito: ' + error.message, 'error'); return; }
    comandaAttiva.tavolo_id = tavoloId;
    const loc = comande.find(c => String(c.id) === String(comandaAttiva.id)); if (loc) loc.tavolo_id = tavoloId;
    chiudiFoglio();
    mostraToast('↔️ Conto spostato dal tavolo ' + da + ' al ' + a, 'success');
    await apriComanda(tavoloId);
  }

  // Abbina: piatti e coperti dell'altro tavolo passano qui, l'altro tavolo si libera
  async function abbinaTavolo(tavoloId) {
    const altra = comande.find(c => String(c.tavolo_id) === String(tavoloId));
    if (!altra) return;
    const qui = nomeTavolo(comandaAttiva.tavolo_id), li = nomeTavolo(tavoloId);
    if (!confirm('Unire il conto del tavolo ' + li + ' (€' + Number(altra.totale || 0).toFixed(2) + ') al tavolo ' + qui + '?\nIl tavolo ' + li + ' si libera.')) return;
    const { error: e1 } = await supa().from('comanda_righe').update({ comanda_id: comandaAttiva.id }).eq('comanda_id', altra.id);
    if (e1) { mostraToast('Unione non riuscita: ' + e1.message, 'error'); return; }
    const coperti = Number(comandaAttiva.coperti || 0) + Number(altra.coperti || 0);
    await supa().from('comande').update({ coperti: coperti }).eq('id', comandaAttiva.id);
    await supa().from('comande').update({
      stato: 'chiusa', totale: 0, chiusa_at: new Date().toISOString(),
      note: [altra.note, 'Unito al tavolo ' + qui].filter(Boolean).join(' · '),
      cameriere_chiusura: cameriereAttivo?.nome || null,
    }).eq('id', altra.id);
    comande = comande.filter(c => String(c.id) !== String(altra.id));
    comandaAttiva.coperti = coperti;
    await loadRigheComanda(comandaAttiva.id);
    await aggiornaTotale();
    chiudiFoglio();
    mostraToast('🔗 Tavolo ' + li + ' unito al ' + qui, 'success');
    await apriComanda(comandaAttiva.tavolo_id);
  }

  // Libera: solo se non ci sono piatti da pagare (altrimenti si passa dal Conto o si sposta/abbina)
  async function liberaTavolo() {
    // Il coperto automatico non conta: un tavolo aperto per sbaglio ha solo quello
    const attive = righeComanda.filter(r => r.stato !== 'annullato' && !eCoperto(r));
    const tot = attive.reduce((s, r) => s + Number(r.prezzo_snapshot || 0) * Number(r.quantita || 1), 0);
    if (attive.length && tot > 0) {
      chiudiFoglio();
      mostraToast('Il tavolo ha ' + attive.length + ' piatti per €' + tot.toFixed(2) + ': chiudilo con Conto, oppure spostalo o abbinalo', 'warning');
      return;
    }
    const nome = nomeTavolo(comandaAttiva.tavolo_id);
    if (!confirm('Liberare il tavolo ' + nome + '?\nNessun conto e nessuna stampa.')) return;
    // annulla coperto e righe a zero rimaste, così il tavolo non finisce negli incassi
    const daAnnullare = righeComanda.filter(r => r.stato !== 'annullato').map(r => r.id);
    if (daAnnullare.length) await supa().from('comanda_righe').update({ stato: 'annullato' }).in('id', daAnnullare);
    const { error } = await supa().from('comande').update({
      stato: 'chiusa', chiusa_at: new Date().toISOString(), totale: 0,
      note: [comandaAttiva.note, 'Liberato senza conto'].filter(Boolean).join(' · '),
      cameriere_chiusura: cameriereAttivo?.nome || null,
    }).eq('id', comandaAttiva.id);
    if (error) { mostraToast('Non riuscito: ' + error.message, 'error'); return; }
    comande = comande.filter(c => String(c.id) !== String(comandaAttiva.id));
    comandaAttiva = null; righeComanda = [];
    chiudiFoglio();
    mostraToast('🔓 Tavolo ' + nome + ' libero', 'success');
    switchView('tavoli');
    renderMapTavoli();
  }
  container.querySelector('#btn-invia-cucina').onclick = () => inviaInCucina();
  container.querySelector('#btn-ritmi-impostazioni').onclick = () => {
    const box = container.querySelector('#ritmi-impostazioni');
    container.querySelector('#ritmo-min-veloce').value = minutiRitmi.veloce;
    container.querySelector('#ritmo-min-normale').value = minutiRitmi.normale;
    container.querySelector('#ritmo-min-relax').value = minutiRitmi.relax;
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
  };
  container.querySelector('#btn-ritmi-salva').onclick = () => salvaRitmiSede();
  // note e coperti del tavolo restano sulla comanda: le note finiscono in INFO TAVOLO sulle stampe
  container.querySelector('#comanda-note').addEventListener('change', async e => {
    if (!comandaAttiva) return;
    const note = e.target.value.trim() || null;
    const { error } = await supa().from('comande').update({ note }).eq('id', comandaAttiva.id);
    if (!error) comandaAttiva.note = note;
  });
  container.querySelector('#comanda-coperti').addEventListener('change', async e => {
    if (!comandaAttiva) return;
    const coperti = Math.max(1, parseInt(e.target.value, 10) || 1);
    const { error } = await supa().from('comande').update({ coperti }).eq('id', comandaAttiva.id);
    if (!error) { comandaAttiva.coperti = coperti; await aggiornaCopertoRiga(coperti); }
  });
  container.querySelector('#btn-via-uscita').onclick = () => chiamaUscita();
  container.querySelector('#btn-nuova-uscita').onclick = () => nuovaUscita();
  container.querySelector('#btn-preconto').onclick = () => mostraPreconto();
  container.querySelector('#btn-chiudi-comanda').onclick = () => chiudiComanda();
  container.querySelector('#btn-nuova-sala').onclick = () => creaNuovaSala();
  container.querySelector('#btn-nuovo-tavolo').onclick = () => creaNuovoTavolo();
  // 💶 Cassa: vendita al banco diretta (Cassa libera, scheda Banco), senza aprire un tavolo
  container.querySelector('#btn-cassa').onclick = () => { window.location.hash = '#/cassa-libera?modo=banco'; };
  container.querySelector('#search-prodotto').addEventListener('input', e => renderGrigliaProdotti(e.target.value));

  // ── AGGIORNAMENTO AUTOMATICO (realtime) ──────────────────────────
  // Quando un piatto viene segnato esaurito/disponibile, o aggiunto/tolto
  // dal menu — da qualunque altra schermata (Prodotti, Menu Builder) — la
  // griglia comande si aggiorna da sola, senza bisogno di ricaricare la pagina.
  let realtimeDebounce = null;
  function scheduleRicaricaProdotti() {
    clearTimeout(realtimeDebounce);
    realtimeDebounce = setTimeout(async () => {
      await Promise.all([loadProdotti(), loadCategorie()]);
      renderGrigliaProdotti(container.querySelector('#search-prodotto')?.value || '');
    }, 400);
  }

  const realtimeChannel = supa()
    .channel('comande-live-' + aziendaId)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'prodotti_vendita', filter: `azienda_id=eq.${aziendaId}` }, scheduleRicaricaProdotti)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_voci', filter: `azienda_id=eq.${aziendaId}` }, scheduleRicaricaProdotti)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categorie_vendita', filter: `azienda_id=eq.${aziendaId}` }, scheduleRicaricaProdotti)
    .subscribe();

  // Chiudi la sottoscrizione quando si esce dalla pagina (cambio rotta/ricarica)
  window.addEventListener('hashchange', function chiudiRealtime() {
    supa().removeChannel(realtimeChannel);
    window.removeEventListener('hashchange', chiudiRealtime);
  });

  setInterval(() => {
    if (viewMode === 'cucina') loadCucinaDisplay();
    else if (viewMode === 'tavoli') { loadComande().then(renderMapTavoli); }
  }, 30000);

  // ── Altezza: la shell parte sotto l'header dell'app, quindi 100vh la faceva uscire dallo schermo
  //    (totale e categorie finivano sotto). La misuro sullo spazio visibile reale.
  const shell = container.querySelector('.comande-shell');
  const adattaAltezza = () => {
    if (!shell || !shell.isConnected) { window.removeEventListener('resize', adattaAltezza); return; }
    const top = Math.max(0, shell.getBoundingClientRect().top + window.scrollY);
    shell.style.height = Math.max(320, window.innerHeight - top) + 'px';
  };
  adattaAltezza();
  setTimeout(adattaAltezza, 300);
  window.addEventListener('resize', adattaAltezza);
  let _piantinaPrima = null;
  window.addEventListener('resize', () => {
    const ora = !(window.matchMedia ? window.matchMedia('(max-width: 760px)').matches : window.innerWidth <= 760);
    if (_piantinaPrima !== null && ora !== _piantinaPrima && viewMode === 'tavoli') renderMapTavoli();
    _piantinaPrima = ora;
  });

  // ── Start: con la mail personale si entra diretto, il PIN serve solo sui telefoni condivisi ──
  switchView('pin');
  await loadAll();
  const chiSono = utenteDaMailPersonale();
  if (chiSono) accediConPin(chiSono);
}

function esc(s) {
  return String(s||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#039;");
}
