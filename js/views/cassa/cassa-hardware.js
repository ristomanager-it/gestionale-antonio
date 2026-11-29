// ============================================================================
// cassa-hardware.js — Scheletro integrazione hardware di cassa
// ----------------------------------------------------------------------------
// Due responsabilità, entrambe come SCHELETRO pronto da collegare:
//   1) Pagamento elettronico Tap-to-Pay (SumUp / Revolut / Nexi)
//   2) Scontrino fiscale sul registratore telematico Epson FP-81 II RT
//
// Ogni funzione è progettata per funzionare anche SENZA hardware collegato
// (modalità "simulazione"): restituisce un esito coerente così la cassa è
// testabile subito. Quando colleghi il provider/stampante, si sostituisce
// solo il corpo della funzione contrassegnato con  >>> COLLEGARE QUI <<<.
// ============================================================================

// ---------------------------------------------------------------------------
// CONFIGURAZIONE — questi valori arriveranno dalle impostazioni azienda/sede
// ---------------------------------------------------------------------------
const CASSA_CONFIG = {
  // Provider pagamento: 'sumup' | 'revolut' | 'nexi' | 'nessuno'
  paymentProvider: 'nessuno',
  // Modalità simulazione scontrino: true = numero finto, nessuna scrittura in
  // coda_fiscale. L'IP/porta della stampante non sono più qui: vengono letti
  // da stampanti_fiscali (tabella azienda/sede) al momento dell'emissione.
  simulazione: false,
};

// Permette di sovrascrivere la config leggendo dalle impostazioni della sede
export function configuraCassa(overrides = {}) {
  Object.assign(CASSA_CONFIG, overrides);
  return { ...CASSA_CONFIG };
}

// ============================================================================
// 1) PAGAMENTO ELETTRONICO — Tap to Pay
// ============================================================================
//
// Flusso previsto: la cassa chiama avviaPagamentoCarta(importo) → il lettore
// (o il telefono in Tap-to-Pay) attende l'avvicinamento della carta → ritorna
// l'esito. Qui è tutto simulato; l'aggancio reale dipende dal provider.
//
// SumUp:    SDK mobile "SumUp Card Reader" o "Tap to Pay on iPhone/Android".
// Revolut:  Revolut Reader SDK / Tap to Pay.
// Nexi/SIA: SoftPOS.
//
// Tutti richiedono: account business del provider + registrazione app + SDK
// nativo (non pura web). In web/PWA la strada tipica è il deep-link all'app
// del provider passando l'importo, con ritorno via URL scheme.
// ---------------------------------------------------------------------------

/**
 * Avvia un pagamento con carta (tap).
 * @param {number} importo - importo in euro
 * @param {object} opts - { descrizione, riferimento }
 * @returns {Promise<{ok:boolean, transazione_id?:string, metodo:string, importo:number, simulato:boolean, errore?:string}>}
 */
export async function avviaPagamentoCarta(importo, opts = {}) {
  const euro = Number(importo) || 0;
  if (euro <= 0) return { ok: false, metodo: 'carta', importo: euro, simulato: true, errore: 'Importo non valido' };

  // Modalità simulazione: conferma immediata, così la cassa è testabile.
  if (CASSA_CONFIG.simulazione || CASSA_CONFIG.paymentProvider === 'nessuno') {
    await _attesa(600); // finto tempo di lettura carta
    return {
      ok: true,
      transazione_id: 'SIM-' + Date.now(),
      metodo: 'carta',
      importo: euro,
      simulato: true,
    };
  }

  // >>> COLLEGARE QUI <<<  — integrazione reale per provider
  try {
    switch (CASSA_CONFIG.paymentProvider) {
      case 'sumup':
        return await _pagaSumUp(euro, opts);
      case 'revolut':
        return await _pagaRevolut(euro, opts);
      case 'nexi':
        return await _pagaNexi(euro, opts);
      default:
        return { ok: false, metodo: 'carta', importo: euro, simulato: false, errore: 'Provider non configurato' };
    }
  } catch (e) {
    return { ok: false, metodo: 'carta', importo: euro, simulato: false, errore: String(e?.message || e) };
  }
}

