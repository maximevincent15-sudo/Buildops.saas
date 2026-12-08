import { docEffectiveStatus, docStatusLabel, hasFinalNumber, isCreditNote } from '../factures/constants'
import type { InvoiceKind, InvoiceStatus } from '../factures/constants'
import { matchesSearch } from '../../shared/lib/search'

/**
 * Liste des dossiers : ce que montre chaque ligne (état des visites, rapports,
 * facture, prochaine visite), les filtres rapides, le tri et la recherche.
 * Fonctions pures, sans accès à la base : listDossiers() leur passe les lignes.
 */

export type DossierVisitRow = {
  id: string
  reference: string
  dossier_number: string | null
  client_name: string
  site_name: string | null
  site_id: string | null
  scheduled_date: string | null
  created_at: string
  status: string
  technician_name: string | null
  co_technician_name: string | null
  address: string | null
  chantier_address: string | null
  chantier_postal_code: string | null
  chantier_city: string | null
  contract_invoice_id: string | null
}

export type DossierSiteRow = {
  id: string
  name: string
  client_id: string
  dossier_number: string | null
  address: string | null
  postal_code: string | null
  city: string | null
}

export type DossierQuoteRow = {
  id: string
  reference: string
  dossier_number: string | null
  client_name: string | null
  intervention_id: string | null
  issue_date: string | null
}

export type DossierInvoiceRow = {
  id: string
  reference: string
  dossier_number: string | null
  client_name: string | null
  intervention_id: string | null
  quote_id: string | null
  issue_date: string | null
  status: InvoiceStatus
  kind: InvoiceKind | null
  total_ttc: number | string
  credited_ttc: number | string | null
  amount_paid: number | string | null
  due_date: string | null
  sent_at: string | null
}

export type DossierReportRow = { intervention_id: string; completed_at: string | null }

export type DossierDocRow = {
  dossier_number: string
  kind: string
  title: string | null
  file_path: string | null
  document_date: string | null
  created_at: string
}

/** Visite à venir d'un site (tous dossiers confondus) */
export type UpcomingVisitRow = { site_id: string | null; scheduled_date: string | null }

export type DossierInvoiceState = { label: string; tone: 'grn' | 'org' | 'red' | 'gry' }

export type DossierSummary = {
  number: string
  clientNames: string[]
  siteNames: string[]
  /** Années des visites du dossier */
  years: string[]
  /** Adresses et villes des sites et des chantiers */
  places: string[]
  visitRefs: string[]
  technicians: string[]
  quoteRefs: string[]
  invoiceRefs: string[]
  documentTitles: string[]
  visits: { done: number; planned: number; toPlan: number }
  /** Rapports Firovia finalisés + anciens rapports joints */
  reportCount: number
  invoice: DossierInvoiceState | null
  /** Visites faites et aucune facture (Firovia, jointe ou contrat) */
  toInvoice: boolean
  /** Prochaine visite prévue d'un site du dossier (AAAA-MM-JJ) */
  nextVisit: string | null
  /** Visite planifiée du dossier dont la date est passée sans qu'elle soit terminée */
  lateVisit: string | null
  /** Date la plus récente du dossier, pour le tri */
  lastActivity: string
}

export type DossierFilter = 'all' | 'a_planifier' | 'faits' | 'a_facturer'

export const DOSSIER_FILTER_LABELS: Record<DossierFilter, string> = {
  all: 'Tous',
  a_planifier: 'À planifier',
  faits: 'Faits',
  a_facturer: 'À facturer',
}

