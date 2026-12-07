-- Extincteurs, RIA, BAES, portes coupe-feu : plus de chiffres non confirmés dans les listes de contrôle.
--
-- Chiffres retirés (absents des textes officiels lus, ou contraires à nos articles vérifiés) :
--   extincteurs  « 1 m devant », « < 5 % poudre, < 10 % CO2 », « à réformer à 10 ans »
--                (l'article MS 38 impose la révision à 10 ans ; remplacement à 20 ans pour l'eau et la poudre)
--   RIA          « 6 m d'une porte », « 2,5 à 4,5 bars » (seul le minimum de 2,5 bars de MS 17 est gardé),
--                « 20 à 30 m », « 60 L/min sous 2 bars »
--   BAES         « < 15 m », « IP44 » (l'autonomie d'au moins 1 h, confirmée par EC 14, reste)
--   portes       « jeu < 3 mm », « 5 à 8 secondes »
-- Observation des extincteurs : « Épreuve décennale à programmer » → « Révision décennale à programmer ».
--
-- Les identifiants ne changent pas : les contrôles déjà faits restent lisibles.
-- Mêmes textes dans src/features/rapports/checklists.ts.

begin;

with nv(family, id, label) as (values
  ('extincteurs','accessibilite','Accessibilité dégagée (aucun obstacle devant l''appareil)'),
  ('extincteurs','pesee','Poids ou pesée dans les tolérances du fabricant'),
  ('extincteurs','date_epreuve','Révision décennale à jour ; remplacement à 20 ans pour l''eau et la poudre'),
  ('ria','emplacement','Emplacement conforme au plan (près des accès, couverture du local)'),
  ('ria','pression_statique','Pression relevée au manomètre (au moins 2,5 bars en fonctionnement au RIA le plus défavorisé en ERP)'),
  ('ria','longueur','Longueur du tuyau conforme à la fiche du RIA'),
  ('ria','debit','Débit à la lance satisfaisant (selon la norme en vigueur)'),
  ('baes','emplacement','Emplacement conforme au plan d''évacuation (sorties, changements de direction)'),
  ('baes','etancheite_ip','Indice de protection (IP) adapté à l''environnement'),
  ('portes_cf','cadre','Encadrement / cadre en bon état (fissure, jeu régulier autour du vantail)'),
  ('portes_cf','vitesse','Fermeture complète et sans claquer'))
update public.family_templates f
set checklist = (
  select jsonb_agg(
    case when nv.id is not null then jsonb_set(e, '{label}', to_jsonb(nv.label)) else e end
    order by ord)
  from jsonb_array_elements(f.checklist) with ordinality as t(e, ord)
  left join nv on nv.family = f.family and nv.id = e->>'id'
)
where f.family in ('extincteurs', 'ria', 'baes', 'portes_cf');

update public.family_templates
set observation_types = (
  select jsonb_agg(
    case when o #>> '{}' = 'Épreuve décennale à programmer'
      then to_jsonb('Révision décennale à programmer'::text)
      else o
    end
    order by ord)
  from jsonb_array_elements(observation_types) with ordinality as t(o, ord)
)
where family = 'extincteurs';

commit;
