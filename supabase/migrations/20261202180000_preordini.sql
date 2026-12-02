-- PREORDINI (02/12): ordini da ritirare presi al telefono, al banco o arrivati su WhatsApp
-- (panettoni, Capodanno da asporto, bottiglie). Il listino lo legge l'app dalla pagina online.
create table if not exists public.preordini (
  id            bigint generated always as identity primary key,
  azienda_id    uuid not null references public.aziende(id) on delete cascade,
  sede_id       uuid,
  cliente_nome  text not null,
  telefono      text,
  righe         jsonb not null default '[]'::jsonb,   -- [{cat, nome, prezzo, n}]
  totale        numeric(10,2) not null default 0,
  ritiro_luogo  text,
  ritiro_giorno date,
  ritiro_fascia text,
  note          text,
  canale        text not null default 'telefono' check (canale in ('telefono','whatsapp','banco','sito')),
  stato         text not null default 'da_preparare' check (stato in ('da_preparare','pronto','ritirato','annullato')),
  pagato        boolean not null default false,
  acconto       numeric(10,2) not null default 0,
  creato_da     uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists preordini_azienda_giorno_idx on public.preordini (azienda_id, ritiro_giorno);

alter table public.preordini enable row level security;

drop policy if exists preordini_staff on public.preordini;
create policy preordini_staff on public.preordini for all to authenticated
  using (azienda_id in (select mie_aziende()))
  with check (azienda_id in (select mie_aziende()));

create or replace function public.preordini_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists trg_preordini_touch on public.preordini;
create trigger trg_preordini_touch before update on public.preordini
  for each row execute function public.preordini_touch();
