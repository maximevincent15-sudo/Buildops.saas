import { supabase } from '../../shared/lib/supabase'
import { removeStoredFile } from '../../shared/lib/privateFiles'
import { uploadDossierFile } from '../../shared/lib/storage'
import { listEquipmentUnitsByIds } from '../equipment/api'
import { unitRepere } from '../equipment/identification'
import type { Site } from '../equipment/schemas'
import { normalizeIntervention } from '../planning/schemas'
import type { Intervention } from '../planning/schemas'
import { buildDossierSummaries, sortDossiers } from './summary'
import type {
  DossierDocRow, DossierInvoiceRow, DossierQuoteRow, DossierReportRow, DossierSiteRow, DossierSummary,
  DossierVisitRow, UpcomingVisitRow,
} from './summary'

/**
 * Dossier d'un chantier pour une année : les visites qui portent le N° de
 * dossier (l'année suivante, le chantier a un nouveau numéro), leurs sites,
 * et tout ce qui s'y rattache (rapports, devis, factures, photos, documents
 * ajoutés à la main).
 */

// Types de documents (migration 20261118180000 pour devis, AR, commande, facture, CGV)
export const DOSSIER_DOCUMENT_KINDS = [
  'quote', 'order_ack', 'purchase_order', 'delivery_note', 'invoice', 'terms',
  'plan', 'certificate', 'report', 'photo', 'other',
] as const
export type DossierDocumentKind = (typeof DOSSIER_DOCUMENT_KINDS)[number]

export const DOSSIER_DOCUMENT_LABELS: Record<DossierDocumentKind, string> = {
  quote: 'Devis',
  order_ack: 'AR de commande',
  purchase_order: 'Bon de commande client',
  delivery_note: 'Bon de livraison',
  invoice: 'Facture',
  terms: 'CGV',
  plan: 'Plan',
  certificate: 'PV / attestation',
  report: 'Ancien rapport',
  photo: 'Photo',
  other: 'Autre',
}

export type DossierDocument = {
  id: string
  organization_id: string
  dossier_number: string
  kind: DossierDocumentKind
  title: string
  document_date: string | null
  file_path: string
  file_url: string
  file_name: string | null
  mime_type: string | null
  size_bytes: number | null
  created_at: string
  created_by_name: string | null
}

export type { DossierSummary } from './summary'

export type DossierSite = Site & { unitCount: number }

export type DossierReport = {
  id: string
  intervention_id: string
  completed_at: string | null
  pdf_url: string | null
  is_conform: boolean | null
  anomaly_count: number | null
}

export type DossierVisit = { intervention: Intervention; report: DossierReport | null }

export type DossierQuote = {
  id: string
  reference: string
  status: string
  issue_date: string
  total_ttc: number
  pdf_url: string | null
  site_name: string | null
  dossier_number?: string | null
  /** Accusé de réception de la commande et bons de livraison (devis accepté) */
  order_ack_pdf_url?: string | null
  delivery_notes?: DossierDeliveryNote[]
}

export type DossierDeliveryNote = {
  id: string
  quote_id: string
  reference: string
  delivery_date: string
  mode: 'delivered' | 'pickup'
  pdf_url: string | null
  signed_at: string | null
}

export type DossierInvoice = DossierQuote & {
  amount_paid: number | null
  quote_id: string | null
  kind?: 'invoice' | 'credit_note' | null
  credited_ttc?: number | null
}

export type DossierPhoto = {
  url: string
  date: string | null
  label: string
  reference: string | null
}

export type DossierDetail = {
  number: string
  /** Années des visites du dossier */
  years: string[]
  /** Dossiers des autres années du même chantier (mêmes sites) */
  otherYears: Array<{ number: string; years: string[] }>
  clients: Array<{ id: string; name: string; client_number: string | null }>
  sites: DossierSite[]
  visits: DossierVisit[]
  quotes: DossierQuote[]
  invoices: DossierInvoice[]
  photos: DossierPhoto[]
  documents: DossierDocument[]
}

const CHUNK = 100

/** Requête « in » découpée en paquets (URL courte), résultats concaténés */
async function selectIn<T>(ids: string[], run: (chunk: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  const unique = Array.from(new Set(ids.filter(Boolean)))
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await run(unique.slice(i, i + CHUNK))
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
  }
  return out
}

function byId<T extends { id: string }>(lists: T[][]): T[] {
  const map = new Map<string, T>()
  for (const list of lists) for (const x of list) map.set(x.id, x)
  return Array.from(map.values())
}

const compareNumbers = (a: string, b: string) => b.localeCompare(a, 'fr', { numeric: true })

