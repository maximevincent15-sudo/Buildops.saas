import { supabase } from '../../shared/lib/supabase'
import type { Report, UpsertReportInput } from './schemas'

export async function getReportByIntervention(interventionId: string): Promise<Report | null> {
  const { data, error } = await supabase
    .from('reports')
    .select('*')
    .eq('intervention_id', interventionId)
    .maybeSingle()
  if (error) throw error
  return data as Report | null
}

async function insertReport(
  interventionId: string,
  organizationId: string,
  input: UpsertReportInput,
  completedAt: string | null,
): Promise<Report> {
  const { data, error } = await supabase
    .from('reports')
    .insert({
      intervention_id: interventionId,
      organization_id: organizationId,
      equipment_type: input.equipment_type ?? null,
      checklist: input.checklist,
      observations: input.observations || null,
      nonconformities: input.nonconformities?.trim() || null,
      conclusion: input.conclusion?.trim() || null,
      signed_by_name: input.signed_by_name || null,
      signature_data_url: input.signature_data_url ?? null,
      signature_status: input.signature_status ?? 'pending',
      signature_note: input.signature_note || null,
      photos: input.photos ?? [],
      completed_at: completedAt,
    })
    .select()
    .single()
  if (error) throw error
  return data as Report
}

async function updateExistingReport(
  reportId: string,
  input: UpsertReportInput,
  completedAt: string | null | undefined,
): Promise<Report> {
  const payload: Record<string, unknown> = {
    checklist: input.checklist,
    equipment_type: input.equipment_type ?? null,
    observations: input.observations || null,
    signed_by_name: input.signed_by_name || null,
    signature_data_url: input.signature_data_url ?? null,
    photos: input.photos ?? [],
    updated_at: new Date().toISOString(),
  }
  if (input.signature_status !== undefined) {
    payload.signature_status = input.signature_status
  }
  if (input.signature_note !== undefined) {
    payload.signature_note = input.signature_note || null
  }
  if (input.nonconformities !== undefined) payload.nonconformities = input.nonconformities.trim() || null
  if (input.conclusion !== undefined) payload.conclusion = input.conclusion.trim() || null
  if (completedAt !== undefined) {
    payload.completed_at = completedAt
  }
  const { data, error } = await supabase
    .from('reports')
    .update(payload)
    .eq('id', reportId)
    .select()
    .single()
  if (error) throw error
  return data as Report
}

export async function saveDraftReport(
  interventionId: string,
  organizationId: string,
  input: UpsertReportInput,
): Promise<Report> {
  const existing = await getReportByIntervention(interventionId)
  if (existing) return updateExistingReport(existing.id, input, undefined)
  return insertReport(interventionId, organizationId, input, null)
}

export async function finalizeReport(
  interventionId: string,
  organizationId: string,
  input: UpsertReportInput,
  /** Heure de clôture sur place quand le rapport a été clôturé sans réseau */
  closedAt?: string,
): Promise<Report> {
  const completedAt = closedAt ?? new Date().toISOString()
  const existing = await getReportByIntervention(interventionId)
  const report = existing
    ? await updateExistingReport(existing.id, input, completedAt)
    : await insertReport(interventionId, organizationId, input, completedAt)

  // Maintenance préventive automatique : tente de créer la prochaine visite
  // récurrente. N'échoue jamais (best-effort, ne doit pas bloquer la clôture).
  try {
    const { createNextScheduledIntervention } = await import('../planning/api')
    await createNextScheduledIntervention(interventionId)
  } catch (e) {
    console.warn('[finalizeReport] auto-recurrence ignorée', e)
  }

  return report
}

/**
 * Enregistre la conformité calculée à la finalisation : le portail client et
 * l'historique la lisent telle quelle au lieu de la recalculer (ils n'ont pas
 * les verdicts équipement par équipement).
 */
export async function setReportConformity(
  reportId: string,
  conformity: { isConform: boolean | null; anomalyCount: number },
): Promise<void> {
  const { error } = await supabase
    .from('reports')
    .update({ is_conform: conformity.isConform, anomaly_count: conformity.anomalyCount })
    .eq('id', reportId)
  if (error) throw error
}

/** Rapport repris d'un rapport papier : le PDF le dit au lieu de « Signé électroniquement » */
export async function markReportFromPaper(reportId: string): Promise<void> {
  const { error } = await supabase
    .from('reports')
    .update({ from_paper: true })
    .eq('id', reportId)
  if (error) throw error
}

export async function setReportPdfUrl(reportId: string, pdfUrl: string): Promise<void> {
  const { error } = await supabase
    .from('reports')
    .update({ pdf_url: pdfUrl })
    .eq('id', reportId)
  if (error) throw error
}

