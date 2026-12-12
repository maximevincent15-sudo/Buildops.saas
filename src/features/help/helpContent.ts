// Questions fréquentes de la bulle d'aide (en bas à droite de l'app).
// Chaque réponse ne cite que des boutons et écrans qui existent dans l'app.
// adminOnly : écrans réservés aux administrateurs (AdminGate).

export type HelpItem = {
  id: string
  question: string
  answer: string
  // Mots supplémentaires pour la recherche (synonymes)
  keywords?: string
  link?: { to: string; label: string }
  adminOnly?: boolean
}

export const HELP_ITEMS: HelpItem[] = [
  {
    id: 'planifier',
    question: 'Comment planifier une visite ?',
    answer:
      "Dans Planning, cliquez sur « + Nouvelle intervention », puis choisissez le client, le site, la date et le technicien. Le technicien la retrouve dans son planning, sur son téléphone.",
    keywords: 'intervention rendez-vous date agenda programmer',
    link: { to: '/planning', label: 'Ouvrir le planning' },
  },
  {
    id: 'rapport',
    question: 'Comment remplir un rapport sur le terrain ?',
    answer:
      "Ouvrez la visite depuis votre planning, puis contrôlez les équipements un par un : constat, photos, action à prévoir. Faites signer le client sur l'écran, puis appuyez sur « Finaliser + générer PDF ».",
    keywords: 'rapport contrôle vérification signature pdf téléphone technicien',
    link: { to: '/rapports', label: 'Voir les rapports' },
  },
  {
    id: 'hors-ligne',
    question: 'Et sans réseau (sous-sol, chaufferie) ?',
    answer:
      "Le matin, avec du réseau, appuyez sur « Préparer ma journée » sur le tableau de bord. Vous pouvez ensuite faire vos contrôles, vos photos et vos rapports sans connexion : tout part dès que le réseau revient.",
    keywords: 'hors ligne offline connexion internet réseau 4g',
    link: { to: '/dashboard', label: 'Aller au tableau de bord' },
  },
  {
    id: 'envoi',
    question: 'Comment envoyer le rapport au client ?',
    answer:
      "Une fois le rapport finalisé, cliquez sur « Envoyer au client » en bas du rapport : le PDF part par mail à l'adresse du client.",
    keywords: 'mail email envoyer pdf client',
  },
  {
    id: 'import',
    question: 'Comment importer mes clients et mes équipements ?',
    answer:
      "Dans Fiches clients puis dans Équipements, cliquez sur « Importer ». Partez du modèle Excel ou de votre propre fichier : l'outil vous guide colonne par colonne. La mise en route à distance est comprise : je peux faire l'import avec vous.",
    keywords: 'excel csv import fichier reprise données sites parc',
    link: { to: '/clients', label: 'Ouvrir les fiches clients' },
    adminOnly: true,
  },
  {
    id: 'technicien',
    question: 'Comment ajouter un technicien ?',
    answer:
      "Dans Techniciens, cliquez sur « Nouveau technicien ». Ouvrez ensuite sa fiche et invitez-le : il reçoit un lien pour créer son compte et voit « Ma journée » sur son téléphone.",
    keywords: 'technicien compte accès inviter équipe utilisateur',
    link: { to: '/techniciens', label: 'Ouvrir les techniciens' },
    adminOnly: true,
  },
  {
    id: 'qr',
    question: 'Comment fonctionnent les étiquettes QR ?',
    answer:
      "Dans Équipements, « Étiquettes QR » imprime des planches autocollantes A4 à votre nom. Sur place, le technicien scanne l'étiquette pour ouvrir la fiche de l'appareil. Les étiquettes déjà posées (QR ou code-barres) peuvent aussi être associées.",
    keywords: 'qr code étiquette scanner code-barres autocollant',
    link: { to: '/equipements', label: 'Ouvrir les équipements' },
    adminOnly: true,
  },
  {
    id: 'modele',
    question: 'Comment adapter le rapport PDF à mon entreprise ?',
    answer:
      "Dans Paramètres : « Modèle du rapport PDF » pour choisir la mise en page, « Modifier les checklists » pour vos points de contrôle, et votre logo pour l'en-tête.",
    keywords: 'logo modèle mise en page checklist points de contrôle personnaliser compte rendu',
    link: { to: '/parametres', label: 'Ouvrir les paramètres' },
    adminOnly: true,
  },
  {
    id: 'devis',
    question: 'Comment faire un devis ou une facture ?',
    answer:
      "Dans Devis, cliquez sur « Nouveau devis ». Après une visite, le bouton « Facturer la visite » en bas du rapport prépare la facture.",
    keywords: 'devis facture facturation prix',
    link: { to: '/devis', label: 'Ouvrir les devis' },
    adminOnly: true,
  },
  {
    id: 'pistes',
    question: "À quoi servent les « Pistes de devis » ?",
    answer:
      "Dans chaque rapport, la carte « Moyens de secours du site » indique qui entretient chaque famille (extincteurs, désenfumage, SSI…). Les familles sans entretien connu apparaissent dans Devis, rubrique « Pistes de devis », avec un bouton pour préparer le devis.",
    keywords: 'pistes devis moyens de secours vente opportunité',
    link: { to: '/devis', label: 'Voir les pistes' },
    adminOnly: true,
  },
  {
    id: 'retard',
    question: 'Que faire d’une visite en retard ?',
    answer:
      "Dans Planning, les visites dont l'échéance est dépassée proposent « Replanifier » : Firovia vous suggère des jours selon la charge du technicien.",
    keywords: 'retard échéance dépassée replanifier reporter',
    link: { to: '/planning', label: 'Ouvrir le planning' },
    adminOnly: true,
  },
  {
    id: 'formule',
    question: 'Combien coûte Firovia ?',
    answer:
      "Essentiel : 49 € HT par technicien et par mois (minimum 2 techniciens), 2 comptes bureau inclus. Pro : 69 € HT par technicien et par mois (minimum 3), 5 comptes bureau inclus. À partir du 11e technicien : 39 € et 59 €. Sans engagement en mensuel.",
    keywords: 'prix tarif abonnement formule essentiel pro paiement',
    link: { to: '/abonnement', label: 'Voir mon abonnement' },
    adminOnly: true,
  },
  {
    id: 'export',
    question: 'Comment récupérer toutes mes données ?',
    answer:
      "Dans Paramètres, « Exporter toutes mes données » télécharge un classeur Excel (clients, sites, équipements, rapports, devis, factures…) et tous vos PDF dans un seul fichier ZIP.",
    keywords: 'export sauvegarde données zip excel rgpd',
    link: { to: '/parametres', label: 'Ouvrir les paramètres' },
    adminOnly: true,
  },
]

export const HELP_CONTACT_EMAIL = 'contact@firovia.fr'
export const HELP_BOOKING_URL = 'https://cal.com/firovia'

// Recherche sans accents ni majuscules
export function normalizeHelp(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function searchHelp(items: HelpItem[], query: string): HelpItem[] {
  const words = normalizeHelp(query).split(/\s+/).filter((w) => w.length > 1)
  if (words.length === 0) return items
  return items.filter((it) => {
    const hay = normalizeHelp(`${it.question} ${it.answer} ${it.keywords ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}