const yearOf = (v: { scheduled_date: string | null; created_at: string }) => (v.scheduled_date ?? v.created_at).slice(0, 4)
const sortedYears = (years: Iterable<string>) => Array.from(new Set(years)).sort()

const PAGE = 1000

/** Toutes les lignes d'une requête, page par page (la base en rend 1000 au plus par appel) */
async function selectAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Données d'appoint : en cas d'erreur, la liste s'affiche quand même, sans elles */
const optional = <T,>(p: Promise<T[]>): Promise<T[]> => p.catch(() => [] as T[])

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const VISIT_COLS = 'id, reference, dossier_number, client_name, site_name, site_id, scheduled_date, created_at, status, '
  + 'technician_name, co_technician_name, address, chantier_address, chantier_postal_code, chantier_city, contract_invoice_id'
const QUOTE_COLS = 'id, reference, dossier_number, client_name, intervention_id, issue_date'
const INVOICE_COLS = 'id, reference, dossier_number, client_name, intervention_id, quote_id, issue_date, status, kind, '
  + 'total_ttc, credited_ttc, amount_paid, due_date, sent_at'

/**
 * Tous les dossiers de l'entreprise (numéros portés par les visites, sites,
 * devis, factures ou documents), avec leur état : visites faites ou à
 * planifier, rapports, facture, prochaine visite. Les plus récents d'abord.
 */
export async function listDossiers(): Promise<DossierSummary[]> {
  const today = localToday()
  const [visits, sites, clients, docs, quotesByNumber, invoicesByNumber, upcoming] = await Promise.all([
    selectAll<DossierVisitRow>((a, b) => supabase.from('interventions').select(VISIT_COLS)
      .not('dossier_number', 'is', null).order('id').range(a, b)),
    selectAll<DossierSiteRow>((a, b) => supabase.from('sites').select('id, name, client_id, dossier_number, address, postal_code, city')
      .order('id').range(a, b)),
    optional(selectAll<{ id: string; name: string }>((a, b) => supabase.from('clients').select('id, name').order('id').range(a, b))),
    optional(selectAll<DossierDocRow>((a, b) => supabase.from('dossier_documents')
      .select('dossier_number, kind, title, file_path, document_date, created_at').order('id').range(a, b))),
    optional(selectAll<DossierQuoteRow>((a, b) => supabase.from('quotes').select(QUOTE_COLS)
      .not('dossier_number', 'is', null).order('id').range(a, b))),
    optional(selectAll<DossierInvoiceRow>((a, b) => supabase.from('invoices').select(INVOICE_COLS)
      .not('dossier_number', 'is', null).order('id').range(a, b))),
    // Prochaines visites des sites, même si elles portent déjà le numéro de l'année suivante
    optional(selectAll<UpcomingVisitRow>((a, b) => supabase.from('interventions').select('site_id, scheduled_date')
      .not('site_id', 'is', null).gte('scheduled_date', today).neq('status', 'terminee').order('id').range(a, b))),
  ])

  const visitIds = visits.map((v) => v.id)
  const contractInvoiceIds = visits.map((v) => v.contract_invoice_id ?? '').filter(Boolean)
  const [reports, quotesByVisit, invoicesByVisit, contractInvoices] = await Promise.all([
    optional(selectIn<DossierReportRow>(visitIds, (c) => supabase.from('reports').select('intervention_id, completed_at').in('intervention_id', c))),
    optional(selectIn<DossierQuoteRow>(visitIds, (c) => supabase.from('quotes').select(QUOTE_COLS).in('intervention_id', c))),
    optional(selectIn<DossierInvoiceRow>(visitIds, (c) => supabase.from('invoices').select(INVOICE_COLS).in('intervention_id', c))),
    optional(selectIn<{ id: string; status: string }>(contractInvoiceIds, (c) => supabase.from('invoices').select('id, status').in('id', c))),
  ])
  const quotes = byId([quotesByNumber, quotesByVisit])
  // Factures liées à un devis du dossier, sans numéro ni visite
  const invoicesByQuote = await optional(selectIn<DossierInvoiceRow>(quotes.map((q) => q.id), (c) =>
    supabase.from('invoices').select(INVOICE_COLS).in('quote_id', c)))

  return sortDossiers(buildDossierSummaries({
    visits,
    sites,
    clientNames: new Map(clients.map((c) => [c.id, c.name])),
    quotes,
    invoices: byId([invoicesByNumber, invoicesByVisit, invoicesByQuote]),
    reports,
    documents: docs,
    upcoming,
    activeContractInvoiceIds: new Set(contractInvoices.filter((f) => f.status !== 'cancelled').map((f) => f.id)),
    today,
  }))
}

