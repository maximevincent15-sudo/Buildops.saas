-- Portail client : l'équipier (binôme) apparaît à côté du technicien principal,
-- dans les rapports et les prochaines visites.
-- Seul ajout : la clé 'co_technician_name' dans le JSON renvoyé. Le reste des deux
-- fonctions est identique à la version en place (contrôle du jeton, filtres par
-- client et par organisation). CREATE OR REPLACE conserve les droits d'exécution.

create or replace function public.client_portal_reports(in_token text)
 returns setof jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  tok public.client_portal_tokens;
begin
  select * into tok from public.client_portal_tokens
   where token = in_token and revoked_at is null and expires_at > now() limit 1;
  if tok.id is null then return; end if;

  return query
    select jsonb_build_object(
      'id', r.id,
      'reference', i.reference,
      'site_name', i.site_name,
      'equipment_type', r.equipment_type,
      'equipment_types', i.equipment_types,
      'completed_at', r.completed_at,
      'pdf_url', r.pdf_url,
      'scheduled_date', i.scheduled_date,
      'technician_name', i.technician_name,
      'co_technician_name', i.co_technician_name,
      'checklist', r.checklist,
      'is_conform', r.is_conform,
      'anomaly_count', r.anomaly_count
    )
    from public.reports r
    join public.interventions i on i.id = r.intervention_id
   where i.client_id = tok.client_id
     and i.organization_id = tok.organization_id
     and r.organization_id = tok.organization_id
     and r.completed_at is not null
   order by r.completed_at desc nulls last;
end;
$function$;

create or replace function public.client_portal_upcoming(in_token text)
 returns setof jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare tok public.client_portal_tokens;
begin
  select * into tok from public.client_portal_tokens where token = in_token and revoked_at is null and expires_at > now() limit 1;
  if tok.id is null then return; end if;
  return query select jsonb_build_object('id', i.id, 'reference', i.reference, 'site_name', i.site_name, 'address', i.address, 'equipment_types', i.equipment_types, 'scheduled_date', i.scheduled_date, 'technician_name', i.technician_name, 'co_technician_name', i.co_technician_name, 'status', i.status)
    from public.interventions i
   where i.client_id = tok.client_id
     and i.organization_id = tok.organization_id
     and i.status in ('a_planifier', 'planifiee', 'en_cours')
   order by coalesce(i.scheduled_date, '9999-12-31'::date) asc;
end; $function$;