const DONE = new Set(['terminee'])
const PLANNED = new Set(['planifiee', 'en_cours'])

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '')
const yearOf = (v: { scheduled_date: string | null; created_at: string }) => (v.scheduled_date ?? v.created_at).slice(0, 4)
const sortFr = (values: Iterable<string>) => Array.from(new Set(Array.from(values).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'))
const joinPlace = (...parts: Array<string | null | undefined>) => parts.map((p) => p?.trim()).filter(Boolean).join(' ')

/** Le dossier d'une facture ou d'un devis : son numéro, sinon celui de sa visite ou de son devis */
function ownerNumber(
  row: { dossier_number: string | null; intervention_id: string | null; quote_id?: string | null },
  visitNumber: Map<string, string>,
  quoteNumber: Map<string, string>,
): string | null {
  const own = row.dossier_number?.trim()
  if (own) return own
  if (row.intervention_id && visitNumber.has(row.intervention_id)) return visitNumber.get(row.intervention_id)!
  if (row.quote_id && quoteNumber.has(row.quote_id)) return quoteNumber.get(row.quote_id)!
  return null
}

/** État de facturation affiché : la situation la moins avancée l'emporte (retard, puis envoyée, puis payée) */
function invoiceState(invoices: DossierInvoiceRow[], hasInvoiceDoc: boolean, contractBilled: boolean): DossierInvoiceState | null {
  const real = invoices.filter((f) => !isCreditNote(f) && f.status !== 'cancelled')
  const issued = real.filter((f) => docEffectiveStatus(f) !== 'draft')
  if (issued.length > 0) {
    const plural = issued.length > 1
    const late = issued.find((f) => docEffectiveStatus(f) === 'overdue')
    if (late) return { label: 'Facture en retard', tone: 'red' }
    const open = issued.find((f) => docEffectiveStatus(f) !== 'paid')
    if (open) return { label: `Facture ${docStatusLabel(open).toLowerCase()}`, tone: 'org' }
    return { label: plural ? 'Factures payées' : 'Facture payée', tone: 'grn' }
  }
  if (hasInvoiceDoc) return { label: 'Facture jointe', tone: 'gry' }
  if (contractBilled) return { label: 'Facturé au contrat', tone: 'gry' }
  if (real.length > 0) return { label: 'Facture en brouillon', tone: 'gry' }
  return null
}

export function buildDossierSummaries(input: {
  visits: DossierVisitRow[]
  sites: DossierSiteRow[]
  clientNames: Map<string, string>
  quotes: DossierQuoteRow[]
  invoices: DossierInvoiceRow[]
  reports: DossierReportRow[]
  documents: DossierDocRow[]
  upcoming: UpcomingVisitRow[]
  /** Factures de contrat non annulées (une visite n'est facturée au contrat que si sa facture tient) */
  activeContractInvoiceIds: Set<string>
  today: string
}): DossierSummary[] {
  const { today } = input
  type Acc = {
    clients: Set<string>; sites: Set<string>; years: Set<string>; places: Set<string>
    siteIds: Set<string>; visits: DossierVisitRow[]; quotes: DossierQuoteRow[]; invoices: DossierInvoiceRow[]
    docs: DossierDocRow[]; dates: string[]
  }
  const map = new Map<string, Acc>()
  const entry = (n: string | null | undefined) => {
    const k = n?.trim()
    if (!k) return null
    if (!map.has(k)) {
      map.set(k, {
        clients: new Set(), sites: new Set(), years: new Set(), places: new Set(),
        siteIds: new Set(), visits: [], quotes: [], invoices: [], docs: [], dates: [],
      })
    }
    return map.get(k)!
  }
  const siteById = new Map(input.sites.map((s) => [s.id, s]))
  const addSite = (e: Acc, s: DossierSiteRow) => {
    e.sites.add(s.name)
    e.siteIds.add(s.id)
    const place = joinPlace(s.address, s.postal_code, s.city)
    if (place) e.places.add(place)
    const c = input.clientNames.get(s.client_id)
    if (c) e.clients.add(c)
  }

  const visitNumber = new Map<string, string>()
  for (const v of input.visits) {
    const e = entry(v.dossier_number)
    if (!e) continue
    visitNumber.set(v.id, v.dossier_number!.trim())
    e.visits.push(v)
    e.years.add(yearOf(v))
    e.dates.push(day(v.scheduled_date ?? v.created_at))
    if (v.site_name) e.sites.add(v.site_name)
    if (v.client_name) e.clients.add(v.client_name)
    const site = v.site_id ? siteById.get(v.site_id) : undefined
    if (site) addSite(e, site)
    for (const p of [v.address, joinPlace(v.chantier_address, v.chantier_postal_code, v.chantier_city)]) if (p?.trim()) e.places.add(p.trim())
  }
  for (const s of input.sites) {
    const e = entry(s.dossier_number)
    if (e) addSite(e, s)
  }

  const quoteNumber = new Map<string, string>()
  for (const q of input.quotes) {
    const n = ownerNumber(q, visitNumber, quoteNumber)
    const e = entry(n)
    if (!e) continue
    quoteNumber.set(q.id, n!)
    e.quotes.push(q)
    if (q.issue_date) e.dates.push(day(q.issue_date))
    if (e.clients.size === 0 && q.client_name) e.clients.add(q.client_name)
  }
  for (const f of input.invoices) {
    const e = entry(ownerNumber(f, visitNumber, quoteNumber))
    if (!e) continue
    e.invoices.push(f)
    if (f.issue_date) e.dates.push(day(f.issue_date))
    if (e.clients.size === 0 && f.client_name) e.clients.add(f.client_name)
  }
  for (const d of input.documents) {
    const e = entry(d.dossier_number)
    if (!e) continue
    e.docs.push(d)
    e.dates.push(day(d.document_date ?? d.created_at))
  }

  const reportDone = new Set(input.reports.filter((r) => r.completed_at).map((r) => r.intervention_id))
  const upcomingBySite = new Map<string, string>()
  for (const u of input.upcoming) {
    if (!u.site_id || !u.scheduled_date || u.scheduled_date < today) continue
    const prev = upcomingBySite.get(u.site_id)
    if (!prev || u.scheduled_date < prev) upcomingBySite.set(u.site_id, u.scheduled_date)
  }

  return Array.from(map.entries()).map(([number, e]) => {
    const done = e.visits.filter((v) => DONE.has(v.status))
    const planned = e.visits.filter((v) => PLANNED.has(v.status)).length
    const toPlan = e.visits.length - done.length - planned
    // Les copies du rapport complet (dossier « interventions ») doublonnent le rapport Firovia
    const importedReports = e.docs.filter((d) => d.kind === 'report' && !(d.file_path ?? '').includes('/interventions/')).length
    const reportCount = e.visits.filter((v) => reportDone.has(v.id)).length + importedReports
    const hasInvoiceDoc = e.docs.some((d) => d.kind === 'invoice')
    const contractBilled = done.length > 0
      && done.every((v) => !!v.contract_invoice_id && input.activeContractInvoiceIds.has(v.contract_invoice_id))
    const invoice = invoiceState(e.invoices, hasInvoiceDoc, contractBilled)
    const billed = !!invoice && invoice.label !== 'Facture en brouillon'

    const nextDates = [
      ...e.visits.filter((v) => !DONE.has(v.status) && v.scheduled_date && v.scheduled_date >= today).map((v) => v.scheduled_date!),
      ...Array.from(e.siteIds).map((id) => upcomingBySite.get(id)).filter((d): d is string => !!d),
    ].sort()

    const lateVisit = e.visits
      .filter((v) => PLANNED.has(v.status) && v.scheduled_date && v.scheduled_date < today)
      .map((v) => v.scheduled_date!).sort()[0] ?? null

    const technicians = new Set<string>()
    for (const v of e.visits) for (const t of [v.technician_name, v.co_technician_name]) if (t?.trim()) technicians.add(t.trim())

    return {
      number,
      clientNames: sortFr(e.clients),
      siteNames: sortFr(e.sites),
      years: Array.from(e.years).sort(),
      places: sortFr(e.places),
      visitRefs: e.visits.map((v) => v.reference).sort(),
      technicians: sortFr(technicians),
      quoteRefs: sortFr(e.quotes.map((q) => q.reference)),
      invoiceRefs: sortFr(e.invoices.filter((f) => hasFinalNumber(f.reference)).map((f) => f.reference)),
      documentTitles: sortFr(e.docs.map((d) => d.title ?? '')),
      visits: { done: done.length, planned, toPlan },
      reportCount,
      invoice,
      toInvoice: done.length > 0 && !billed,
      nextVisit: nextDates[0] ?? null,
      lateVisit,
      lastActivity: e.dates.filter(Boolean).sort().at(-1) ?? '',
    }
  })
}

/** Les plus récents d'abord ; à date égale, le plus grand numéro d'abord */
export function sortDossiers(list: DossierSummary[]): DossierSummary[] {
  return [...list].sort((a, b) =>
    b.lastActivity.localeCompare(a.lastActivity) || b.number.localeCompare(a.number, 'fr', { numeric: true }))
}

export function matchesDossierFilter(d: DossierSummary, filter: DossierFilter): boolean {
  switch (filter) {
    case 'a_planifier': return d.visits.toPlan > 0
    case 'faits': return d.visits.done > 0 && d.visits.toPlan === 0 && d.visits.planned === 0
    case 'a_facturer': return d.toInvoice
    default: return true
  }
}

const primaryFields = (d: DossierSummary) => [d.number, ...d.years, ...d.clientNames, ...d.siteNames]

/** Tout ce que la barre de recherche sait trouver dans un dossier */
export function dossierSearchFields(d: DossierSummary): string[] {
  return [
    ...primaryFields(d), ...d.places, ...d.visitRefs, ...d.technicians,
    ...d.quoteRefs, ...d.invoiceRefs, ...d.documentTitles,
  ]
}

export function matchesDossierSearch(query: string, d: DossierSummary): boolean {
  return matchesSearch(query, dossierSearchFields(d))
}

/**
 * Pourquoi le dossier sort dans la recherche, quand ce n'est ni par son numéro,
 * son client ou son site : « Visite INT-0033 », « Devis DE261034 »…
 */
export function dossierMatchReason(query: string, d: DossierSummary): string | null {
  if (!query.trim() || matchesSearch(query, primaryFields(d))) return null
  const groups: Array<[string, string[]]> = [
    ['Adresse', d.places],
    ['Visite', d.visitRefs],
    ['Technicien', d.technicians],
    ['Devis', d.quoteRefs],
    ['Facture', d.invoiceRefs],
    ['Document', d.documentTitles],
  ]
  for (const [label, values] of groups) {
    const hit = values.find((v) => matchesSearch(query, [v]))
    if (hit) return `${label} : ${hit}`
  }
  return null
}