/** Le dossier complet d'un N° (une année d'un chantier) */
export async function getDossier(number: string): Promise<DossierDetail> {
  // Visites qui portent le numéro, et sites dont c'est le numéro en cours
  const [visitsRes, sitesRes] = await Promise.all([
    supabase.from('interventions').select('*').eq('dossier_number', number),
    supabase.from('sites').select('*').eq('dossier_number', number),
  ])
  if (visitsRes.error) throw visitsRes.error
  if (sitesRes.error) throw sitesRes.error
  const interventions = ((visitsRes.data ?? []) as Intervention[])
    .map(normalizeIntervention)
    .sort((a, b) => (b.scheduled_date ?? b.created_at).localeCompare(a.scheduled_date ?? a.created_at))
  const interventionIds = interventions.map((i) => i.id)
  const years = sortedYears(interventions.map(yearOf))

  // Sites des visites qui ont depuis changé de numéro (année passée)
  const currentSites = (sitesRes.data ?? []) as Site[]
  const currentIds = new Set(currentSites.map((s) => s.id))
  const pastSites = await selectIn<Site>(
    interventions.map((i) => i.site_id ?? '').filter((id) => id && !currentIds.has(id)),
    (c) => supabase.from('sites').select('*').in('id', c),
  )
  const sitesRaw = [...currentSites, ...pastSites].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  const siteIds = sitesRaw.map((s) => s.id)
  const clientIds = Array.from(new Set([...sitesRaw.map((s) => s.client_id), ...interventions.map((i) => i.client_id ?? '')].filter(Boolean)))
  const siteNames = Array.from(new Set([...sitesRaw.map((s) => s.name), ...interventions.map((i) => i.site_name ?? '')].filter(Boolean)))

  type OtherVisitRow = { dossier_number: string; scheduled_date: string | null; created_at: string }
  const [clientsRaw, unitCounts, otherVisits] = await Promise.all([
    selectIn<{ id: string; name: string; client_number: string | null }>(clientIds, (c) =>
      supabase.from('clients').select('id, name, client_number').in('id', c)),
    Promise.all(sitesRaw.map((s) =>
      supabase.from('equipment_units').select('id', { count: 'exact', head: true }).eq('site_id', s.id).neq('status', 'removed')
        .then(({ count }) => count ?? 0))),
    // Les autres années du même chantier : numéros des autres visites de ses sites
    selectIn<OtherVisitRow>(siteIds, (c) => supabase.from('interventions')
      .select('dossier_number, scheduled_date, created_at').in('site_id', c).not('dossier_number', 'is', null).neq('dossier_number', number)),
  ])
  const otherMap = new Map<string, Set<string>>()
  for (const v of otherVisits) {
    const n = v.dossier_number.trim()
    if (!n) continue
    if (!otherMap.has(n)) otherMap.set(n, new Set())
    otherMap.get(n)!.add(yearOf(v))
  }
  for (const s of sitesRaw) {
    const n = s.dossier_number?.trim()
    if (n && n !== number && !otherMap.has(n)) otherMap.set(n, new Set())
  }
  const otherYears = Array.from(otherMap.entries())
    .map(([n, ys]) => ({ number: n, years: sortedYears(ys) }))
    .sort((a, b) => (b.years.at(-1) ?? '9999').localeCompare(a.years.at(-1) ?? '9999') || compareNumbers(a.number, b.number))

  type ReportRow = DossierReport & { photos: Array<{ url?: string }> | null }
  type CheckRow = { intervention_id: string; equipment_unit_id: string; photos: Array<{ url?: string }> | null; checked_at: string | null }
  type AnomalyRow = { intervention_id: string | null; title: string; photos: Array<{ url?: string }> | null; created_at: string }
  const quoteCols = 'id, reference, status, issue_date, total_ttc, pdf_url, site_name, dossier_number'
  const invoiceCols = 'id, reference, status, issue_date, total_ttc, amount_paid, pdf_url, site_name, quote_id, dossier_number, kind, credited_ttc'
  // Devis et factures saisis sans numéro ni lien, au nom exact d'un site du
  // dossier (même client), datés d'une année du dossier
  const docYears = years.length > 0 ? years : [String(new Date().getFullYear())]
  const bySiteName = (table: 'quotes' | 'invoices', cols: string) =>
    clientIds.length && siteNames.length
      ? supabase.from(table).select(cols).in('client_id', clientIds).in('site_name', siteNames).is('dossier_number', null)
          .gte('issue_date', `${docYears[0]}-01-01`).lte('issue_date', `${docYears[docYears.length - 1]}-12-31`)
          .then(({ data, error }) => { if (error) throw error; return (data ?? []) as unknown[] })
      : Promise.resolve([] as unknown[])
  // Rattachés à une visite du dossier, sauf s'ils portent un autre numéro
  const sameDossier = <T extends { dossier_number?: string | null }>(rows: T[]) =>
    rows.filter((r) => !r.dossier_number?.trim() || r.dossier_number.trim() === number)

  const [reports, quotesByNumber, quotesByVisit, quotesBySite, checks, anomalies, docsRes] = await Promise.all([
    selectIn<ReportRow>(interventionIds, (c) => supabase.from('reports')
      .select('id, intervention_id, completed_at, pdf_url, is_conform, anomaly_count, photos').in('intervention_id', c)),
    supabase.from('quotes').select(quoteCols).eq('dossier_number', number)
      .then(({ data, error }) => { if (error) throw error; return (data ?? []) as DossierQuote[] }),
    selectIn<DossierQuote>(interventionIds, (c) => supabase.from('quotes').select(quoteCols).in('intervention_id', c)).then(sameDossier),
    bySiteName('quotes', quoteCols) as Promise<DossierQuote[]>,
    selectIn<CheckRow>(interventionIds, (c) => supabase.from('equipment_checks')
      .select('intervention_id, equipment_unit_id, photos, checked_at').in('intervention_id', c)),
    selectIn<AnomalyRow>(interventionIds, (c) => supabase.from('anomalies')
      .select('intervention_id, title, photos, created_at').in('intervention_id', c)),
    supabase.from('dossier_documents').select('*').eq('dossier_number', number)
      .order('document_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }),
  ])
  const linkedQuotes = byId([quotesByNumber, quotesByVisit, quotesBySite])

  const [invoicesByNumber, invoicesByVisit, invoicesByQuote, invoicesBySite] = await Promise.all([
    supabase.from('invoices').select(invoiceCols).eq('dossier_number', number)
      .then(({ data, error }) => { if (error) throw error; return (data ?? []) as DossierInvoice[] }),
    selectIn<DossierInvoice>(interventionIds, (c) => supabase.from('invoices').select(invoiceCols).in('intervention_id', c)).then(sameDossier),
    selectIn<DossierInvoice>(linkedQuotes.map((q) => q.id), (c) => supabase.from('invoices').select(invoiceCols).in('quote_id', c)).then(sameDossier),
    bySiteName('invoices', invoiceCols) as Promise<DossierInvoice[]>,
  ])
  const invoices = byId([invoicesByNumber, invoicesByVisit, invoicesByQuote, invoicesBySite]).sort((a, b) => b.issue_date.localeCompare(a.issue_date))

  // Devis d'origine des factures du dossier
  const known = new Set(linkedQuotes.map((q) => q.id))
  const quotesOfInvoices = await selectIn<DossierQuote>(
    invoices.map((i) => i.quote_id ?? '').filter((id) => id && !known.has(id)),
    (c) => supabase.from('quotes').select(quoteCols).in('id', c),
  )
  const sortedQuotes = byId([linkedQuotes, quotesOfInvoices]).sort((a, b) => b.issue_date.localeCompare(a.issue_date))
  // Accusés de réception et bons de livraison des devis (sans effet si absents)
  const quoteIds = sortedQuotes.map((q) => q.id)
  const [acks, notes] = await Promise.all([
    selectIn<{ id: string; order_ack_pdf_url: string | null }>(quoteIds, (c) => supabase.from('quotes').select('id, order_ack_pdf_url').in('id', c)).catch(() => []),
    selectIn<DossierDeliveryNote>(quoteIds, (c) => supabase.from('delivery_notes')
      .select('id, quote_id, reference, delivery_date, mode, pdf_url, signed_at').in('quote_id', c).order('created_at', { ascending: true })).catch(() => []),
  ])
  const ackById = new Map(acks.map((a) => [a.id, a.order_ack_pdf_url]))
  const quotes = sortedQuotes.map((q) => ({
    ...q,
    order_ack_pdf_url: ackById.get(q.id) ?? null,
    delivery_notes: notes.filter((n) => n.quote_id === q.id),
  }))

  // Photos : contrôles des équipements, anomalies, photos générales des rapports
  const refById = new Map(interventions.map((i) => [i.id, i.reference]))
  const withPhotos = checks.filter((c) => (c.photos ?? []).length > 0)
  const units = await listEquipmentUnitsByIds(withPhotos.map((c) => c.equipment_unit_id)).catch(() => [])
  const unitById = new Map(units.map((u) => [u.id, u]))
  const photos: DossierPhoto[] = []
  for (const c of withPhotos) {
    const u = unitById.get(c.equipment_unit_id)
    for (const p of c.photos ?? []) if (p.url) photos.push({ url: p.url, date: c.checked_at, label: u ? `Contrôle ${unitRepere(u)}` : 'Contrôle', reference: refById.get(c.intervention_id) ?? null })
  }
  for (const a of anomalies) {
    for (const p of a.photos ?? []) if (p.url) photos.push({ url: p.url, date: a.created_at, label: `Anomalie : ${a.title}`, reference: a.intervention_id ? refById.get(a.intervention_id) ?? null : null })
  }
  for (const r of reports) {
    for (const p of r.photos ?? []) if (p.url) photos.push({ url: p.url, date: r.completed_at, label: 'Photo du rapport', reference: refById.get(r.intervention_id) ?? null })
  }
  photos.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))

  const reportByVisit = new Map(reports.map((r) => [r.intervention_id, r]))

  return {
    number,
    years,
    otherYears,
    clients: clientsRaw,
    sites: sitesRaw.map((s, i) => ({ ...s, unitCount: unitCounts[i] ?? 0 })),
    visits: interventions.map((i) => ({ intervention: i, report: reportByVisit.get(i.id) ?? null })),
    quotes,
    invoices,
    photos,
    // Table absente (migration pas encore passée) : pas de documents plutôt qu'une erreur
    documents: docsRes.error ? [] : ((docsRes.data ?? []) as DossierDocument[]),
  }
}

