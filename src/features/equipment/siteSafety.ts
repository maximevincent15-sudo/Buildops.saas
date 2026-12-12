/**
 * Moyens de secours d'un site : pour chaque famille, qui l'entretient.
 * Relevé une fois par le technicien (puis corrigé si besoin), il sert à
 * trois choses : le client voit dans le rapport ce qui est couvert et ce qui
 * ne l'est pas, et le bureau retrouve ses « pistes de devis » (les familles
 * présentes sur un site sans entretien connu ou suivies par une autre
 * entreprise).
 */

/** Familles relevées, dans l'ordre d'affichage (mêmes clés que les types d'intervention) */
export const SAFETY_SYSTEM_KEYS = [
  'extincteurs',
  'ria',
  'baes',
  'desenfumage',
  'portes_cf',
  'colonnes_seches',
  'ssi',
  'extinction_auto',
] as const
export type SafetySystemKey = (typeof SAFETY_SYSTEM_KEYS)[number]

export const SAFETY_SYSTEM_LABELS: Record<SafetySystemKey, string> = {
  extincteurs: 'Extincteurs',
  ria: 'RIA',
  baes: 'Éclairage de sécurité (BAES)',
  desenfumage: 'Désenfumage',
  portes_cf: 'Portes coupe-feu',
  colonnes_seches: 'Colonnes sèches',
  ssi: 'SSI / alarme incendie',
  extinction_auto: 'Sprinkler / extinction automatique',
}

/**
 * nous : entretenu par l'entreprise qui utilise Firovia ;
 * autre : par une autre entreprise ; aucun : présent, sans entretien connu ;
 * absent : pas sur ce site.
 */
export const SAFETY_STATUSES = ['nous', 'autre', 'aucun', 'absent'] as const
export type SafetyStatus = (typeof SAFETY_STATUSES)[number]

/** Libellés courts des boutons (écran du technicien, fiche du site) */
export const SAFETY_STATUS_LABELS: Record<SafetyStatus, string> = {
  nous: 'Par nous',
  autre: 'Autre entreprise',
  aucun: "Pas d'entretien connu",
  absent: 'Absent du site',
}

/** Textes du rapport, lus par le client */
const SAFETY_STATUS_PDF: Record<Exclude<SafetyStatus, 'absent'>, string> = {
  nous: 'Entretenu par nos soins',
  autre: 'Entretenu par une autre entreprise',
  aucun: 'Aucun entretien connu',
}

export type SiteSafetySystems = Partial<Record<SafetySystemKey, SafetyStatus>>

/** Lit la colonne sites.safety_systems en ignorant toute valeur inconnue */
export function parseSafetySystems(raw: unknown): SiteSafetySystems {
  const out: SiteSafetySystems = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const obj = raw as Record<string, unknown>
  for (const key of SAFETY_SYSTEM_KEYS) {
    const v = obj[key]
    if (typeof v === 'string' && (SAFETY_STATUSES as readonly string[]).includes(v)) out[key] = v as SafetyStatus
  }
  return out
}

/** Nombre de familles renseignées (« 5/8 renseignés ») */
export function countFilledSafety(systems: SiteSafetySystems): number {
  return SAFETY_SYSTEM_KEYS.filter((k) => systems[k]).length
}

export type SiteSafetyPdfRow = { label: string; text: string; status: Exclude<SafetyStatus, 'absent'> }

/** Lignes du rapport : familles présentes et renseignées (les absentes ne sont pas citées) */
export function siteSafetyPdfRows(raw: unknown): SiteSafetyPdfRow[] {
  const systems = parseSafetySystems(raw)
  const rows: SiteSafetyPdfRow[] = []
  for (const key of SAFETY_SYSTEM_KEYS) {
    const status = systems[key]
    if (!status || status === 'absent') continue
    rows.push({ label: SAFETY_SYSTEM_LABELS[key], text: SAFETY_STATUS_PDF[status], status })
  }
  return rows
}

/** Phrase sous le tableau du rapport quand une famille n'a pas d'entretien connu */
export const SITE_SAFETY_PDF_NOTE =
  "Pour les moyens de secours sans entretien connu, nous pouvons vous proposer un devis. Si une entreprise s'en occupe déjà, merci de nous l'indiquer."

export const SITE_SAFETY_PDF_TITLE = 'Moyens de secours du site'
export const SITE_SAFETY_PDF_INTRO = 'Relevé par le technicien lors de la visite.'
