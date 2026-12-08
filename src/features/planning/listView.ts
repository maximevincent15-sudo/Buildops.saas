import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { normalizeSearch } from '../../shared/lib/search'
import type { EquipmentType } from '../../shared/constants/interventions'
import { INSPECTION_FREQUENCIES_DAYS } from '../alertes/frequencies'
import { technicianLabel } from './schemas'
import type { Intervention } from './schemas'

/**
 * Classement de la liste des interventions du planning : onglets, recherche,
 * technicien, tri par date avec un intertitre par mois.
 *
 * « À faire » ne garde que le travail du moment, dans l'ordre où on le traite
 * (comme les logiciels d'intervention du marché) : d'abord les visites en
 * retard, puis celles à planifier, puis les prochaines, de la plus proche à la
 * plus lointaine. Les visites prévues au-delà de l'horizon (les visites
 * annuelles de l'an prochain, par exemple) vont dans « Plus tard ».
 */

export type ListTab = 'todo' | 'late' | 'unscheduled' | 'week' | 'later' | 'done' | 'all'

export const LIST_TABS: Array<{ key: ListTab; label: string }> = [
  { key: 'todo', label: 'À faire' },
  { key: 'late', label: 'En retard' },
  { key: 'unscheduled', label: 'À planifier' },
  { key: 'week', label: 'Cette semaine' },
  { key: 'later', label: 'Plus tard' },
  { key: 'done', label: 'Terminées' },
  { key: 'all', label: 'Toutes' },
]

/** Au-delà de cet horizon (2 mois), une visite prévue sort des tâches du moment : onglet « Plus tard » */
export const PLANNING_HORIZON_DAYS = 60

const OPEN_STATUSES = new Set(['a_planifier', 'planifiee', 'en_cours', 'brouillon'])

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Dernier jour de l'horizon (AAAA-MM-JJ) */
export function horizonDay(today: string, days = PLANNING_HORIZON_DAYS): string {
  const d = new Date(`${today}T12:00:00`)
  d.setDate(d.getDate() + days)
  return isoDay(d)
}

const dayOf = (i: Intervention) => i.scheduled_date?.slice(0, 10) ?? null

/** Prévue (ou commencée) à une date passée, et pas terminée */
export function isLate(i: Intervention, today: string): boolean {
  const day = dayOf(i)
  return (i.status === 'planifiee' || i.status === 'en_cours') && !!day && day < today
}

/** Jours écoulés depuis la date prévue d'une visite en retard (0 si elle ne l'est pas) */
export function daysLate(i: Intervention, today: string): number {
  if (!isLate(i, today)) return 0
  const day = dayOf(i)!
  return Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86_400_000)
}

/** Encore à mettre au planning : statut « à planifier » ou pas de date */
export function isUnscheduled(i: Intervention): boolean {
  return OPEN_STATUSES.has(i.status) && (i.status === 'a_planifier' || !dayOf(i))
}

/** Demande une action (compteur du menu) : en retard ou à planifier */
export function needsAction(i: Intervention, today: string): boolean {
  return isLate(i, today) || isUnscheduled(i)
}

/** Lundi et dimanche de la semaine en cours (AAAA-MM-JJ) */
export function currentWeek(today = new Date()): { start: string; end: string } {
  const start = new Date(today)
  start.setDate(today.getDate() - ((today.getDay() + 6) % 7))
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return { start: isoDay(start), end: isoDay(end) }
}

/**
 * Échéance d'une visite : sa date prévue, sinon la dernière visite terminée du
 * même site (types en commun) plus la fréquence de contrôle la plus courte.
 */
