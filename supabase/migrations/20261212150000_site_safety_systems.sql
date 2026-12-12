-- Moyens de secours du site : pour chaque famille (extincteurs, RIA, BAES,
-- désenfumage, portes coupe-feu, colonnes sèches, SSI, extinction
-- automatique), qui l'entretient : « nous », « autre » (une autre
-- entreprise), « aucun » (présent, sans entretien connu) ou « absent ».
-- Sert à la page « Moyens de secours du site » du rapport et à la liste
-- « Pistes de devis » du bureau.
--
-- Nouvelle colonne d'une table existante : les règles RLS de sites
-- (organisation de l'utilisateur) et les droits déjà donnés à authenticated
-- s'appliquent ; rien n'est ouvert à anon. Les fonctions publiques (registre,
-- portail) listent leurs colonnes une à une et ne la renvoient pas.

alter table public.sites
  add column if not exists safety_systems jsonb not null default '{}'::jsonb;

alter table public.sites drop constraint if exists sites_safety_systems_object;
alter table public.sites
  add constraint sites_safety_systems_object check (jsonb_typeof(safety_systems) = 'object');

comment on column public.sites.safety_systems is
  'Moyens de secours du site : { famille: nous | autre | aucun | absent } (pistes de devis, page du rapport)';
