-- ═══════════════════════════════════════════════════════════
-- Firovia — Registre public : coordonnées de l'entreprise de maintenance
-- ═══════════════════════════════════════════════════════════
-- La page publique /registre/<token> (ouverte par l'affiche QR du site)
-- affiche en tête le nom, le téléphone, le mail et le logo de l'entreprise
-- qui assure la maintenance. Fonction séparée : get_public_registry reste
-- inchangée, et la page fonctionne même si cette fonction n'existe pas.
-- Les informations renvoyées sont celles qui figurent déjà sur les rapports
-- et l'affiche (raison sociale, téléphone et mail de facturation, logo public).

create or replace function public.get_public_registry_maintainer(token text)
returns table (
  maintainer_name     text,
  maintainer_phone    text,
  maintainer_email    text,
  maintainer_logo_url text
)
language sql
security definer
set search_path = public
stable
as $$
  select
    o.name          as maintainer_name,
    st.legal_phone  as maintainer_phone,
    st.legal_email  as maintainer_email,
    st.logo_url     as maintainer_logo_url
  from public.sites s
    join public.organizations o on o.id = s.organization_id
    left join public.organization_invoicing_settings st
      on st.organization_id = s.organization_id
  where s.public_token = token
  limit 1;
$$;

revoke execute on function public.get_public_registry_maintainer(text) from public;
grant execute on function public.get_public_registry_maintainer(text) to anon, authenticated, service_role;
