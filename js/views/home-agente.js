// home-agente.js — Home dedicata agli agenti vendita Ristoflow
// Agenda · I miei lead · Portafoglio · Mansionario · Materiali

// ── PORTAFOGLIO AGENTE ──────────────────────────────────────────────────────
const AG_RICORRENTE_PERCENT = 5;

const AG_PIANI_VALORE_ANNUO = {
  starter: 828,
  business: 1428,
  pro: 2028,
  hotel: 1188,
  full: 2388,
};

const AG_PIANI_VARIABILE_DEFAULT = {
  starter: 83,
  business: 143,
  pro: 203,
  hotel: 119,
  full: 239,
};

const AG_BONUS_FATTURATO_SOGLIE = [
  { soglia: 50000, bonus: 1500 },
  { soglia: 35000, bonus: 1000 },
  { soglia: 20000, bonus: 500 },
  { soglia: 10000, bonus: 200 },
];

function agEuro(v) {
  return `€${Math.round(Number(v || 0)).toLocaleString('it-IT')}`;
}

function agNormalizzaPiano(piano) {
  return String(piano || '').toLowerCase().trim();
}

// calcoli dai compensi decisi (componente rete-compensi, tabella rete_compensi): window.__RC
function agValoreAnnuoLead(l) {
  const piano = agNormalizzaPiano(l?.piano);
  const valoreContratto = Number(l?.valore_contratto || l?.fatturato_annuo || l?.valore_annuo || 0);
  if (valoreContratto > 0) return valoreContratto;
  return window.__RC ? window.__RC.valoreAnnuoPiano(piano) : (AG_PIANI_VALORE_ANNUO[piano] || AG_PIANI_VALORE_ANNUO.business);
}

function agMrrLead(l) {
  return agValoreAnnuoLead(l) / 12;
}

function agBonusFatturato(fatturatoAnnuoVenduto) {
  const valore = Number(fatturatoAnnuoVenduto || 0);
  if (window.__RC) return window.__RC.premioAnno(valore);
  const soglia = AG_BONUS_FATTURATO_SOGLIE.find(s => valore >= s.soglia);
  return soglia ? soglia.bonus : 0;
}

function agBaseProvvigione(l, agente) {
  const salvata = Number(l?.provvigione_calcolata || 0);
  if (salvata > 0) return salvata;

  const piano = agNormalizzaPiano(l?.piano);
  const valoreAnnuo = agValoreAnnuoLead(l);
  if (window.__RC) return window.__RC.provvigione(valoreAnnuo, agente?.tipo, !!(l && l._avvioOk));

  if (agente?.tipo === 'segnalatore') {
    const perc = Number(agente?.perc_segnalatore || 10);
    return valoreAnnuo * perc / 100;
  }

  const varKey = piano === 'starter' || piano === 'hotel' ? 'var_starter' : piano === 'business' ? 'var_business' : piano === 'full' ? 'var_full' : 'var_pro';
  const variabile = Number(agente?.[varKey] || AG_PIANI_VARIABILE_DEFAULT[piano] || AG_PIANI_VARIABILE_DEFAULT.business);
  return variabile;
}

function agGuadagnoAContratto(l, agente) {
  if (!l || l.stato === 'perso') return 0;
  return agBaseProvvigione(l, agente);
}

function agRicorrenteAnnualeLead(l, agente) {
  if (!l || agente?.tipo === 'segnalatore' || l.ruolo === 'segnalatore') return 0;
  if (window.__RC) return window.__RC.ricorrente(agValoreAnnuoLead(l), agente?.tipo, l._rango);
  return agValoreAnnuoLead(l) * AG_RICORRENTE_PERCENT / 100;
}

function agPianoRowsGuadagni(agente) {
  const voci = window.__RC ? window.__RC.pacchetti().map(k => [k.slug, k.annuale]) : Object.entries(AG_PIANI_VALORE_ANNUO);
  return voci.map(([piano, valore]) => {
    const lead = { piano, valore_annuo: valore };
    return {
      piano,
      label: piano.charAt(0).toUpperCase() + piano.slice(1),
      valore,
      subito: agBaseProvvigione(lead, agente),
      ricorrente: agRicorrenteAnnualeLead(lead, agente),
    };
  });
}