// --- Stub provider (da implementare quando colleghi l'account) --------------
async function _pagaSumUp(euro, opts) {
  // Esempio deep-link SumUp (app installata sul dispositivo cassa):
  //   sumupmerchant://pay/1.0?amount=EURO&currency=EUR&title=DESCRIZIONE&callback=CALLBACK
  // In una PWA si apre l'app e si torna via callback URL. In nativo si usa l'SDK.
  throw new Error('SumUp non ancora collegato (stub)');
}
async function _pagaRevolut(euro, opts) {
  // Revolut Reader SDK / Tap to Pay: richiede SDK nativo + account business.
  throw new Error('Revolut non ancora collegato (stub)');
}
async function _pagaNexi(euro, opts) {
  // Nexi SoftPOS: SDK nativo.
  throw new Error('Nexi non ancora collegato (stub)');
}

// ============================================================================
// 2) SCONTRINO FISCALE — Epson FP-81 II RT via coda_fiscale
// ============================================================================
//
// La RT sta sulla rete locale della sede; questa pagina gira su HTTPS
// (GitHub Pages), quindi un fetch diretto browser→stampante verrebbe
// bloccato (mixed content) e comunque non funzionerebbe da remoto. Il
// flusso reale è:
//   1) L'app inserisce una riga in coda_fiscale con stato 'in_coda'
//   2) Un agente sul Raspberry della sede fa polling su coda_fiscale, monta
//      il comando XML e lo invia a fpmate.cgi sulla stampante (porta 80)
//   3) L'agente riscrive la riga con stato 'stampato'/'errore' + numero
//      documento
//   4) Questa funzione fa polling sulla riga finché non cambia stato
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 1200;
const POLL_TIMEOUT_MS = 20000;

/**
 * Emette lo scontrino/documento commerciale.
 * @param {object} doc - {
 *    righe: [{descrizione, quantita, prezzo_unitario, aliquota_iva}],
 *    totale, pagamenti: [{metodo, importo}], sconto, azienda, sede
 * }
 * @returns {Promise<{ok:boolean, numero_documento?:string, simulato:boolean, errore?:string}>}
 */
export async function emettiScontrinoFiscale(doc) {
  return emettiDocumento(Object.assign({}, doc, { tipo: doc?.tipo || 'scontrino' }));
}

// Preconto: documento NON fiscale, stesso canale (coda_fiscale → Raspberry)
export async function emettiPreconto(doc) {
  // Se il locale ha una termica per i preconti (Configurazione › Stampanti comande, reparto "preconto")
  // il preconto esce lì e non consuma la carta della stampante fiscale.
  try {
    const supabase = window.supabaseClient || window.supabase;
    const aziendaId = doc?.azienda;
    if (aziendaId && !CASSA_CONFIG.simulazione) {
      const { data: st } = await supabase.from('stampanti_comande').select('id, ip, porta, larghezza, sede_id, attiva')
        .eq('azienda_id', aziendaId).eq('reparto', 'preconto');
      // Preconto della sede se ne ha uno (anche spento); quello "senza sede" solo per chi non ne ha
      const tutte = st || [];
      const proprie = doc?.sede ? tutte.filter(x => String(x.sede_id) === String(doc.sede)) : [];
      const scelta = (proprie.length ? proprie : tutte.filter(x => !x.sede_id)).find(x => x.attiva);
      if (scelta) return await precontoSuTermica(scelta, doc);
    }
  } catch (e) { /* ripiego sulla stampante fiscale */ }
  return emettiDocumento(Object.assign({}, doc, { tipo: 'preconto' }));
}

