-- ═══════════════════════════════════════════════════════════
-- Stock du local
--
-- 1. Chaque article du catalogue peut être suivi en stock : quantité dans
--    le local de l'entreprise et seuil d'alerte (« stock bas »).
-- 2. Chaque mouvement est gardé dans stock_movements, avec la quantité
--    après le mouvement : entrée (réception d'une commande), sortie
--    (matériel pris dans le local), inventaire (quantité comptée),
--    livraison (bon de livraison créé) et retour (bon de livraison
--    supprimé, le matériel revient dans le stock).
-- 3. La quantité ne s'écrit jamais directement depuis l'application :
--    seulement par la fonction record_stock_movement (administrateurs)
--    ou par les déclencheurs des bons de livraison. Pour cela, les
--    colonnes de catalog_items modifiables par l'application sont
--    désormais listées une à une (stock_quantity n'en fait pas partie).
-- 4. Lien avec le catalogue : quote_lines.catalog_item_id (article choisi
--    dans le devis, repris pour proposer la sortie du stock) et
--    delivery_note_lines.catalog_item_id (article qui sort du stock).
--
-- Droits : comme le catalogue, réservé aux administrateurs.
-- Nouvelle table : GRANT explicites (authenticated, service_role).
-- Idempotent.
-- ═══════════════════════════════════════════════════════════

-- ─── 1. Colonnes du catalogue ──────────────────────────────
alter table public.catalog_items add column if not exists stock_tracked boolean not null default false;
alter table public.catalog_items add column if not exists stock_quantity numeric(12, 2) not null default 0;
alter table public.catalog_items add column if not exists stock_alert_threshold numeric(12, 2);

alter table public.catalog_items drop constraint if exists catalog_items_stock_alert_threshold_check;
alter table public.catalog_items add constraint catalog_items_stock_alert_threshold_check
  check (stock_alert_threshold is null or stock_alert_threshold >= 0);

comment on column public.catalog_items.stock_tracked is 'Stock suivi dans le local de l''entreprise';
comment on column public.catalog_items.stock_quantity is 'Quantité en stock (écrite seulement par record_stock_movement et les bons de livraison)';
comment on column public.catalog_items.stock_alert_threshold is 'Seuil d''alerte : stock bas quand la quantité est inférieure ou égale';

-- ─── 2. Liens avec le catalogue ────────────────────────────
alter table public.quote_lines
  add column if not exists catalog_item_id uuid references public.catalog_items(id) on delete set null;
alter table public.delivery_note_lines
  add column if not exists catalog_item_id uuid references public.catalog_items(id) on delete set null;

create index if not exists idx_quote_lines_catalog
  on public.quote_lines (catalog_item_id) where catalog_item_id is not null;
create index if not exists idx_delivery_note_lines_catalog
  on public.delivery_note_lines (catalog_item_id) where catalog_item_id is not null;

comment on column public.quote_lines.catalog_item_id is 'Article du catalogue choisi pour cette ligne (proposé à la sortie du stock)';
comment on column public.delivery_note_lines.catalog_item_id is 'Article du catalogue sorti du stock par ce bon de livraison';

-- ─── 3. Mouvements de stock ────────────────────────────────
create table if not exists public.stock_movements (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations(id) on delete cascade,
  catalog_item_id     uuid not null references public.catalog_items(id) on delete cascade,
  kind                text not null check (kind in ('entree', 'sortie', 'inventaire', 'livraison', 'retour')),
  -- Variation : positive pour une entrée, négative pour une sortie
  quantity            numeric(12, 2) not null,
  quantity_after      numeric(12, 2) not null,
  note                text,
  client_name         text,
  delivery_note_id    uuid references public.delivery_notes(id) on delete set null,
  -- Numéro du bon gardé en clair : il reste lisible si le bon est supprimé
  delivery_reference  text,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now()
);

create index if not exists idx_stock_movements_item on public.stock_movements (catalog_item_id, created_at desc);
create index if not exists idx_stock_movements_org on public.stock_movements (organization_id, created_at desc);
create index if not exists idx_stock_movements_note
  on public.stock_movements (delivery_note_id) where delivery_note_id is not null;

comment on table public.stock_movements is 'Historique du stock du local : entrées, sorties, inventaires, livraisons et retours';

alter table public.stock_movements enable row level security;

drop policy if exists stock_movements_select_admin on public.stock_movements;
create policy stock_movements_select_admin on public.stock_movements for select to authenticated
  using (organization_id = public.current_user_organization_id() and public.current_user_is_org_admin());
-- Aucune politique d'écriture : les mouvements passent par les fonctions ci-dessous.

revoke all on public.stock_movements from public, anon, authenticated;
grant select on public.stock_movements to authenticated;
grant all on public.stock_movements to service_role;

-- ─── 4. Colonnes du catalogue modifiables par l'application ─
-- Le droit sur toute la table est remplacé par un droit colonne par
-- colonne : stock_quantity n'est plus modifiable directement.
revoke insert, update on public.catalog_items from public, anon, authenticated;
grant insert (organization_id, reference, label, category, unit, unit_price_ht, purchase_price_ht,
              vat_rate, notes, active, created_by, stock_tracked, stock_alert_threshold)
  on public.catalog_items to authenticated;
grant update (reference, label, category, unit, unit_price_ht, purchase_price_ht,
              vat_rate, notes, active, stock_tracked, stock_alert_threshold)
  on public.catalog_items to authenticated;

-- ─── 5. Mouvement saisi à la main (entrée, sortie, inventaire) ─
create or replace function public.record_stock_movement(
  p_item_id     uuid,
  p_kind        text,
  p_quantity    numeric,
  p_note        text default null,
  p_client_name text default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item  public.catalog_items;
  v_qty   numeric(12, 2);
  v_delta numeric(12, 2);
  v_after numeric(12, 2);
  v_mov   public.stock_movements;
begin
  if auth.uid() is null or not public.current_user_is_org_admin() then
    raise exception 'Seul un administrateur peut modifier le stock.' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('entree', 'sortie', 'inventaire') then
    raise exception 'Type de mouvement inconnu.' using errcode = '22023';
  end if;
  v_qty := round(coalesce(p_quantity, -1), 2);
  if v_qty < 0 or (p_kind <> 'inventaire' and v_qty = 0) or v_qty > 9999999999 then
    raise exception 'Quantité invalide.' using errcode = '22023';
  end if;

  select * into v_item
    from public.catalog_items
   where id = p_item_id
     and organization_id = public.current_user_organization_id()
   for update;
  if not found then
    raise exception 'Article introuvable.' using errcode = 'P0002';
  end if;
  if not v_item.stock_tracked then
    raise exception 'Le stock de cet article n''est pas suivi.' using errcode = '22023';
  end if;

  v_delta := case p_kind
    when 'entree' then v_qty
    when 'sortie' then -v_qty
    else v_qty - v_item.stock_quantity
  end;
  v_after := v_item.stock_quantity + v_delta;

  update public.catalog_items set stock_quantity = v_after where id = v_item.id;

  insert into public.stock_movements
    (organization_id, catalog_item_id, kind, quantity, quantity_after, note, client_name, created_by)
  values
    (v_item.organization_id, v_item.id, p_kind, v_delta, v_after,
     nullif(left(trim(coalesce(p_note, '')), 500), ''),
     nullif(left(trim(coalesce(p_client_name, '')), 200), ''),
     auth.uid())
  returning * into v_mov;

  return v_mov;
end;
$$;

revoke execute on function public.record_stock_movement(uuid, text, numeric, text, text) from public, anon;
grant execute on function public.record_stock_movement(uuid, text, numeric, text, text) to authenticated, service_role;

-- ─── 6. Bon de livraison créé : le matériel sort du stock ──
create or replace function public.stock_on_delivery_line_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note  public.delivery_notes;
  v_after numeric(12, 2);
begin
  if new.catalog_item_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.catalog_items
     where id = new.catalog_item_id and organization_id = new.organization_id
  ) then
    raise exception 'Article introuvable dans votre catalogue.' using errcode = 'P0002';
  end if;

  update public.catalog_items
     set stock_quantity = stock_quantity - new.quantity
   where id = new.catalog_item_id
     and organization_id = new.organization_id
     and stock_tracked
  returning stock_quantity into v_after;
  if not found then
    return new; -- article dont le stock n'est pas suivi : rien à sortir
  end if;

  select * into v_note from public.delivery_notes where id = new.delivery_note_id;

  insert into public.stock_movements
    (organization_id, catalog_item_id, kind, quantity, quantity_after, client_name,
     delivery_note_id, delivery_reference, created_by)
  values
    (new.organization_id, new.catalog_item_id, 'livraison', -new.quantity, v_after, v_note.client_name,
     new.delivery_note_id, v_note.reference, auth.uid());
  return new;
end;
$$;

drop trigger if exists delivery_note_lines_stock on public.delivery_note_lines;
create trigger delivery_note_lines_stock
  after insert on public.delivery_note_lines
  for each row execute function public.stock_on_delivery_line_insert();

-- Le lien avec l'article et la quantité ne changent plus après la création
-- (le lien peut seulement passer à vide, quand l'article est supprimé du catalogue)
create or replace function public.delivery_note_lines_freeze_stock()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.catalog_item_id is not null
     and (new.catalog_item_id is distinct from old.catalog_item_id or new.quantity is distinct from old.quantity) then
    raise exception 'Une ligne de bon de livraison sortie du stock ne peut pas être modifiée.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists delivery_note_lines_freeze_stock on public.delivery_note_lines;
create trigger delivery_note_lines_freeze_stock
  before update on public.delivery_note_lines
  for each row execute function public.delivery_note_lines_freeze_stock();

-- ─── 7. Bon de livraison supprimé : le matériel revient ────
-- On rend exactement ce que le bon avait sorti (ses mouvements « livraison »).
-- Rien à faire quand toute l'entreprise est supprimée (suppression du compte).
create or replace function public.stock_on_delivery_note_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r       record;
  v_after numeric(12, 2);
begin
  if not exists (select 1 from public.organizations where id = old.organization_id) then
    return old;
  end if;
  for r in
    select m.catalog_item_id, -sum(m.quantity) as qty
      from public.stock_movements m
     where m.delivery_note_id = old.id
       and m.kind = 'livraison'
     group by m.catalog_item_id
  loop
    update public.catalog_items
       set stock_quantity = stock_quantity + r.qty
     where id = r.catalog_item_id
       and organization_id = old.organization_id
    returning stock_quantity into v_after;
    if found then
      insert into public.stock_movements
        (organization_id, catalog_item_id, kind, quantity, quantity_after, note, client_name,
         delivery_reference, created_by)
      values
        (old.organization_id, r.catalog_item_id, 'retour', r.qty, v_after, 'Bon de livraison supprimé',
         old.client_name, old.reference, auth.uid());
    end if;
  end loop;
  return old;
end;
$$;

drop trigger if exists delivery_notes_stock_return on public.delivery_notes;
create trigger delivery_notes_stock_return
  before delete on public.delivery_notes
  for each row execute function public.stock_on_delivery_note_delete();

revoke execute on function public.stock_on_delivery_line_insert() from public, anon, authenticated;
revoke execute on function public.delivery_note_lines_freeze_stock() from public, anon, authenticated;
revoke execute on function public.stock_on_delivery_note_delete() from public, anon, authenticated;