export async function markReportSent(
  reportId: string,
  recipientEmail: string,
): Promise<void> {
  const { error } = await supabase
    .from('reports')
    .update({
      sent_to_email: recipientEmail,
      sent_at: new Date().toISOString(),
    })
    .eq('id', reportId)
  // Si les colonnes n'existent pas encore (migration 016 pas passée), on ne bloque
  // pas l'envoi — l'utilisateur peut quand même envoyer son mail, on loguera juste.
  if (error) {
    if (/sent_to_email|sent_at/i.test(error.message)) {
      console.warn('Migration 016 non appliquée — impossible de tracer l\'envoi.')
      return
    }
    throw error
  }
}

export type ReportWithIntervention = Report & {
  intervention: {
    id: string
    reference: string
    client_name: string
    client_id?: string | null
    site_name?: string | null
    equipment_type: string | null
    equipment_types: string[] | null
    scheduled_date: string | null
    technician_name: string | null
    /** Équipier (binôme) */
    co_technician_name?: string | null
    status: string
  } | null
}

export async function listReports(): Promise<ReportWithIntervention[]> {
  // On tente d'abord avec equipment_types (migration 015 passée)
  let { data, error } = await supabase
    .from('reports')
    .select(`
      *,
      intervention:interventions (
        id, reference, client_name, equipment_type, equipment_types,
        scheduled_date, technician_name, co_technician_name, status
      )
    `)
    .order('created_at', { ascending: false })

  // Fallback si la migration 015 n'est pas encore passée (colonne absente)
  if (error && /equipment_types/i.test(error.message)) {
    const fallback = await supabase
      .from('reports')
      .select(`
        *,
        intervention:interventions (
          id, reference, client_name, equipment_type,
          scheduled_date, technician_name, co_technician_name, status
        )
      `)
      .order('created_at', { ascending: false })
    data = fallback.data
    error = fallback.error
  }

  if (error) throw error
  return (data ?? []) as unknown as ReportWithIntervention[]
}

/**
 * Récupère l'historique des rapports d'un client donné.
 * Filtre prioritairement par client_id (si renseigné sur les interventions),
 * sinon par client_name texte (fallback).
 *
 * Si `siteName` est fourni, restreint aux rapports faits sur ce site.
 * Si `excludeReportId` est fourni, l'exclut du résultat (utile pour ne pas
 * afficher le rapport actuel dans son propre historique).
 *
 * Retourne triés par date d'intervention DESC (plus récent en premier).
 */
export async function listReportsForClient(opts: {
  clientId?: string | null
  clientName?: string | null
  siteName?: string | null
  excludeReportId?: string | null
  limit?: number
}): Promise<ReportWithIntervention[]> {
  if (!opts.clientId && !opts.clientName) return []

  let query = supabase
    .from('reports')
    .select(`
      *,
      intervention:interventions!inner (
        id, reference, client_name, client_id, site_name, equipment_type, equipment_types,
        scheduled_date, technician_name, co_technician_name, status
      )
    `)
    .order('completed_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })

  // Filtre par client : priorité à client_id, fallback sur client_name
  if (opts.clientId) {
    query = query.eq('intervention.client_id', opts.clientId)
  } else if (opts.clientName) {
    query = query.eq('intervention.client_name', opts.clientName)
  }

  if (opts.siteName) {
    query = query.eq('intervention.site_name', opts.siteName)
  }

  if (opts.limit) {
    query = query.limit(opts.limit)
  }

  let { data, error } = await query

  // Fallback si la colonne equipment_types n'existe pas (migration 015 absente)
  if (error && /equipment_types/i.test(error.message)) {
    let q2 = supabase
      .from('reports')
      .select(`
        *,
        intervention:interventions!inner (
          id, reference, client_name, client_id, site_name, equipment_type,
          scheduled_date, technician_name, co_technician_name, status
        )
      `)
      .order('completed_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
    if (opts.clientId) q2 = q2.eq('intervention.client_id', opts.clientId)
    else if (opts.clientName) q2 = q2.eq('intervention.client_name', opts.clientName)
    if (opts.siteName) q2 = q2.eq('intervention.site_name', opts.siteName)
    if (opts.limit) q2 = q2.limit(opts.limit)
    const fallback = await q2
    data = fallback.data
    error = fallback.error
  }

  if (error) throw error

  let rows = (data ?? []) as unknown as ReportWithIntervention[]
  if (opts.excludeReportId) {
    rows = rows.filter((r) => r.id !== opts.excludeReportId)
  }
  return rows
}

/**
 * Rouvre un rapport finalisé pour correction (administrateurs) : il repasse en
 * brouillon et l'intervention en cours. Il faudra le finaliser à nouveau.
 */
export async function reopenReport(reportId: string, interventionId: string, byName: string | null): Promise<void> {
  const { error } = await supabase
    .from('reports')
    .update({ completed_at: null, reopened_at: new Date().toISOString(), reopened_by_name: byName })
    .eq('id', reportId)
  if (error) throw error
  const { error: intervErr } = await supabase
    .from('interventions')
    .update({ status: 'en_cours' })
    .eq('id', interventionId)
  if (intervErr) throw intervErr
}
