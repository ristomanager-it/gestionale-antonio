-- ASPORTO E DELIVERY (03/12): pagina dedicata con planning a fasce, spostamento col dito,
-- ordini presi al telefono dallo staff e modifica dell'ordine da parte del cliente (orario e quantità).

alter table public.ordini_menu_pubblico
  add column if not exists modificato_cliente_il timestamptz,
  add column if not exists canale text;

-- lo staff può prendere un ordine anche da un menu che online non ha l'asporto acceso
create or replace function public.trg_ordine_tipo_ammesso() returns trigger
language plpgsql as $$
declare m record;
begin
  if current_setting('rf.ordine_staff', true) = '1' then return new; end if;
  select tavolo_attivo, ritiro_attivo, consegna_attiva, ordinabile, attivo, preordine_attivo, mezza_pensione_attiva
    into m from menu where id = new.menu_id;
  if not found then return new; end if;
  if new.tipo_consegna = 'tavolo' and not coalesce(m.tavolo_attivo, true) then raise exception 'Questo menu non accetta ordini al tavolo'; end if;
  if new.tipo_consegna = 'asporto' and not coalesce(m.ritiro_attivo, false) then raise exception 'Questo menu non fa asporto'; end if;
  if new.tipo_consegna = 'domicilio' and not coalesce(m.consegna_attiva, false) then raise exception 'Questo menu non fa consegne a domicilio'; end if;
  if new.tipo_consegna = 'preordine' and not coalesce(m.preordine_attivo, false) then raise exception 'Questo menu non accetta preordini'; end if;
  if new.tipo_consegna = 'mezza_pensione' and not coalesce(m.mezza_pensione_attiva, false) then raise exception 'Questo menu non e'' per la mezza pensione'; end if;
  return new;
end $$;

-- testo della comanda allineato a giorno e ora dell'ordine
create or replace function public._ordine_testo_comanda(o public.ordini_menu_pubblico) returns text
language sql stable as $$
  select (case o.tipo_consegna when 'asporto' then 'Asporto' when 'domicilio' then 'Consegna a domicilio'
            when 'preordine' then 'Preordine al tavolo' else 'Ordine online' end)
    || coalesce(' · ' || to_char(o.data_consegna, 'DD/MM'), '')
    || coalesce(' alle ' || left(o.slot_inizio::text, 5), coalesce(' alle ' || nullif(o.orario_consegna, ''), ''))
    || coalesce(' · tel. ' || o.cliente_telefono, '')
    || coalesce(' · ALLERGIE: ' || nullif(o.allergie_note, ''), '')
$$;

