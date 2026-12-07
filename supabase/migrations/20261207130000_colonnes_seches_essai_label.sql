-- Colonnes sèches : le point « essai de mise en charge » ne donne plus de pression ni de durée.
--
-- L'ancien texte disait « à 16 bars pendant 15 min ». Ces chiffres ne sont pas confirmés :
-- la norme NF S 61-759 de 2007 a été remplacée en 2022 par la NF S 61-759-1, et les sources
-- se contredisent sur la pression et la durée. Le point renvoie donc à la norme en vigueur.
--
-- L'identifiant essai_pression ne change pas : les contrôles déjà faits restent lisibles.
-- Même texte dans src/features/rapports/checklists.ts (liste de la visite).

begin;

update public.family_templates
set checklist = (
  select jsonb_agg(
    case when e->>'id' = 'essai_pression'
      then jsonb_set(e, '{label}', to_jsonb('Étanchéité générale (essai de mise en charge selon la norme en vigueur)'::text))
      else e
    end
    order by ord)
  from jsonb_array_elements(checklist) with ordinality as t(e, ord)
)
where family = 'colonnes_seches';

commit;
