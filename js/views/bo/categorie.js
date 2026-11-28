const supabase = window.supabase

export async function render(container) {

  const azienda_id = window.state?.azienda?.id
  const sede_id = window.state?.sedeAttiva?.id || null
  const sede_nome = window.state?.sedeAttiva?.nome || 'Tutte le sedi'
  const ruolo = window.state?.ruolo

  if (ruolo !== "admin" && ruolo !== "superadmin") {
    container.innerHTML = `<section class="view">Accesso negato</section>`
    return
  }

  let categorie = []
  let categoriaAttiva = null
  let tagsDisponibili = []
  let tagsSelezionati = []

  container.innerHTML = `
  <section class="view" style="display:flex; gap:16px; padding:16px;">

    <div style="flex:1;" class="card">

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <h3 style="margin:0;">Categorie vendita</h3>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">
            ${sede_id ? `📍 ${sede_nome}` : '⚠️ Nessuna sede selezionata — seleziona una sede dal menu'}
          </div>
        </div>
        ${sede_id ? `<button id="btn-new" class="app-button primary">+ Nuova categoria</button>` : ''}
      </div>

      <div id="categorie-list" style="margin-top:10px;"></div>
      <style>
        .cat-row { transition: background .15s; }
        .cat-row.drag-over { background: #eff6ff !important; border-top: 2px solid #0E5A7A !important; }
        .cat-row.dragging { opacity: 0.4; }
        .drag-handle { cursor: grab; padding: 0 8px; color: #cbd5e1; font-size: 18px; user-select: none; }
        .drag-handle:active { cursor: grabbing; }
      </style>

    </div>

    <div id="form-box" style="width:380px; display:none;" class="card">

      <h3 id="form-title">Nuova categoria</h3>

      <input id="cat-nome" class="input" placeholder="Nome categoria">
      <textarea id="cat-descrizione" class="input" placeholder="Descrizione"></textarea>

      <div id="cat-img-preview" style="width:100%;height:90px;border-radius:8px;background:#f3f4f6;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:12px;margin-bottom:6px;border:1px solid #e5e7eb;">Nessuna foto</div>
      <input id="cat-img-file" type="file" accept="image/png,image/jpeg,image/jpg">
      <input id="cat-img-url" class="input" placeholder="URL immagine" readonly>
      <div id="cat-img-status" style="font-size:11px;margin-top:4px;"></div>

      <input id="cat-ordine" type="number" class="input" placeholder="Ordine">

      <label style="display:block;font-size:12px;font-weight:600;color:#64748b;margin-top:8px;">IVA della categoria</label>
      <select id="cat-iva" class="input">
        <option value="10">10% — somministrazione (cibo e bevande al tavolo)</option>
        <option value="22">22% — asporto alcolici, servizi, noleggi</option>
        <option value="4">4% — generi di prima necessità</option>
        <option value="5">5% — altro</option>
      </select>
      <div style="font-size:11px;color:#64748b;margin-bottom:8px;">Vale per tutti i prodotti della categoria, tranne quelli con IVA propria.</div>

      <label style="display:block;font-size:12px;font-weight:600;color:#64748b;margin-top:8px;">Dove esce la comanda</label>
      <select id="cat-reparto-stampa" class="input">
        <option value="">Automatico (dolci in pasticceria, bevande al bar, il resto in cucina)</option>
        <option value="cucina">🍳 Cucina</option>
        <option value="bar">🍸 Bar</option>
        <option value="pizzeria">🍕 Pizzeria</option>
        <option value="pasticceria">🍰 Pasticceria</option>
      </select>
      <div style="font-size:11px;color:#64748b;margin-bottom:8px;">I piatti di questa categoria escono sulla stampante di quel reparto (Configurazione › Cassa › Ponte del locale).</div>

      <label style="display:block;font-size:12px;font-weight:600;color:#64748b;margin-top:8px;">Menu del giorno: vale per la portata</label>
      <select id="cat-portata-mdg" class="input">
        <option value="">—</option>
        <option value="antipasti">Antipasti</option>
        <option value="primi">Primi</option>
        <option value="secondi">Secondi</option>
        <option value="dessert">Dessert</option>
      </select>
      <div style="font-size:11px;color:#64748b;margin-bottom:8px;">I piatti di questa portata del menu del giorno prendono reparto, aggiunte e abbinamenti da questa categoria.</div>

      <label style="display:block;font-size:12px;font-weight:600;color:#64748b;margin-top:8px;">Proponi dopo (abbinamenti per il cameriere)</label>
      <div id="cat-upsell" style="max-height:150px;overflow-y:auto;border:1px solid #e5e7eb;border-radius:8px;padding:6px 8px;font-size:13px;margin-bottom:6px;"></div>
      <input id="cat-upsell-frase" class="input" placeholder="Frase per il cameriere, es. Aggiungo un contorno?">
      <div style="font-size:11px;color:#64748b;margin-bottom:8px;">Le prime due categorie spuntate compaiono in Comande dopo un piatto di questa categoria.</div>

      <label style="display:block;font-size:12px;font-weight:600;color:#64748b;margin-top:8px;">Aggiunte a pagamento</label>
      <textarea id="cat-aggiunte" class="input" rows="3" placeholder="Una per riga, nome e prezzo:&#10;Burrata 3&#10;Tartufo 4,50"></textarea>
      <div style="font-size:11px;color:#64748b;margin-bottom:8px;">Compaiono nella scheda modifica del piatto ed entrano nel conto.</div>

      <label><input type="checkbox" id="cat-attivo" checked> Attiva</label>
      <label><input type="checkbox" id="cat-visibile" checked> Visibile</label>

      <hr>

      <h4>Tag</h4>

      <input id="tag-input" class="input" list="tag-options" placeholder="Scrivi o seleziona tag">
      <datalist id="tag-options"></datalist>

      <div id="tag-list"></div>

      <div style="display:flex; gap:8px; margin-top:12px;">
        <button id="btn-save" class="app-button primary">Salva</button>
        <button id="btn-cancel" class="app-button">Annulla</button>
      </div>

    </div>

  </section>
  `

  bindEvents()
  await loadAll()

  function bindEvents() {

    qs("#btn-new").onclick = () => {
      resetForm()
      openForm()
    }

    qs("#btn-cancel").onclick = closeForm
    qs("#btn-save").onclick = saveCategoria

    qs("#tag-input").addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault()
        addTag()
      }
    })

    bindFileInput()
  }

  // Ricrea completamente l'elemento <input type=file> da zero (invece di
  // limitarsi a svuotare .value) e ci riattacca l'onchange. Necessario
  // perché su alcuni browser mobile (Safari/WebKit in PWA) il picker nativo
  // può "ricordare" l'ultima selezione sullo stesso nodo DOM anche dopo aver
  // svuotato .value — ricreando il nodo togliamo qualsiasi stato residuo.
  function bindFileInput() {
    const old = qs("#cat-img-file")
    const fresh = old.cloneNode(true)
    fresh.value = ""
    old.parentNode.replaceChild(fresh, old)

    fresh.onchange = async e => {
      const file = e.target.files[0]
      if (!file) return
      const status = qs("#cat-img-status")
      const preview = qs("#cat-img-preview")
      const localUrl = URL.createObjectURL(file)
      preview.style.background = `url('${localUrl}') center/cover`
      preview.innerText = ""
      status.textContent = "⏳ Caricamento in corso... (" + file.name + ", " + Math.round(file.size / 1024) + "kb)"
      status.style.color = "#64748b"
      const { url, error } = await uploadImage(file)
      if (error) {
        status.textContent = "❌ Errore upload: " + error
        status.style.color = "#dc2626"
        return
      }
      qs("#cat-img-url").value = url
      status.textContent = "✅ Foto caricata: " + file.name
      status.style.color = "#16a34a"
    }
  }

  async function loadAll() {

    let q = supabase.from("categorie_vendita").select("*").eq("azienda_id", azienda_id)
    if (sede_id) q = q.eq("sede_id", sede_id)
    const { data: c } = await q

    categorie = c || []

    const { data: t } = await supabase
      .from("tags")
      .select("*")
      .eq("azienda_id", azienda_id)

    tagsDisponibili = t || []

    renderAll()
  }

  function renderAll() {
    renderLista()
    renderTagOptions()
    renderTags()
  }

  function renderLista() {
    if (!sede_id) {
      qs("#categorie-list").innerHTML = '<div style="color:#94a3b8;padding:20px;text-align:center;">Seleziona una sede dal menu per gestire le categorie.</div>';
      return;
    }
    if (!categorie.length) {
      qs("#categorie-list").innerHTML = '<div style="color:#94a3b8;padding:20px;text-align:center;">Nessuna categoria per questa sede. Creane una.</div>';
      return;
    }

    const lista = qs("#categorie-list");
    lista.innerHTML = '';

    const sorted = [...categorie].sort((a,b) => (a.ordine||0)-(b.ordine||0));

    sorted.forEach(c => {
      const row = document.createElement('div');
      row.className = 'cat-row';
      row.dataset.id = c.id;
      row.draggable = true;
      row.style.cssText = `
        display:flex;align-items:center;justify-content:space-between;
        padding:10px 12px;border-bottom:1px solid #f1f5f9;
        opacity:${c.attiva !== false ? 1 : 0.45};
        background:${c.attiva !== false ? 'white' : '#f8fafc'};
      `;
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="drag-handle" title="Trascina per riordinare">⠿</span>
          <span style="font-size:16px;">${c.immagine_url ? `<img src="${c.immagine_url}" style="width:24px;height:24px;object-fit:cover;border-radius:4px;">` : '📂'}</span>
          <div>
            <div style="font-weight:600;font-size:14px;">${c.nome}</div>
            ${c.descrizione ? `<div style="font-size:11px;color:#94a3b8;">${c.descrizione}</div>` : ''}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:11px;background:${c.attiva!==false?'#dcfce7':'#fee2e2'};color:${c.attiva!==false?'#15803d':'#dc2626'};padding:2px 8px;border-radius:10px;font-weight:600;">
            ${c.attiva!==false?'Attiva':'Non attiva'}
          </span>
          <button data-toggle="${c.id}" data-stato="${c.attiva!==false}" style="background:#f1f5f9;border:none;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:11px;">
            ${c.attiva!==false?'Disattiva':'Attiva'}
          </button>
        </div>
      `;

      // Click per aprire form (non sul handle e non sul toggle)
      row.onclick = (e) => {
        if (e.target.classList.contains('drag-handle')) return;
        if (e.target.dataset.toggle) return;
        selectCategoria(c.id);
        openForm();
      };

      // Toggle attiva
      row.querySelector('[data-toggle]').onclick = async (e) => {
        e.stopPropagation();
        const statoAttuale = c.attiva !== false;
        await supabase.from("categorie_vendita").update({ attiva: !statoAttuale }).eq("id", c.id);
        await loadAll();
      };

      lista.appendChild(row);
    });

    // ── Drag & Drop ────────────────────────────────────────────
    let dragSrc = null;

    lista.querySelectorAll('.cat-row').forEach(row => {
      row.addEventListener('dragstart', e => {
        dragSrc = row;
        row.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        lista.querySelectorAll('.cat-row').forEach(r => r.classList.remove('drag-over'));
      });
      row.addEventListener('dragover', e => {
        e.preventDefault();
        if (row === dragSrc) return;
        lista.querySelectorAll('.cat-row').forEach(r => r.classList.remove('drag-over'));
        row.classList.add('drag-over');
      });
      row.addEventListener('drop', async e => {
        e.preventDefault();
        if (!dragSrc || dragSrc === row) return;
        row.classList.remove('drag-over');

        // Riordina DOM
        const rows = [...lista.querySelectorAll('.cat-row')];
        const srcIdx = rows.indexOf(dragSrc);
        const dstIdx = rows.indexOf(row);
        if (srcIdx < dstIdx) lista.insertBefore(dragSrc, row.nextSibling);
        else lista.insertBefore(dragSrc, row);

        // Salva nuovo ordine nel DB
        const newOrder = [...lista.querySelectorAll('.cat-row')].map((r, i) => ({
          id: r.dataset.id, ordine: i + 1
        }));

        // Aggiorna ordine locale
        newOrder.forEach(({id, ordine}) => {
          const cat = categorie.find(c => c.id === id);
          if (cat) cat.ordine = ordine;
        });

        // Salva su DB
        await Promise.all(newOrder.map(({id, ordine}) =>
          supabase.from("categorie_vendita").update({ ordine }).eq("id", id)
        ));
      });
    });
  }

  function openForm() {
    qs("#form-box").style.display = "block"
  }

  function closeForm() {
    qs("#form-box").style.display = "none"
  }

  function resetForm() {

    categoriaAttiva = null
    tagsSelezionati = []

    qs("#form-title").innerText = "Nuova categoria"

    qs("#cat-nome").value = ""
    qs("#cat-descrizione").value = ""
    qs("#cat-img-url").value = ""
    bindFileInput()
    qs("#cat-img-status").textContent = ""
    qs("#cat-img-preview").style.background = "#f3f4f6"
    qs("#cat-img-preview").innerText = "Nessuna foto"
    qs("#cat-ordine").value = 0
    qs("#cat-iva").value = "10"
    qs("#cat-reparto-stampa").value = ""
    renderUpsell([])
    qs("#cat-portata-mdg").value = ""
    qs("#cat-upsell-frase").value = ""
    qs("#cat-aggiunte").value = ""

    qs("#cat-attivo").checked = true
    qs("#cat-visibile").checked = true

    renderTags()
  }

  function renderUpsell(sel) {
    const scelte = (sel || []).map(String)
    const altre = categorie.filter(x => !categoriaAttiva || String(x.id) !== String(categoriaAttiva.id))
    // prima le spuntate, nell'ordine scelto
    altre.sort((a, b) => {
      const ia = scelte.indexOf(String(a.id)), ib = scelte.indexOf(String(b.id))
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
    })
    qs("#cat-upsell").innerHTML = altre.map(x => `<label style="display:flex;gap:6px;align-items:center;padding:3px 0;cursor:pointer;"><input type="checkbox" class="cat-up" value="${x.id}" ${scelte.includes(String(x.id)) ? "checked" : ""}> ${String(x.nome || "").replace(/</g, "&lt;")}</label>`).join("") || '<span style="color:#94a3b8;">Nessuna altra categoria</span>'
  }

  function aggiunteTesto(arr) {
    return (Array.isArray(arr) ? arr : []).map(a => a.nome + " " + String(Number(a.prezzo) || 0).replace(".", ",")).join("\n")
  }

  function leggiAggiunte() {
    return String(qs("#cat-aggiunte").value || "").split("\n").map(r => r.trim()).filter(Boolean).map(r => {
      const m = r.match(/^(.*?)[\s€]+(\d+(?:[.,]\d{1,2})?)\s*€?$/)
      return m ? { nome: m[1].trim(), prezzo: Number(m[2].replace(",", ".")) } : { nome: r, prezzo: 0 }
    }).filter(a => a.nome)
  }

  function leggiUpsell() {
    return [...document.querySelectorAll(".cat-up:checked")].map(i => i.value)
  }

  function selectCategoria(id) {

    const c = categorie.find(x => x.id == id)
    if (!c) return

    categoriaAttiva = c

    qs("#form-title").innerText = "Modifica categoria"

    qs("#cat-nome").value = c.nome || ""
    qs("#cat-descrizione").value = c.descrizione || ""
    qs("#cat-img-url").value = c.immagine_url || ""
    bindFileInput()
    qs("#cat-img-status").textContent = ""
    if (c.immagine_url) {
      qs("#cat-img-preview").style.background = `url('${c.immagine_url}') center/cover`
      qs("#cat-img-preview").innerText = ""
    } else {
      qs("#cat-img-preview").style.background = "#f3f4f6"
      qs("#cat-img-preview").innerText = "Nessuna foto"
    }
    qs("#cat-ordine").value = c.ordine || 0
    qs("#cat-iva").value = String(c.aliquota_iva ?? 10)
    qs("#cat-reparto-stampa").value = c.reparto_stampa || ""
    renderUpsell(c.upsell_categorie)
    qs("#cat-portata-mdg").value = c.portata_menu_giorno || ""
    qs("#cat-upsell-frase").value = c.upsell_frase || ""
    qs("#cat-aggiunte").value = aggiunteTesto(c.aggiunte)

    qs("#cat-attivo").checked = c.attiva ?? true
    qs("#cat-visibile").checked = c.visibile ?? true
  }

  async function saveCategoria() {

    const nome = qs("#cat-nome").value.trim()
    if (!nome) return alert("Nome obbligatorio")

    // Una sola categoria per portata del menu del giorno nella stessa sede
    const portataMdg = qs("#cat-portata-mdg").value || null
    if (portataMdg) {
      const altre = categorie.filter(x => x.portata_menu_giorno === portataMdg && (!categoriaAttiva || x.id !== categoriaAttiva.id)).map(x => x.id)
      if (altre.length) await supabase.from("categorie_vendita").update({ portata_menu_giorno: null }).in("id", altre)
    }

    if (categoriaAttiva) {

      const updatePayload = {
        nome,
        descrizione: qs("#cat-descrizione").value || null,
        immagine_url: qs("#cat-img-url").value || null,
        attiva: qs("#cat-attivo").checked,
        visibile: qs("#cat-visibile").checked,
        ordine: Number(qs("#cat-ordine").value || 0),
        aliquota_iva: Number(qs("#cat-iva").value || 10),
        reparto_stampa: qs("#cat-reparto-stampa").value || null,
        upsell_categorie: leggiUpsell(),
        upsell_frase: qs("#cat-upsell-frase").value.trim() || null,
        aggiunte: leggiAggiunte(),
        portata_menu_giorno: qs("#cat-portata-mdg").value || null
      }

      const { error } = await supabase
        .from("categorie_vendita")
        .update(updatePayload)
        .eq("id", categoriaAttiva.id)

      if (error) { alert("Errore salvataggio: " + error.message); return }

    } else {

      if (!sede_id) return alert("Seleziona prima una sede")
      const insertPayload = {
        azienda_id,
        sede_id,
        nome,
        descrizione: qs("#cat-descrizione").value || null,
        immagine_url: qs("#cat-img-url").value || null,
        attiva: qs("#cat-attivo").checked,
        visibile: qs("#cat-visibile").checked,
        ordine: Number(qs("#cat-ordine").value || 0),
        aliquota_iva: Number(qs("#cat-iva").value || 10),
        reparto_stampa: qs("#cat-reparto-stampa").value || null,
        upsell_categorie: leggiUpsell(),
        upsell_frase: qs("#cat-upsell-frase").value.trim() || null,
        aggiunte: leggiAggiunte(),
        portata_menu_giorno: qs("#cat-portata-mdg").value || null
      }

      const { error } = await supabase
        .from("categorie_vendita")
        .insert(insertPayload)

      if (error) { alert("Errore salvataggio: " + error.message); return }
    }

    closeForm()
    await loadAll()
  }

  function addTag() {

    const val = qs("#tag-input").value.trim()
    if (!val) return

    if (!tagsSelezionati.includes(val)) tagsSelezionati.push(val)

    if (!tagsDisponibili.find(t => t.nome === val)) {
      supabase.from("tags").insert({ nome: val, azienda_id })
    }

    qs("#tag-input").value = ""
    renderTags()
  }

  function renderTags() {
    qs("#tag-list").innerHTML = tagsSelezionati.map(t => `
      <span style="margin:4px; padding:4px 8px; background:#eee; border-radius:6px;">
        ${t}
      </span>
    `).join("")
  }

  function renderTagOptions() {
    qs("#tag-options").innerHTML = tagsDisponibili.map(t => `
      <option value="${t.nome}">
    `).join("")
  }

  async function uploadImage(file) {

    const ext = file.name.split(".").pop() || "jpg"
    const path = `${azienda_id}/categoria-vendita-${Date.now()}.${ext}`

    const { error } = await supabase.storage
      .from("media-aziende")
      .upload(path, file, { upsert: true, contentType: file.type })

    if (error) return { url: null, error: error.message }

    const { data } = supabase.storage
      .from("media-aziende")
      .getPublicUrl(path)

    return { url: data.publicUrl, error: null }
  }

  function qs(s) { return container.querySelector(s) }
  function qsa(s) { return container.querySelectorAll(s) }
}
