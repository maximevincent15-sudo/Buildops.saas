-- Retirer les données de démonstration (bouton dans Paramètres, à côté de « Charger les données de démo »)
--
-- Les données de démo se reconnaissent sans ambiguïté :
--   - clients : adresse du contact en …demo.firovia.fr (domaine sans boîte mail)
--   - techniciens : adresse en …@demo.firovia.fr
--   - véhicules : plaques GH-417-KT et FR-228-LB
--   - agenda : « Rendez-vous syndic — Résidence Les Tilleuls » et « Déjeuner fournisseur »
-- Tout ce qui dépend de ces clients (sites, zones, parc, visites, rapports, anomalies, devis,
-- factures, avoirs, contrats, liens portail) part avec eux. Le catalogue d'articles reste.
--
-- Les factures émises restent protégées : l'exception ne vaut que pendant l'appel de
-- remove_demo_data, pour l'entreprise de l'appelant, et pour des factures adressées à une
-- adresse …demo.firovia.fr. Une fois tout retiré, les compteurs repartent de zéro seulement
-- s'il ne reste plus aucune pièce du type (pas de trou dans une numérotation réelle).

create or replace function public.is_demo_email(p_email text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(lower(p_email) ~ '(@|\.)demo\.firovia\.fr$', false)
$$;

revoke all on function public.is_demo_email(text) from public, anon;
grant execute on function public.is_demo_email(text) to authenticated, service_role;

-- Protection des factures émises : même texte qu'avant, plus l'exception « démo » en tête
create or replace function public.protect_issued_invoice()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;

  -- Retrait des données de démo (remove_demo_data) : uniquement les factures de démo de l'entreprise
  if tg_op = 'DELETE'
     and current_setting('firovia.demo_cleanup', true) = old.organization_id::text
     and public.is_demo_email(old.client_email) then
    return old;
  end if;

  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'Une facture émise ne peut pas être supprimée : faites un avoir.' using errcode = '42501';
    end if;
    return old;
  end if;

  -- Montants crédités : posés par la base à l'émission d'un avoir (déclencheur imbriqué), jamais à la main
  if (new.credited_ht, new.credited_ttc) is distinct from (old.credited_ht, old.credited_ttc) and pg_trigger_depth() < 2 then
    raise exception 'Les montants crédités se mettent à jour par les avoirs.' using errcode = '42501';
  end if;

  if old.status = 'draft' then
    return new;
  end if;
  if old.status = 'cancelled' then
    raise exception 'Une facture annulée ne peut plus être modifiée.' using errcode = '42501';
  end if;
  if new.status = 'draft' then
    raise exception 'Une facture émise ne peut pas repasser en brouillon.' using errcode = '42501';
  end if;
  if old.kind = 'credit_note' and new.status is distinct from old.status then
    raise exception 'Un avoir émis ne s''annule pas et ne se règle pas.' using errcode = '42501';
  end if;
  -- Annulation d'une facture émise : uniquement par un avoir (déclencheur imbriqué)
  if new.status = 'cancelled' and pg_trigger_depth() < 2 then
    raise exception 'Pour annuler une facture émise, faites un avoir.' using errcode = '42501';
  end if;
  if (new.reference, new.organization_id, new.client_id, new.client_name, new.client_contact_name,
      new.client_address, new.client_siren, new.client_email, new.intervention_id, new.quote_id,
      new.site_name, new.site_address, new.issue_date, new.due_date, new.notes,
      new.total_ht, new.total_vat, new.total_ttc, new.contract_id, new.contract_period_start,
      new.dossier_number, new.kind, new.credited_invoice_id, new.is_deposit)
     is distinct from
     (old.reference, old.organization_id, old.client_id, old.client_name, old.client_contact_name,
      old.client_address, old.client_siren, old.client_email, old.intervention_id, old.quote_id,
      old.site_name, old.site_address, old.issue_date, old.due_date, old.notes,
      old.total_ht, old.total_vat, old.total_ttc, old.contract_id, old.contract_period_start,
      old.dossier_number, old.kind, old.credited_invoice_id, old.is_deposit) then
    raise exception 'Une facture émise ne peut plus être modifiée : faites un avoir puis refaites-la.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

create or replace function public.protect_issued_invoice_lines()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  inv_status text;
  inv_org uuid;
  inv_email text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  -- Facture introuvable (suppression d'un brouillon en cascade) : laisser passer
  select status, organization_id, client_email into inv_status, inv_org, inv_email
    from public.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  -- Retrait des données de démo (remove_demo_data) : uniquement les lignes des factures de démo
  if tg_op = 'DELETE'
     and inv_org is not null
     and current_setting('firovia.demo_cleanup', true) = inv_org::text
     and public.is_demo_email(inv_email) then
    return old;
  end if;
  if inv_status is not null and inv_status <> 'draft' then
    raise exception 'Les lignes d''une facture émise ne peuvent plus être modifiées.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$function$;

create or replace function public.remove_demo_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_clients uuid[];
  v_sites uuid[];
  v_units uuid[];
  v_interventions uuid[];
  v_techs uuid[];
  v_invoices uuid[];
  v_quotes uuid[];
  v_files text[];
  v_count_clients int := 0;
  v_count_interventions int := 0;
  v_count_invoices int := 0;
  v_count_techs int := 0;
begin
  if v_uid is null then
    raise exception 'Connexion requise.' using errcode = '42501';
  end if;
  select organization_id into v_org
    from public.profiles
   where id = v_uid and user_role = 'admin';
  if v_org is null then
    raise exception 'Réservé aux administrateurs de l''entreprise.' using errcode = '42501';
  end if;

  -- Ce qui appartient à la démo, dans l'entreprise de l'appelant uniquement
  select coalesce(array_agg(id), '{}') into v_clients
    from public.clients where organization_id = v_org and public.is_demo_email(contact_email);
  select coalesce(array_agg(id), '{}') into v_sites
    from public.sites where organization_id = v_org and client_id = any(v_clients);
  select coalesce(array_agg(id), '{}') into v_units
    from public.equipment_units where organization_id = v_org and (client_id = any(v_clients) or site_id = any(v_sites));
  select coalesce(array_agg(id), '{}') into v_interventions
    from public.interventions where organization_id = v_org and (client_id = any(v_clients) or site_id = any(v_sites));
  select coalesce(array_agg(id), '{}') into v_techs
    from public.technicians where organization_id = v_org and public.is_demo_email(email);
  select coalesce(array_agg(id), '{}') into v_invoices
    from public.invoices where organization_id = v_org and (client_id = any(v_clients) or public.is_demo_email(client_email));
  select coalesce(array_agg(id), '{}') into v_quotes
    from public.quotes where organization_id = v_org and (client_id = any(v_clients) or public.is_demo_email(client_email));

  -- Fichiers à retirer du stockage ensuite (par l'application)
  select coalesce(array_agg(u), '{}') into v_files from (
    select pdf_url as u from public.reports where organization_id = v_org and intervention_id = any(v_interventions) and pdf_url is not null
    union all select pdf_url from public.invoices where id = any(v_invoices) and pdf_url is not null
    union all select pdf_url from public.quotes where id = any(v_quotes) and pdf_url is not null
  ) f;

  -- Exception « démo » des protections de factures, pour cette transaction seulement
  perform set_config('firovia.demo_cleanup', v_org::text, true);

  -- Factures : d'abord les avoirs, puis celles qui déduisent un acompte, puis le reste
  delete from public.invoices
   where id = any(v_invoices) and public.is_demo_email(client_email) and kind = 'credit_note';
  delete from public.invoices
   where id = any(v_invoices) and public.is_demo_email(client_email)
     and id in (select invoice_id from public.invoice_lines where deposit_invoice_id is not null);
  delete from public.invoices
   where id = any(v_invoices) and public.is_demo_email(client_email);
  -- Brouillons d'une adresse non démo rattachés à un client de démo
  delete from public.invoices where id = any(v_invoices) and status = 'draft';
  v_count_invoices := cardinality(v_invoices);

  perform set_config('firovia.demo_cleanup', '', true);

  delete from public.quotes where id = any(v_quotes);
  delete from public.contracts where organization_id = v_org and client_id = any(v_clients);
  delete from public.anomalies
   where organization_id = v_org and (intervention_id = any(v_interventions) or equipment_unit_id = any(v_units));
  delete from public.interventions where id = any(v_interventions);
  get diagnostics v_count_interventions = row_count;
  delete from public.equipment_units where id = any(v_units);
  delete from public.clients where id = any(v_clients);
  get diagnostics v_count_clients = row_count;

  delete from public.expenses where organization_id = v_org and technician_id = any(v_techs);
  delete from public.overtime_hours where organization_id = v_org and technician_id = any(v_techs);
  delete from public.vehicles
   where organization_id = v_org
     and (technician_id = any(v_techs) or license_plate in ('GH-417-KT', 'FR-228-LB'));
  delete from public.technicians where id = any(v_techs);
  get diagnostics v_count_techs = row_count;
  delete from public.planning_blocks
   where organization_id = v_org
     and label in ('Rendez-vous syndic — Résidence Les Tilleuls', 'Déjeuner fournisseur');

  -- Numérotation : repart de zéro seulement s'il ne reste plus aucune pièce du type
  if not exists (select 1 from public.invoices where organization_id = v_org and kind <> 'credit_note') then
    update public.organization_year_counters set invoices_counter = 0 where organization_id = v_org;
  end if;
  if not exists (select 1 from public.invoices where organization_id = v_org and kind = 'credit_note') then
    update public.organization_year_counters set credit_notes_counter = 0 where organization_id = v_org;
  end if;
  if not exists (select 1 from public.quotes where organization_id = v_org) then
    update public.organization_year_counters set quotes_counter = 0 where organization_id = v_org;
  end if;
  if not exists (select 1 from public.contracts where organization_id = v_org) then
    update public.organization_year_counters set contracts_counter = 0 where organization_id = v_org;
  end if;
  if not exists (select 1 from public.interventions where organization_id = v_org) then
    update public.organizations set interventions_counter = 0 where id = v_org;
  end if;

  return jsonb_build_object(
    'clients', v_count_clients,
    'interventions', v_count_interventions,
    'invoices', v_count_invoices,
    'technicians', v_count_techs,
    'files', to_jsonb(v_files)
  );
end;
$$;

revoke all on function public.remove_demo_data() from public, anon;
grant execute on function public.remove_demo_data() to authenticated, service_role;

comment on function public.remove_demo_data() is
  'Retire les données de démonstration de l''entreprise de l''administrateur connecté (clients en demo.firovia.fr et tout ce qui en dépend, techniciens et véhicules de démo). Renvoie les adresses des PDF à retirer du stockage.';
