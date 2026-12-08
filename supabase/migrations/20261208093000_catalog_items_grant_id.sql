-- ═══════════════════════════════════════════════════════════
-- Catalogue : création d'article de nouveau possible
--
-- La migration 20261207170000 (stock du local) a remplacé le droit
-- d'ajout sur toute la table catalog_items par un droit colonne par
-- colonne. La colonne id n'y figurait pas, or l'application fixe
-- elle-même l'identifiant des nouvelles lignes (renvoi sans doublon
-- en cas de coupure réseau). Résultat : « permission denied for
-- table catalog_items » à chaque nouvel article.
--
-- On ajoute id aux colonnes que l'application peut renseigner à la
-- création. stock_quantity reste hors de portée de l'application.
-- Idempotent.
-- ═══════════════════════════════════════════════════════════

grant insert (id) on public.catalog_items to authenticated;