// Copia di cortesia della fattura fatta in cassa: solo sulla termica dei preconti.
// Non va mai sulla stampante fiscale: li' uscirebbe un documento che sembra uno scontrino.
export async function emettiCortesia(doc) {
  if (CASSA_CONFIG.simulazione) { await _attesa(300); return { ok: true, simulato: true }; }
  try {
    const supabase = window.supabaseClient || window.supabase;
    const { data: st } = await supabase.from('stampanti_comande').select('id, ip, porta, larghezza, sede_id, attiva')
      .eq('azienda_id', doc.azienda).eq('reparto', 'preconto');
    const tutte = st || [];
    const proprie = doc?.sede ? tutte.filter(x => String(x.sede_id) === String(doc.sede)) : [];
    const scelta = (proprie.length ? proprie : tutte.filter(x => !x.sede_id)).find(x => x.attiva);
    if (!scelta) return { ok: false, simulato: false, errore: 'Nessuna stampante dei preconti attiva: la copia di cortesia non esce' };
    return await precontoSuTermica(scelta, doc);
  } catch (e) { return { ok: false, simulato: false, errore: String(e && e.message || e) }; }
}

// Stampanti termiche e registratore non hanno emoji ne' apostrofi tipografici (uscivano "??")
export function testoStampa(t) {
  return String(t == null ? '' : t)
    .replace(/[\u2018\u2019\u201A\u201B\u00B4`]/g, "'").replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
    .replace(/[^\u0000-\u00FF]/g, '').replace(/\s{2,}/g, ' ').trim();
}

async function precontoSuTermica(st, doc) {
  const supabase = window.supabaseClient || window.supabase;
  // righe uguali (stesso piatto e prezzo) in una riga sola con la quantita' sommata
  const righe = [];
  (Array.isArray(doc?.righe) ? doc.righe : []).forEach(r => {
    const v = { descrizione: testoStampa(r.descrizione || ''), quantita: Number(r.quantita) || 1, prezzo_unitario: Number(r.prezzo_unitario) || 0 };
    const g = righe.find(x => x.descrizione === v.descrizione && x.prezzo_unitario === v.prezzo_unitario);
    if (g) g.quantita += v.quantita; else righe.push(v);
  });
  const tok = tokenTablet(doc.azienda) || ''; // admin: stampa anche senza tablet assegnato (lo controlla accoda_stampa)
  const { data: ins, error } = await supabase.rpc('accoda_stampa', { p_token: tok, p_lavori: [{
    azienda_id: doc.azienda, sede_id: doc.sede || null, stampante_id: st.id,
    stampante_ip: st.ip, stampante_porta: st.porta || 9100, larghezza: st.larghezza || 42,
    tipo: 'preconto', reparto: 'preconto', comanda_uuid: doc.comanda_uuid || null,
    contenuto: { tavolo: doc.numero_tavolo || null, coperti: doc.coperti || null, righe: righe,
                 totale: Number(doc.totale) || 0, sconto: Number(doc.sconto) || 0,
                 chiusura: doc.chiusura || null, cortesia: doc.cortesia || null },
  }] });
  const riga = Array.isArray(ins) ? ins[0] : null;
  if (error || !riga) return { ok: false, simulato: false, errore: 'Coda stampa: ' + (error?.message || 'errore') };
  // il preconto conta anche come "preconto stampato" per la pianta della cassa
  if (doc.comanda_uuid) {
    supabase.rpc('accoda_fiscale', { p_token: tok, p_record: {
      azienda_id: doc.azienda, sede_id: doc.sede || null, tipo_documento: 'preconto', righe: righe,
      totale: Number(doc.totale) || 0, stato: 'completato', numero_scontrino: 'PRECONTO-TERMICA',
      comanda_uuid: doc.comanda_uuid, stampante_ip: st.ip, stampante_porta: st.porta || 9100,
    } }).then(() => {});
  }
  const scadenza = Date.now() + 12000;
  while (Date.now() < scadenza) {
    await _attesa(700);
    const { data } = await supabase.from('coda_stampe').select('stato, errore_msg').eq('id', riga.id).single();
    if (data?.stato === 'completato') return { ok: true, numero_documento: 'PRECONTO', simulato: false };
    if (data?.stato === 'errore') return { ok: false, simulato: false, errore: data.errore_msg || 'Stampante preconti' };
  }
  return { ok: false, simulato: false, errore: 'Timeout: controlla la stampante dei preconti e il Raspberry' };
}

/**
 * Documento generico verso la stampante fiscale.
 * doc.tipo: 'scontrino' | 'fattura' | 'preconto'
 * doc.pagamenti: [{metodo, importo}] — metodi: contanti, carta, buoni_pasto, bonifico, addebito
 * doc.sconto: sconto promo in euro sul subtotale (le righe restano a prezzo pieno)
 * doc.cliente: { partita_iva, codice_fiscale, ragione_sociale } per fattura
 */
export async function emettiDocumento(doc) {
  const righe = Array.isArray(doc?.righe) ? doc.righe : [];
  if (!righe.length) return { ok: false, simulato: false, errore: 'Nessuna riga da stampare' };

  // Simulazione: numero documento finto, nessuna stampa reale.
  // Lascio true di default: va sbloccata a mano quando si vuole davvero
  // testare l'emissione reale dalla cassa (configuraCassa({simulazione:false})).
  if (CASSA_CONFIG.simulazione) {
    await _attesa(400);
    return {
      ok: true,
      numero_documento: 'SIM-' + new Date().toISOString().slice(0,10).replace(/-/g,'') + '-' + Math.floor(Math.random()*9999),
      simulato: true,
    };
  }

  const supabase = window.supabaseClient || window.supabase;
  const aziendaId = doc?.azienda;
  const sedeId = doc?.sede || null;
  if (!aziendaId) return { ok: false, simulato: false, errore: 'Azienda mancante' };

  // Stampante fiscale attiva: prima cerco quella specifica della sede,
  // poi in fallback quella registrata a livello azienda (sede_id null,
  // es. "Tutte le sedi").
  // Se la sede ha una sua stampante fiscale (anche spenta) non si ripiega su quella "senza sede":
  // lo scontrino andrebbe sulla cassa (e sulla partita IVA) di un altro locale.
  let stampante = null;
  let sedeHaRT = false;
  if (sedeId) {
    const { data } = await supabase
      .from('stampanti_fiscali')
      .select('ip, porta, attiva')
      .eq('azienda_id', aziendaId)
      .eq('sede_id', sedeId);
    sedeHaRT = (data || []).length > 0;
    stampante = (data || []).find(x => x.attiva) || null;
  }
  if (!stampante && !sedeHaRT) {
    const { data } = await supabase
      .from('stampanti_fiscali')
      .select('ip, porta')
      .eq('azienda_id', aziendaId)
      .is('sede_id', null)
      .eq('attiva', true)
      .limit(1)
      .maybeSingle();
    stampante = data;
  }
  if (!stampante) {
    return { ok: false, simulato: false, errore: 'Nessuna stampante fiscale attiva configurata per questa sede' };
  }

  const righeDb = righe.map(r => ({
    descrizione: testoStampa(r.descrizione || ''),
    quantita: Number(r.quantita) || 1,
    prezzo_unitario: Number(r.prezzo_unitario) || 0,
    aliquota_iva: Number(r.aliquota_iva ?? 10),
  }));
  const pagamenti = (Array.isArray(doc?.pagamenti) ? doc.pagamenti : [])
    .map(p => ({ metodo: String(p.metodo || 'contanti'), importo: Math.round((Number(p.importo) || 0) * 100) / 100 }))
    .filter(p => p.importo > 0);
  const metodoPagamento = pagamenti.length > 1 ? 'vario' : (pagamenti[0]?.metodo || 'contanti');
  const tipo = ['scontrino', 'fattura', 'preconto'].includes(doc?.tipo) ? doc.tipo : 'scontrino';
  const cliente = doc?.cliente || {};

  const record = {
    azienda_id: aziendaId,
    sede_id: sedeId,
    tipo_documento: tipo,
    righe: righeDb,
    metodo_pagamento: metodoPagamento,
    pagamenti: pagamenti.length ? pagamenti : null,
    sconto: Number(doc?.sconto) > 0 ? Math.round(Number(doc.sconto) * 100) / 100 : null,
    totale: Number(doc?.totale) || 0,
    stato: 'in_attesa',
    stampante_ip: stampante.ip,
    stampante_porta: stampante.porta,
  };
  if (doc?.numero_tavolo) record.numero_tavolo = String(doc.numero_tavolo);
  if (doc?.coperti) record.coperti = Number(doc.coperti) || null;
  if (doc?.comanda_uuid) record.comanda_uuid = doc.comanda_uuid;
  if (cliente.partita_iva) record.cliente_piva = cliente.partita_iva;
  if (cliente.codice_fiscale) record.cliente_cf = cliente.codice_fiscale;
  if (cliente.ragione_sociale) record.cliente_nome = cliente.ragione_sociale;
  // Preconto di chiusura senza scontrino: sul foglio va il motivo (es. "ADDEBITO: nome")
  if (tipo === 'preconto' && doc?.chiusura) record.cliente_nome = String(doc.chiusura);

  // Fondo scontrino (saluto + QR coupon/link) da Configurazione › Cassa. Mai bloccante.
  if (tipo === 'scontrino' || tipo === 'fattura') {
    try {
      const { data: fine } = await supabase.rpc('prepara_fine_scontrino', { p_azienda: aziendaId, p_importo: Number(doc?.totale) || 0 });
      if (fine) record.fine_scontrino = fine;
    } catch (e) { /* senza fondo */ }
  }

  const tokF = tokenTablet(aziendaId) || ''; // admin: anche senza tablet assegnato (lo controlla accoda_fiscale)
  const { data: idF, error: insErr } = await supabase.rpc('accoda_fiscale', { p_token: tokF, p_record: record });
  const riga = idF ? { id: idF } : null;

  if (insErr || !riga) {
    const m = insErr?.message || 'errore';
    return { ok: false, simulato: false, errore: /ponte del locale/i.test(m) ? m : 'Scrittura coda fiscale fallita: ' + m };
  }

  // Polling sull'esito scritto dall'agente sul Raspberry
  const scadenza = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < scadenza) {
    await _attesa(POLL_INTERVAL_MS);
    const { data: aggiornata } = await supabase
      .from('coda_fiscale')
      .select('stato, numero_scontrino, errore_msg')
      .eq('id', riga.id)
      .single();
    if (!aggiornata) continue;
    if (aggiornata.stato === 'completato') {
      return { ok: true, numero_documento: aggiornata.numero_scontrino, simulato: false };
    }
    if (aggiornata.stato === 'errore') {
      return { ok: false, simulato: false, errore: aggiornata.errore_msg || 'Errore stampa fiscale' };
    }
  }
  return { ok: false, simulato: false, errore: 'Timeout: documento ancora in coda, controlla che il computer della cassa (ponte) e il registratore siano accesi' };
}

// ============================================================================
// UTILITÀ
// ============================================================================
function _attesa(ms) { return new Promise(r => setTimeout(r, ms)); }

// Solo i tablet assegnati (Configurazione > Cassa > Tablet bloccati) parlano con le stampanti
// di sala e con il registratore: il codice del tablet viaggia con ogni lavoro e il database
// lo controlla (accoda_stampa / accoda_fiscale). Admin e superadmin stampano da qualsiasi dispositivo.
// Le etichette di cucina restano libere.
export function tokenTablet(aziendaId) {
  try { return aziendaId ? localStorage.getItem('rf_tablet_token_' + aziendaId) : null; } catch (e) { return null; }
}
export const MSG_SOLO_TABLET = 'Stampa solo dai tablet assegnati';

// Espongo la config in lettura per debug/UI
export function statoCassaHardware() {
  return {
    pagamento: CASSA_CONFIG.paymentProvider,
    simulazione: CASSA_CONFIG.simulazione,
  };
}