/** Ajoute un document au dossier (fichier puis fiche ; le fichier est retiré si la fiche échoue) */
export async function addDossierDocument(input: {
  file: File
  organizationId: string
  dossierNumber: string
  kind: DossierDocumentKind
  title: string
  documentDate: string | null
  createdByName: string | null
}): Promise<DossierDocument> {
  const stored = await uploadDossierFile(input.file, input.organizationId, input.dossierNumber)
  const { data: auth } = await supabase.auth.getUser()
  const { data, error } = await supabase
    .from('dossier_documents')
    .insert({
      organization_id: input.organizationId,
      dossier_number: input.dossierNumber,
      kind: input.kind,
      title: input.title.trim() || input.file.name,
      document_date: input.documentDate || null,
      file_path: stored.path,
      file_url: stored.url,
      file_name: input.file.name,
      mime_type: stored.contentType,
      size_bytes: input.file.size,
      created_by: auth.user?.id ?? null,
      created_by_name: input.createdByName,
    })
    .select()
    .single()
  if (error) {
    await removeStoredFile(stored.url).catch(() => {})
    throw error
  }
  return data as DossierDocument
}

/**
 * Range dans le dossier un fichier déjà enregistré (ex. rapport complet avec
 * photos). Un fichier déjà rangé au même endroit est mis à jour, sans doublon.
 */
