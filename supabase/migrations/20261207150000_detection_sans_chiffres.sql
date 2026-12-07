-- Détection incendie : quatre points de la liste de contrôle ne donnent plus de chiffres non confirmés.
--
--   batterie          « autonomie ≥ 12 h veille »          → autonomie selon la norme en vigueur
--   essai_detecteurs  « échantillon (5 % minimum) »        → essai des détecteurs selon le contrat et la norme
--   essai_dm          « échantillon (5 %) »                → essai des déclencheurs selon le contrat et la norme
--   niveau_son        « ≥ 65 dB(A) au sol »                → mesure selon la norme en vigueur
--
-- Ces chiffres viennent de normes payantes (NF S 61-933, NF S 61-970…) que nous n'avons pas lues.
-- Les identifiants ne changent pas : les contrôles déjà faits restent lisibles.
-- Mêmes textes dans src/features/rapports/checklists.ts (liste de la visite, clé ssi).

begin;

with nv(id, label) as (values
  ('batterie', 'Batterie de secours : essai sur batterie et autonomie selon la norme en vigueur'),
  ('essai_detecteurs', 'Essai fonctionnel des détecteurs avec un appareil adapté (selon le contrat et la norme en vigueur)'),
  ('essai_dm', 'Essai fonctionnel des déclencheurs manuels (selon le contrat et la norme en vigueur)'),
  ('niveau_son', 'Niveau sonore d''évacuation suffisant (mesure selon la norme en vigueur)'))
update public.family_templates
set checklist = (
  select jsonb_agg(
    case when nv.id is not null then jsonb_set(e, '{label}', to_jsonb(nv.label)) else e end
    order by ord)
  from jsonb_array_elements(checklist) with ordinality as t(e, ord)
  left join nv on nv.id = e->>'id'
)
where family = 'detection';

commit;