export async function render(container) {
  try { const RC = await import("../components/rete-compensi.js?v=" + (window.APP_V || "1")); await RC.caricaRegole(); window.__RC = RC; } catch (e) { console.warn('rete-compensi non caricato', e); }
  const supa = window.supabaseClient || window.supabase;
  const userId = window.state?.user?.id;
  const userEmail = window.state?.user?.email;

  container.innerHTML = `<div style="padding:30px;text-align:center;color:#94a3b8;">Caricamento...</div>`;

  // Al primo accesso collega la scheda agente con la stessa email (RPC: le regole di accesso guardano user_id)
  try { await supa.rpc('agente_collega_me'); } catch (e) {}
  // Trova l'agente collegato a questo utente
  let { data: agente } = await supa.from('agenti').select('*').eq('user_id', userId).maybeSingle();
  if (!agente && userEmail) {
    const r2 = await supa.from('agenti').select('*').eq('email', userEmail).maybeSingle();
    agente = r2.data;
  }

  if (!agente) {
    container.innerHTML = `
      <div style="max-width:480px;margin:60px auto;text-align:center;padding:30px;background:white;border-radius:16px;border:1px solid #e5e7eb;">
        <div style="font-size:40px;margin-bottom:12px;">🤝</div>
        <div style="font-size:16px;font-weight:700;color:#374151;margin-bottom:8px;">Profilo agente non trovato</div>
        <div style="font-size:13px;color:#64748b;">Il tuo utente non risulta collegato a nessun profilo agente. Contatta l'amministratore per essere associato.</div>
      </div>`;
    return;
  }

  const oggi = new Date().toISOString().split('T')[0];
  const meseCorrente = oggi.substring(0,7);

  const [{ data: appuntamenti }, { data: leads }] = await Promise.all([
    supa.from('agenti_appuntamenti').select('*').eq('agente_id', agente.id).order('data').order('ora'),
    supa.from('agenti_lead').select('*').eq('agente_id', agente.id).order('created_at', { ascending: false }),
  ]);

  const _appList = appuntamenti || [];
  const _leadList = leads || [];

  // 15% con avvio: segno i clienti avviati in tempo (checklist completa entro 4 giorni dalla firma)
  try {
    const AV = await import("../components/avvii-agenti.js?v=" + (window.APP_V || "1"));
    window.__AV = AV;
    const _passiAvvio = await AV.caricaPassi(agente.id);
    _leadList.forEach(l => { l._avvioOk = AV.avvioOk(l, agente, _passiAvvio); });
  } catch (e) { console.warn('avvii-agenti:', e); }

  // 19/11: il 7% di mantenimento scatta su tutti i clienti quando l'agente ne ha 15 paganti: a ogni cliente passo il totale
  const _nPaganti = _leadList.filter(l => l.stato === 'pagante').length;
  _leadList.forEach(l => { l._rango = _nPaganti; });

  // KPI mese
  const leadMese = _leadList.filter(l => l.created_at?.substring(0,7) === meseCorrente);
  const paganti = _leadList.filter(l => l.stato === 'pagante');
  const paganteMese = paganti.filter(l => l.data_conversione?.substring(0,7) === meseCorrente);
  const provDaPagare = _leadList.filter(l => l.stato==='pagante' && !l.provvigione_pagata)
    .reduce((s,l)=>s+parseFloat(l.provvigione_calcolata||0),0);
  const provPagate = _leadList.filter(l => l.provvigione_pagata)
    .reduce((s,l)=>s+parseFloat(l.provvigione_calcolata||0),0);
  const leadAperti = _leadList.filter(l => !['pagante','perso'].includes(l.stato || ''));
  const guadagnoContrattiAperti = leadAperti.reduce((s,l)=>s+agGuadagnoAContratto(l, agente),0);
  const valoreContrattiAperti = leadAperti.reduce((s,l)=>s+agValoreAnnuoLead(l),0);
  const fatturatoVendutoMese = paganteMese.reduce((s,l)=>s+agValoreAnnuoLead(l),0);
  const fatturatoVendutoTotale = paganti.reduce((s,l)=>s+agValoreAnnuoLead(l),0);
  const mrrGeneratoMese = fatturatoVendutoMese / 12;
  const arrGeneratoTotale = fatturatoVendutoTotale;
  const renditaAnnuale = paganti.reduce((s,l)=>s+agRicorrenteAnnualeLead(l, agente),0);
  const bonusMaturato = agBonusFatturato(fatturatoVendutoMese);
  const targetFatturato = Number(agente.target_fatturato_mensile || agente.target_fatturato || 10000);
  const pctTarget = targetFatturato > 0 ? Math.min(100, Math.round(fatturatoVendutoMese / targetFatturato * 100)) : 0;

  const appOggi = _appList.filter(a => a.data === oggi && a.stato === 'programmato');
  const appDomani = _appList.filter(a => a.data === new Date(Date.now()+86400000).toISOString().split('T')[0] && a.stato === 'programmato');
  const appProssimi = _appList.filter(a => a.data > oggi && a.stato === 'programmato').slice(0,10);

  container.innerHTML = `
  <style>
    .ag-wrap{max-width:920px;margin:0 auto;padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}
    .ag-hero{background:linear-gradient(135deg,#7C3AED,#9333ea);border-radius:18px;padding:22px 26px;color:white;margin-bottom:16px;}
    .ag-hero h1{font-size:20px;font-weight:800;margin-bottom:4px;}
    .ag-hero p{font-size:13px;opacity:.85;}
    .ag-kpi-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-top:14px;}
    .ag-kpi-box{background:rgba(255,255,255,.18);border-radius:10px;padding:10px;text-align:center;}
    .ag-kpi-val{font-size:20px;font-weight:800;}
    .ag-kpi-lbl{font-size:10px;opacity:.85;margin-top:2px;}
    .ag-tabs{display:flex;gap:4px;background:#f1f5f9;border-radius:10px;padding:3px;margin-bottom:14px;overflow-x:auto;}
    .ag-tab{padding:8px 14px;border-radius:8px;border:none;background:transparent;color:#64748b;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;flex-shrink:0;}
    .ag-tab.active{background:white;color:#7C3AED;font-weight:700;}
    .ag-card{background:white;border-radius:12px;border:1px solid #e5e7eb;padding:14px 16px;margin-bottom:10px;}
    .ag-btn{border:none;border-radius:8px;padding:7px 14px;font-size:12px;font-weight:700;cursor:pointer;}
  </style>

  <div class="ag-wrap">
    <div class="ag-hero">
      <h1>👋 Ciao ${agente.nome}!</h1>
      <p>${agente.tipo === 'segnalatore' ? 'Segnalatore' : agente.tipo === 'area_manager' ? 'Area Manager' : 'Agente'} · ${(agente.zona||[]).join(', ') || 'Zona non assegnata'}</p>
      <div class="ag-kpi-row">
        <div class="ag-kpi-box"><div class="ag-kpi-val">${appOggi.length}</div><div class="ag-kpi-lbl">Appuntamenti oggi</div></div>
        <div class="ag-kpi-box"><div class="ag-kpi-val">${agEuro(fatturatoVendutoMese)}</div><div class="ag-kpi-lbl">Fatturato venduto mese</div></div>
        <div class="ag-kpi-box"><div class="ag-kpi-val">${agEuro(targetFatturato)}</div><div class="ag-kpi-lbl">Obiettivo fatturato</div></div>
        <div class="ag-kpi-box"><div class="ag-kpi-val">${agEuro(mrrGeneratoMese)}</div><div class="ag-kpi-lbl">MRR generato</div></div>
        <div class="ag-kpi-box"><div class="ag-kpi-val">${agEuro(bonusMaturato)}</div><div class="ag-kpi-lbl">Bonus fatturato</div></div>
        <div class="ag-kpi-box"><div class="ag-kpi-val">${agEuro(renditaAnnuale)}</div><div class="ag-kpi-lbl">Rendita annuale</div></div>
      </div>
      <div style="margin-top:10px;background:rgba(255,255,255,.2);border-radius:20px;height:8px;">
        <div style="height:100%;border-radius:20px;background:white;width:${pctTarget}%;transition:width .4s;"></div>
      </div>
      <div style="font-size:11px;opacity:.8;margin-top:4px;">${pctTarget}% dell'obiettivo fatturato raggiunto</div>
    </div>

    <div class="ag-card" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px;">
      <div>
        <div style="font-size:11px;color:#64748b;font-weight:700;">ARR venduto totale</div>
        <div style="font-size:20px;font-weight:800;color:#0E5A7A;margin-top:3px;">${agEuro(arrGeneratoTotale)}</div>
      </div>
      <div>
        <div style="font-size:11px;color:#64748b;font-weight:700;">Guadagno se chiudi i lead aperti</div>
        <div style="font-size:20px;font-weight:800;color:#d97706;margin-top:3px;">${agEuro(guadagnoContrattiAperti)}</div>
      </div>
      <div>
        <div style="font-size:11px;color:#64748b;font-weight:700;">Provvigioni maturate</div>
        <div style="font-size:20px;font-weight:800;color:#059669;margin-top:3px;">${agEuro(provDaPagare + provPagate)}</div>
      </div>
      <div>
        <div style="font-size:11px;color:#64748b;font-weight:700;">Clienti chiusi</div>
        <div style="font-size:20px;font-weight:800;color:#7C3AED;margin-top:3px;">${paganti.length}</div>
      </div>
    </div>

    <div class="ag-tabs">
      <button class="ag-tab active" id="agt-agenda" onclick="agSwitchTab('agenda')">📅 Agenda</button>
      <button class="ag-tab" id="agt-lead" onclick="agSwitchTab('lead')">🎯 I miei lead</button>
      <!-- 17/11: tab Avvii tolto, l'inserimento delle aziende lo fa Ristoflow -->
      <button class="ag-tab" id="agt-provv" onclick="agSwitchTab('provv')">💼 Portafoglio</button>
      <button class="ag-tab" id="agt-mansionario" onclick="agSwitchTab('mansionario')">📖 Mansionario</button>
      <button class="ag-tab" id="agt-materiali" onclick="agSwitchTab('materiali')">📦 Materiali</button>
      <button class="ag-tab" id="agt-compensi" onclick="agSwitchTab('compensi')">📜 Compensi</button>
    </div>

    <div id="ag-content"></div>

    <!-- Modale nuovo appuntamento -->
    <div id="ag-app-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1000;align-items:center;justify-content:center;padding:16px;">
      <div style="background:white;border-radius:16px;width:100%;max-width:480px;padding:22px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <div style="font-size:15px;font-weight:800;" id="ag-app-title">Nuovo appuntamento</div>
          <button onclick="agChiudiModaleApp()" style="background:#f1f5f9;border:none;border-radius:8px;padding:5px 9px;cursor:pointer;">✕</button>
        </div>
        <div id="ag-app-body"></div>
      </div>
    </div>

    <!-- Modale quick lead -->
    <div id="ag-lead-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1000;align-items:center;justify-content:center;padding:16px;">
      <div style="background:white;border-radius:16px;width:100%;max-width:480px;max-height:90vh;overflow-y:auto;padding:22px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <div style="font-size:15px;font-weight:800;">📋 Registra visita appena fatta</div>
          <button onclick="agChiudiModaleLead()" style="background:#f1f5f9;border:none;border-radius:8px;padding:5px 9px;cursor:pointer;">✕</button>
        </div>
        <div id="ag-lead-body"></div>
      </div>
    </div>
  </div>`;

  // ── STATE ──
  window._agAgente = agente;
  window._agAppList = _appList;
  window._agLeadList = _leadList;
  window._agSupa = supa;
  window._agEditAppId = null;

  window.agSwitchTab = function(tab) {
    ['agenda','lead','avvii','provv','mansionario','materiali','compensi'].forEach(t => {
      document.getElementById(`agt-${t==='mansionario'?'mansionario':t==='materiali'?'materiali':t}`)?.classList.toggle('active', t===tab);
    });
    const cont = document.getElementById('ag-content');
    if (tab === 'agenda') renderAgAgenda(cont);
    if (tab === 'lead') renderAgLead(cont);
    if (tab === 'avvii' && window.__AV) window.__AV.montaAvviiAgente(cont, window._agAgente, window._agLeadList);
    if (tab === 'provv') renderAgProvvigioni(cont);
    if (tab === 'mansionario') renderAgMansionario(cont);
    if (tab === 'materiali') renderAgMateriali(cont);
    if (tab === 'compensi' && window.__RC) window.__RC.montaCompensi(cont, { admin: false });
  };

  function renderAgAgenda(el) {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <div style="font-size:13px;font-weight:700;color:#374151;">I tuoi prossimi appuntamenti</div>
        <button class="ag-btn" style="background:#7C3AED;color:white;" onclick="agApriModaleApp()">+ Nuovo appuntamento</button>
      </div>

      ${appOggi.length ? `
        <div class="ag-card" style="border-left:4px solid #DC2626;">
          <div style="font-size:11px;font-weight:700;color:#DC2626;text-transform:uppercase;margin-bottom:8px;">🔴 OGGI</div>
          ${appOggi.map(a => agAppRow(a)).join('')}
        </div>` : ''}

      ${appDomani.length ? `
        <div class="ag-card" style="border-left:4px solid #d97706;">
          <div style="font-size:11px;font-weight:700;color:#d97706;text-transform:uppercase;margin-bottom:8px;">🟡 DOMANI</div>
          ${appDomani.map(a => agAppRow(a)).join('')}
        </div>` : ''}

      <div class="ag-card">
        <div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:8px;">📅 Prossimi</div>
        ${appProssimi.length ? appProssimi.map(a => agAppRow(a)).join('') : '<div style="color:#94a3b8;font-size:13px;padding:8px 0;">Nessun appuntamento programmato</div>'}
      </div>

      <div style="text-align:center;margin-top:16px;">
        <button class="ag-btn" style="background:#059669;color:white;padding:10px 20px;" onclick="agApriModaleLead()">📋 Registra una visita appena fatta</button>
      </div>`;
  }

  function agAppRow(a) {
    const tipoIcon = { visita:'🚪', follow_up:'💬', demo:'💻', chiamata:'📞' }[a.tipo] || '📌';
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f5f9;flex-wrap:wrap;gap:8px;">
        <div>
          <div style="font-size:13px;font-weight:700;color:#111827;">${tipoIcon} ${escAg(a.titolo)}</div>
          <div style="font-size:11px;color:#64748b;">${a.nome_locale ? escAg(a.nome_locale)+' · ' : ''}${a.data} ${a.ora?'· '+a.ora.substring(0,5):''}</div>
        </div>
        <div style="display:flex;gap:6px;">
          ${a.telefono ? `<a href="https://wa.me/39${a.telefono.replace(/\\D/g,'')}" target="_blank" style="background:#25d366;color:white;border-radius:6px;padding:4px 8px;font-size:11px;text-decoration:none;">💬</a>` : ''}
          <button onclick="agSegnaAppFatto('${a.id}')" style="background:#d1fae5;color:#059669;border:none;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer;">✓ Fatto</button>
          <button onclick="agApriModaleApp('${a.id}')" style="background:#f1f5f9;border:none;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer;">✏️</button>
        </div>
      </div>`;
  }

  function renderAgLead(el) {
    const list = window._agLeadList;
    el.innerHTML = `
      <div class="ag-card">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:8px;margin-bottom:14px;">
          ${[
            ['Totali', list.length, '#374151'],
            ['Segnalati', list.filter(l=>l.stato==='segnalato').length, '#64748b'],
            ['Trial', list.filter(l=>l.stato==='trial').length, '#7C3AED'],
            ['Paganti', list.filter(l=>l.stato==='pagante').length, '#059669'],
            ['Persi', list.filter(l=>l.stato==='perso').length, '#DC2626'],
          ].map(([l,v,c]) => `<div style="text-align:center;background:#f8fafc;border-radius:8px;padding:8px;"><div style="font-size:18px;font-weight:800;color:${c};">${v}</div><div style="font-size:10px;color:#64748b;">${l}</div></div>`).join('')}
        </div>
        ${list.length ? list.map(l => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:10px;background:#f8fafc;border-radius:8px;margin-bottom:6px;flex-wrap:wrap;gap:8px;">
            <div>
              <div style="font-size:13px;font-weight:700;">${escAg(l.nome_locale)}</div>
              <div style="font-size:11px;color:#64748b;">${l.piano||'—'} · ${new Date(l.created_at).toLocaleDateString('it-IT')}</div>
            </div>
            <span style="font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px;background:${l.stato==='pagante'?'#d1fae5':l.stato==='perso'?'#fee2e2':'#f1f5f9'};color:${l.stato==='pagante'?'#059669':l.stato==='perso'?'#DC2626':'#64748b'};">${l.stato}</span>
          </div>`).join('') : '<div style="color:#94a3b8;font-size:13px;text-align:center;padding:20px;">Nessun lead ancora. Registra la tua prima visita!</div>'}
      </div>`;
  }

  function renderAgProvvigioni(el) {
    const list = window._agLeadList || [];
    const agente = window._agAgente || {};

    const leadAperti = list
      .filter(l => !['pagante','perso'].includes(l.stato || ''))
      .map(l => ({
        ...l,
        guadagno_contratto: agGuadagnoAContratto(l, agente),
        ricorrente_annuo: agRicorrenteAnnualeLead(l, agente),
        valore_annuo: agValoreAnnuoLead(l),
      }))
      .sort((a,b) => b.guadagno_contratto - a.guadagno_contratto);

    const clientiChiusi = list.filter(l => l.stato === 'pagante');
    const daLiquidare = clientiChiusi.filter(l => !l.provvigione_pagata);
    const liquidate = clientiChiusi.filter(l => l.provvigione_pagata);

    const totDaLiquidare = daLiquidare.reduce((s,l)=>s+agBaseProvvigione(l, agente),0);
    const totLiquidato = liquidate.reduce((s,l)=>s+agBaseProvvigione(l, agente),0);
    const valorePortafoglio = clientiChiusi.reduce((s,l)=>s+agValoreAnnuoLead(l),0);
    const renditaAnnuale = clientiChiusi.reduce((s,l)=>s+agRicorrenteAnnualeLead(l, agente),0);
    const bonus = agBonusFatturato(valorePortafoglio);
    const guadagnoSeChiudi = leadAperti.reduce((s,l)=>s+l.guadagno_contratto,0);

    el.innerHTML = `
      <div class="ag-card" style="border-left:4px solid #7C3AED;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
          <div>
            <div style="font-size:16px;font-weight:800;color:#374151;">💼 Il mio portafoglio</div>
            <div style="font-size:12px;color:#64748b;margin-top:3px;">Questa pagina risponde a una sola domanda: quanto hai guadagnato e quanto guadagni quando chiudi un contratto.</div>
          </div>
          <div style="font-size:12px;color:#059669;background:#ecfdf5;border-radius:999px;padding:6px 10px;font-weight:700;">Rendita annuale: ${AG_RICORRENTE_PERCENT}% del canone annuo</div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;">
          <div style="background:#f8fafc;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#0E5A7A;">${clientiChiusi.length}</div>
            <div style="font-size:11px;color:#64748b;">Clienti chiusi</div>
          </div>
          <div style="background:#f8fafc;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#7C3AED;">${agEuro(valorePortafoglio)}</div>
            <div style="font-size:11px;color:#64748b;">Valore venduto</div>
          </div>
          <div style="background:#fee2e2;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#DC2626;">${agEuro(totDaLiquidare)}</div>
            <div style="font-size:11px;color:#64748b;">Da liquidare</div>
          </div>
          <div style="background:#d1fae5;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#059669;">${agEuro(totLiquidato)}</div>
            <div style="font-size:11px;color:#64748b;">Già liquidato</div>
          </div>
          <div style="background:#ecfdf5;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#059669;">${agEuro(renditaAnnuale)}</div>
            <div style="font-size:11px;color:#64748b;">Rendita annuale</div>
          </div>
          <div style="background:#fef3c7;border-radius:10px;padding:12px;text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#d97706;">${agEuro(bonus)}</div>
            <div style="font-size:11px;color:#64748b;">Bonus fatturato</div>
          </div>
        </div>
      </div>

      <div class="ag-card">
        <div style="font-size:14px;font-weight:800;color:#374151;margin-bottom:10px;">💰 Quanto guadagni a contratto concluso</div>
        <div style="font-size:12px;color:#64748b;margin-bottom:10px;">Quando il cliente paga il primo contratto, questo è il tuo guadagno. Dal secondo anno maturi anche la rendita annuale se il cliente resta attivo.</div>
        <div style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;">
            <thead>
              <tr style="background:#f8fafc;">
                <th style="padding:8px;text-align:left;color:#64748b;">Piano venduto</th>
                <th style="padding:8px;text-align:right;color:#64748b;">Valore cliente anno</th>
                <th style="padding:8px;text-align:right;color:#64748b;">Guadagno subito</th>
                <th style="padding:8px;text-align:right;color:#64748b;">Rendita ogni anno</th>
              </tr>
            </thead>
            <tbody>
              ${agPianoRowsGuadagni(agente).map(r => `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:9px;font-weight:700;color:#374151;">${r.label}</td>
                  <td style="padding:9px;text-align:right;color:#64748b;">${agEuro(r.valore)}</td>
                  <td style="padding:9px;text-align:right;font-weight:800;color:#7C3AED;">${agEuro(r.subito)}</td>
                  <td style="padding:9px;text-align:right;font-weight:800;color:#059669;">${agEuro(r.ricorrente)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="ag-card" style="border-left:4px solid #d97706;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-size:13px;font-weight:800;color:#374151;">Contratti aperti: quanto guadagni se li chiudi</div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">Non è una stima probabilistica: è il valore pieno a contratto concluso.</div>
          </div>
          <div style="font-size:20px;font-weight:800;color:#d97706;">${agEuro(guadagnoSeChiudi)}</div>
        </div>
        ${leadAperti.length ? leadAperti.map(l => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid #f1f5f9;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:13px;font-weight:700;color:#111827;">${escAg(l.nome_locale)}</div>
              <div style="font-size:11px;color:#64748b;">${l.piano || 'Piano non indicato'} · ${l.stato || 'segnalato'} · valore cliente ${agEuro(l.valore_annuo)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:13px;font-weight:800;color:#7C3AED;">${agEuro(l.guadagno_contratto)} quando chiudi</div>
              <div style="font-size:10px;color:#059669;">+ ${agEuro(l.ricorrente_annuo)}/anno dal mantenimento</div>
            </div>
          </div>`).join('') : '<div style="color:#94a3b8;font-size:13px;text-align:center;padding:16px;">Nessun contratto aperto.</div>'}
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#374151;margin-bottom:10px;">Clienti chiusi e pagamenti</div>
        ${clientiChiusi.length ? clientiChiusi.map(l => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid #f1f5f9;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:13px;font-weight:700;color:#111827;">${escAg(l.nome_locale)}</div>
              <div style="font-size:11px;color:#64748b;">${l.piano || '—'} · valore cliente ${agEuro(agValoreAnnuoLead(l))}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:13px;font-weight:800;color:${l.provvigione_pagata?'#059669':'#DC2626'};">${agEuro(agBaseProvvigione(l, agente))}</div>
              <div style="font-size:10px;color:#64748b;">${l.provvigione_pagata ? 'già liquidato' : 'da liquidare'} · rendita ${agEuro(agRicorrenteAnnualeLead(l, agente))}/anno</div>
            </div>
          </div>`).join('') : '<div style="color:#94a3b8;font-size:13px;text-align:center;padding:16px;">Nessun cliente chiuso ancora</div>'}
      </div>`;
  }


function renderAgMansionario(el) {
    // allineato al Manuale dell'Agente (8/11/2026): prima della serata del 18 gennaio si invita, non si vende
    const tipoLabel = window._agAgente.tipo === 'segnalatore' ? 'Segnalatore' : window._agAgente.tipo === 'area_manager' ? 'Area Manager' : 'Agente';
    el.innerHTML = `
      <div class="ag-card" style="background:linear-gradient(135deg,#7C3AED,#9333ea);color:white;">
        <div style="font-size:15px;font-weight:800;margin-bottom:4px;">📖 Il tuo mansionario — ${tipoLabel}</div>
        <div style="font-size:12px;opacity:.9;">Serata di presentazione: lunedì 18 gennaio 2027, dalle 18:00, Campo Antico di Orte</div>
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#7C3AED;margin-bottom:10px;">🔢 Il colloquio: l'obiettivo è che si prenoti</div>
        <div style="font-size:12.5px;color:#374151;line-height:1.9;">
          <strong>1. Apri (30 secondi)</strong> — "Ti porto un invito, non un contratto."<br>
          <strong>2. Capisci il locale (2 minuti)</strong> — Coperti, pranzo o cena, personale fisso o stagionale, chi fa le campagne<br>
          <strong>3. Trova il problema (3 minuti)</strong> — Fai la domanda della sua apertura e poi ascolta<br>
          <strong>4. Mostra una cosa sola (5 minuti)</strong> — Dal telefono, sull'azienda DEMO, la funzione che risponde al suo problema<br>
          <strong>5. Invita (1 minuto)</strong> — "Il 18 Antonio lo mette sul tavolo e lo guardiamo insieme. Ti mando il link?"
        </div>
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#DC2626;margin-bottom:10px;">🎯 Le tre aperture</div>
        <div style="font-size:12.5px;color:#374151;line-height:1.8;">
          💰 <strong>Conti</strong> (&amp;p=conti) — <em>Quanto vi è costato il piatto che avete appena mandato in sala?</em><br>
          👥 <strong>Personale</strong> (&amp;p=personale) — <em>Sapete quale turno vi fa guadagnare e quale vi costa e basta?</em><br>
          📣 <strong>Marketing</strong> (&amp;p=marketing) — <em>Chi vi fa le campagne sa qual è il vostro cliente migliore?</em><br>
          <span style="color:#64748b;">Nell'invito non si parla di prezzo, di posti o di offerte: il prezzo si scopre in sala.</span>
        </div>
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#059669;margin-bottom:10px;">🛡️ Obiezioni</div>
        <div style="font-size:12.5px;color:#374151;line-height:1.9;">
          "Costa troppo" → <em>Quanto ti costa non sapere quanto guadagni su un piatto? Il prezzo lo vedi la sera, poi decidi tu.</em><br>
          "Ho già un gestionale" → <em>Cosa ti manca di quello che hai? Vieni a vedere se questo te lo dà.</em><br>
          "Non ho tempo" → <em>È un lunedì sera, dalle 18:00, quando molti locali sono chiusi.</em><br>
          "Non sono pratico di computer" → <em>Se sai usare WhatsApp, sai usare Ristoflow.</em><br>
          "Sono piccolo" → <em>I conti valgono uguale con 30 coperti o con 200.</em><br>
          "Ci penso" → <em>Cosa ti frena? Voglio capire se è la cosa giusta per te.</em>
        </div>
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#0E5A7A;margin-bottom:10px;">🗣️ Parole da usare</div>
        <div style="font-size:12.5px;color:#374151;line-height:1.9;">
          Giacenze, merce da far girare, piatto del giorno — <span style="color:#DC2626;">mai "avanzi"</span><br>
          Uno strumento nato dai problemi delle sue cucine — <span style="color:#DC2626;">mai "si è costruito il gestionale"</span><br>
          Siete miei ospiti — <span style="color:#DC2626;">mai "cena offerta" o "cena gratis"</span><br>
          Dalle 18:00 — <span style="color:#DC2626;">mai l'orario di fine</span>
        </div>
      </div>`;
  }

  function renderAgMateriali(el) {
    el.innerHTML = `
      <div class="ag-card" id="ag-fondatore"></div>
      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#374151;margin-bottom:12px;">📦 Materiali da condividere</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <a href="https://ristoflow-ai.com" target="_blank" style="display:flex;align-items:center;gap:10px;padding:10px;background:#f8fafc;border-radius:8px;text-decoration:none;color:#374151;">
            <span style="font-size:20px;">🌐</span>
            <div><div style="font-size:13px;font-weight:700;">Sito Ristoflow</div><div style="font-size:11px;color:#94a3b8;">ristoflow-ai.com</div></div>
          </a>
          <a href="https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/assets/ristoflow/agenti/Manuale-agente-Ristoflow.pdf" target="_blank" style="display:flex;align-items:center;gap:10px;padding:10px;background:#f8fafc;border-radius:8px;text-decoration:none;color:#374151;">
            <span style="font-size:20px;">📘</span>
            <div><div style="font-size:13px;font-weight:700;">Manuale dell'agente</div><div style="font-size:11px;color:#94a3b8;">Come si vende Ristoflow, prezzi, provvigioni e catalogo funzioni (PDF)</div></div>
          </a>
          <div style="display:flex;align-items:center;gap:10px;padding:10px;background:#f8fafc;border-radius:8px;">
            <span style="font-size:20px;">📱</span>
            <div><div style="font-size:13px;font-weight:700;">Numero WhatsApp Ristoflow</div><div style="font-size:11px;color:#94a3b8;">Chiedi il link al tuo responsabile</div></div>
          </div>
          <div id="ag-video-demo" style="display:flex;flex-direction:column;gap:8px;"></div>
        </div>
      </div>

      <div class="ag-card">
        <div style="font-size:13px;font-weight:800;color:#374151;margin-bottom:10px;">💬 Messaggio WA post-visita</div>
        <div style="background:#f0f9ff;border-radius:8px;padding:12px;font-size:12px;color:#374151;line-height:1.6;white-space:pre-wrap;" id="ag-wa-template">Ciao [Nome], sono [Tuo nome] di Ristoflow 👋

Grazie per i due minuti di oggi.

Ti lascio qualcosa da guardare con calma — il sistema che ti ho mostrato:
👉 [link]

Se vuoi, possiamo vederci di nuovo per 20 minuti e ti mostro tutto sul tuo locale.

A presto 🤝</div>
        <button onclick="agCopiaTemplate()" style="margin-top:8px;background:#0E5A7A;color:white;border:none;border-radius:8px;padding:8px 16px;font-size:12px;font-weight:700;cursor:pointer;">📋 Copia testo</button>
      </div>`;
    montaFondatoreAgente();
    montaVideoDemo();
  }

  // 16/11: i video demo della galleria Ristoflow, da far vedere e da mandare ai ristoratori
  async function montaVideoDemo() {
    const box = document.getElementById('ag-video-demo');
    if (!box) return;
    const { data, error } = await supa.rpc('video_demo_agenti');
    if (error || !data || !data.length) { box.innerHTML = '<div style="font-size:12px;color:#94a3b8;">🎥 Video demo in arrivo</div>'; return; }
    const min = (s) => s ? (s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60 ? (s % 60) + ' s' : '') : s + ' s') : '';
    box.innerHTML = '<div style="font-size:12px;font-weight:800;color:#374151;">🎥 Video demo: l\'app mentre lavora</div>' + data.map(v =>
      '<div style="display:flex;gap:10px;padding:8px;background:#f8fafc;border-radius:8px;align-items:flex-start;">' +
        '<img src="' + escAg(v.thumb_url || '') + '" style="width:54px;height:96px;object-fit:cover;border-radius:6px;flex-shrink:0;background:#e2e8f0;" onerror="this.style.visibility=\'hidden\'">' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="font-size:13px;font-weight:700;color:#0f172a;">' + escAg(v.nome) + '</div>' +
          '<div style="font-size:11px;color:#64748b;margin:2px 0 6px;line-height:1.4;">' + escAg(v.descrizione || '') + (v.durata_sec ? ' · ' + min(v.durata_sec) : '') + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<a href="' + escAg(v.url) + '" target="_blank" style="background:#0E5A7A;color:#fff;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;text-decoration:none;">▶ Guarda</a>' +
            '<a href="https://wa.me/?text=' + encodeURIComponent(v.nome + ': ' + (v.descrizione || '') + '\n' + v.url) + '" target="_blank" style="background:#16a34a;color:#fff;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;text-decoration:none;">WhatsApp</a>' +
            '<button data-vd-copia="' + escAg(v.url) + '" style="background:#e2e8f0;color:#0f172a;border:none;border-radius:8px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;">📋 Link</button>' +
          '</div>' +
        '</div>' +
      '</div>').join('');
    box.querySelectorAll('[data-vd-copia]').forEach(b => b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.vdCopia); b.textContent = 'Copiato ✓'; } catch (e) {}
    });
  }

  // 1/12: l'agente vede chi si e' prenotato alla serata dal suo link.
  // Le RLS di evento_iscrizioni mostrano a ogni agente solo le iscrizioni con il suo agente_id,
  // che il trigger evento_applica_attribuzione scrive dal codice del link.
  async function montaInvitatiSerata(ag) {
    const el = document.getElementById('ag-invitati');
    if (!el) return;
    const { data, error } = await supa.from('evento_iscrizioni')
      .select('nome, locale, tipo_attivita, citta, persone, telefono, stato, created_at, pagina_aperta_il, presenza_ok_il, esito')
      .eq('agente_id', ag.id).order('created_at', { ascending: false });
    if (error) { el.innerHTML = ''; return; }
    const righe = data || [];
    const attivi = righe.filter(r => r.stato !== 'annullato' && r.stato !== 'rifiutato');
    // 2/12: per l'agente conta chi ha detto che viene (pagina o WhatsApp) e chi ha letto la pagina
    const conf = attivi.filter(r => r.presenza_ok_il || r.stato === 'presente').length;
    const letti = attivi.filter(r => r.pagina_aperta_il).length;
    const persone = attivi.reduce((s, r) => s + (Number(r.persone) || 1), 0);
    const ST = {
      richiesta: ['Da confermare', '#fef3c7', '#b45309'], iscritto: ['Prenotato', '#fef3c7', '#b45309'],
      confermato: ['Confermato', '#dcfce7', '#059669'], presente: ['Presente ✓', '#dcfce7', '#059669'],
      no_show: ['Non venuto', '#f1f5f9', '#94a3b8'], annullato: ['Annullato', '#f1f5f9', '#94a3b8'], rifiutato: ['Annullato', '#f1f5f9', '#94a3b8']
    };
    const wa = (r) => {
      const c = String(r.telefono || '').replace(/\D/g, '');
      if (c.length < 8) return '';
      const num = c.length <= 10 ? '39' + c : c;
      const testo = 'Ciao ' + (r.nome || '') + ', ti ricordo la serata Ristoflow di lunedì 18 gennaio a Campo Antico. Ci vediamo lì!';
      return '<a href="https://wa.me/' + num + '?text=' + encodeURIComponent(testo) + '" target="_blank" rel="noopener" style="background:#dcfce7;color:#16a34a;border-radius:8px;padding:5px 9px;font-size:12px;font-weight:700;text-decoration:none;">💬</a>';
    };
    const dt = (s) => { const d = new Date(s); return d.getDate() + '/' + (d.getMonth() + 1); };
    const conto = (n, t) => '<div style="flex:1;background:#f8fafc;border-radius:10px;padding:8px;text-align:center;"><b style="display:block;font-size:20px;">' + n + '</b><span style="font-size:11px;color:#64748b;">' + t + '</span></div>';
    const riga = (r) => {
      const st = ST[r.stato] || [escAg(r.stato || ''), '#f1f5f9', '#64748b'];
      const chiuso = r.stato === 'annullato' || r.stato === 'rifiutato' || r.stato === 'no_show';
      const dett = [r.tipo_attivita, r.citta, (Number(r.persone) || 1) + ((Number(r.persone) || 1) === 1 ? ' persona' : ' persone'), 'prenotato il ' + dt(r.created_at)].filter(Boolean).map(escAg).join(' · ');
      // 2/12: i segnali della pagina di prenotazione — ha letto, ha confermato, ha liberato il posto
      const segnali = r.esito === 'non_interessato' ? '<span style="color:#b91c1c;">✕ Ha liberato il posto: non fa per lui</span>'
        : [r.pagina_aperta_il ? '👁 Ha letto la pagina' : '<span style="color:#94a3b8;">Pagina non ancora aperta</span>', r.presenza_ok_il ? '<span style="color:#059669;">✓ Ha confermato che viene</span>' : ''].filter(Boolean).join(' · ');
      return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:13px;">' +
        '<div><b>' + escAg(r.nome || '') + '</b> · ' + escAg(r.locale || '') + '<div style="color:#64748b;font-size:11px;">' + dett + '</div><div style="font-size:11px;margin-top:2px;">' + segnali + '</div></div>' +
        '<div style="display:flex;gap:6px;align-items:center;white-space:nowrap;"><span style="font-size:11px;font-weight:700;border-radius:999px;padding:3px 9px;background:' + st[1] + ';color:' + st[2] + ';">' + st[0] + '</span>' + (chiuso ? '' : wa(r)) + '</div></div>';
    };
    el.innerHTML =
      '<div style="border:1px solid #e5e7eb;border-radius:10px;padding:12px;">' +
        '<div style="font-size:13px;font-weight:800;color:#374151;margin-bottom:4px;">🎟️ I tuoi invitati alla serata del 18</div>' +
        '<div style="font-size:12px;color:#64748b;margin-bottom:10px;">Chi hai invitato tu o si è prenotato dal tuo link: restano tuoi anche se la sera inquadrano il QR sullo schermo.</div>' +
        (righe.length
          ? '<div style="display:flex;gap:8px;margin-bottom:8px;">' + conto(attivi.length, 'prenotati') + conto(conf, 'confermati') + conto(persone, 'persone in tutto') + '</div>' +
            righe.map(riga).join('') +
            '<div style="font-size:11px;color:#64748b;margin-top:8px;">Il tasto 💬 apre WhatsApp con il titolare per ricordargli la serata.</div>'
          : '<div style="color:#94a3b8;font-size:13px;text-align:center;padding:12px;">Nessuno si è ancora prenotato dal tuo link. Mandalo su WhatsApp ai titolari che visiti.</div>') +
      '</div>';
  }

  // QR Fondatore personale: il link porta il codice dell'agente, la richiesta arriva legata a lui
  async function montaFondatoreAgente() {
    const box = document.getElementById('ag-fondatore');
    const ag = window._agAgente;
    if (!box || !ag) return;
    const link = 'https://app.ristoflow-ai.com/fondatore.html?ag=' + String(ag.id).slice(0, 8);
    const [{ data: ric }, { data: mieAz }, { data: inv }] = await Promise.all([
      supa.from('fondatori_richieste').select('id, nome_locale, stato, metodo, created_at, azienda_id, ruolo_agente').order('created_at', { ascending: false }),
      supa.from('aziende').select('id, nome').order('nome'),
      supa.from('evento_inviti').select('codice').eq('agente_id', ag.id).order('created_at').limit(1),
    ]);
    const linkSerata = inv && inv[0] ? 'https://app.ristoflow-ai.com/#/evento-serata?r=' + inv[0].codice : null;
    const righe = (ric || []).filter(r => r.stato !== 'annullato');
    const az = (mieAz || []).filter(a => a.id !== ag.azienda_prova_id);
    const opzAz = az.map(a => '<option value="' + a.id + '">' + escAg(a.nome) + '</option>').join('');
    const nomeAz = {}; az.forEach(a => { nomeAz[a.id] = a.nome; });
    const dopo = (r) => {
      if (r.stato !== 'pagato') return '';
      // 1/12: alla serata del 18 il Fondatore preso al tavolo dell'agente vale il 5% per tutti, segnalatori e venditori
      if (r.azienda_id) return '<div style="font-size:11px;color:#64748b;">Inserita da Ristoflow · preso al tuo tavolo la sera del 18: 5%</div>';
      return '<div style="font-size:11px;color:#64748b;">Ristoflow inserisce l\'azienda del locale e te la collega.</div>';
    };
    const ST = { da_verificare: 'Da verificare', in_attesa_pagamento: 'In attesa di pagamento', pagato: 'Pagato ✓' };
    box.innerHTML = `
      <div style="font-size:13px;font-weight:800;color:#374151;margin-bottom:6px;">👑 Il tuo QR Fondatore</div>
      <div style="font-size:12px;color:#64748b;margin-bottom:10px;">Fallo inquadrare al titolare: la richiesta arriva legata a te, e il locale resta tuo nei compensi.</div>
      ${linkSerata ? '<div style="background:#f5f3ff;border-radius:8px;padding:8px 10px;margin-bottom:12px;font-size:12px;"><b>Il tuo link per invitare alla serata del 18</b><div style="word-break:break-all;color:#374151;margin:4px 0;">' + escAg(linkSerata) + '</div><button id="ag-sr-copia" style="background:#7C3AED;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;">📋 Copia link serata</button><div style="color:#64748b;margin-top:4px;">Chi si prenota da qui resta tuo, anche se poi inquadra il QR sullo schermo.</div></div>' : ''}
      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start;">
        <div id="ag-fo-qr" style="background:#fff;padding:8px;border:1px solid #e5e7eb;border-radius:10px;min-width:156px;min-height:156px;"></div>
        <div style="flex:1;min-width:200px;">
          <input readonly value="${escAg(link)}" style="width:100%;padding:8px;border:1.5px solid #d1d5db;border-radius:8px;font-size:12px;">
          <button id="ag-fo-copia" style="margin-top:6px;background:#7C3AED;color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:700;cursor:pointer;">📋 Copia link</button>
          <div style="margin-top:12px;font-size:12px;font-weight:700;color:#374151;">Richieste dal tuo QR: ${righe.length}</div>
          ${righe.map(r => '<div style="font-size:12px;padding:4px 0;border-bottom:1px solid #f1f5f9;">' + escAg(r.nome_locale) + ' · <span style="color:' + (r.stato === 'pagato' ? '#059669' : '#b45309') + ';font-weight:700;">' + (ST[r.stato] || escAg(r.stato)) + '</span>' + dopo(r) + '</div>').join('')}
        </div>
      </div>`;
    const disegna = () => {
      const el = document.getElementById('ag-fo-qr'); if (!el) return;
      if (!window.QRCode) { setTimeout(disegna, 300); return; }
      el.innerHTML = '';
      new window.QRCode(el, { text: link + '&qr=1', width: 140, height: 140, correctLevel: window.QRCode.CorrectLevel.M });
    };
    disegna();
    document.getElementById('ag-fo-copia').onclick = async () => {
      try { await navigator.clipboard.writeText(link); document.getElementById('ag-fo-copia').textContent = 'Copiato ✓'; } catch (e) {}
    };
    const srBtn = document.getElementById('ag-sr-copia');
    if (srBtn) srBtn.onclick = async () => { try { await navigator.clipboard.writeText(linkSerata); srBtn.textContent = 'Copiato ✓'; } catch (e) {} };
    if (srBtn && srBtn.parentElement) {
      srBtn.parentElement.insertAdjacentHTML('afterend', '<div id="ag-invitati" style="margin-bottom:12px;"></div>');
      montaInvitatiSerata(ag);
    }
    box.querySelectorAll('[data-ag-fo]').forEach(sel => sel.onchange = async () => {
      if (!sel.value) return;
      if (!confirm('Colleghi questo posto Fondatore all\'azienda scelta? Il contratto diventa tuo.')) { sel.value = ''; return; }
      const { error } = await supa.rpc('fondatore_collega_azienda', { p_richiesta: sel.dataset.agFo, p_azienda: sel.value });
      if (error) alert(error.message); else montaFondatoreAgente();
    });
  }

  window.agCopiaTemplate = function() {
    const text = document.getElementById('ag-wa-template')?.textContent || '';
    navigator.clipboard.writeText(text).then(()=>alert('✅ Copiato!'));
  };

  // ── APPUNTAMENTI ──
  window.agApriModaleApp = function(id) {
    window._agEditAppId = id || null;
    const app = id ? window._agAppList.find(a=>a.id===id) : null;
    const modal = document.getElementById('ag-app-modal');
    const body = document.getElementById('ag-app-body');
    document.getElementById('ag-app-title').textContent = app ? 'Modifica appuntamento' : 'Nuovo appuntamento';
    const v = (f,d='') => app?.[f] ?? d;

    body.innerHTML = `
      <div style="display:grid;gap:10px;">
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">TITOLO *</label>
          <input id="aga-titolo" value="${escAg(v('titolo'))}" placeholder="Es. Visita Trattoria Da Mario" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">NOME LOCALE</label>
          <input id="aga-locale" value="${escAg(v('nome_locale'))}" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">DATA *</label>
            <input id="aga-data" type="date" value="${v('data', new Date().toISOString().split('T')[0])}" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
          </div>
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">ORA</label>
            <input id="aga-ora" type="time" value="${v('ora')}" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">TIPO</label>
            <select id="aga-tipo" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
              ${['visita','follow_up','demo','chiamata'].map(t=>`<option ${v('tipo')===t?'selected':''}>${t}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">TELEFONO</label>
            <input id="aga-tel" value="${escAg(v('telefono'))}" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
          </div>
        </div>
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">INDIRIZZO</label>
          <input id="aga-indirizzo" value="${escAg(v('indirizzo'))}" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">NOTE</label>
          <textarea id="aga-note" rows="2" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;resize:vertical;">${escAg(v('note'))}</textarea>
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;">
        ${app ? `<button onclick="agEliminaApp('${app.id}')" style="background:#fee2e2;color:#DC2626;border:none;border-radius:8px;padding:9px 14px;font-size:12px;font-weight:700;cursor:pointer;margin-right:auto;">🗑 Elimina</button>` : ''}
        <button onclick="agChiudiModaleApp()" style="background:#f1f5f9;border:none;border-radius:8px;padding:9px 14px;font-size:12px;font-weight:700;cursor:pointer;">Annulla</button>
        <button onclick="agSalvaApp()" style="background:#7C3AED;color:white;border:none;border-radius:8px;padding:9px 18px;font-size:12px;font-weight:700;cursor:pointer;">💾 Salva</button>
      </div>`;
    modal.style.display = 'flex';
  };

  window.agChiudiModaleApp = function() {
    document.getElementById('ag-app-modal').style.display = 'none';
    window._agEditAppId = null;
  };

  window.agSalvaApp = async function() {
    const payload = {
      agente_id: window._agAgente.id,
      titolo: document.getElementById('aga-titolo')?.value?.trim(),
      nome_locale: document.getElementById('aga-locale')?.value?.trim() || null,
      data: document.getElementById('aga-data')?.value,
      ora: document.getElementById('aga-ora')?.value || null,
      tipo: document.getElementById('aga-tipo')?.value,
      telefono: document.getElementById('aga-tel')?.value?.trim() || null,
      indirizzo: document.getElementById('aga-indirizzo')?.value?.trim() || null,
      note: document.getElementById('aga-note')?.value?.trim() || null,
    };
    if (!payload.titolo || !payload.data) { alert('Inserisci almeno titolo e data'); return; }

    if (window._agEditAppId) await window._agSupa.from('agenti_appuntamenti').update(payload).eq('id', window._agEditAppId);
    else await window._agSupa.from('agenti_appuntamenti').insert(payload);

    agChiudiModaleApp();
    location.reload();
  };

  window.agEliminaApp = async function(id) {
    if (!confirm('Eliminare questo appuntamento?')) return;
    await window._agSupa.from('agenti_appuntamenti').delete().eq('id', id);
    agChiudiModaleApp();
    location.reload();
  };

  window.agSegnaAppFatto = async function(id) {
    await window._agSupa.from('agenti_appuntamenti').update({ stato: 'fatto' }).eq('id', id);
    location.reload();
  };

  // ── QUICK LEAD ──
  window.agApriModaleLead = function() {
    const modal = document.getElementById('ag-lead-modal');
    const body = document.getElementById('ag-lead-body');
    body.innerHTML = `
      <div style="display:grid;gap:10px;">
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">NOME LOCALE *</label>
          <input id="agl-nome" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">PIANO INTERESSE</label>
            <select id="agl-piano" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
              <option value="">—</option>
              ${['starter','business','pro','hotel','full'].map(p=>`<option>${p}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">STATO</label>
            <select id="agl-stato" style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;">
              ${['segnalato','visitato','trial','pagante','perso'].map(s=>`<option>${s}</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <label style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">NOTE VISITA</label>
          <textarea id="agl-note" rows="3" placeholder="Temperatura cliente, problema emerso, prossimo step..." style="width:100%;padding:9px 12px;border:1.5px solid #e5e7eb;border-radius:8px;font-size:13px;box-sizing:border-box;resize:vertical;"></textarea>
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;">
        <button onclick="agChiudiModaleLead()" style="background:#f1f5f9;border:none;border-radius:8px;padding:9px 14px;font-size:12px;font-weight:700;cursor:pointer;">Annulla</button>
        <button onclick="agSalvaQuickLead()" style="background:#059669;color:white;border:none;border-radius:8px;padding:9px 18px;font-size:12px;font-weight:700;cursor:pointer;">💾 Registra</button>
      </div>`;
    modal.style.display = 'flex';
  };

  window.agChiudiModaleLead = function() {
    document.getElementById('ag-lead-modal').style.display = 'none';
  };

  window.agSalvaQuickLead = async function() {
    const nome = document.getElementById('agl-nome')?.value?.trim();
    if (!nome) { alert('Inserisci il nome del locale'); return; }
    await window._agSupa.from('agenti_lead').insert({
      agente_id: window._agAgente.id,
      nome_locale: nome,
      piano: document.getElementById('agl-piano')?.value || null,
      stato: document.getElementById('agl-stato')?.value || 'segnalato',
      note: document.getElementById('agl-note')?.value?.trim() || null,
    });
    agChiudiModaleLead();
    location.reload();
  };

  function escAg(v) {
    return String(v||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // Render iniziale
  // 2/12: il segnalatore (non ancora venditore) vede una Home semplice: invita, invitati, agenda, link, guadagni.
  if (agente.tipo === 'segnalatore' && !agente.abilitato_vendita) renderSegnalatore();
  else renderAgAgenda(document.getElementById('ag-content'));

  async function renderSegnalatore() {
    const wrap = container.querySelector('.ag-wrap');
    if (!wrap) return;
    const hero = wrap.querySelector('.ag-hero');
    if (hero) hero.outerHTML = '<div style="background:#023C59;border-radius:18px;padding:20px 22px;color:#fff;margin-bottom:14px;">'
      + '<div style="font-size:22px;font-weight:800;">Ciao ' + escAg(agente.nome) + ' 👋</div>'
      + '<div style="font-size:13px;color:#C5D6E0;margin-top:3px;">Segnalatore · ' + escAg((agente.zona || []).join(', ') || 'zona da definire') + '</div></div>';
    const kpi = wrap.querySelector('.ag-tabs') ? wrap.querySelector('.ag-tabs').previousElementSibling : null;
    if (kpi && kpi.classList.contains('ag-card')) kpi.style.display = 'none';
    const tabs = wrap.querySelector('.ag-tabs'); if (tabs) tabs.style.display = 'none';
    const GUIDA = 'https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/assets/ristoflow/agenti/Come-iniziare-agente.pdf';
    const MANUALE = 'https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/assets/ristoflow/agenti/Manuale-agente-Ristoflow.pdf';
    const { data: inv } = await supa.from('evento_inviti').select('codice').eq('agente_id', agente.id).order('created_at').limit(1);
    const codice = inv && inv[0] ? inv[0].codice : '';
    const linkSerata = codice ? 'https://app.ristoflow-ai.com/#/evento-serata?r=' + codice : '';
    const box = 'background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:14px;margin-top:12px;';
    const el = document.getElementById('ag-content');
    el.innerHTML =
      '<button id="sg-invita" style="display:block;width:100%;background:#16a34a;color:#fff;border:none;border-radius:16px;padding:18px;text-align:center;font-size:19px;font-weight:800;box-shadow:0 4px 14px rgba(22,163,74,.3);cursor:pointer;">➕ Ho visitato un locale<span style="display:block;font-size:13px;font-weight:500;opacity:.9;margin-top:4px;">Invita il titolare alla serata del 18</span></button>' +
      '<div id="ag-invitati" style="margin-top:12px;"></div>' +
      '<div style="' + box + '"><div style="font-size:15px;font-weight:800;margin-bottom:8px;">📅 La mia agenda</div><div id="sg-agenda"></div></div>' +
      (linkSerata ? '<div style="' + box + '"><div style="font-size:15px;font-weight:800;margin-bottom:6px;">🔗 Il tuo link per la serata</div>' +
        '<div style="font-size:13.5px;color:#475569;margin-bottom:8px;">Per chi preferisce prenotarsi da solo: chi entra da qui resta tuo.</div>' +
        '<div style="background:#f1f5f9;border-radius:10px;padding:10px;font-size:13px;word-break:break-all;">' + escAg(linkSerata) + '</div>' +
        '<div style="display:flex;gap:8px;margin-top:8px;"><a href="https://wa.me/?text=' + encodeURIComponent('Ti aspetto alla serata Ristoflow di lunedì 18 gennaio a Campo Antico: ' + linkSerata) + '" target="_blank" rel="noopener" style="flex:1;text-align:center;background:#25d366;color:#fff;border-radius:10px;padding:10px;font-weight:700;font-size:14px;text-decoration:none;">Manda su WhatsApp</a>' +
        '<button id="sg-copia" style="flex:1;background:#e2e8f0;border:none;border-radius:10px;padding:10px;font-weight:700;font-size:14px;cursor:pointer;">Copia</button></div></div>' : '') +
      '<div style="' + box + '"><div style="font-size:15px;font-weight:800;margin-bottom:6px;">💶 Quanto guadagni</div>' +
        '<div style="font-size:14px;line-height:1.55;color:#334155;"><b>La sera del 18:</b> ogni Fondatore preso al tuo tavolo ti vale il 5%, cioè <b>100 €</b>.<br><b>Dopo la serata:</b> il 3% sui nuovi clienti che ci porti, nel primo anno.</div></div>' +
      '<div style="text-align:center;font-size:13.5px;color:#64748b;margin-top:14px;line-height:1.7;">Hai bisogno? Chiama Antonio: <a href="tel:+393930965070" style="font-weight:700;color:#023C59;">393 096 5070</a><br>' +
        '<a href="' + MANUALE + '" target="_blank" rel="noopener" style="color:#023C59;">📘 Manuale dell\'agente</a> · <a href="' + GUIDA + '" target="_blank" rel="noopener" style="color:#023C59;">Come iniziare</a></div>' +
      // modulo "Ho visitato un locale"
      '<div id="sg-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1000;align-items:flex-start;justify-content:center;padding:16px;overflow-y:auto;">' +
        '<div style="background:#fff;border-radius:16px;width:100%;max-width:460px;padding:20px;margin:auto;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;"><div style="font-size:18px;font-weight:800;">Ho visitato un locale</div><button id="sg-chiudi" style="background:#f1f5f9;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;">✕</button></div>' +
          '<div style="font-size:13px;color:#64748b;margin-bottom:6px;">Invita il titolare alla serata del 18</div>' +
          sgCampo('sg-nome', 'Nome del titolare', 'es. Mario', 'text') + sgCampo('sg-cognome', 'Cognome', 'es. Rossi', 'text') +
          sgCampo('sg-tel', 'Telefono (WhatsApp)', 'es. 333 123 4567', 'tel') + sgCampo('sg-email', 'Email (se ce l\'ha)', 'es. info@trattoriadamario.it', 'email') +
          '<label style="display:block;font-size:13px;font-weight:700;margin:12px 0 6px;">Tipo di attività</label><div id="sg-tipo" style="display:flex;flex-wrap:wrap;gap:6px;">' +
            ['Ristorante', 'Pizzeria', 'Trattoria', 'Bar', 'Hotel', 'Catering', 'Altro'].map(function (t) { return '<button type="button" data-v="' + t + '" class="sg-chip">' + t + '</button>'; }).join('') + '</div>' +
          sgCampo('sg-locale', 'Nome del locale', 'es. Trattoria da Mario', 'text') + sgCampo('sg-citta', 'Città', 'es. Terni', 'text') +
          '<label style="display:block;font-size:13px;font-weight:700;margin:12px 0 6px;">Quanti verranno alla serata</label><div id="sg-pers" style="display:flex;gap:6px;">' +
            [1, 2, 3].map(function (n) { return '<button type="button" data-v="' + n + '" class="sg-chip' + (n === 1 ? ' on' : '') + '" style="width:44px;">' + n + '</button>'; }).join('') + '</div>' +
          '<label style="display:flex;gap:10px;align-items:flex-start;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px;margin-top:14px;font-size:13.5px;line-height:1.45;"><input type="checkbox" id="sg-sa" style="width:20px;height:20px;margin:0;">Il titolare sa che gli scrive Antonio su WhatsApp</label>' +
          '<button id="sg-salva" style="display:block;width:100%;margin-top:14px;background:#16a34a;color:#fff;border:none;border-radius:14px;padding:15px;font-size:17px;font-weight:800;cursor:pointer;">Invita alla serata</button>' +
          '<div id="sg-esito" style="font-size:13.5px;margin-top:10px;line-height:1.5;"></div>' +
        '</div></div>' +
      '<style>.sg-chip{border:1.5px solid #d6dbe1;border-radius:999px;padding:8px 13px;font-size:14px;background:#fff;cursor:pointer;}.sg-chip.on{background:#023C59;border-color:#023C59;color:#fff;}</style>';

    // agenda: la stessa dei venditori, senza il tasto "registra visita" dei lead
    const elAg = document.getElementById('sg-agenda');
    renderAgAgenda(elAg);
    elAg.querySelectorAll('button[onclick^="agApriModaleLead"]').forEach(function (b) { if (b.parentElement) b.parentElement.remove(); });
    montaInvitatiSerata(agente);

    const cp = document.getElementById('sg-copia');
    if (cp) cp.onclick = async function () { try { await navigator.clipboard.writeText(linkSerata); cp.textContent = 'Copiato ✓'; } catch (e) {} };
    const modal = document.getElementById('sg-modal');
    document.getElementById('sg-invita').onclick = function () { modal.style.display = 'flex'; };
    document.getElementById('sg-chiudi').onclick = function () { modal.style.display = 'none'; };
    ['sg-tipo', 'sg-pers'].forEach(function (id) {
      const g = document.getElementById(id);
      g.querySelectorAll('.sg-chip').forEach(function (b) { b.onclick = function () { g.querySelectorAll('.sg-chip').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); }; });
    });
    document.getElementById('sg-salva').onclick = async function () {
      const v = function (id) { return (document.getElementById(id).value || '').trim(); };
      const esito = document.getElementById('sg-esito');
      const tipo = document.querySelector('#sg-tipo .sg-chip.on');
      const pers = document.querySelector('#sg-pers .sg-chip.on');
      const tel = v('sg-tel').replace(/[^\d+]/g, '');
      const manca = [];
      if (!v('sg-nome')) manca.push('nome'); if (!v('sg-cognome')) manca.push('cognome');
      if (tel.replace(/\D/g, '').length < 9) manca.push('telefono'); if (!tipo) manca.push('tipo di attività');
      if (!v('sg-locale')) manca.push('nome del locale'); if (!v('sg-citta')) manca.push('città');
      if (manca.length) { esito.style.color = '#b91c1c'; esito.textContent = 'Manca: ' + manca.join(', ') + '.'; return; }
      if (!document.getElementById('sg-sa').checked) { esito.style.color = '#b91c1c'; esito.textContent = 'Spunta che il titolare sa che gli scrive Antonio: senza, il messaggio arriverebbe a uno sconosciuto.'; return; }
      const btn = document.getElementById('sg-salva'); btn.disabled = true; btn.textContent = 'Invio…';
      const { error } = await supa.from('evento_iscrizioni').insert({
        evento_slug: 'serata-23-settembre-2026', nome: v('sg-nome') + ' ' + v('sg-cognome'), telefono: tel,
        email: v('sg-email') || null, tipo_attivita: tipo.dataset.v, locale: v('sg-locale'), citta: v('sg-citta'),
        persone: Number(pers ? pers.dataset.v : 1), invito_codice: codice || null, fonte: 'visita_agente'
      });
      btn.disabled = false; btn.textContent = 'Invita alla serata';
      if (error) { esito.style.color = '#b91c1c'; esito.textContent = 'Non è andata: ' + (error.message || 'riprova') + '. Se continua, chiama Antonio.'; return; }
      esito.style.color = '#059669';
      esito.textContent = 'Fatto ✓ Al titolare arriva ora il messaggio di Ristoflow con il suo posto per il 18. Lo trovi tra i tuoi invitati.';
      ['sg-nome', 'sg-cognome', 'sg-tel', 'sg-email', 'sg-locale', 'sg-citta'].forEach(function (id) { document.getElementById(id).value = ''; });
      document.getElementById('sg-sa').checked = false;
      montaInvitatiSerata(agente);
      setTimeout(function () { modal.style.display = 'none'; esito.textContent = ''; }, 2500);
    };
  }
  function sgCampo(id, etichetta, esempio, tipo) {
    return '<label for="' + id + '" style="display:block;font-size:13px;font-weight:700;margin:12px 0 5px;">' + etichetta + '</label>' +
      '<input id="' + id + '" type="' + tipo + '" placeholder="' + esempio + '" style="width:100%;box-sizing:border-box;border:1.5px solid #d6dbe1;border-radius:10px;padding:12px;font-size:16px;">';
  }
}
