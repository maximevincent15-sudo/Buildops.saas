import type { EquipmentType } from '../../shared/constants/interventions'

export type ChecklistItem = {
  id: string
  label: string
  /** Point ajouté ce jour-là (AAAA-MM-JJ) : absent des rapports finalisés avant */
  since?: string
  helper?: string
}

export type CheckValue = 'ok' | 'nok' | 'na'

// Checklists métier détaillées par type d'équipement, alignées sur les
// vrais référentiels sectoriels français. Miroir de la migration
// 20260917140000_seed_family_templates_v2.sql (single source of truth
// côté DB pour les nouvelles familles ; ici les 5 familles historiques
// utilisées par le vieux flux <ChecklistSection>).
export const CHECKLISTS: Record<EquipmentType, ChecklistItem[]> = {
  // Extincteurs — APSAD R4 · NF EN 3 — 15 items
  extincteurs: [
    { id: 'emplacement', label: "Emplacement conforme au plan de sécurité" },
    { id: 'signaletique', label: "Signalisation présente et lisible (pictogramme, hauteur)" },
    { id: 'accessibilite', label: "Accessibilité dégagée (aucun obstacle devant l'appareil)" },
    { id: 'fixation', label: "Fixation murale solide, support intact" },
    { id: 'etat_general', label: "État général du corps (absence corrosion, chocs, déformation)" },
    { id: 'etiquette_id', label: "Étiquette d'identification lisible (marque, modèle, date fabrication)" },
    { id: 'plombage', label: "Plombage de sécurité intact" },
    { id: 'goupille', label: "Goupille de sécurité présente et libre" },
    { id: 'manometre', label: "Manomètre en zone verte (pression conforme)", helper: "Pour appareils à pression permanente uniquement" },
    { id: 'pesee', label: "Poids ou pesée dans les tolérances du fabricant" },
    { id: 'tuyau', label: "Tuyau d'aspersion / diffuseur sans craquelure ni pliure" },
    { id: 'lance', label: "Lance / gâchette fonctionnelle et propre" },
    { id: 'joint_bouchon', label: "État du joint de cuve et du joint de bouchon" },
    { id: 'date_epreuve', label: "Révision décennale à jour ; remplacement à 20 ans pour l'eau et la poudre" },
    { id: 'etiquette_maintenance', label: "Étiquette de vérification annuelle apposée (date + prestataire)" },
  ],
  // RIA — APSAD R5 · NF EN 671 — 15 items
  ria: [
    { id: 'emplacement', label: "Emplacement conforme au plan (près des accès, couverture du local)" },
    { id: 'signaletique', label: "Signalisation 'RIA' visible et normalisée" },
    { id: 'accessibilite', label: "Accessibilité dégagée (aucun stockage devant le poste)" },
    { id: 'coffret', label: "État général du coffret ou de la niche (pas de rouille, porte fonctionnelle)" },
    { id: 'vanne_arret', label: "Vanne d'arrêt en position ouverte et opérante" },
    { id: 'pression_statique', label: "Pression relevée au manomètre (au moins 2,5 bars en fonctionnement au RIA le plus défavorisé en ERP)" },
    { id: 'devidoir', label: "Intégrité du dévidoir, rotation libre sans grippage" },
    { id: 'tuyau', label: "Tuyau semi-rigide sans coupure, craquelure ni pliure permanente" },
    { id: 'longueur', label: "Longueur du tuyau conforme à la fiche du RIA" },
    { id: 'raccord', label: "Raccord robinet-tuyau étanche, joints en état" },
    { id: 'lance', label: "Lance-diffuseur : jet plein / diffusé / arrêt fonctionnels" },
    { id: 'essai_eau', label: "Essai de mise en eau réussi (pression dynamique maintenue)" },
    { id: 'debit', label: "Débit à la lance satisfaisant (selon la norme en vigueur)" },
    { id: 'purge', label: "Purge / vidange effectuée après essai (anti-gel si extérieur)" },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée (date + signataire)" },
  ],
  // Désenfumage — APSAD R17 · NF S 61-932 — 15 items
  desenfumage: [
    { id: 'emplacement', label: "Emplacement des exutoires / DENFC conforme au plan de désenfumage" },
    { id: 'surface', label: "Surface libre géométrique conforme au calcul de désenfumage" },
    { id: 'etat_exutoire', label: "État général des exutoires / trappes (pas d'oxydation, verrière intacte)" },
    { id: 'obstruction', label: "Absence d'obstruction sur la course d'ouverture (câbles, matériel)" },
    { id: 'ouverture_manuelle', label: "Ouverture manuelle de secours fonctionnelle (essai réel)" },
    { id: 'fermeture', label: "Fermeture complète après essai (retour position OK)" },
    { id: 'commande_elec', label: "Commande électrique (boîtier BAAS ou déclencheur) fonctionnelle" },
    { id: 'signaletique', label: "Signalisation 'Ouverture désenfumage' présente et lisible" },
    { id: 'amenee_air', label: "Amenées d'air (grilles basses, DAS) : absence d'obstruction" },
    { id: 'volets_ouverture', label: "Volets de désenfumage : essai d'ouverture depuis le tableau SSI" },
    { id: 'volets_fermeture', label: "Volets de désenfumage : fermeture après test" },
    { id: 'ventilateurs', label: "Ventilateurs de désenfumage : essai fonctionnel (démarrage, débit conforme)" },
    { id: 'gaines', label: "Étanchéité des gaines de désenfumage (calfeutrement)" },
    { id: 'asservissement', label: "Cohérence avec le SSI (asservissement de mise en sécurité)" },
    { id: 'adequation_batiment', label: "Installation toujours adaptée au bâtiment (cloisonnement, stockage, changement d'usage)", since: '2026-11-15' },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée (date + signataire)" },
  ],
  // SSI / Alarme incendie — APSAD R7 · NF S 61-950 — 15 items
  ssi: [
    { id: 'emplacement_ssi', label: "Emplacement du tableau SSI conforme (local sûr, accessible aux secours)" },
    { id: 'alim_secteur', label: "Alimentation secteur présente (voyant vert allumé)" },
    { id: 'batterie', label: "Batterie de secours : essai sur batterie et autonomie selon la norme en vigueur" },
    { id: 'alarme_defaut', label: "Aucune alarme ni défaut actif au tableau" },
    { id: 'journal', label: "Journal historique consulté (aucun défaut récurrent)" },
    { id: 'nombre_detecteurs', label: "Nombre et implantation des détecteurs conformes au plan" },
    { id: 'etat_detecteurs', label: "État général des détecteurs (dépôt de poussière, capuchon en place)" },
    { id: 'essai_detecteurs', label: "Essai fonctionnel des détecteurs avec un appareil adapté (selon le contrat et la norme en vigueur)" },
    { id: 'acces_dm', label: "Déclencheurs manuels (DM) : accessibilité et présence de la vitre" },
    { id: 'essai_dm', label: "Essai fonctionnel des déclencheurs manuels (selon le contrat et la norme en vigueur)" },
    { id: 'signaletique_dm', label: "Signalisation 'En cas d'incendie briser la vitre' présente" },
    { id: 'audible', label: "Signal sonore d'évacuation audible partout dans le bâtiment" },
    { id: 'niveau_son', label: "Niveau sonore d'évacuation suffisant (mesure selon la norme en vigueur)" },
    { id: 'asservissements', label: "Asservissements SSI (portes CF, désenfumage, arrêt CVC) fonctionnels" },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée + rapport de vérification établi" },
  ],
  // Extinction automatique — APSAD R1 · NF EN 12845 — 10 items
  extinction_auto: [
    { id: 'pression_canalisations', label: "Pression des canalisations conforme au régime nominal" },
    { id: 'vannes', label: "Vannes principales en position correcte (ouvertes / plombées)" },
    { id: 'reserve', label: "Réserve d'eau ou d'agent extincteur au niveau nominal" },
    { id: 'pompes', label: "Groupes motopompes : essai de démarrage automatique" },
    { id: 'test_sectionnel', label: "Test sectionnel réussi (arrêt d'incendie sur zone d'essai)" },
    { id: 'clapets', label: "Clapets d'arrêt et de non-retour opérationnels" },
    { id: 'diffuseurs', label: "État des diffuseurs / sprinklers (pas de peinture, pas d'obstruction)" },
    { id: 'alimentation_elec', label: "Alimentation électrique de secours conforme" },
    { id: 'signalisation', label: "Signalisation d'état visible sur tableau de contrôle" },
    { id: 'rapport_annuel', label: "Rapport de vérification annuel établi et transmis au client" },
  ],
  // BAES — NF C 71-800 · NF EN 60598-2-22 — 12 items (miroir du template « baes »)
  baes: [
    { id: 'emplacement', label: "Emplacement conforme au plan d'évacuation (sorties, changements de direction)" },
    { id: 'voyant_secteur', label: "Voyant de contrôle allumé (LED verte - présence tension secteur)" },
    { id: 'etiquette_id', label: "Étiquette d'identification lisible (marque, référence, date mise en service)" },
    { id: 'fixation', label: "Fixation murale ou plafond solide, absence de fissure" },
    { id: 'diffuseur', label: "Diffuseur / vasque en bon état (pas de fissure, pas de décoloration)" },
    { id: 'pictogramme', label: "Pictogramme d'évacuation visible et conforme (NF EN ISO 7010)" },
    { id: 'essai_sati', label: "Essai fonctionnel via SATI ou test manuel (LED s'allume à pleine puissance)" },
    { id: 'autonomie', label: "Autonomie batterie ≥ 1 h en cas de coupure secteur" },
    { id: 'etancheite_ip', label: "Indice de protection (IP) adapté à l'environnement" },
    { id: 'proprete', label: "Absence de dépôt de poussière obstruant le diffuseur" },
    { id: 'coherence_effectif', label: "Cohérence entre nombre de BAES et effectif du bâtiment (registre)" },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée" },
  ],
  // Portes coupe-feu — Arrêté du 25/06/1980 · NF S 61-937 — 10 items (miroir du template « portes_cf »)
  portes_cf: [
    { id: 'signaletique', label: "Signalisation 'Porte coupe-feu — ne pas obstruer' présente" },
    { id: 'cadre', label: "Encadrement / cadre en bon état (fissure, jeu régulier autour du vantail)" },
    { id: 'joints', label: "Joints intumescents périphériques en place et non endommagés" },
    { id: 'ferme_porte', label: "Ferme-porte fonctionnel — refermeture complète autonome" },
    { id: 'vitesse', label: "Fermeture complète et sans claquer" },
    { id: 'retenue', label: "Retenue magnétique fonctionnelle (asservissement SSI si présente)" },
    { id: 'serrure', label: "Serrure / verrou permet ouverture en poussée manuelle (pas de blocage)" },
    { id: 'cale', label: "Aucune cale ou objet maintenant la porte ouverte" },
    { id: 'calfeutrement', label: "Étanchéité des passages de câbles et gaines (calfeutrement conforme)" },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée (date + signataire)" },
  ],
  // Colonnes sèches — NF S 61-750 · NF S 61-759 — 10 items (miroir du template « colonnes_seches »)
  colonnes_seches: [
    { id: 'emplacement', label: "Emplacement conforme (accessible depuis la voie engins pompiers)" },
    { id: 'signaletique', label: "Signalisation 'Colonne sèche — pompiers' présente et normalisée" },
    { id: 'raccord_facade', label: "Étanchéité des raccords d'alimentation extérieure (façade)" },
    { id: 'guillemin', label: "Raccords symétriques (Guillemin DN65) sans corrosion, bouchons présents" },
    { id: 'coffret', label: "Fixation murale du coffret d'alimentation extérieure solide" },
    { id: 'prise_niveau', label: "Prise d'incendie sur chaque niveau desservi : accessibilité et signalisation" },
    { id: 'vanne_niveau', label: "Vanne de niveau opérationnelle (ouverture/fermeture aisée)" },
    { id: 'essai_pression', label: "Étanchéité générale (essai de mise en charge selon la norme en vigueur)" },
    { id: 'vidange', label: "Vidange automatique fonctionnelle après essai (anti-gel)" },
    { id: 'etiquette', label: "Étiquette de contrôle annuel apposée (date + signataire)" },
  ],
}