export function estimatedDue(i: Intervention, all: Intervention[]): string | null {
  if (i.scheduled_date) return i.scheduled_date.slice(0, 10)
  if (!i.site_id) return null
  const types = new Set(i.equipment_types)
  const last = all
    .filter((v) => v.id !== i.id && v.status === 'terminee' && v.site_id === i.site_id && !!v.scheduled_date
      && (types.size === 0 || v.equipment_types.some((t) => types.has(t))))
    .map((v) => v.scheduled_date!.slice(0, 10))
    .sort()
    .at(-1)
  if (!last) return null
  const days = Math.min(...(i.equipment_types.length > 0 ? i.equipment_types : ['extincteurs'])
    .map((t) => INSPECTION_FREQUENCIES_DAYS[t as EquipmentType] ?? 365))
  const due = new Date(`${last}T12:00:00`)
  due.setDate(due.getDate() + days)
  return isoDay(due)
}

export function matchesTab(i: Intervention, tab: ListTab, today: string, week: { start: string; end: string }): boolean {
  const day = dayOf(i)
  const open = OPEN_STATUSES.has(i.status)
  switch (tab) {
    case 'todo': return open && (isUnscheduled(i) || day! <= horizonDay(today))
    case 'late': return isLate(i, today)
    case 'unscheduled': return isUnscheduled(i)
    case 'week': return !!day && day >= week.start && day <= week.end
    case 'later': return open && !isUnscheduled(i) && day! > horizonDay(today)
    case 'done': return i.status === 'terminee'
    case 'all': return true
  }
}

export function matchesQuery(i: Intervention, q: string): boolean {
  if (!q) return true
  return normalizeSearch([
    i.reference, i.client_name, i.site_name ?? '', i.dossier_number ?? '', technicianLabel(i) ?? '',
    i.chantier_city ?? '', i.address ?? '', i.chantier_address ?? '',
  ].join(' ')).includes(q)
}

export type ListGroup = { key: string; label: string; items: Intervention[] }

/**
 * Tri et regroupement. « À faire » : en retard d'abord (le plus ancien en
 * tête), puis sans date (échéance la plus proche en tête), puis un groupe par
 * mois, du plus proche au plus lointain. Les autres onglets : sans date puis
 * par mois ; « Terminées » et « Toutes » avec les dates les plus récentes en haut.
 */
export function groupForList(list: Intervention[], dueById: Map<string, string | null>, tab: ListTab, today: string): ListGroup[] {
  const recentFirst = tab === 'done' || tab === 'all'
  const late = tab === 'todo'
    ? list.filter((i) => isLate(i, today)).sort((a, b) => `${a.scheduled_date}${a.start_time ?? ''}`.localeCompare(`${b.scheduled_date}${b.start_time ?? ''}`))
    : []
  const lateIds = new Set(late.map((i) => i.id))
  const rest = list.filter((i) => !lateIds.has(i.id))
  const undated = rest
    .filter((i) => !i.scheduled_date)
    .sort((a, b) => {
      const da = dueById.get(a.id) ?? null
      const db = dueById.get(b.id) ?? null
      if (da && db && da !== db) return da < db ? -1 : 1
      if (!!da !== !!db) return da ? -1 : 1
      return a.created_at < b.created_at ? -1 : 1
    })
  const dated = rest
    .filter((i) => !!i.scheduled_date)
    .sort((a, b) => {
      const ka = `${a.scheduled_date}${a.start_time ?? ''}`
      const kb = `${b.scheduled_date}${b.start_time ?? ''}`
      return recentFirst ? kb.localeCompare(ka) : ka.localeCompare(kb)
    })
  const groups: ListGroup[] = []
  if (late.length > 0) groups.push({ key: 'late', label: 'En retard', items: late })
  if (undated.length > 0) groups.push({ key: 'undated', label: 'À planifier (sans date)', items: undated })
  for (const i of dated) {
    const month = i.scheduled_date!.slice(0, 7)
    let g = groups.find((x) => x.key === month)
    if (!g) {
      const label = format(new Date(`${month}-01T12:00:00`), 'MMMM yyyy', { locale: fr })
      groups.push(g = { key: month, label: label.charAt(0).toUpperCase() + label.slice(1), items: [] })
    }
    g.items.push(i)
  }
  return groups
}
