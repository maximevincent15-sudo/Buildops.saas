/**
 * Clôture d'une visite faite sur papier (planning, visites en retard).
 *
 * Le technicien a rempli un rapport papier : la visite est faite, mais rien
 * n'a été saisi dans Firovia. On la clôture comme un rapport fait dans l'app,
 * avec la date réelle de la visite : rapport « repris d'un rapport papier »
 * (le PDF le dit), conformité, PDF, visite suivante, statut « terminée ». Le
 * scan du rapport papier est rangé dans le dossier de la visite.
 *
 * Rien n'est envoyé au client ni aux administrateurs : c'est une reprise.
 */

import { supabase } from '../../shared/lib/supabase'
import { listAnomaliesForIntervention } from '../anomalies/api'
import { addDossierDocument } from '../dossiers/api'
import { setInterventionStatus } from '../planning/api'
import type { Intervention } from '../planning/schemas'
import { finalizeReport, getReportByIntervention, markReportFromPaper, setReportConformity } from './api'

export type PaperClosureInput = {
  intervention: Intervention
  organizationId: string
  organizationName: string
  /** Date réelle de la visite (AAAA-MM-JJ) */
  date: string
  conform: boolean
  observations: string
  /** Scan ou photo du rapport papier (rangé seulement si la visite a un N° de dossier) */
  file: File | null
  createdByName: string | null
}

export type PaperClosureResult = {
  /** Le PDF Firovia a été fabriqué */
  pdf: boolean
  /** Le scan a été rangé dans le dossier */
  scan: boolean
}

export async function closeWithPaperReport(input: PaperClosureInput): Promise<PaperClosureResult> {
  const { intervention: i, organizationId, date } = input

  // 1) La visite prend sa date réelle : la visite suivante se calcule à partir d'elle
  if (i.scheduled_date?.slice(0, 10) !== date) {
    const { error } = await supabase.from('interventions').update({ scheduled_date: date }).eq('id', i.id)
    if (error) throw error
  }

  // 2) Rapport clôturé à la date de la visite. Un brouillon déjà commencé garde
  // ses contrôles et ses photos ; la visite suivante est créée au passage.
  const existing = await getReportByIntervention(i.id)
  const observations = input.observations.trim() || existing?.observations || ''
  const report = await finalizeReport(
    i.id,
    organizationId,
    {
      checklist: existing?.checklist ?? [],
      equipment_type: existing?.equipment_type ?? i.equipment_types[0] ?? undefined,
      observations,
      signed_by_name: existing?.signed_by_name ?? undefined,
      signature_data_url: existing?.signature_data_url ?? null,
      signature_status: 'not_required',
      photos: existing?.photos ?? [],
    },
    new Date(`${date}T12:00:00`).toISOString(),
  )
  await markReportFromPaper(report.id)

  // 3) Conformité : « À traiter » compte les anomalies encore ouvertes sur la visite
  let anomalyCount = 0
  if (!input.conform) {
    anomalyCount = (await listAnomaliesForIntervention(i.id).catch(() => [])).filter((a) => a.status !== 'closed').length
  }
  await setReportConformity(report.id, { isConform: input.conform, anomalyCount })

  // 4) Scan du rapport papier, rangé dans le dossier de la visite
  let scan = false
  if (input.file && i.dossier_number?.trim()) {
    try {
      await addDossierDocument({
        file: input.file,
        organizationId,
        dossierNumber: i.dossier_number.trim(),
        kind: 'report',
        title: `Rapport papier ${i.reference} du ${date.split('-').reverse().join('/')}`,
        documentDate: date,
        createdByName: input.createdByName,
      })
      scan = true
    } catch (e) {
      console.warn('[rapport papier] scan non rangé', e)
    }
  }

  // 5) PDF Firovia (« Rapport établi sur papier le … »), non bloquant
  let pdf = false
  try {
    const { generateReportPdfForIntervention } = await import('./pdf/buildReportPdf')
    await generateReportPdfForIntervention(i.id, organizationId, input.organizationName)
    pdf = true
  } catch (e) {
    console.error('[rapport papier] PDF', e)
  }

  // 6) Visite terminée
  await setInterventionStatus(i.id, 'terminee')
  return { pdf, scan }
}