-- righe della comanda rifatte dall'ordine (solo finché la cucina non ha cominciato)
create or replace function public._ordine_rifai_comanda(p_ordine uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o ordini_menu_pubblico; c record;
begin
  select * into o from ordini_menu_pubblico where id = p_ordine;
  if o.comanda_id is null then return; end if;
  select * into c from comande where id = o.comanda_id;
  update comande set note = _ordine_testo_comanda(o), totale = o.totale, cliente_nome = o.cliente_nome where id = o.comanda_id;
  if c.stato = 'aperta' and not exists (select 1 from comanda_righe where comanda_id = o.comanda_id and stato <> 'in_attesa') then
    delete from comanda_righe where comanda_id = o.comanda_id;
    insert into comanda_righe (azienda_id, comanda_id, nome_snapshot, prezzo_snapshot, quantita, note, stato, uscita_numero, portata)
    select o.azienda_id, o.comanda_id, r.nome_prodotto || coalesce(' (' || nullif(r.testo_opzioni, '') || ')', ''),
           r.prezzo_unitario, r.quantita, nullif(r.note, ''), 'in_attesa',
           uscita_da_categoria(coalesce(mc.nome, '')), uscita_da_categoria(coalesce(mc.nome, ''))
      from ordini_menu_pubblico_righe r
      left join menu_voci mv on mv.id = r.menu_voce_id
      left join menu_categorie mc on mc.id = mv.categoria_id
     where r.ordine_id = o.id;
  end if;
end $$;

-- STAFF: sposta un ordine (trascinato nel planning)
create or replace function public.ordine_sposta(p_ordine uuid, p_data date, p_slot time) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o ordini_menu_pubblico;
begin
  select * into o from ordini_menu_pubblico where id = p_ordine;
  if not found or o.azienda_id not in (select mie_aziende()) then raise exception 'ordine non trovato'; end if;
  update ordini_menu_pubblico set data_consegna = p_data, slot_inizio = p_slot, orario_consegna = to_char(p_slot, 'HH24:MI'), updated_at = now()
   where id = p_ordine;
  perform _ordine_rifai_comanda(p_ordine);
  return jsonb_build_object('ok', true);
end $$;

-- STAFF: stato dell'ordine dal planning (annulla, pronto, consegnato, pagato)
create or replace function public.ordine_staff_stato(p_ordine uuid, p_azione text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o ordini_menu_pubblico;
begin
  select * into o from ordini_menu_pubblico where id = p_ordine;
  if not found or o.azienda_id not in (select mie_aziende()) then raise exception 'ordine non trovato'; end if;
  if p_azione = 'annulla' then
    update ordini_menu_pubblico set stato_ordine = 'annullato', annullato_il = now() where id = p_ordine;
    -- la comanda sparisce solo se la cucina non ha cominciato
    if o.comanda_id is not null and exists (select 1 from comande where id = o.comanda_id and stato = 'aperta')
       and not exists (select 1 from comanda_righe where comanda_id = o.comanda_id and stato <> 'in_attesa') then
      update ordini_menu_pubblico set comanda_id = null where id = p_ordine;
      delete from comanda_righe where comanda_id = o.comanda_id;
      delete from comande where id = o.comanda_id;
    end if;
  elsif p_azione = 'riapri' then
    update ordini_menu_pubblico set stato_ordine = 'confermato', annullato_il = null where id = p_ordine;
    perform ordine_in_comanda(p_ordine);
  elsif p_azione = 'pronto' then
    update ordini_menu_pubblico set stato_consegna = 'pronto' where id = p_ordine;
  elsif p_azione = 'consegnato' then
    update ordini_menu_pubblico set stato_ordine = 'consegnato', stato_consegna = 'consegnato', consegnato_il = now() where id = p_ordine;
  elsif p_azione = 'pagato' then
    update ordini_menu_pubblico set stato_pagamento = 'pagato', incassato_il = now(), incassato_da = auth.uid() where id = p_ordine;
  else raise exception 'azione sconosciuta';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- STAFF: ordine preso al telefono. p_righe = [{voce_id, n}] (prezzi e nomi presi dal menu)
create or replace function public.ordine_crea_staff(
  p_azienda uuid, p_sede uuid, p_menu uuid, p_tipo text, p_nome text, p_telefono text,
  p_data date, p_slot time, p_indirizzo text, p_note text, p_righe jsonb, p_costo_consegna numeric default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_tok text; v_sub numeric := 0;
begin
  if p_azienda not in (select mie_aziende()) then raise exception 'azienda'; end if;
  if p_tipo not in ('asporto', 'domicilio') then raise exception 'tipo'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Scrivi il nome del cliente'; end if;
  perform set_config('rf.ordine_staff', '1', true);
  insert into ordini_menu_pubblico (azienda_id, sede_id, menu_id, cliente_nome, cliente_telefono, tipo_consegna,
      data_consegna, slot_inizio, orario_consegna, indirizzo, allergie_note, metodo_pagamento, stato_pagamento,
      stato_ordine, conferma_stato, confermato_il, costo_consegna, canale)
  values (p_azienda, p_sede, p_menu, trim(p_nome), nullif(trim(p_telefono), ''), p_tipo,
      p_data, p_slot, to_char(p_slot, 'HH24:MI'), nullif(trim(p_indirizzo), ''), nullif(trim(p_note), ''), 'alla_consegna', 'in_attesa',
      'confermato', 'confermato', now(), coalesce(p_costo_consegna, 0), 'telefono')
  returning id, token_ordine into v_id, v_tok;
  insert into ordini_menu_pubblico_righe (ordine_id, menu_voce_id, nome_prodotto, quantita, prezzo_unitario, prezzo_base)
  select v_id, v.id, coalesce(v.nome_snapshot, v.nome), (r->>'n')::int, coalesce(v.prezzo_override, v.prezzo, 0), coalesce(v.prezzo_override, v.prezzo, 0)
    from jsonb_array_elements(p_righe) r join menu_voci v on v.id = (r->>'voce_id')::uuid and v.azienda_id = p_azienda
   where (r->>'n')::int > 0;
  select coalesce(sum(quantita * prezzo_unitario), 0) into v_sub from ordini_menu_pubblico_righe where ordine_id = v_id;
  if v_sub = 0 then raise exception 'Aggiungi almeno un piatto'; end if;
  update ordini_menu_pubblico set subtotale = v_sub, totale = v_sub + coalesce(p_costo_consegna, 0) where id = v_id;
  perform ordine_in_comanda(v_id);
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_tok);
end $$;

-- CLIENTE: dati per la modifica (righe con id, orario, fino a quando si può cambiare)
create or replace function public.ordine_pubblico(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare o record; az record; c record; modificabile boolean; motivo text;
begin
  if coalesce(p_token, '') = '' then return json_build_object('ok', false); end if;
  select * into o from ordini_menu_pubblico where token_ordine = p_token;
  if not found then return json_build_object('ok', false); end if;
  select nome, logo_url into az from aziende where id = o.azienda_id;
  select stato into c from comande where id = o.comanda_id;
  modificabile := o.tipo_consegna in ('asporto', 'domicilio')
    and coalesce(o.stato_ordine, '') not in ('annullato', 'consegnato')
    and coalesce(c.stato, 'aperta') = 'aperta'
    and not exists (select 1 from comanda_righe where comanda_id = o.comanda_id and stato <> 'in_attesa')
    and (o.data_consegna is null or o.slot_inizio is null
         or (o.data_consegna + o.slot_inizio) > ((now() at time zone 'Europe/Rome') + interval '60 minutes'));
  motivo := case when modificabile then null
    when coalesce(o.stato_ordine, '') = 'annullato' then 'L''ordine è annullato.'
    else 'Mancano meno di 60 minuti o la cucina ha già iniziato: per cambiare chiama il locale.' end;

  return json_build_object('ok', true,
    'ordine_id', o.id, 'azienda_id', o.azienda_id, 'locale', az.nome, 'logo', az.logo_url,
    'cliente', o.cliente_nome, 'totale', o.totale, 'costo_consegna', o.costo_consegna,
    'metodo_pagamento', o.metodo_pagamento, 'stato_pagamento', o.stato_pagamento,
    'da_pagare', (coalesce(o.stato_pagamento, '') <> 'pagato'),
    'tipo_consegna', o.tipo_consegna, 'menu_id', o.menu_id,
    'data', o.data_consegna, 'slot', left(o.slot_inizio::text, 5),
    'modificabile', modificabile, 'motivo', motivo, 'modificato_il', o.modificato_cliente_il,
    'piatti', (select coalesce(json_agg(json_build_object('id', r.id, 'piatto', r.nome_prodotto,
                 'quantita', r.quantita, 'prezzo', r.prezzo_unitario) order by r.nome_prodotto), '[]'::json)
                 from ordini_menu_pubblico_righe r where r.ordine_id = o.id));
end $$;

-- CLIENTE: cambia orario e/o quantità. p_righe = [{id, quantita}] (0 = toglie il piatto)
create or replace function public.ordine_modifica_cliente(p_token text, p_data date, p_slot time, p_righe jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o ordini_menu_pubblico; info json; r jsonb; v_sub numeric; prima numeric; testo text := '';
begin
  select * into o from ordini_menu_pubblico where token_ordine = p_token for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Ordine non trovato'); end if;
  info := ordine_pubblico(p_token);
  if not coalesce((info->>'modificabile')::boolean, false) then return jsonb_build_object('ok', false, 'errore', info->>'motivo'); end if;
  if p_data is not null and p_slot is not null then
    if (p_data + p_slot) < ((now() at time zone 'Europe/Rome') + interval '30 minutes') then
      return jsonb_build_object('ok', false, 'errore', 'Scegli un orario più avanti.');
    end if;
    if p_data is distinct from o.data_consegna or p_slot is distinct from o.slot_inizio then
      testo := 'nuovo orario ' || to_char(p_data, 'DD/MM') || ' alle ' || to_char(p_slot, 'HH24:MI');
    end if;
    update ordini_menu_pubblico set data_consegna = p_data, slot_inizio = p_slot, orario_consegna = to_char(p_slot, 'HH24:MI') where id = o.id;
  end if;
  prima := coalesce(o.subtotale, (select sum(quantita * prezzo_unitario) from ordini_menu_pubblico_righe where ordine_id = o.id));
  if p_righe is not null and jsonb_typeof(p_righe) = 'array' then
    if o.stato_pagamento = 'pagato' and exists (select 1 from jsonb_array_elements(p_righe) x join ordini_menu_pubblico_righe y on y.id = (x->>'id')::uuid
        where y.ordine_id = o.id and (x->>'quantita')::int > y.quantita) then
      return jsonb_build_object('ok', false, 'errore', 'L''ordine è già pagato: per aggiungere piatti chiama il locale.');
    end if;
    for r in select * from jsonb_array_elements(p_righe) loop
      update ordini_menu_pubblico_righe set quantita = least(greatest((r->>'quantita')::int, 0), 99)
       where id = (r->>'id')::uuid and ordine_id = o.id;
    end loop;
    if not exists (select 1 from ordini_menu_pubblico_righe where ordine_id = o.id and quantita > 0) then
      raise exception 'Non puoi togliere tutti i piatti: per annullare chiama il locale.';
    end if;
    delete from ordini_menu_pubblico_righe where ordine_id = o.id and quantita = 0;
  end if;
  select coalesce(sum(quantita * prezzo_unitario), 0) into v_sub from ordini_menu_pubblico_righe where ordine_id = o.id;
  if v_sub is distinct from prima then testo := testo || case when testo = '' then '' else ', ' end || 'piatti cambiati (totale ' || to_char(v_sub + coalesce(o.costo_consegna, 0) + coalesce(o.mancia, 0), 'FM999990.00') || ' €)'; end if;
  update ordini_menu_pubblico set subtotale = v_sub, totale = v_sub + coalesce(o.costo_consegna, 0) + coalesce(o.mancia, 0),
         modificato_cliente_il = now(), updated_at = now() where id = o.id;
  perform _ordine_rifai_comanda(o.id);
  if testo <> '' then
    insert into notifiche (azienda_id, user_id, sede_id, tipo, titolo, messaggio, priorita)
    values (o.azienda_id, null, o.sede_id, 'asporto_modificato', '✏️ ' || o.cliente_nome || ' ha cambiato l''ordine',
            (case o.tipo_consegna when 'domicilio' then 'Domicilio: ' else 'Asporto: ' end) || testo, 'alta');
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ordine_sposta(uuid, date, time) from public, anon;
revoke all on function public.ordine_staff_stato(uuid, text) from public, anon;
revoke all on function public.ordine_crea_staff(uuid, uuid, uuid, text, text, text, date, time, text, text, jsonb, numeric) from public, anon;
grant execute on function public.ordine_sposta(uuid, date, time) to authenticated;
grant execute on function public.ordine_staff_stato(uuid, text) to authenticated;
grant execute on function public.ordine_crea_staff(uuid, uuid, uuid, text, text, text, date, time, text, text, jsonb, numeric) to authenticated;
grant execute on function public.ordine_modifica_cliente(text, date, time, jsonb) to anon, authenticated;
revoke all on function public._ordine_rifai_comanda(uuid) from public, anon, authenticated;
