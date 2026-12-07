-- Colonnes sèches : l'observation « Épreuve pression décennale à programmer » devient
-- « Essai en écoulement à programmer ».
--
-- Aucune épreuve tous les dix ans n'est confirmée par les textes lus. La NF S 61-759 de 2007
-- (remplacée en 2022 par la NF S 61-759-1) prévoyait un essai en écoulement au moins tous
-- les cinq ans. Les observations déjà notées dans les contrôles ne changent pas.

begin;

update public.family_templates
set observation_types = (
  select jsonb_agg(
    case when o #>> '{}' = 'Épreuve pression décennale à programmer'
      then to_jsonb('Essai en écoulement à programmer'::text)
      else o
    end
    order by ord)
  from jsonb_array_elements(observation_types) with ordinality as t(o, ord)
)
where family = 'colonnes_seches';

commit;