export async function linkDossierDocument(input: {
  organizationId: string
  dossierNumber: string
  kind: DossierDocumentKind
  title: string
  filePath: string
  fileUrl: string
  fileName: string
  sizeBytes: number
  createdByName: string | null
}): Promise<void> {
  const fileUrl = input.fileUrl.split('?')[0]!
  const { data: existing } = await supabase
    .from('dossier_documents')
    .select('id')
    .eq('organization_id', input.organizationId)
    .eq('file_path', input.filePath)
    .limit(1)
  const row = {
    title: input.title,
    document_date: new Date().toISOString().slice(0, 10),
    file_url: fileUrl,
    file_name: input.fileName,
    mime_type: 'application/pdf',
    size_bytes: input.sizeBytes,
  }
  if (existing && existing.length > 0) {
    const { error } = await supabase.from('dossier_documents').update(row).eq('id', (existing[0] as { id: string }).id)
    if (error) throw error
    return
  }
  const { data: auth } = await supabase.auth.getUser()
  const { error } = await supabase.from('dossier_documents').insert({
    ...row,
    organization_id: input.organizationId,
    dossier_number: input.dossierNumber,
    kind: input.kind,
    file_path: input.filePath,
    created_by: auth.user?.id ?? null,
    created_by_name: input.createdByName,
  })
  if (error) throw error
}

/** Retire un document du dossier (fiche, puis fichier) */
export async function deleteDossierDocument(doc: Pick<DossierDocument, 'id' | 'file_path' | 'file_url'>): Promise<void> {
  const { error } = await supabase.from('dossier_documents').delete().eq('id', doc.id)
  if (error) throw error
  await removeStoredFile(doc.file_url, doc.file_path).catch(() => {})
}
