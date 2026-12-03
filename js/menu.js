import { appAttiva } from "./app-profili.js?v=6";

export function initMenu() {

  const menu = document.getElementById("global-menu");
  const toggle = document.getElementById("menu-toggle");
  const headerRight = document.getElementById("header-right");

  if (!menu || !toggle) return;

  if (headerRight && !document.getElementById("notif-bell")) {
    // ── ICONA WHATSAPP ───────────────────────────────────────────────────
    if (!document.getElementById("wa-btn-header")) {
      const waBtn = document.createElement("div");
      waBtn.id = "wa-btn-header";
      waBtn.title = "WhatsApp Inbox";
      waBtn.style.cssText = `
        position: relative;
        cursor: pointer;
        margin-left: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        background: #f0f7ff;
      `;
      waBtn.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="#25D366" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2C6.477 2 2 6.477 2 12c0 1.89.525 3.66 1.438 5.168L2 22l4.964-1.418A9.954 9.954 0 0012 22c5.523 0 10-4.477 10-10S17.523 2 12 2zm0 18a7.946 7.946 0 01-4.073-1.115l-.292-.173-3.024.865.852-3.114-.19-.302A7.96 7.96 0 014 12c0-4.411 3.589-8 8-8s8 3.589 8 8-3.589 8-8 8zm4.406-5.884c-.241-.121-1.428-.704-1.649-.785-.221-.08-.382-.12-.543.12-.16.242-.622.786-.763.947-.14.162-.281.182-.522.061-.241-.121-1.018-.375-1.939-1.197-.716-.64-1.2-1.43-1.341-1.671-.14-.242-.015-.372.106-.493.108-.108.241-.282.362-.422.12-.141.16-.242.241-.403.08-.161.04-.302-.02-.423-.06-.12-.543-1.309-.744-1.792-.196-.47-.395-.406-.543-.414l-.463-.008a.888.888 0 00-.643.302c-.221.242-.844.824-.844 2.01 0 1.186.864 2.332.984 2.493.121.16 1.7 2.596 4.12 3.641.576.248 1.025.396 1.374.507.577.184 1.103.158 1.518.096.463-.069 1.428-.584 1.629-1.148.2-.563.2-1.046.14-1.147-.06-.1-.221-.16-.462-.282z"/>
        </svg>
        <div id="wa-badge" style="
          position: absolute;
          top: -4px;
          right: -4px;
          background: #ef4444;
          color: white;
          border-radius: 50%;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 5px;
          display: none;
          min-width: 16px;
          text-align: center;
        ">0</div>
      `;
      waBtn.onclick = () => {
        window.location.hash = "#/bo-whatsapp";
        closeMenu();
      };
      headerRight.appendChild(waBtn);
    }

    // ── POLLING BADGE WA ─────────────────────────────────────────────────
    window.updateWaBadge = (count) => {
      const badge = document.getElementById("wa-badge");
      if (!badge) return;
      badge.textContent = count;
      badge.style.display = count > 0 ? "block" : "none";
    };

    async function pollWaBadge() {
      const aziendaId = window.state?.azienda?.id;
      if (!aziendaId) return;
      try {
        const { count } = await (window.supabaseClient || window.supabase)
          .from("whatsapp_messaggi")
          .select("id", { count: "exact", head: true })
          .eq("azienda_id", aziendaId)
          .eq("letto", false);
        window.updateWaBadge(count || 0);
      } catch {}
    }

    setTimeout(() => { pollWaBadge(); setInterval(pollWaBadge, 30000); }, 3000);

    // ── AVVISO FERIE / PERMESSI / MALATTIA DA APPROVARE (solo admin) ──
    async function pollAssenze() {
      const aziendaId = window.state?.azienda?.id;
      const r = String((window.normalizeRuolo ? window.normalizeRuolo(window.state?.viewAs || window.state?.ruolo) : (window.state?.viewAs || window.state?.ruolo)) || "").toLowerCase();
      let el = document.getElementById("avviso-assenze");
      if (!aziendaId || !["admin", "superadmin"].includes(r)) { el?.remove(); return; }
      try {
        const { data } = await (window.supabaseClient || window.supabase).from("richieste_assenze")
          .select("id, tipo").eq("azienda_id", aziendaId).eq("stato", "richiesto");
        const n = (data || []).length;
        const firma = (data || []).map((x) => x.id).sort().join(",");
        if (!n || sessionStorage.getItem("avviso-assenze-chiuso") === firma || location.hash.startsWith("#/hr-admin")) { el?.remove(); return; }
        const mal = (data || []).filter((x) => x.tipo === "malattia").length;
        if (!el) {
          el = document.createElement("div");
          el.id = "avviso-assenze";
          el.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:calc(70px + env(safe-area-inset-top,0px));z-index:9990;display:flex;align-items:center;gap:8px;background:#fff7ed;border:1.5px solid #fdba74;color:#9a3412;border-radius:999px;padding:8px 8px 8px 14px;font:700 13.5px system-ui,-apple-system,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.12);max-width:92vw;";
          document.body.appendChild(el);
        }
        el.innerHTML = `<span style="cursor:pointer" data-apri>${mal ? "🤒" : "📆"} ${n} ${n === 1 ? "richiesta" : "richieste"} da approvare${mal ? ` (${mal} malattia)` : ""} · Apri</span>
          <button type="button" data-chiudi style="border:0;background:#fed7aa;color:#9a3412;border-radius:50%;width:24px;height:24px;font-weight:800;cursor:pointer;">✕</button>`;
        el.querySelector("[data-apri]").onclick = () => { window.location.hash = "#/hr-admin"; el.remove(); };
        el.querySelector("[data-chiudi]").onclick = () => { sessionStorage.setItem("avviso-assenze-chiuso", firma); el.remove(); };
      } catch {}
    }
    if (!window.__avvisoAssenze) {
      window.__avvisoAssenze = true;
      setTimeout(() => { pollAssenze(); setInterval(pollAssenze, 60000); window.addEventListener("hashchange", pollAssenze); }, 3500);
    }

    // ── PULSANTE TONY AI — in header ─────────────────────────────────────
    if (!document.getElementById("tony-btn-header")) {
      const tonyBtn = document.createElement("div");
      tonyBtn.id = "tony-btn-header";
      tonyBtn.title = "Tony AI";
      tonyBtn.style.cssText = `
        cursor: pointer;
        margin-left: 10px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        gap: 3px;
      `;
      tonyBtn.innerHTML = `
        <img src="https://cuhcscpvhypoaplcmtjk.supabase.co/storage/v1/object/public/Avatar/Tony.png"
          style="width:42px;height:42px;border-radius:50%;object-fit:cover;border:2px solid #0E5A7A;box-shadow:0 2px 8px rgba(14,90,122,0.3);" />
        <span style="font-size:9px;font-weight:800;color:#0E5A7A;letter-spacing:0.4px;line-height:1;white-space:nowrap;">Tony.AI</span>
      `;
      tonyBtn.onclick = () => {
        window.location.hash = "#/ai";
        closeMenu();
      };
      headerRight.appendChild(tonyBtn);
    }

    // RistoflowBook rimosso dall'header su richiesta (restano solo WhatsApp e Tony)

    // Tasting rimosso dall'header — disponibile nel menu laterale

  }

  let overlay = document.querySelector(".menu-overlay");

  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "menu-overlay";
    document.body.appendChild(overlay);
  }

  function getRuoloAttivo() {
    const raw = window.state?.viewAs || window.state?.ruolo;
    return window.normalizeRuolo ? window.normalizeRuolo(raw) : raw;
  }

  function isSuperadmin() {
    return !window.state?.viewAs && (
      window.state?.isSuperadmin === true ||
      getRuoloAttivo() === "superadmin"
    );
  }

  // Azienda Ristoflow: i moduli ancora in prova si accendono solo qui.
  const AZIENDA_RISTOFLOW = "a43d41b5-f4ac-494f-8144-6574347a754f";
  // Italian Experience: azienda che vende i pacchetti viaggio di Campo Antico, usa lo stesso modulo.
  const AZIENDA_ITALIAN_EXP = "e2238dff-9975-4da5-a1bb-4c22eec1b902";
  const AZIENDE_VIAGGI = [AZIENDA_RISTOFLOW, AZIENDA_ITALIAN_EXP];

  function isAziendaRole() {
    const r = getRuoloAttivo();
    return ["admin", "manager", "operatore", "addetto_marketing"].includes(r);
  }

  function can(route) {
    if (!route) return true;
    const cleanRoute = String(route).split("?")[0];

    if (window.hasPermission) {
      // 25/11: le tab Fatture e Pagamenti di Acquisti sono solo del titolare
      if (cleanRoute === "acquisti" && /[?&]tab=(fatture|pagamenti)\b/.test(String(route))) return window.hasPermission("acquisti-fatture");
      return window.hasPermission(cleanRoute);
    }

    if (isSuperadmin()) return true;
    return isAziendaRole();
  }

  function go(route) {

    if (!can(route)) return;
    window.location.hash = "#/" + route;
    closeMenu();
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function getProfiloUtente() {

    const user = window.state?.user || {};
    const meta = user.user_metadata || {};

    const profile =
      window.state?.userProfile ||
      window.state?.profilo ||
      window.state?.dipendente ||
      {};

    const nome =
      profile.nome ||
      meta.nome ||
      meta.first_name ||
      "";

    const cognome =
      profile.cognome ||
      meta.cognome ||
      meta.last_name ||
      "";

    const displayName =
      [nome, cognome]
        .filter(Boolean)
        .join(" ")
        .trim() || "Utente";

    const foto =
      profile.foto_url ||
      profile.avatar_url ||
      meta.foto_url ||
      meta.avatar_url ||
      "";

    const ruolo =
      getRuoloAttivo() || "";

    return {
      nome,
      cognome,
      displayName,
      foto,
      ruolo
    };
  }

  async function loadMenuUserProfile() {

    const user =
      window.state?.user;

    const aziendaId =
      window.state?.azienda?.id;

    if (
      !user?.id ||
      !aziendaId ||
      window.state?.userProfile?.__loadedFor === user.id
    ) return;

    try {

      const { data } =
        await window.supabaseClient
          .from("dipendenti")
          .select(`
            nome,
            cognome,
            telefono,
            email,
            foto_url,
            avatar_url,
            ruolo
          `)
          .eq("user_id", user.id)
          .eq("azienda_id", aziendaId)
          .maybeSingle();

      if (data) {

        window.state.userProfile = {
          ...data,
          __loadedFor: user.id
        };

      }

    } catch (e) {

      console.warn(
        "Profilo menu non caricato:",
        e
      );

    }
  }

  function renderMenuHeader() {

    const azienda =
      window.state?.azienda;

    const sede =
      window.state?.sedeAttiva;

    const profilo =
      getProfiloUtente();

    const avatar =
      profilo.foto ||
      (
        "https://ui-avatars.com/api/?name=" +
        encodeURIComponent(profilo.displayName)
      );

    const header =
      document.createElement("div");

    header.className =
      "menu-user-header";

    header.innerHTML = `
      <div class="menu-company-name">
        ${escapeHtml(azienda?.nome || "Ristoflow")}
      </div>

      <div class="menu-company-site">
        ${escapeHtml(sede?.nome || "Nessuna sede attiva")}
      </div>

      <div class="menu-user-row">

        <img
          class="menu-user-avatar"
          src="${escapeHtml(avatar)}"
          alt="Foto profilo"
        />

        <div class="menu-user-info">

          <div class="menu-user-name">
            ${escapeHtml(profilo.displayName)}
          </div>

          <div class="menu-user-role">
            ${escapeHtml(profilo.ruolo)}
          </div>

        </div>

      </div>
    `;

    return header;
  }

  function getMenu() {
    const sections = [];
    const ruolo = getRuoloAttivo();

    // La wedding planner non e' personale interno: vede solo gli eventi.
    // Il resto e' chiuso anche nel database, questo e' solo il menu.
    if (String(ruolo || "").toLowerCase() === "agenzia") {
      return [{
        key: "eventi",
        title: "🎪 EVENTI",
        items: [
          { label: "📑 Preventivi", route: "preventivi" },
          { label: "🌍 Richieste dal sito", route: "richieste-sito" },
          { label: "🍽 Modelli di menu", route: "menu-tipo" },
          { label: "🌐 Preventivo online", route: "preventivo-online" },
          { label: "🏛️ Location",   route: "bo-location-ricevimenti" },
        ]
      }];
    }

    // App per reparto (Comande, Produzione, Marketing... o tablet bloccato): solo le sue voci.
    const appRep = appAttiva();
    if (appRep) {
      return [{
        key: "app-" + appRep.id,
        title: appRep.titolo,
        items: appRep.voci,   // nessuna uscita, nemmeno per l'admin
      }];
    }

    // ── PIATTAFORMA (solo superadmin) — visibile anche con viewAs attivo ──
    const isSa = window.state?.isSuperadmin === true
      || window.state?.ruolo === "superadmin"
      || window.state?.ruoloRaw === "superadmin"
      || (window.state?.aziende || []).some(a => a.ruolo === "superadmin");
    if (isSa) {
      sections.push({
        title: "PIATTAFORMA",
        items: [
          { label: "🖥️ Dashboard SaaS",    route: "homePiattaforma" },
          { label: "🏢 Gestione Aziende",  route: "gestioneAziende" },
          { label: "💍 Wedding Planner",   route: "gestioneWeddingPlanner" },
          { label: "➕ Crea Azienda",      route: "creaAzienda"     },
          { label: "💳 Piani Abbonamento", route: "gestionePiani"   },
          { label: "⚡ Consumi AI",        route: "consumiAI"      },
          { label: "🧠 Super Tony",        route: "super-tony"     },
          // Agenzia viaggi: il super admin la apre da qualunque azienda (si porta su Ristoflow da solo).
          // Dentro Ristoflow c'e' gia' la sua sezione, qui non si ripete.
          ...(!AZIENDE_VIAGGI.includes(window.state?.azienda?.id) ? [
            { label: "🚐 Agenzia viaggi",    route: "agenzia-viaggi" },
            { label: "✈️ Voli in offerta",    route: "voli-offerta"   },
          ] : []),
        ]
      });
    }

    // ── OPERATIVO ──
    sections.push({
      key: "operativo",
      title: "OPERATIVO",
      items: [
        { label: "🏠 Home",             route: "home"           },
        { label: "👨‍🍳 Display Cucina", route: "display-cucina" },
        { label: "📦 Magazzino",        route: "magazzino"      },
        // le Attrezzature stanno nella sezione MAGAZZINIERE, subito sotto
        { label: "🕒 Timbratura",       route: "timbrature"     },
      ]
    });

    // ── MAGAZZINIERE ── (tocco sul nome = home della sezione)
    sections.push({
      key: "magazziniere",
      title: "📦 MAGAZZINIERE",
      items: [
        { label: "🧰 Attrezzature",     route: "magazzino-attrezzature" },
      ]
    });

    // ── SALA ──
    sections.push({
      key: "sala",
      title: "🪑 SALA",
      items: [
        { label: "🪑 Comande",           route: "bo-comande"         },
        // Formula a prezzo fisso (all you can eat): solo dove il modulo è acceso
        ...(window.state?.azienda?.features?.formula_fissa ? [{ label: "🍣 Formula fissa", route: "formula-sala" }] : []),
        { label: "📅 Prenotazioni",      route: "prenotazioni"       },
        { label: "🛍 Asporto e Delivery", route: "ordini-asporto"    },
        { label: "📦 Preordini",         route: "preordini"          },
        { label: "🖨 Menu da tavolo",    route: "menu-tavolo"        },
        { label: "📋 Mansionario Sala",  route: "mansionario-sala"   },
        { label: "🗺️ Mappa Sala",       route: "sala"               },
      ]
    });

    sections.push({
      key: "eventi",
      title: "🎪 EVENTI",
      items: [
        { label: "📑 Preventivi",        route: "preventivi"         },
        { label: "🌍 Richieste dal sito", route: "richieste-sito"   },
        { label: "🍽 Modelli di menu",    route: "menu-tipo"        },
        { label: "🌐 Preventivo online",  route: "preventivo-online" },
        { label: "🏛️ Location",          route: "bo-location-ricevimenti" },
        { label: "🎪 Servizi e personale", route: "servizi-eventi"    },
        { label: "🍽 Isole del buffet",    route: "isole-buffet"      },
      ]
    });

    // ── CUCINA ──
    sections.push({
      key: "cucina",
      home: "home-cucina",
      title: "CUCINA",
      items: [
        { label: "📖 Ricette e menu", route: "ricettario", children: [
          { label: "📖 Ricettario",         route: "ricettario"         },
          { label: "➕ Nuova ricetta",       route: "crea-ricetta" },
          { label: "⚖️ Grammature servizio", route: "grammature-servizio" },
          { label: "🍽️ Menu del Giorno", route: "menu-giorno" },
        ] },
        { label: "🏭 Produzione", route: "produzione", children: [
          { label: "🏭 Produzione",          route: "produzione"         },
          { label: "🟢 Produzioni aperte",   route: "produzioni-aperte"  },
          { label: "🧪 Preparazioni",        route: "preparazioni"       },
          { label: "📋 Planning",            route: "planner-produzione" },
          { label: "📷 Banchetto da foto",   route: "banchetto-foto"    },
          { label: "🗂 Schede evento",       route: "scheda-evento"     },
          // Spesa banchetti: confluita in Acquisti › Ordini (un ordine solo per banchetti, trattoria e scorte)
          { label: "🥂 Modelli buffet",      route: "modelli-buffet"    },
          { label: "📅 Giorni di lavorazione", route: "giorni-lavorazione" },
          { label: "🏭 Per le sedi",         route: "cc-sedi"           },
          { label: "📒 Registro lotti",      route: "registro-lotti"    },
          { label: "🏷 Rotolo etichette",    route: "rotolo-etichette"  },
          { label: "📷 Lotti in arrivo",     route: "lotti-fornitore"   },
          { label: "🔪 Sezionatura",         route: "sezionatura"       },
          { label: "⏰ Scadenze",            route: "scadenze"          },
          { label: "📊 Produttività",        route: "produttivita-produzione" },
        ] },
        { label: "🏭 Schermo Produzioni",   route: "kds-produzioni"    },
        { label: "🔔 Avvisi HACCP (manager)", route: "alert-haccp-config" },
        { label: "🔌 Dispositivi", route: "bo-dispositivi", children: [
          { label: "⚡ Energia", route: "bo-dispositivi?tab=energia" },
          { label: "📋 Log", route: "bo-dispositivi?tab=log" },
        ] },
        { label: "📋 Mansionario Cucina",  route: "mansionario-cucina" },
        { label: "🌡️ Cotture CBT",        route: "cotture-cbt" },
        { label: "🗺️ Layout",             route: "layout-cucina" },
      ]
    });

    // ── GESTIONE ──
    if (isAziendaRole() || isSuperadmin()) {
      sections.push({
        key: "gestione",
        title: "GESTIONE",
        items: [
          { label: "💳 Cassa",            route: "cassa-libera"      },
          { label: "🧾 Chiusura cassa",   route: "chiusura-cassa"    },
          { label: "🧮 Ragioniere",       route: "bo-bilancio"       },
          { label: "🛒 Acquisti", route: "acquisti", children: [
            { label: "Fatture", route: "acquisti?tab=fatture" },
            { label: "DDT", route: "acquisti?tab=ddt" },
            { label: "Pagamenti", route: "acquisti?tab=pagamenti" },
            { label: "Fornitori", route: "acquisti?tab=fornitori" },
            { label: "Listini", route: "acquisti?tab=listini" },
            { label: "Riordino", route: "acquisti?tab=riordino" },
            { label: "Ordini", route: "acquisti?tab=ordini" },
            { label: "Autofatture", route: "autofatture" },
          ] },
          { label: "🧾 Fatture emesse", route: "fatture-emesse" },
          { label: "💳 Bonifici Stripe", route: "stripe-bonifici" },
          { label: "💰 Venduto",          route: "venduto"           },
          { label: "📈 Margini",          route: "margini"           },
          { label: "🍝 Food cost mancanti", route: "food-cost-mancanti" },
          { label: "💸 Spese fisse", route: "spese-fisse" },
          { label: "📊 Menu Engineering", route: "menu-intelligence" },
        ]
      });

      sections.push({
        key: "menu_prodotti",
        title: "MENU & PRODOTTI",
        items: [
          { label: "📋 Menu Builder",     route: "bo-menu"           },
          { label: "🍽️ Piatti forti",     route: "bo-piatti-forti"   },
          { label: "🧺 Prodotti",         route: "bo-prodotti"       },
          { label: "📂 Categorie",        route: "bo-categorie"      },
          { label: "🍳 Ricette BO",       route: "ricettario"        },
          { label: "📦 Magazzino BO",     route: "bo-magazzino"      },
          { label: "👨‍🍳 Produzione BO",  route: "produzioni-aperte"     },
        ]
      });

      sections.push({
        key: "marketing",
        title: "MARKETING & CRM",
        items: [
          { label: "📉 Analytics",          route: "bo-analytics"      },
          { label: "📈 Risultati campagne", route: "bo-risultati-campagne" },
          { label: "🔥 Clienti caldi", route: "bo-clienti-caldi" },
          { label: "👥 Clienti", route: "bo-tag", children: [
            { label: "🏷️ Tag & LTV",         route: "bo-tag"            },
            { label: "🎫 Fidelity & Network", route: "bo-fidelity"       },
            { label: "⭐ Recensioni ricevute", route: "recensioni-ricevute" },
            { label: "📝 Sondaggi clienti",  route: "bo-sondaggi-clienti" },
            { label: "⚙️ Config recensioni", route: "recensioni"        },
            { label: "📸 Chi ci tagga",       route: "bo-menzioni"       },
          ] },
          { label: "📣 Campagne", route: "bo-marketing", children: [
            { label: "📣 Campagne",           route: "bo-marketing"      },
            { label: "📧 Mail marketing",     route: "mail-marketing"    },
            { label: "🎁 Promo",              route: "bo-promo"          },
            { label: "📊 Analisi Promo",      route: "bo-promo-analisi"  },
            { label: "🍽️ Piatti forti",       route: "bo-piatti-forti"   },
            { label: "🎁 Buoni regalo",       route: "bo-voucher"        },
            { label: "🔗 Catenarie",          route: "bo-catenarie"      },
            { label: "✂️ Short Link",         route: "bo-shortlink"      },
          ] },
          { label: "💬 Messaggi", route: "bo-template", children: [
            { label: "💬 Template WhatsApp",  route: "bo-template"       },
            { label: "📱 WhatsApp Inbox",     route: "bo-whatsapp"       },
            { label: "🤖 Chatbot",            route: "bo-chatbot"        },
            { label: "📨 Registro messaggi",  route: "registro-messaggi" },
          ] },
          { label: "📸 Social e Sito", route: "bo-calendario", children: [
            { label: "📸 Bacheca Social",     route: "bo-marketing?tab=bacheca-social" },
            { label: "📅 Calendario editoriale", route: "bo-calendario"  },
            { label: "📱 Storie",             route: "bo-storie"         },
            { label: "🌐 Sito Web",           route: "bo-sito"           },
            { label: "🖼️ Media Library",      route: "bo-media"          },
          ] },
          { label: "⚡ Crediti Tony", route: "bo-crediti" },
        ]
      });

      sections.push({
        key: "personale",
        title: "PERSONALE",
        items: [
          { label: "👨‍💼 Squadra", route: "dipendenti", children: [
            { label: "👨‍💼 Dipendenti",     route: "dipendenti"        },
            { label: "➕ Nuovo dipendente", route: "crea-dipendente"   },
            { label: "🏢 Agenzie",          route: "bo-agenzie"        },
            { label: "🔐 Permessi",         route: "permessi-operatore"},
            { label: "👁️ Accessi app",     route: "accessi-app"       },
          ] },
          { label: "🕒 Ore e paghe", route: "bo-presenze", children: [
            { label: "📋 Cartellino ore",   route: "bo-presenze"       },
            { label: "📆 Gestione ferie",   route: "hr-admin"          },
            { label: "💶 Buste paga",       route: "hr-buste-paga"     },
            { label: "👥 Costo personale",  route: "hr-costi"          },
          ] },
          { label: "📁 Documenti", route: "hr-fascicolo", children: [
            { label: "👤 Fascicolo HR",      route: "hr-fascicolo"      },
            { label: "📁 Documenti HR",      route: "hr-documenti"      },
          ] },
          { label: "🎯 Crescita", route: "persone", children: [
            { label: "⭐ Persone & KPI",     route: "persone"           },
            { label: "📝 Test competenze",   route: "bo-test"           },
            { label: "📋 Briefing servizio", route: "briefing-servizio" },
            { label: "💬 Survey team",       route: "bo-survey"         },
          ] },
          { label: "👥 Candidature",      route: "bo-candidature"    },
          { label: "📘 Manuale",          route: "manuale"           },
        ]
      });

      sections.push({
        key: "configurazione",
        title: "CONFIGURAZIONE",
        items: [
          { label: "🚀 Setup guidato",        route: "bo-onboarding"    },
          { label: "⚙️ Impostazioni",         route: "bo-configurazione" },
          { label: "🧾 Fatturazione elettronica", route: "fatturazione-impostazioni" },
          { label: "🔗 Accessi Consulenti",   route: "bo-consulenti"    },
          { label: "🖼️ Media Library",        route: "bo-media"         },
        ]
      });

      // ── AGENZIA VIAGGI ──
      // Modulo in prova: si vede solo dentro l'azienda Ristoflow, non dai clienti.
      // Il filtro per ruolo (solo admin) resta in hasPermission.
      if (AZIENDE_VIAGGI.includes(window.state?.azienda?.id)) {
      sections.push({
        key: "viaggi",
        title: "🚐 AGENZIA VIAGGI",
        items: [
          { label: "🚐 Viaggi", route: "agenzia-viaggi", children: [
            { label: "🗺️ Catalogo", route: "agenzia-viaggi?tab=catalogo" },
            { label: "👥 Iscritti", route: "agenzia-viaggi?tab=iscritti" },
            { label: "💶 Incassi",  route: "agenzia-viaggi?tab=incassi"  },
          ] },
          ...(window.state?.azienda?.id === AZIENDA_RISTOFLOW ? [
            { label: "✈️ Voli in offerta", route: "voli-offerta" },
          ] : []),
        ]
      });
      }

      // ── HOTEL ──
      sections.push({
        key: "hotel",
        title: "🏨 HOTEL",
        items: [
          { label: "🏨 Vai a Ristoflow Hotel", url: "https://hotel.ristoflow-ai.com", external: true },
        ]
      });

      // ── AGENTI VENDITA — solo se l'utente è un agente registrato ──
      if (window.state?._isAgenteAttivo === true) {
        sections.push({
          title: "🤝 VENDITA",
          items: [
            { label: "🤝 Home Agente", route: "home-agente" },
          ]
        });
      }
    }

    // ── TASTING — sempre visibile ──
    sections.push({
      key: "tasting",
      title: "🍷 TASTING",
      items: [
        { label: "🎫 Vendite",       route: "ticket-vendite"  },
        { label: "✅ Check-in",      route: "ticket-checkin"  },
        { label: "📋 Mansionario",   route: "mansionario-tasting" },
        { label: "🍷 Vai a Tasting", url: "https://tasting.ristoflow-ai.com", external: true },
      ]
    });

    // ── CONSULENTE DEL LAVORO ──
    if (ruolo === "consulente_lavoro") {
      sections.length = 0; // svuota tutto
      sections.push({
        title: "DIPENDENTI",
        items: [
          { label: "👨‍💼 Dipendenti",       route: "dipendenti"      },
          { label: "➕ Nuovo dipendente",  route: "crea-dipendente" },
          { label: "🕒 Timbrature",        route: "timbrature"      },
          { label: "📆 Gestione ferie",    route: "hr-admin"        },
          { label: "💶 Buste paga",       route: "hr-buste-paga"     },
          { label: "📋 Cartellino ore",    route: "bo-presenze"     },
          { label: "👤 Fascicolo HR",       route: "hr-fascicolo"    },
          { label: "📁 Documenti HR",       route: "hr-documenti"    },
        ]
      });
      sections.push({
        title: "IL MIO PROFILO",
        items: [
          { label: "👤 Profilo", route: "profilo" },
        ]
      });
      return sections;
    }

    // ── COMMERCIALISTA ──
    if (ruolo === "commercialista") {
      sections.length = 0; // svuota tutto
      sections.push({
        title: "CONTABILITÀ",
        items: [
          { label: "📈 Bilancio live", route: "bo-bilancio" },
          { label: "🛒 Acquisti", route: "acquisti", children: [
            { label: "Fatture", route: "acquisti?tab=fatture" },
            { label: "DDT", route: "acquisti?tab=ddt" },
            { label: "Pagamenti", route: "acquisti?tab=pagamenti" },
            { label: "Fornitori", route: "acquisti?tab=fornitori" },
            { label: "Listini", route: "acquisti?tab=listini" },
            { label: "Riordino", route: "acquisti?tab=riordino" },
            { label: "Ordini", route: "acquisti?tab=ordini" },
            { label: "Autofatture", route: "autofatture" },
          ] },
          { label: "🧾 Fatture emesse", route: "fatture-emesse" },
          { label: "💳 Bonifici Stripe", route: "stripe-bonifici" },
        ]
      });
      sections.push({
        title: "IL MIO PROFILO",
        items: [
          { label: "👤 Profilo", route: "profilo" },
        ]
      });
      return sections;
    }

    // ── SEDI ──
    sections.push({
      title: "SEDI",
      items: (() => {
        if (["manager","operatore"].includes(ruolo)) {
          return [{ label: "🔄 Cambia sede", route: "gestione-sedi" }];
        }
        return [
          { label: "🔄 Cambia sede",   route: "gestione-sedi"              },
          { label: "➕ Crea sede",     route: "gestione-sedi?mode=first"   },
          { label: "⚙️ Gestisci sedi", route: "gestione-sedi?mode=manage" },
        ];
      })()
    });

    // ── PERSONALE ──
    sections.push({
      title: "IL MIO PROFILO",
      items: [
        { label: "👤 Profilo",            route: "profilo" },
        { label: "🕒 Timbratura",         route: "timbrature"       },
        { label: "📆 Richiedi ferie",     route: "hr-richieste"     },
        { label: "📁 I miei documenti",   route: "hr-documenti-me"  },
        { label: "⭐ Il mio QR recensioni", route: "recensioni"      },

      ]
    });

    return riordinaPerTipoApp(sections);
  }

  // ── RIORDINO SEZIONI IN BASE AL TIPO ATTIVITÀ ──
  // Non nasconde nulla: porta in alto ciò che conta di più per quel business.
  function riordinaPerTipoApp(sections) {
    const tipoApp = window.state?.azienda?.tipo_app || [];
    if (!Array.isArray(tipoApp) || !tipoApp.length) return sections;

    // priorità per ciascun tipo attività: chiavi messe per prime
    const PRIORITA = {
      hotel:      ["hotel", "personale", "gestione", "marketing", "configurazione", "operativo", "sala", "cucina", "menu_prodotti", "tasting"],
      tasting:    ["tasting", "marketing", "gestione", "personale", "configurazione", "operativo", "sala", "cucina", "menu_prodotti", "hotel"],
      bar:        ["sala", "menu_prodotti", "gestione", "marketing", "cucina", "personale", "configurazione", "operativo", "hotel", "tasting"],
      ristorante: ["sala", "cucina", "gestione", "menu_prodotti", "marketing", "personale", "configurazione", "operativo", "hotel", "tasting"],
    };

    // combina priorità di tutti i tipi selezionati (se multi-tipo, es. hotel+ristorante)
    const ordineKeys = [];
    tipoApp.forEach(t => {
      (PRIORITA[t] || []).forEach(k => { if (!ordineKeys.includes(k)) ordineKeys.push(k); });
    });

    const fixedFirst = sections.filter(s => s.title === "PIATTAFORMA");
    const fixedLast   = sections.filter(s => ["SEDI","IL MIO PROFILO"].includes(s.title));
    const middle      = sections.filter(s => s.key && !["PIATTAFORMA","SEDI","IL MIO PROFILO"].includes(s.title));
    const noKey       = sections.filter(s => !s.key && !["PIATTAFORMA","SEDI","IL MIO PROFILO"].includes(s.title));

    middle.sort((a, b) => {
      const ia = ordineKeys.indexOf(a.key);
      const ib = ordineKeys.indexOf(b.key);
      const pa = ia === -1 ? 999 : ia;
      const pb = ib === -1 ? 999 : ib;
      return pa - pb;
    });

    return [...fixedFirst, ...middle, ...noKey, ...fixedLast];
  }

  let submenuAperto = null;

  function renderMenu() {

    menu.innerHTML = "";

    menu.appendChild(
      renderMenuHeader()
    );

    // Vista laterale (drill-down): mostra solo le sotto-voci del genitore aperto
    if (submenuAperto) {
      const back = document.createElement("div");
      back.className = "menu-subitem";
      back.style.cssText = "font-weight:700;display:flex;align-items:center;gap:8px;color:var(--primary,#0E5A7A);";
      back.innerHTML = "‹ <span>" + submenuAperto.label + "</span>";
      back.onclick = () => { submenuAperto = null; renderMenu(); };
      menu.appendChild(back);
      const sub = document.createElement("div");
      sub.className = "menu-subitems open";
      sub.style.display = "block";
      submenuAperto.children.filter(ch => can(ch.route)).forEach(ch => {
        const crow = document.createElement("div");
        crow.className = "menu-subitem";
        crow.innerText = ch.label;
        crow.onclick = () => { submenuAperto = null; go(ch.route); };
        sub.appendChild(crow);
      });
      menu.appendChild(sub);
      return;
    }

    const struttura =
      getMenu();

    struttura.forEach(section => {

      // Una voce con sotto-voci resta in elenco se almeno una sotto-voce e'
      // permessa: prima si guardava solo la rotta del gruppo, e chi non aveva
      // quella perdeva anche tutte le pagine sotto.
      const items =
        section.items.filter(i =>
          (i.children && i.children.length)
            ? i.children.some(ch => can(ch.route))
            : can(i.route)
        );

      if (items.length === 0) return;

      const sectionBox =
        document.createElement("div");

      sectionBox.className =
        "menu-section";

      const title =
        document.createElement("div");

      title.className =
        "menu-category";

      title.innerHTML = `
        <span>${section.title}</span>
        <span class="menu-arrow">›</span>
      `;

      // tocco sul nome della sezione = home della sezione; tocco sulla freccia = elenco delle voci
      const homeSez = section.home || ({
        magazziniere: "home-sezione?s=magazziniere", sala: "home-sezione?s=sala", eventi: "home-sezione?s=eventi", gestione: "home-sezione?s=gestione",
        menu_prodotti: "home-sezione?s=menu_prodotti", marketing: "home-sezione?s=marketing", personale: "home-sezione?s=personale",
      })[section.key];
      if (homeSez && can(homeSez)) {
        const nomeSez = title.children[0];
        const frecciaSez = title.children[1];
        nomeSez.style.cssText = "flex:1;font-weight:800;";
        if (frecciaSez) frecciaSez.style.padding = "8px 4px 8px 28px";
        nomeSez.onclick = (e) => { e.stopPropagation(); submenuAperto = null; go(homeSez); };
      }

      const itemsBox =
        document.createElement("div");

      itemsBox.className =
        "menu-subitems";

      items.forEach(item => {

        const row =
          document.createElement("div");

        row.className =
          "menu-subitem";

        // Voce con sotto-voci: apre la vista laterale (drill-down)
        if (item.children && item.children.length) {
          row.innerHTML = `<span>${item.label}</span><span class="menu-subarrow" style="opacity:.55;">›</span>`;
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          row.style.alignItems = "center";
          row.onclick = () => { submenuAperto = item; renderMenu(); };
          if (item.home && can(item.route)) {
            // tocco sul nome = home della sezione; tocco sulla freccia = elenco delle voci
            row.onclick = () => { submenuAperto = null; go(item.route); };
            const fr = row.querySelector(".menu-subarrow");
            if (fr) { fr.style.padding = "8px 4px 8px 22px"; fr.onclick = (e) => { e.stopPropagation(); submenuAperto = item; renderMenu(); }; }
          }
          itemsBox.appendChild(row);
          return;
        }

        if (item.badge === "wa") {
          const badgeCount = document.getElementById("wa-badge")?.textContent || "0";
          const badgeVisible = document.getElementById("wa-badge")?.style.display !== "none";
          row.innerHTML = `
            <span>${item.label}</span>
            <span id="wa-menu-badge" style="
              background:#ef4444;
              color:white;
              border-radius:50%;
              font-size:10px;
              font-weight:700;
              padding:2px 6px;
              min-width:16px;
              text-align:center;
              display:${badgeVisible ? "inline-block" : "none"};
            ">${badgeCount}</span>
          `;
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          row.style.alignItems = "center";
        } else {
          row.innerText = item.label;
        }

        row.onclick = () => {
          if (item.url) {
            // SSO: passa il token Supabase all'app hotel
            if (item.url && (item.url.includes("hotel.ristoflow-ai.com") || item.url.includes("tasting.ristoflow-ai.com"))) {
              (async () => {
                const { data: { session } } = await window.supabaseClient.auth.getSession();
                if (session?.access_token) {
                  const url = item.url + "#access_token=" + session.access_token + "&refresh_token=" + session.refresh_token + "&type=sso";
                  window.open(url, "_blank");
                } else {
                  window.open(item.url, "_blank");
                }
              })();
            } else {
              window.open(item.url, "_blank");
            }
          } else {
            go(item.route);
          }
        };

        itemsBox.appendChild(row);

      });

      title.onclick = () => {

        const isOpen =
          itemsBox.classList.contains("open");

        document
          .querySelectorAll(".menu-subitems")
          .forEach(el => {
            el.classList.remove("open");
          });

        document
          .querySelectorAll(".menu-arrow")
          .forEach(el => {
            el.style.transform =
              "rotate(0deg)";
          });

        if (!isOpen) {

          itemsBox.classList.add("open");

          title.querySelector(
            ".menu-arrow"
          ).style.transform =
            "rotate(90deg)";

        }

      };

      sectionBox.appendChild(title);
      sectionBox.appendChild(itemsBox);

      menu.appendChild(sectionBox);

    });

    // Pulisci cache
    const cacheBtn = document.createElement("div");
    cacheBtn.className = "menu-logout";
    cacheBtn.style.cssText = "background:#f3f4f6;color:#374151;margin-bottom:4px;font-size:12px;";
    cacheBtn.innerText = "🔄 Aggiorna app · versione " + String(window.APP_V || "").split("-").pop();
    cacheBtn.onclick = async () => {
      try {
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
        }
        if ("serviceWorker" in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.unregister()));
        }
      } catch(e) {}
      // Forza il riscaricamento di index.html su iOS con un parametro anti-cache
      const base = window.location.origin + window.location.pathname;
      // ?app= resta: l'app per reparto non deve tornare al gestionale completo dopo l'aggiornamento
      const appQ = new URLSearchParams(window.location.search).get("app");
      window.location.replace(base + "?u=" + Date.now() + (appQ ? "&app=" + encodeURIComponent(appQ) : "") + (window.location.hash || ""));
    };
    menu.appendChild(cacheBtn);

    // Manuale prima del logout
    const manualeBtn = document.createElement("div");
    manualeBtn.className = "menu-logout";
    manualeBtn.style.cssText = "background:#e8f4f8;color:#0E5A7A;margin-bottom:4px;";
    manualeBtn.innerText = "📘 Manuale d'uso";
    manualeBtn.onclick = () => {
      window.location.hash = "#/manuale";
      closeMenu();
    };
    menu.appendChild(manualeBtn);

    // ── RISTOFLOWBOOK BUTTON ──────────────────────────────────────────────
    const rfbMenuBtn = document.createElement("div");
    rfbMenuBtn.className = "menu-logout";
    rfbMenuBtn.style.cssText = `
      background: linear-gradient(135deg, #0E5A7A 0%, #22c55e 50%, #f97316 100%);
      color: white;
      font-weight: 700;
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    `;
    rfbMenuBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M8.5 14.5L4 19l1.5 1.5L10 16m5.5-1.5L20 19l-1.5 1.5L14 16" stroke="white" stroke-width="1.5" stroke-linecap="round"/>
        <circle cx="12" cy="8" r="4" stroke="white" stroke-width="1.5"/>
        <path d="M12 4v8M8 8h8" stroke="white" stroke-width="1.2" stroke-linecap="round"/>
      </svg>
      🌐 RistoflowBook
    `;
    rfbMenuBtn.onclick = () => {
      window.open("https://social.ristoflow-ai.com", "_blank");
      closeMenu();
    };
    menu.appendChild(rfbMenuBtn);

    const logout =
      document.createElement("div");

    logout.className =
      "menu-logout";

    logout.innerText =
      "Logout";

    logout.onclick = () => {

      if (window.router?.logout) {
        window.router.logout();
      }

      closeMenu();

    };

    if (!(window.rfSedeTablet && window.rfSedeTablet())) menu.appendChild(logout);
  }

  async function openMenu() {

    await loadMenuUserProfile();

    submenuAperto = null;
    renderMenu();

    menu.classList.add("open");
    overlay.classList.add("open");
  }

  function closeMenu() {

    menu.classList.remove("open");
    overlay.classList.remove("open");

  }

  toggle.onclick = () => {

    if (menu.classList.contains("open")) {

      closeMenu();

    } else {

      openMenu();

    }

  };

  overlay.onclick = closeMenu;

  window.menuController = {

    refresh: renderMenu,

    open: openMenu,

    close: closeMenu

  };
}

