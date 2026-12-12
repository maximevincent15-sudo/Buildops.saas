import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  Download,
  FileText,
  Images,
  Mail,
  MapPin,
  ClipboardSignature,
  Receipt,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuthStore } from '../features/auth/store'
import { useSubscription } from '../features/billing/hooks'
import { InterventionModal } from '../features/planning/components/InterventionModal'
import { cancelInterventionStart, setInterventionStatus } from '../features/planning/api'
import { INTERVENTION_TYPE_LABELS, normalizeIntervention } from '../features/planning/schemas'
import { technicianFullName } from '../features/technicians/schemas'
import { interventionAddress } from '../features/planning/address'
import type { CreateInterventionInput, Intervention } from '../features/planning/schemas'
import { HistoricalVisitCard } from '../features/rapports/components/HistoricalVisitCard'
import {
  finalizeReport,
  getReportByIntervention,
  reopenReport,
  saveDraftReport,
  setReportConformity,
  setReportPdfUrl,
} from '../features/rapports/api'
import { notifyReportCompleted } from '../features/notifications/api'
import { loadChecklistContext, visitItems } from '../features/checklists/api'
import type { ChecklistContext } from '../features/checklists/api'
import { computeConformity } from '../features/rapports/conformity'
import { ChecklistSection } from '../features/rapports/components/ChecklistSection'
import { UnitBasedControls } from '../features/rapports/components/UnitBasedControls'
import { AttachSiteCard } from '../features/rapports/components/AttachSiteCard'
import type { UncheckedUnitItem, UnitVerdictItem } from '../features/rapports/components/UnitBasedControls'
import { ReportHistoryList } from '../features/rapports/components/ReportHistoryList'
import { TimeSpentCard } from '../features/rapports/components/TimeSpentCard'
import { SendToClientModal } from '../features/rapports/components/SendToClientModal'
import { WorkOrderModal } from '../features/rapports/components/WorkOrderModal'
import { markWorkOrderSent } from '../features/rapports/workOrder'
import type { WorkOrder } from '../features/rapports/workOrder'
import { generateAndUploadReportPdf, renderAndStoreReportPdf } from '../features/rapports/pdf/generateReportPdf'
import { loadFullReportPhotos } from '../features/rapports/pdf/loadFullPhotos'
import type { FullPhotoGroup } from '../features/rapports/pdf/FullPhotosPages'
import { linkDossierDocument } from '../features/dossiers/api'
import { loadReportClientInfo } from '../features/rapports/pdf/loadClientInfo'
import { loadNextVisitDate } from '../features/rapports/pdf/loadNextVisit'
import { ClassicReportPdf } from '../features/rapports/pdf/ClassicReportPdf'
import { CompactReportPdf } from '../features/rapports/pdf/CompactReportPdf'
import { loadPreviousOpenAnomalies } from '../features/rapports/pdf/previousAnomalies'
import type { AnomalyPdfEntry, ReportPdfProps } from '../features/rapports/pdf/ReportPdf'
import { loadReportExtras } from '../features/rapports/pdf/reportExtras'
import { buildUnitEntriesForIntervention } from '../features/equipment/reportHelpers'
import { getClientNumber } from '../features/clients/api'
import { getInvoicingSettings } from '../features/parametres/api'
import { listAnomaliesForIntervention } from '../features/anomalies/api'
import { ACTIVE_ANOMALY_STATUSES, ANOMALY_ACTION_LABELS } from '../features/anomalies/schemas'
import { getSite, listEquipmentUnitsByIds, listZones, loadSiteSafetyPdfRows, markUnitsNotChecked } from '../features/equipment/api'
import { flushQueue, getPendingCount } from '../features/equipment/offlineQueue'
import { getOfflineUser, getQueueCounts, isOffline } from '../shared/lib/offline/state'
import { getPendingFinalize, isFinalizeInProgress, queuePendingFinalize, removePendingFinalize } from '../features/rapports/deferredFinalize'
import type { PendingFinalize } from '../features/rapports/deferredFinalize'
import { sendReportToClientRecipients } from '../features/rapports/autoSend'
import { flushOfflineQueue } from '../shared/lib/offline/sync'
import { EQUIPMENT_FAMILIES, EQUIPMENT_FAMILY_LABELS } from '../features/equipment/schemas'
import type { Site } from '../features/equipment/schemas'
import { SiteSafetyCard } from '../features/equipment/components/SiteSafetyCard'
import { countFilledSafety, parseSafetySystems } from '../features/equipment/siteSafety'
import { QuoteModal } from '../features/devis/components/QuoteModal'
import { familiesForTypes, unitRepere } from '../features/equipment/identification'
import { useModuleEnabled } from '../features/parametres/modules'
import type { UpsertQuoteInput } from '../features/devis/schemas'
import { InvoiceModal } from '../features/factures/components/InvoiceModal'
import { buildVisitInvoiceSeed, findVisitInvoice } from '../features/factures/visitBilling'
import type { VisitInvoiceRef } from '../features/factures/visitBilling'
import type { UpsertInvoiceInput } from '../features/factures/schemas'
import {
  RECOMMENDED_ACTION_LABEL,
  SIGNATURE_STATUS_LABELS,
  byTypeToResponses,
  computeGlobalSummary,
  computeReportSummary,
  responsesToByType,
} from '../features/rapports/schemas'
import type {
  ChecklistByType,
  ChecklistResponse,
  Report,
  SignatureStatus,
} from '../features/rapports/schemas'
import {
  EQUIPMENT_TYPES,
  formatEquipmentTypes,
  resolveEquipmentTypes,
} from '../shared/constants/interventions'
import type { EquipmentType } from '../shared/constants/interventions'
import type { StoredPhoto } from '../shared/lib/storage'
import { supabase } from '../shared/lib/supabase'
import { PhotoUploader } from '../shared/ui/PhotoUploader'
import { SignaturePad } from '../shared/ui/SignaturePad'
import { FileLink } from '../shared/ui/FileLink'

/** Motifs proposés pour un équipement non contrôlé (imprimés sur le rapport du client) */
const NOT_CHECKED_REASONS = [
  'Non contrôlé lors de cette visite',
  'Inaccessible',
  'Absent ou introuvable sur place',
  'Contrôle prévu lors d\'une autre visite',
] as const

/** « N°12 » pour un numéro simple, « EXT-03 » tel quel s'il a déjà un préfixe */
function unitNumber(serial: string): string {
  return /^\d/.test(serial) ? `N°${serial}` : serial
}

/** Équipements non contrôlés regroupés par famille, numéros triés */
function groupUncheckedByFamily(items: UncheckedUnitItem[]): Array<{ label: string; serials: string[] }> {
  return EQUIPMENT_FAMILIES
    .map((f) => ({
      label: EQUIPMENT_FAMILY_LABELS[f],
      serials: items
        .filter((u) => u.family === f)
        .map((u) => u.serial)
        .sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })),
    }))
    .filter((g) => g.serials.length > 0)
}

export function RapportEditorPage() {
  const { interventionId } = useParams<{ interventionId: string }>()
  const navigate = useNavigate()
  const profile = useAuthStore((s) => s.profile)
  const { limits, subscription } = useSubscription()

  const [intervention, setIntervention] = useState<Intervention | null>(null)
  // Démarrer depuis le rapport préparé, ou annuler un démarrage par erreur
  const [startBusy, setStartBusy] = useState(false)
  const [equipmentType, setEquipmentType] = useState<EquipmentType | null>(null)
  // Checklist par équipement : Record<type, ChecklistResponse[]>
  // On garde TOUTES les checklists en mémoire pour que changer de type ne perde rien.
  const [checklistByType, setChecklistByType] = useState<ChecklistByType>({})
  const [observations, setObservations] = useState('')
  const [nonconformities, setNonconformities] = useState('')
  const [conclusion, setConclusion] = useState('')
  const [signedBy, setSignedBy] = useState('')
  const [signature, setSignature] = useState<string | null>(null)
  const [signatureStatus, setSignatureStatus] = useState<SignatureStatus>('pending')
  const [signatureNote, setSignatureNote] = useState('')
  const [photos, setPhotos] = useState<StoredPhoto[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [generatingPdf, setGeneratingPdf] = useState(false)
  // PDF complet avec toutes les photos (à côté du rapport habituel)
  const [fullPdfBusy, setFullPdfBusy] = useState<string | null>(null)
  const [fullPdfUrl, setFullPdfUrl] = useState<string | null>(null)
  const [fullPdfError, setFullPdfError] = useState<string | null>(null)
  // Bon d'intervention (une page signée par le client)
  const [workOrder, setWorkOrder] = useState<WorkOrder | null>(null)
  const [workOrderOpen, setWorkOrderOpen] = useState(false)
  const [workOrderSendOpen, setWorkOrderSendOpen] = useState(false)
  const [completedAt, setCompletedAt] = useState<string | null>(null)
  // Jour du rapport : un point ajouté plus tard à la checklist du site ne compte pas pour un rapport déjà finalisé
  const visitDay = (completedAt ?? new Date().toISOString()).slice(0, 10)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [reportId, setReportId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [correctiveOpen, setCorrectiveOpen] = useState(false)
  // Visite terminée sans rapport Firovia (historique importé) : vue dédiée,
  // sauf si l'on choisit de faire quand même le rapport
  const [writeReportAnyway, setWriteReportAnyway] = useState(false)
  const [nextVisitSeed, setNextVisitSeed] = useState<Partial<CreateInterventionInput> | null>(null)
  const [nextVisitRefresh, setNextVisitRefresh] = useState(0)
  // Devis : administrateurs uniquement (et module affiché)
  const devisEnabled = useModuleEnabled()('devis') && (profile?.user_role ?? 'admin') === 'admin'
  const [quoteOpen, setQuoteOpen] = useState(false)
  // Facturer la visite : administrateurs uniquement (et module affiché)
  const facturesEnabled = useModuleEnabled()('factures') && (profile?.user_role ?? 'admin') === 'admin'
  const [visitInvoice, setVisitInvoice] = useState<VisitInvoiceRef | null | undefined>(undefined)
  const [invoiceSeed, setInvoiceSeed] = useState<Partial<UpsertInvoiceInput> | null>(null)
  const [preparingInvoice, setPreparingInvoice] = useState(false)
  useEffect(() => {
    if (!interventionId || !facturesEnabled || !completedAt) return
    let alive = true
    findVisitInvoice(interventionId)
      .then((inv) => { if (alive) setVisitInvoice(inv) })
      .catch(() => { if (alive) setVisitInvoice(undefined) })
    return () => { alive = false }
  }, [interventionId, facturesEnabled, completedAt])
  // Fiche du site (moyens de secours : qui entretient chaque famille)
  const [siteRow, setSiteRow] = useState<Site | null>(null)
  const visitSiteId = intervention?.site_id ?? null
  useEffect(() => {
    // Sans site : rien à charger (la carte vérifie que la fiche est celle du site de la visite)
    if (!visitSiteId) return
    let alive = true
    getSite(visitSiteId)
      .then((site) => { if (alive) setSiteRow(site) })
      .catch(() => {})
    return () => { alive = false }
  }, [visitSiteId])
  const [sendOpen, setSendOpen] = useState(false)
  const [sentToEmail, setSentToEmail] = useState<string | null>(null)
  const [sentAt, setSentAt] = useState<string | null>(null)
  // Réouverture d'un rapport finalisé (administrateurs)
  const [reopenedAt, setReopenedAt] = useState<string | null>(null)
  // Rapport repris d'un rapport papier (historique) : le PDF le dit au lieu de « signé électroniquement »
  const [fromPaper, setFromPaper] = useState(false)
  const [reopenedBy, setReopenedBy] = useState<string | null>(null)
  // Clôture faite sans réseau, en attente de finalisation (PDF, envoi)
  const [pendingClose, setPendingClose] = useState<PendingFinalize | null>(null)
  const [reopening, setReopening] = useState(false)
  // Verdicts des contrôles équipement par équipement (remontés par UnitBasedControls)
  const [unitVerdicts, setUnitVerdicts] = useState<UnitVerdictItem[]>([])
  // Équipements du chantier sans contrôle (null tant que le parc n'est pas chargé)
  const [uncheckedUnits, setUncheckedUnits] = useState<UncheckedUnitItem[] | null>(null)
  const [notCheckedOpen, setNotCheckedOpen] = useState(false)
  const [notCheckedReason, setNotCheckedReason] = useState<string>(NOT_CHECKED_REASONS[0])
  // Abonnement payant par technicien : la visite doit être attribuée à un
  // technicien actif avant la finalisation (CGV art. 4 : toute personne qui
  // réalise des interventions est un technicien actif). Pas pendant l'essai.
  const myTechnicianId = useAuthStore((s) => s.myTechnicianId)
  // Technicien noté sur les contrôles d'appareils : l'équipier s'il remplit
  // lui-même le rapport (binôme), sinon le technicien principal
  const checkTechnician = myTechnicianId && intervention?.co_technician_id === myTechnicianId
    ? { technicianId: intervention.co_technician_id ?? null, technicianName: intervention.co_technician_name ?? null }
    : { technicianId: intervention?.technician_id ?? null, technicianName: intervention?.technician_name ?? null }
  const technicianRequired = !!subscription?.seat_based && ['active', 'past_due'].includes(subscription.status)
  const [activeTechs, setActiveTechs] = useState<Array<{ id: string; first_name: string; last_name: string }> | null>(null)
  const [techPickOpen, setTechPickOpen] = useState(false)
  const [techPickId, setTechPickId] = useState('')
  const [techPickSaving, setTechPickSaving] = useState(false)
  useEffect(() => {
    let alive = true
    supabase
      .from('technicians')
      .select('id, first_name, last_name')
      .eq('active', true)
      .order('last_name', { ascending: true })
      .then(
        ({ data, error }) => {
          if (alive) setActiveTechs(error ? null : ((data ?? []) as Array<{ id: string; first_name: string; last_name: string }>))
        },
        () => {
          if (alive) setActiveTechs(null)
        },
      )
    return () => {
      alive = false
    }
  }, [])
  const [unitsReloadKey, setUnitsReloadKey] = useState(0)
  // Rapport appareil par appareil : la checklist d'ensemble est facultative, repliée
  const [globalChecklistOpen, setGlobalChecklistOpen] = useState(false)
  // Checklists de la visite : celles de l'entreprise, sinon les listes Firovia
  const [checklistCtx, setChecklistCtx] = useState<ChecklistContext | null>(null)
  const checklistOrgId = profile?.organization_id ?? null
  useEffect(() => {
    let alive = true
    void loadChecklistContext(checklistOrgId).then((ctx) => { if (alive) setChecklistCtx(ctx) })
    return () => { alive = false }
  }, [checklistOrgId])
  // N° de dossier du site (affiché sous le titre et imprimé sur le PDF)
  const [dossierNumber, setDossierNumber] = useState<string | null>(null)
  // Devis correctif : complété à l'ouverture avec les anomalies équipement
  const [quoteSeedFull, setQuoteSeedFull] = useState<Partial<UpsertQuoteInput> | null>(null)

  useEffect(() => {
    if (!interventionId) return
    let alive = true
    ;(async () => {
      setLoading(true)
      try {
        const { data: interv, error: intervErr } = await supabase
          .from('interventions')
          .select('*')
          .eq('id', interventionId)
          .single()
        if (intervErr) throw intervErr
        if (!alive) return
        const normalized = normalizeIntervention(interv as Intervention)
        setIntervention(normalized)
        setDossierNumber(normalized.dossier_number?.trim() || null)
        const types = resolveEquipmentTypes(normalized) as EquipmentType[]
        if (types.length > 0 && !equipmentType) {
          setEquipmentType(types[0]!)
        }

        const report = await getReportByIntervention(interventionId)
        if (!alive) return
        if (report) {
          setReportId(report.id)
          // Décodage : array plat → Record<type, responses>
          const byType = responsesToByType(
            (report.checklist ?? []) as ChecklistResponse[],
            report.equipment_type ?? null,
          )
          setChecklistByType(byType)
          setObservations(report.observations ?? '')
          setNonconformities(report.nonconformities ?? '')
          setConclusion(report.conclusion ?? '')
          setSignedBy(report.signed_by_name ?? '')
          setSignature(report.signature_data_url ?? null)
          setSignatureStatus(report.signature_status ?? 'pending')
          setSignatureNote(report.signature_note ?? '')
          setPhotos((report.photos ?? []) as StoredPhoto[])
          setCompletedAt(report.completed_at)
          setPdfUrl(report.pdf_url ?? null)
          setSentToEmail(report.sent_to_email ?? null)
          setSentAt(report.sent_at ?? null)
          setReopenedAt(report.reopened_at ?? null)
          setFromPaper(report.from_paper ?? false)
          setReopenedBy(report.reopened_by_name ?? null)
          setWorkOrder(report.work_order ?? null)
          if (report.equipment_type) {
            setEquipmentType(report.equipment_type as EquipmentType)
          }
        }
        // Rapport clôturé sans réseau, pas encore finalisé : on reprend la saisie gardée
        const pending = getPendingFinalize(interventionId)
        if (pending) {
          const input = pending.input
          setChecklistByType(responsesToByType((input.checklist ?? []) as ChecklistResponse[], input.equipment_type ?? null))
          setObservations(input.observations ?? '')
          setNonconformities(input.nonconformities ?? '')
          setConclusion(input.conclusion ?? '')
          setSignedBy(input.signed_by_name ?? '')
          setSignature(input.signature_data_url ?? null)
          setSignatureStatus(input.signature_status ?? 'pending')
          setSignatureNote(input.signature_note ?? '')
          setPhotos((input.photos ?? []) as StoredPhoto[])
          if (input.equipment_type) setEquipmentType(input.equipment_type as EquipmentType)
          setPendingClose(pending)
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Erreur inconnue')
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interventionId])

  const availableTypes = useMemo<EquipmentType[]>(() => {
    if (!intervention) return []
    return resolveEquipmentTypes(intervention) as EquipmentType[]
  }, [intervention])

  // Chantier : familles du parc correspondant aux types de l'intervention
  const scopeFamilies = useMemo(() => familiesForTypes(availableTypes), [availableTypes])

  // Pré-remplit une intervention corrective avec les anomalies.
  // Ce useMemo DOIT être déclaré avant les early returns pour respecter la règle
  // des hooks React (même nombre de hooks à chaque render).
  const correctiveSeed = useMemo(() => {
    if (!intervention) return null
    // Parcourt TOUS les types contrôlés et leurs anomalies
    const allAnomalies: Array<{ label: string; action?: string; note?: string; type: string }> = []
    for (const [type, responses] of Object.entries(checklistByType)) {
      const itemsForType = visitItems(checklistCtx, type as EquipmentType)
      for (const it of itemsForType) {
        const r = responses.find((c) => c.id === it.id)
        if (r?.value === 'nok') {
          allAnomalies.push({
            label: it.label,
            action: r.action,
            note: r.note,
            type: EQUIPMENT_TYPES[type as EquipmentType] ?? type,
          })
        }
      }
    }
    const affectedTypes = Array.from(new Set(allAnomalies.map((a) => a.type)))
    const anomalyLines = [
      ...allAnomalies.map((a) =>
        `• [${a.type}] ${a.label}${a.action ? ` (${RECOMMENDED_ACTION_LABEL[a.action as keyof typeof RECOMMENDED_ACTION_LABEL]})` : ''}${a.note ? ` — ${a.note}` : ''}`,
      ),
      // Contrôles équipement par équipement : unités à surveiller / à réformer
      ...unitVerdicts
        .filter((u) => u.verdict === 'surveiller' || u.verdict === 'reformer')
        .map((u) => `• ${u.label} : ${u.verdict === 'reformer' ? 'à réformer' : 'à traiter'}`),
    ]
    const anomaliesText = anomalyLines.length > 0
      ? 'Anomalies à traiter :\n' + anomalyLines.join('\n')
      : ''
    const notes =
      `Intervention corrective suite au rapport ${intervention.reference}` +
      (anomaliesText ? '\n\n' + anomaliesText : '')
    // Types d'équipement à contrôler = ceux qui ont des anomalies
    const interventionTypes = resolveEquipmentTypes(intervention) as EquipmentType[]
    const seedTypes = interventionTypes.filter((t) =>
      affectedTypes.includes(EQUIPMENT_TYPES[t] ?? t),
    )
    return {
      client_name: intervention.client_name,
      client_id: intervention.client_id ?? '',
      site_name: intervention.site_name ?? '',
      address: intervention.address ?? '',
      equipment_types: seedTypes.length > 0 ? seedTypes : (equipmentType ? [equipmentType] : []),
      technician_name: intervention.technician_name ?? '',
      technician_id: intervention.technician_id ?? '',
      // Même binôme pour la repasse
      co_technician_name: intervention.co_technician_name ?? '',
      co_technician_id: intervention.co_technician_id ?? '',
      scheduled_date: '',
      priority: 'urgente' as const,
      // Repasse ponctuelle : pas de visite suivante créée à sa clôture
      intervention_type: 'corrective' as const,
      recurrence_active: false,
      notes,
    }
  }, [intervention, equipmentType, checklistByType, unitVerdicts, checklistCtx])

  // Seed pour la création d'un devis correctif depuis les anomalies du rapport
  const quoteSeed = useMemo<Partial<UpsertQuoteInput> | null>(() => {
    if (!intervention) return null
    const allAnomalies: Array<{ label: string; action?: string; note?: string; type: string }> = []
    for (const [type, responses] of Object.entries(checklistByType)) {
      const itemsForType = visitItems(checklistCtx, type as EquipmentType)
      for (const it of itemsForType) {
        const r = responses.find((c) => c.id === it.id)
        if (r?.value === 'nok') {
          allAnomalies.push({
            label: it.label,
            action: r.action,
            note: r.note,
            type: EQUIPMENT_TYPES[type as EquipmentType] ?? type,
          })
        }
      }
    }
    if (allAnomalies.length === 0) return null

    // Une ligne de devis par anomalie : description = "[Type] Anomalie (Action)" + note
    const lines = allAnomalies.map((a, i) => ({
      position: i,
      description: `[${a.type}] ${a.label}${a.action ? ` — ${RECOMMENDED_ACTION_LABEL[a.action as keyof typeof RECOMMENDED_ACTION_LABEL]}` : ''}${a.note ? `\n${a.note}` : ''}`,
      quantity: 1,
      unit_price_ht: 0,
      vat_rate: 20,
    }))
    return {
      client_id: intervention.client_id ?? undefined,
      client_name: intervention.client_name,
      site_name: intervention.site_name ?? undefined,
      site_address: intervention.address ?? undefined,
      notes: `Suite au rapport ${intervention.reference} — anomalies à corriger.`,
      lines,
    }
  }, [intervention, checklistByType, checklistCtx])

  if (loading) {
    return (
      <div className="card">
        <p className="text-ink-2 text-sm font-light">Chargement du rapport…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="card">
        <p className="text-red text-sm">Erreur : {error}</p>
        <Link to="/planning" className="btn-sm" style={{ marginTop: '1rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ArrowLeft size={14} /> Retour au planning
        </Link>
      </div>
    )
  }

  if (!intervention || !interventionId || !profile?.organization_id) {
    return (
      <div className="card">
        <p className="text-ink-2 text-sm font-light">Intervention introuvable.</p>
        <Link to="/planning" className="btn-sm" style={{ marginTop: '1rem' }}>← Retour au planning</Link>
      </div>
    )
  }

  // Items du type actuellement affiché (pour la section checklist visible)
  const items = equipmentType ? visitItems(checklistCtx, equipmentType, visitDay) : []
  // Checklist du type actuellement affiché
  const currentChecklist: ChecklistResponse[] = equipmentType
    ? (checklistByType[equipmentType] ?? [])
    : []
  // Synthèse du type affiché (pour compteur haut de section)
  const summary = computeReportSummary(currentChecklist, items.length)

  // Synthèse GLOBALE couvrant tous les types (pour tampon + bouton correctif)
  const totalByType: Record<string, number> = {}
  for (const t of availableTypes) {
    totalByType[t] = visitItems(checklistCtx, t, visitDay).length
  }
  const globalSummary = computeGlobalSummary(checklistByType, totalByType)
  const isCompleted = !!completedAt
  // Conformité du rapport : checklist globale + verdicts équipement par équipement
  // (même calcul que le PDF, l'email et le portail client). Avant la finalisation,
  // les équipements du chantier pas encore contrôlés comptent comme non vérifiés.
  const pendingUnchecked = isCompleted ? [] : uncheckedUnits ?? []
  const conformity = computeConformity(globalSummary, [
    ...unitVerdicts.map((u) => u.verdict),
    ...pendingUnchecked.map(() => 'non_verifie' as const),
  ])
  const unitAnomalyItems = unitVerdicts.filter((u) => u.verdict === 'surveiller' || u.verdict === 'reformer')
  // Le chantier a des équipements : le contrôle se fait appareil par appareil
  const unitMode = conformity.unitsTotal > 0
  const globalAnswered = availableTypes.some((t) => (checklistByType[t] ?? []).some((r) => r.value))
  const showGlobalChecklist = !unitMode || globalChecklistOpen || globalAnswered
  const orgId = profile.organization_id
  const iid = interventionId
  const orgName = profile.organizations?.name ?? ''

  // Items NOK sans photo ni justification — PARCOURT TOUS LES TYPES
  const nokWithoutPhoto: Array<{ type: EquipmentType; label: string }> = []
  const nokWithoutAction: Array<{ type: EquipmentType; label: string }> = []
  for (const t of availableTypes) {
    const itemsForType = visitItems(checklistCtx, t, visitDay)
    const responsesForType = checklistByType[t] ?? []
    for (const it of itemsForType) {
      const r = responsesForType.find((c) => c.id === it.id)
      if (r?.value !== 'nok') continue
      const hasPhoto = (r.photos ?? []).length > 0
      const hasReason = !!r.noPhotoReason && r.noPhotoReason.trim().length > 0
      if (!hasPhoto && !hasReason) {
        nokWithoutPhoto.push({ type: t, label: it.label })
      }
      if (!r.action) {
        nokWithoutAction.push({ type: t, label: it.label })
      }
    }
  }

  // Anomalies GLOBALES pour la synthèse (tous types)
  const anomalies: Array<{ label: string; action?: string; note?: string; typeLabel: string }> = []
  for (const t of availableTypes) {
    const itemsForType = visitItems(checklistCtx, t, visitDay)
    const responsesForType = checklistByType[t] ?? []
    for (const it of itemsForType) {
      const r = responsesForType.find((c) => c.id === it.id)
      if (r?.value === 'nok') {
        anomalies.push({
          label: it.label,
          action: r.action,
          note: r.note,
          typeLabel: EQUIPMENT_TYPES[t],
        })
      }
    }
  }

  function currentReportSnapshot(): Report {
    return {
      id: reportId ?? '',
      intervention_id: iid,
      organization_id: orgId,
      equipment_type: equipmentType,
      checklist: byTypeToResponses(checklistByType),
      observations: observations || null,
      nonconformities: nonconformities.trim() || null,
      conclusion: conclusion.trim() || null,
      signed_by_name: signedBy || null,
      signature_data_url: signature,
      signature_status: signatureStatus,
      signature_note: signatureNote || null,
      photos,
      pdf_url: pdfUrl,
      sent_to_email: sentToEmail,
      sent_at: sentAt,
      completed_at: completedAt ?? new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      from_paper: fromPaper,
    }
  }

  /** Rapport PDF habituel, régénéré depuis l'état de l'éditeur */
  async function regeneratePdfFromCurrent(): Promise<string> {
    return generateAndUploadReportPdf(await buildReportElement(), orgId, iid, intervention!.reference)
  }

  /** Document PDF du rapport ; fullPhotos : annexe avec toutes les photos de la visite */
  async function buildReportElement(fullPhotos?: FullPhotoGroup[]) {
    const snapshot = currentReportSnapshot()
    // Sections PDF : une par type contrôlé (au moins un OK/NOK/NA) OU par type
    // planifié dans l'intervention — on affiche tout pour être exhaustif.
    const sections = availableTypes.map((t) => ({
      type: t,
      label: EQUIPMENT_TYPES[t] ?? t,
      items: visitItems(checklistCtx, t, visitDay),
      responses: checklistByType[t] ?? [],
    }))
    // Registre nominatif (Slice E) — chargé si le site a des équipements
    // avec des contrôles enregistrés pour cette intervention.
    let unitEntries: Awaited<ReturnType<typeof buildUnitEntriesForIntervention>> = []
    try {
      unitEntries = await buildUnitEntriesForIntervention(iid, intervention!.site_id)
    } catch {
      unitEntries = []
    }
    // Identité juridique de l'entreprise (SIRET, adresse, tél…) pour l'encart
    // "entreprise intervenante" du PDF. Optionnel : si l'org n'a rien
    // configuré, on n'affiche pas l'encart.
    let invoicingSettings: Awaited<ReturnType<typeof getInvoicingSettings>> = null
    try {
      invoicingSettings = await getInvoicingSettings(orgId)
    } catch {
      invoicingSettings = null
    }
    // Slice M6 — Anomalies persistantes détectées pendant cette intervention.
    // Enrichies avec les infos d'unité (N°, famille, implantation, zone).
    let anomalyEntries: AnomalyPdfEntry[] = []
    try {
      // Les anomalies clôturées (doublons, classées sans suite) ne vont pas au rapport
      const anomalies = (await listAnomaliesForIntervention(iid)).filter((a) => a.status !== 'closed')
      if (anomalies.length > 0) {
        const siteId = intervention!.site_id
        const [allUnits, allZones] = await Promise.all([
          listEquipmentUnitsByIds(anomalies.map((a) => a.equipment_unit_id)),
          siteId ? listZones(siteId) : Promise.resolve([]),
        ])
        const unitById = new Map(allUnits.map((u) => [u.id, u]))
        const zoneById = new Map(allZones.map((z) => [z.id, z]))
        anomalyEntries = anomalies.map((anomaly) => {
          const unit = anomaly.equipment_unit_id
            ? unitById.get(anomaly.equipment_unit_id) ?? null
            : null
          const zone = unit?.zone_id ? zoneById.get(unit.zone_id) ?? null : null
          return {
            anomaly,
            unitSerial: unit ? unitRepere(unit) : null,
            unitFamilyLabel: unit ? EQUIPMENT_FAMILY_LABELS[unit.family] : null,
            unitSubtype: unit?.subtype ?? null,
            unitImplantation: unit?.implantation ?? null,
            unitZoneName: zone?.name ?? null,
          }
        })
      }
    } catch {
      anomalyEntries = []
    }
    const [clientNumber, clientInfo] = await Promise.all([
      getClientNumber(intervention?.client_id),
      loadReportClientInfo(intervention?.client_id).catch(() => null),
    ])
    const visitDossier = intervention?.dossier_number?.trim() || null
    const pdfProps: ReportPdfProps = {
      intervention: intervention!,
      report: snapshot,
      sections,
      organizationName: orgName,
      unitEntries,
      settings: invoicingSettings,
      anomalyEntries,
      previousAnomalyEntries: await loadPreviousOpenAnomalies(iid, intervention!.site_id).catch(() => []),
      clientNumber,
      clientInfo,
      dossierNumber: visitDossier,
      nextInterventionDate: await loadNextVisitDate(intervention!).catch(() => null),
      interventionType: intervention?.intervention_type
        ? INTERVENTION_TYPE_LABELS[intervention.intervention_type]
        : null,
      fullPhotos,
      siteSafety: await loadSiteSafetyPdfRows(intervention!.site_id),
    }
    // Modèle choisi dans Paramètres : compte rendu classique ou rapport Firovia
    return invoicingSettings?.report_template === 'classic'
      ? <ClassicReportPdf {...pdfProps} {...await loadReportExtras(intervention!).catch(() => ({}))} />
      : <CompactReportPdf {...pdfProps} />
  }

  /** PDF complet : le rapport et toutes les photos de la visite, rangé aussi dans le dossier */
  async function handleFullPdf() {
    if (!intervention) return
    setFullPdfError(null)
    setFlash(null)
    setFullPdfUrl(null)
    setFullPdfBusy('Préparation des photos…')
    try {
      const groups = await loadFullReportPhotos(iid, intervention.site_id, (done, total) =>
        setFullPdfBusy(`Préparation des photos : ${done}/${total}`))
      setFullPdfBusy('Création du PDF…')
      const stored = await renderAndStoreReportPdf(await buildReportElement(groups), orgId, iid, intervention.reference, '-complet')
      setFullPdfUrl(stored.url)
      const dossier = intervention.dossier_number?.trim()
      if (dossier) {
        await linkDossierDocument({
          organizationId: orgId,
          dossierNumber: dossier,
          kind: 'report',
          title: `Rapport complet ${intervention.reference} (toutes les photos)`,
          filePath: stored.path,
          fileUrl: stored.url,
          fileName: stored.fileName,
          sizeBytes: stored.size,
          createdByName: [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null,
        }).catch((e) => console.warn('Rangement du PDF complet dans le dossier échoué', e))
      }
      const photoCount = groups.reduce((n, g) => n + g.photos.length, 0)
      setFlash(`PDF complet prêt : ${photoCount} photo${photoCount > 1 ? 's' : ''}${dossier ? ', rangé aussi dans le dossier' : ''}.`)
    } catch (e) {
      // L'erreur s'affiche sous le bouton : la page reste ouverte
      const msg = e instanceof Error ? e.message : ''
      setFullPdfError(/maximum allowed size|too large|payload/i.test(msg)
        ? 'Le PDF complet est trop lourd pour être enregistré. Prévenez le support Firovia.'
        : `Le PDF complet n'a pas pu être créé${msg ? ` : ${msg}` : '.'}`)
    } finally {
      setFullPdfBusy(null)
    }
  }

  async function handleSaveDraft() {
    setSaving(true)
    setFlash(null)
    try {
      const saved = await saveDraftReport(iid, orgId, {
        checklist: byTypeToResponses(checklistByType),
        equipment_type: equipmentType ?? undefined,
        observations,
        nonconformities,
        conclusion,
        signed_by_name: signedBy,
        signature_data_url: signature,
        signature_status: signatureStatus,
        signature_note: signatureNote,
        photos,
      })
      setReportId(saved.id)
      setFlash('Brouillon enregistré.')
      setTimeout(() => setFlash(null), 2500)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setSaving(false)
    }
  }

  async function handleFinalize() {
    if (isFinalizeInProgress(iid)) {
      alert('Ce rapport est en cours de finalisation (PDF et envoi). Patientez quelques secondes.')
      return
    }
    // Sans réseau, la clôture est gardée sur l'appareil (voir runFinalize) ;
    // avec réseau, les contrôles enregistrés hors ligne partent avant le PDF
    if (!isOffline() && getQueueCounts().pending > 0) {
      await flushOfflineQueue()
      if (getQueueCounts().pending > 0) {
        alert('Des enregistrements faits sans réseau ne sont pas encore envoyés. Réessayez dans un instant, quand le réseau est stable.')
        return
      }
    }
    if (!isOffline() && getPendingCount() > 0) {
      const res = await flushQueue()
      if (res.failed > 0) {
        alert(
          `${res.failed} contrôle(s) enregistré(s) hors ligne ne sont pas encore envoyés.\n\n`
          + 'Reconnectez-vous puis cliquez sur « Synchroniser » avant de finaliser.',
        )
        return
      }
    }
    // Gardes obligatoires avant finalisation — sur TOUS les types contrôlés
    if (nokWithoutPhoto.length > 0) {
      alert(
        `${nokWithoutPhoto.length} anomalie(s) sans photo ni justification :\n\n` +
          nokWithoutPhoto.map((it) => `• [${EQUIPMENT_TYPES[it.type]}] ${it.label}`).join('\n') +
          `\n\nAjoutez une photo ou cliquez sur "Impossible de prendre une photo ? Justifier" avant de finaliser.`,
      )
      return
    }
    if (nokWithoutAction.length > 0) {
      alert(
        `${nokWithoutAction.length} anomalie(s) sans action recommandée :\n\n` +
          nokWithoutAction.map((it) => `• [${EQUIPMENT_TYPES[it.type]}] ${it.label}`).join('\n') +
          `\n\nChoisissez Remplacement / Réparation / Vérification pour chaque anomalie.`,
      )
      return
    }
    // Visite attribuée à un technicien actif : son nom figure sur le rapport.
    // Liste des techniciens indisponible (hors ligne, jamais chargée) : on ne bloque pas.
    if (technicianRequired && activeTechs !== null) {
      const assigned = !!intervention?.technician_id && activeTechs.some((t) => t.id === intervention.technician_id)
      if (!assigned) {
        const mine = myTechnicianId && activeTechs.some((t) => t.id === myTechnicianId) ? myTechnicianId : ''
        setTechPickId(mine || activeTechs[0]?.id || '')
        setTechPickOpen(true)
        return
      }
    }
    // Rapport équipement par équipement : la checklist d'ensemble est facultative. Les
    // équipements sans contrôle sont traités à la fin (fenêtre « non contrôlés »).
    const unanswered = globalSummary.total - globalSummary.answered
    if (!conformity.unitControlsActive && !unitMode && unanswered > 0) {
      const ok = window.confirm(
        `${unanswered} point(s) de contrôle non renseigné(s) (toutes équipements confondus).\n\nFinaliser quand même ?`,
      )
      if (!ok) return
    }
    // Le nom du signataire n'est requis que si le rapport doit être signé.
    // Pas nécessaire si le client est absent, a refusé, ou si la signature
    // n'est pas requise (régie interne, contrat cadre).
    if (signatureStatus === 'pending' || signatureStatus === 'signed') {
      if (!signedBy.trim()) {
        const ok = window.confirm(
          "Aucun nom de signataire renseigné.\n\nFinaliser quand même ?",
        )
        if (!ok) return
      }
    }
    // Un motif est fortement recommandé pour un refus ou une absence,
    // pour couvrir juridiquement le mainteneur.
    if ((signatureStatus === 'client_refused' || signatureStatus === 'client_absent')
        && !signatureNote.trim()) {
      const ok = window.confirm(
        `${SIGNATURE_STATUS_LABELS[signatureStatus]} sans motif renseigné.\n\n`
        + 'Il est conseillé d\'ajouter un motif ou une observation dans le champ '
        + '"Motif / observations" pour couvrir un éventuel litige avec le client.\n\n'
        + 'Finaliser quand même ?',
      )
      if (!ok) return
    }
    // Un équipement du chantier sans contrôle ne doit pas passer pour vérifié :
    // le contrôler, ou le marquer non vérifié avec un motif.
    if (intervention?.site_id && uncheckedUnits === null) {
      alert('Les équipements du site ne sont pas encore chargés. Patientez un instant (ou rechargez la page), puis finalisez.')
      return
    }
    if (uncheckedUnits && uncheckedUnits.length > 0) {
      setNotCheckedOpen(true)
      return
    }
    await runFinalize()
  }

  /** Fenêtre « qui a réalisé la visite ? » : attribue la visite (puis l'utilisateur finalise) */
  async function handleConfirmTechnician() {
    const tech = activeTechs?.find((t) => t.id === techPickId)
    if (!tech) return
    const name = technicianFullName(tech)
    setTechPickSaving(true)
    setError(null)
    // Binôme : si c'est l'équipier qui est choisi, il devient le principal (plus d'équipier)
    const wasCo = tech.id === intervention?.co_technician_id
    const patch = wasCo
      ? { technician_id: tech.id, technician_name: name, co_technician_id: null, co_technician_name: null }
      : { technician_id: tech.id, technician_name: name }
    try {
      const { error: assignErr } = await supabase
        .from('interventions')
        .update(patch)
        .eq('id', iid)
      if (assignErr) throw assignErr
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
      setTechPickSaving(false)
      return
    }
    setIntervention((prev) => (prev ? { ...prev, ...patch } : prev))
    setTechPickSaving(false)
    setTechPickOpen(false)
    setFlash(`Visite attribuée à ${name}. Touchez « Finaliser » pour terminer.`)
    setTimeout(() => setFlash(null), 4000)
  }

  /** Fenêtre « non contrôlés » : marque les équipements non vérifiés puis finalise */
  async function handleConfirmNotChecked() {
    if (!uncheckedUnits || uncheckedUnits.length === 0) return
    setSaving(true)
    setError(null)
    try {
      await markUnitsNotChecked(iid, orgId, uncheckedUnits.map((u) => u.unitId), notCheckedReason, checkTechnician)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
      setSaving(false)
      return
    }
    setNotCheckedOpen(false)
    await runFinalize()
  }

  /** Sans réseau : la clôture est gardée sur l'appareil, finalisée au retour du réseau */
  function closeWithoutNetwork() {
    const userId = getOfflineUser()
    if (!userId || !intervention) {
      alert('Impossible de garder la clôture sur cet appareil. Réessayez avec du réseau.')
      return
    }
    queuePendingFinalize({
      userId,
      interventionId: iid,
      reference: intervention.reference,
      organizationId: orgId,
      organizationName: orgName,
      input: {
        checklist: byTypeToResponses(checklistByType),
        equipment_type: equipmentType ?? undefined,
        observations,
        nonconformities,
        conclusion,
        signed_by_name: signedBy,
        signature_data_url: signature,
        signature_status: signatureStatus,
        signature_note: signatureNote,
        photos,
      },
      completedAt: new Date().toISOString(),
      conformity: { isConform: conformity.isConform, anomalyCount: conformity.anomalyCount },
      autoSend: !!profile?.organizations?.auto_send_reports,
    })
    alert(
      `Rapport ${intervention.reference} clôturé sur l'appareil.\n\n`
      + 'Dès que le réseau revient, il est finalisé tout seul : PDF, visite suivante et envoi au client. '
      + 'Gardez l\'application ouverte un moment une fois revenu dans une zone qui capte.',
    )
    navigate('/planning')
  }

  async function runFinalize() {
    if (isOffline()) {
      closeWithoutNetwork()
      return
    }
    // Finalisation en ligne : une éventuelle clôture gardée sans réseau est remplacée
    removePendingFinalize(iid)
    setPendingClose(null)
    setSaving(true)
    setError(null)
    try {
      const saved = await finalizeReport(iid, orgId, {
        checklist: byTypeToResponses(checklistByType),
        equipment_type: equipmentType ?? undefined,
        observations,
        nonconformities,
        conclusion,
        signed_by_name: signedBy,
        signature_data_url: signature,
        signature_status: signatureStatus,
        signature_note: signatureNote,
        photos,
      })
      setReportId(saved.id)
      setCompletedAt(saved.completed_at)

      try {
        await setReportConformity(saved.id, conformity)
      } catch (conformityErr) {
        // Non bloquant : le portail retombe sur le calcul depuis la checklist
        console.error('Enregistrement de la conformité échoué', conformityErr)
      }

      let finalPdfUrl: string | null = null
      try {
        const newPdfUrl = await regeneratePdfFromCurrent()
        await setReportPdfUrl(saved.id, newPdfUrl)
        finalPdfUrl = newPdfUrl
      } catch (pdfErr) {
        console.error('Génération PDF échouée', pdfErr)
      }

      await setInterventionStatus(iid, 'terminee')
      // Administrateurs prévenus par mail (rapport terminé)
      notifyReportCompleted(iid)
      // Envoi automatique au client si activé (Paramètres → Notifications)
      if (profile?.organizations?.auto_send_reports && finalPdfUrl) {
        await autoSendReport(saved.id, finalPdfUrl).catch((err) => console.warn('Envoi automatique du rapport échoué', err))
      }
      navigate('/planning')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
      // Les équipements marqués non vérifiés sont déjà enregistrés : on recharge
      setUnitsReloadKey((k) => k + 1)
    } finally {
      setSaving(false)
    }
  }

  /** Envoi automatique du rapport aux destinataires « rapports » du client */
  async function autoSendReport(id: string, pdf: string) {
    if (!intervention) return
    await sendReportToClientRecipients({
      intervention,
      reportId: id,
      pdfUrl: pdf,
      organizationName: profile?.organizations?.name ?? '',
      isConform: conformity.isConform,
      anomalyCount: conformity.anomalyCount,
    })
  }

  /** Administrateur : ouvre une facture pré-remplie pour cette visite */
  async function handleInvoiceVisit() {
    if (!intervention) return
    setPreparingInvoice(true)
    try {
      setError(null)
      setInvoiceSeed(await buildVisitInvoiceSeed(intervention))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Facture impossible à préparer.')
    } finally {
      setPreparingInvoice(false)
    }
  }

  /** Administrateur : repasse le rapport finalisé en brouillon pour corriger une erreur */
  async function handleReopen() {
    if (!reportId) return
    const ok = window.confirm(
      'Rouvrir ce rapport pour le corriger ?\n\n'
      + 'Il repasse en brouillon et l\'intervention en cours. Une fois corrigé, finalisez-le à nouveau : le PDF sera refait.\n\n'
      + 'La signature du client est conservée. Si vous modifiez le résultat, pensez à prévenir le client.',
    )
    if (!ok) return
    setReopening(true)
    setError(null)
    try {
      const byName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null
      await reopenReport(reportId, iid, byName)
      setCompletedAt(null)
      setReopenedAt(new Date().toISOString())
      setReopenedBy(byName)
      setFlash('Rapport rouvert : corrigez-le puis cliquez sur « Finaliser ».')
      setTimeout(() => setFlash(null), 5000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Réouverture impossible.')
    } finally {
      setReopening(false)
    }
  }

  async function handleRegeneratePdf() {
    setGeneratingPdf(true)
    setError(null)
    setFlash(null)
    try {
      const newUrl = await regeneratePdfFromCurrent()
      if (reportId) {
        await setReportPdfUrl(reportId, newUrl)
        if (isCompleted) {
          await setReportConformity(reportId, conformity).catch((e) =>
            console.error('Enregistrement de la conformité échoué', e),
          )
        }
      }
      setPdfUrl(newUrl)
      setFlash('PDF généré.')
      setTimeout(() => setFlash(null), 2500)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur lors de la génération du PDF.')
    } finally {
      setGeneratingPdf(false)
    }
  }

  // Devis correctif : lignes de la checklist globale + anomalies relevées
  // équipement par équipement (titre, action), une ligne par anomalie.
  async function openCorrectiveQuote() {
    const lines = [...(quoteSeed?.lines ?? [])]
    try {
      const anomalies = await listAnomaliesForIntervention(iid)
      const units = await listEquipmentUnitsByIds(anomalies.map((a) => a.equipment_unit_id))
      const unitById = new Map(units.map((u) => [u.id, u]))
      for (const a of anomalies) {
        if (!ACTIVE_ANOMALY_STATUSES.includes(a.status)) continue
        const u = a.equipment_unit_id ? unitById.get(a.equipment_unit_id) : undefined
        const unitLabel = u ? `${EQUIPMENT_FAMILY_LABELS[u.family]} N°${u.serial_number}` : 'Équipement'
        lines.push({
          position: lines.length,
          description: `[${unitLabel}] ${a.title}${a.action ? ` — ${ANOMALY_ACTION_LABELS[a.action]}` : ''}`,
          quantity: 1,
          unit_price_ht: 0,
          vat_rate: 20,
        })
      }
    } catch (e) {
      console.error('Chargement des anomalies équipement échoué', e)
    }
    // Équipements à surveiller / réformer sans fiche anomalie : une ligne chacun
    if (lines.length === 0) {
      for (const u of unitAnomalyItems) {
        lines.push({
          position: lines.length,
          description: `[${u.label}] ${u.verdict === 'reformer' ? 'Équipement à réformer — Remplacement' : 'Équipement à traiter'}`,
          quantity: 1,
          unit_price_ht: 0,
          vat_rate: 20,
        })
      }
    }
    setQuoteSeedFull({
      client_id: intervention!.client_id ?? undefined,
      client_name: intervention!.client_name,
      intervention_id: iid,
      site_name: intervention!.site_name ?? undefined,
      site_address: intervention!.address ?? undefined,
      dossier_number: dossierNumber ?? undefined,
      notes: `Suite au rapport ${intervention!.reference} — anomalies à corriger.`,
      lines,
    })
    setQuoteOpen(true)
  }

  // correctiveSeed est déclaré plus haut (avant les early returns, règle des hooks)

  const scheduledLabel = intervention.scheduled_date
    ? format(new Date(intervention.scheduled_date), 'd MMMM yyyy', { locale: fr })
    : '—'

  // Rapport ouvert avant la visite (« Préparer ») : l'intervention n'est pas démarrée
  const notStarted = !isCompleted && (intervention.status === 'planifiee' || intervention.status === 'a_planifier')
  // Démarrée par erreur : annulable tant que rien n'est contrôlé ni finalisé
  const canCancelStart = !isCompleted && !reopenedAt && intervention.status === 'en_cours' && unitVerdicts.length === 0

  async function startOnSite() {
    if (isOffline()) {
      alert('Une connexion est nécessaire pour démarrer. Vous pouvez continuer à remplir le rapport en attendant.')
      return
    }
    setStartBusy(true)
    try {
      setIntervention(await setInterventionStatus(iid, 'en_cours'))
    } catch {
      alert('Impossible de démarrer. Vérifiez votre connexion et réessayez.')
    } finally {
      setStartBusy(false)
    }
  }

  async function cancelStart() {
    if (!window.confirm('Annuler le démarrage ? L’intervention redevient planifiée et l’heure d’arrivée notée est effacée.')) return
    setStartBusy(true)
    try {
      setIntervention(await cancelInterventionStart(iid))
    } catch {
      alert('Impossible d’annuler le démarrage. Vérifiez votre connexion et réessayez.')
    } finally {
      setStartBusy(false)
    }
  }
  const equipmentsLabel = formatEquipmentTypes(intervention.equipment_types)
  const isAdmin = (profile?.user_role ?? 'admin') === 'admin'

  if (intervention.status === 'terminee' && !reportId && !completedAt && !writeReportAnyway) {
    return (
      <>
        <div className="dash-top">
          <div>
            <div className="dash-title" style={{ display: 'flex', alignItems: 'center', gap: '.7rem' }}>
              Visite {intervention.reference}
              <span className="badge b-grn">Terminée</span>
            </div>
            <div className="dash-sub">
              {intervention.client_name}{intervention.site_name ? ` · ${intervention.site_name}` : ''} · {equipmentsLabel} · le {scheduledLabel}
            </div>
          </div>
          <div className="dash-acts">
            <Link to="/planning" className="btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ArrowLeft size={14} /> Planning
            </Link>
          </div>
        </div>
        {flash && <p className="text-grn text-sm" style={{ margin: '0 0 1rem' }}>{flash}</p>}
        {pendingClose && (
          <div style={{ margin: '0 0 1rem', padding: '.7rem .9rem', borderRadius: 10, background: '#FDF3E0', border: '1px solid #F2D49B', color: '#7A4A0C', fontSize: 14, lineHeight: 1.45 }}>
            <strong>Rapport clôturé sans réseau</strong> le {new Date(pendingClose.completedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} :
            il sera finalisé tout seul (PDF, envoi) dès le retour du réseau. Vous pouvez encore le modifier,
            puis toucher « Finaliser » pour mettre la clôture à jour.
            {pendingClose.lastError && <><br />Dernier essai : {pendingClose.lastError}</>}
          </div>
        )}
        <HistoricalVisitCard
          intervention={intervention}
          dossierNumber={dossierNumber}
          isAdmin={isAdmin}
          refreshKey={nextVisitRefresh}
          onWriteReport={() => setWriteReportAnyway(true)}
          onPlanNext={(date) => setNextVisitSeed({
            client_id: intervention.client_id ?? undefined,
            client_name: intervention.client_name,
            site_id: intervention.site_id ?? undefined,
            site_name: intervention.site_name ?? undefined,
            address: intervention.address ?? undefined,
            equipment_types: intervention.equipment_types as CreateInterventionInput['equipment_types'],
            scheduled_date: date,
            priority: 'reglementaire',
            intervention_type: 'preventive',
          })}
        />
        {nextVisitSeed && (
          <InterventionModal
            open
            onClose={() => setNextVisitSeed(null)}
            seed={nextVisitSeed}
            onChanged={() => {
              setNextVisitSeed(null)
              setNextVisitRefresh((n) => n + 1)
              setFlash('Visite planifiée.')
              setTimeout(() => setFlash(null), 3000)
            }}
          />
        )}
      </>
    )
  }

  return (
    <>
      <div className="dash-top">
        <div>
          <div className="dash-title" style={{ display: 'flex', alignItems: 'center', gap: '.7rem' }}>
            Rapport {intervention.reference}
            {isCompleted && (
              <span className="badge b-grn" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <CheckCircle2 size={11} /> Finalisé
              </span>
            )}
          </div>
          <div className="dash-sub">
            {intervention.client_name}
            {intervention.site_name && intervention.site_name !== intervention.client_name && <> · <strong>{intervention.site_name}</strong></>}
            {' '}· {equipmentsLabel} · prévu le {scheduledLabel}
            {dossierNumber && (
              <> · dossier{' '}
                {(profile?.user_role ?? 'admin') === 'admin'
                  ? <Link to={`/dossiers/${encodeURIComponent(dossierNumber)}`}><strong>{dossierNumber}</strong></Link>
                  : <strong>{dossierNumber}</strong>}
              </>
            )}
          </div>
          {interventionAddress(intervention) && (
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(interventionAddress(intervention))}`}
              target="_blank"
              rel="noreferrer"
              className="text-ink-2 text-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 4, textDecoration: 'none' }}
              title="Itinéraire"
            >
              <MapPin size={13} strokeWidth={2} /> {interventionAddress(intervention)}
            </a>
          )}
        </div>
        <div className="dash-acts">
          {pdfUrl && (
            <FileLink
              url={pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-sm acc"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Download size={14} /> Télécharger PDF
            </FileLink>
          )}
          <Link to="/planning" className="btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ArrowLeft size={14} /> Planning
          </Link>
        </div>
      </div>

      {notStarted && (
        <div
          className="text-sm"
          style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: '1rem', color: '#8A3D0E', background: '#FDF1E7', border: '1px solid #F0C9A6', borderRadius: 8, padding: '10px 14px' }}
        >
          <span>
            <strong>Intervention pas encore démarrée.</strong> Vous pouvez préparer le rapport ; l’heure d’arrivée sera notée quand vous démarrerez sur place.
          </span>
          <button type="button" className="btn-sm acc" onClick={() => void startOnSite()} disabled={startBusy}>
            {startBusy ? 'Démarrage…' : 'Je suis sur place'}
          </button>
        </div>
      )}
      {canCancelStart && (
        <p className="text-ink-3 text-xs" style={{ margin: '-.4rem 0 1rem' }}>
          Démarrée par erreur ?{' '}
          <button
            type="button"
            onClick={() => void cancelStart()}
            disabled={startBusy}
            style={{ background: 'none', border: 0, padding: 0, color: 'var(--ink2)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
          >
            Annuler le démarrage
          </button>
        </p>
      )}

      {/* Sélecteur d'équipement si l'intervention en a plusieurs (rapport sans contrôle appareil par appareil) */}
      {availableTypes.length > 1 && !unitMode && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-top">
            <span className="card-title">Équipement contrôlé dans ce rapport</span>
            <span className="text-ink-3 text-xs font-light">
              Chaque équipement a sa propre checklist, vos réponses sont conservées.
            </span>
          </div>
          <div className="equip-pills" style={{ marginTop: '.4rem' }}>
            {availableTypes.map((t) => {
              const doneCount = (checklistByType[t] ?? []).filter((r) => r.value).length
              const totalCount = visitItems(checklistCtx, t, visitDay).length
              const hasNok = (checklistByType[t] ?? []).some((r) => r.value === 'nok')
              return (
                <button
                  key={t}
                  type="button"
                  className={`equip-pill${equipmentType === t ? ' on' : ''}`}
                  onClick={() => setEquipmentType(t)}
                >
                  {EQUIPMENT_TYPES[t]}
                  <span className="equip-pill-count">
                    {doneCount}/{totalCount}
                  </span>
                  {hasNok && <span className="equip-pill-dot" title="Anomalie détectée" />}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Bandeau synthèse / conformité GLOBALE (tous types confondus) */}
      {(globalSummary.total > 0 || conformity.unitControlsActive) && (
        <div className={`report-summary ${
          conformity.isConform === true ? 'conform' :
          conformity.isConform === false ? 'non-conform' :
          'partial'
        }`}>
          <div className="report-summary-badge">
            {conformity.isConform === true && (
              <>
                <CheckCircle2 size={22} strokeWidth={2.2} />
                <span>CONFORME</span>
              </>
            )}
            {conformity.isConform === false && (
              <>
                <XCircle size={22} strokeWidth={2.2} />
                <span>NON CONFORME</span>
              </>
            )}
            {conformity.isConform === null && (
              <>
                <AlertTriangle size={22} strokeWidth={2.2} />
                <span>INCOMPLET</span>
              </>
            )}
          </div>
          <div className="report-summary-body">
            {conformity.isConform === true && (
              <div className="report-summary-title">
                {conformity.unitControlsActive
                  ? `Tous les équipements contrôlés sont conformes (${conformity.unitsChecked}).`
                  : `Tous les points de contrôle sont conformes (${globalSummary.okCount} OK${globalSummary.naCount > 0 ? ` · ${globalSummary.naCount} N/A` : ''}).`}
              </div>
            )}
            {conformity.isConform === false && (() => {
              const listed = [
                ...anomalies.map((a) => ({
                  tag: a.typeLabel,
                  label: a.label,
                  action: a.action ? RECOMMENDED_ACTION_LABEL[a.action as keyof typeof RECOMMENDED_ACTION_LABEL] : null,
                })),
                ...unitAnomalyItems.map((u) => ({
                  tag: u.label,
                  label: u.verdict === 'reformer' ? 'À réformer' : 'À traiter',
                  action: null,
                })),
              ]
              return (
                <>
                  <div className="report-summary-title">
                    {conformity.anomalyCount} anomalie{conformity.anomalyCount > 1 ? 's' : ''} détectée{conformity.anomalyCount > 1 ? 's' : ''}
                  </div>
                  <ul className="report-summary-list">
                    {listed.slice(0, 5).map((a, i) => (
                      <li key={i}>
                        <span className="text-ink-3 text-xs">[{a.tag}]</span> <strong>{a.label}</strong>
                        {a.action && <span className="report-anom-action"> · {a.action}</span>}
                      </li>
                    ))}
                    {listed.length > 5 && (
                      <li className="text-ink-3">… et {listed.length - 5} autre{listed.length - 5 > 1 ? 's' : ''}</li>
                    )}
                  </ul>
                </>
              )
            })()}
            {conformity.isConform === null && (
              <div className="report-summary-title">
                {conformity.unitControlsActive || unitMode
                  ? `${conformity.unitsChecked} / ${conformity.unitsTotal} équipements contrôlés`
                  : `${globalSummary.answered} / ${globalSummary.total} points renseignés`}
              </div>
            )}
          </div>
          {conformity.isConform === false && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {!isCompleted && (
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => setCorrectiveOpen(true)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
                >
                  <CalendarPlus size={13} strokeWidth={2} />
                  Planifier une intervention corrective
                </button>
              )}
              {conformity.anomalyCount > 0 && devisEnabled && (
                <button
                  type="button"
                  className="btn-sm acc"
                  onClick={() => void openCorrectiveQuote()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
                  title="Crée un devis pré-rempli avec les anomalies à corriger"
                >
                  <FileText size={13} strokeWidth={2} />
                  Créer un devis correctif
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Temps réellement passé (gérant) : planning et main-d'œuvre des devis */}
      {profile.user_role !== 'member' && limits.proFeatures && (
        <TimeSpentCard
          interventionId={iid}
          siteId={intervention.site_id}
          startedAt={intervention.started_at ?? null}
          completedAt={completedAt}
          plannedMinutes={intervention.duration_minutes}
          checkTimes={unitVerdicts.map((u) => u.checkedAt).filter((t): t is string => !!t)}
        />
      )}

      {/* Historique des rapports précédents — utile pour le tech sur place
          (a-t-on déjà signalé un problème ?) */}
      {!isCompleted && intervention.client_id && (
        <div style={{ marginBottom: '1rem' }}>
          <ReportHistoryList
            clientId={intervention.client_id}
            clientName={intervention.client_name}
            siteName={intervention.site_name}
            excludeReportId={reportId}
            limit={3}
            title={`Rapports précédents${intervention.site_name ? ` sur ${intervention.site_name}` : ` chez ${intervention.client_name}`}`}
            emptyMessage="Aucun rapport antérieur — c'est la première intervention enregistrée ici."
            hideIfEmpty
          />
        </div>
      )}

      {items.length === 0 && (
        <div className="card">
          <p className="text-ink-2 text-sm font-light">
            Aucun type d'équipement défini pour cette intervention. Allez l'éditer depuis le planning pour en ajouter.
          </p>
        </div>
      )}

      {/* Visite sans site enregistré : la rattacher (ou créer le site) pour contrôler appareil par appareil */}
      {!intervention.site_id && !isCompleted && (
        <AttachSiteCard
          organizationId={orgId}
          interventionId={iid}
          clientId={intervention.client_id}
          clientName={intervention.client_name ?? ''}
          defaultAddress={intervention.chantier_address ?? intervention.address}
          onAttached={(patch) => {
            setIntervention((prev) => (prev ? { ...prev, ...patch } : prev))
            setFlash(`Visite rattachée au site « ${patch.site_name} ». Ajoutez les appareils ci-dessous.`)
            setTimeout(() => setFlash(null), 5000)
          }}
        />
      )}

      {/* Contrôle par unité (ou inventaire au scan si le site n'a encore aucun équipement) */}
      <UnitBasedControls
        interventionId={iid}
        siteId={intervention.site_id}
        clientId={intervention.client_id}
        organizationId={orgId}
        technicianId={checkTechnician.technicianId}
        technicianName={checkTechnician.technicianName}
        readOnly={isCompleted}
        onVerdictsChange={setUnitVerdicts}
        onUncheckedChange={setUncheckedUnits}
        reloadKey={unitsReloadKey}
        scopeFamilies={scopeFamilies}
        scopeZoneIds={intervention.zone_ids ?? undefined}
      />

      {items.length > 0 && !showGlobalChecklist && (
        <div className="card">
          <div className="card-top">
            <span className="card-title">Checklist d'ensemble du site <span className="text-ink-3 text-xs font-light">(facultative)</span></span>
            <button type="button" className="btn-sm" onClick={() => setGlobalChecklistOpen(true)}>Afficher</button>
          </div>
          <p className="text-ink-3 text-sm font-light" style={{ margin: 0 }}>
            Le contrôle se fait appareil par appareil ci-dessus. Cette liste ne sert que pour des points communs au site.
          </p>
        </div>
      )}

      {items.length > 0 && showGlobalChecklist && (
        <div className="card">
          <div className="card-top">
            <span className="card-title">
              {unitMode ? 'Checklist d\'ensemble' : 'Checklist globale'} — {equipmentType ? EQUIPMENT_TYPES[equipmentType] : ''}
              {unitMode && <span className="text-ink-3 text-xs font-light"> (facultative)</span>}
            </span>
            <span className="text-ink-3 text-xs font-light">
              {summary.answered}/{summary.total} renseignés
            </span>
          </div>
          {unitMode && availableTypes.length > 1 && (
            <div className="equip-pills" style={{ margin: '.2rem 0 .8rem' }}>
              {availableTypes.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`equip-pill${equipmentType === t ? ' on' : ''}`}
                  onClick={() => setEquipmentType(t)}
                >
                  {EQUIPMENT_TYPES[t]}
                  <span className="equip-pill-count">
                    {(checklistByType[t] ?? []).filter((r) => r.value).length}/{visitItems(checklistCtx, t, visitDay).length}
                  </span>
                </button>
              ))}
            </div>
          )}
          <ChecklistSection
            items={items}
            responses={currentChecklist}
            onChange={(newResponses) => {
              if (!equipmentType) return
              setChecklistByType((prev) => ({
                ...prev,
                [equipmentType]: newResponses,
              }))
            }}
            organizationId={orgId}
            interventionId={iid}
            readOnly={isCompleted}
          />
        </div>
      )}

      {/* Moyens de secours du site : qui entretient chaque famille (page du rapport, pistes de devis) */}
      {intervention.site_id && siteRow && siteRow.id === intervention.site_id && (!isCompleted || countFilledSafety(parseSafetySystems(siteRow.safety_systems)) > 0) && (
        <SiteSafetyCard
          key={intervention.site_id}
          siteId={intervention.site_id}
          initial={siteRow.safety_systems}
          readOnly={isCompleted}
          onSaved={(systems) => setSiteRow((prev) => (prev ? { ...prev, safety_systems: systems } : prev))}
        />
      )}

      <div className="card" style={{ marginTop: '1rem' }}>
        <div className="card-top">
          <span className="card-title">Compte rendu du technicien</span>
          {!isCompleted && <span className="text-ink-3 text-xs font-light">Sur téléphone : le micro du clavier permet de dicter</span>}
        </div>
        <label className="report-text-label" htmlFor="report-observations">Observations et améliorations proposées</label>
        <textarea
          id="report-observations"
          value={observations}
          onChange={(e) => setObservations(e.target.value)}
          placeholder="Ex : remarques sur l'état du site, accès, améliorations à proposer, informations pour la prochaine visite…"
          disabled={isCompleted}
          className="report-textarea"
        />
        <label className="report-text-label" htmlFor="report-nonconformities">Non-conformités constatées</label>
        <textarea
          id="report-nonconformities"
          value={nonconformities}
          onChange={(e) => setNonconformities(e.target.value)}
          placeholder="Ex : porte coupe-feu du 2e étage maintenue ouverte par une cale ; plan d'évacuation absent au RDC…"
          disabled={isCompleted}
          className="report-textarea"
        />
        {!isCompleted && nonconformities.trim() && conformity.isConform === true && (
          <p className="text-ink-3 text-xs" style={{ margin: '4px 0 0' }}>
            Le rapport reste marqué conforme : si un équipement est en cause, passez-le aussi en « À traiter » ou « À réformer ».
          </p>
        )}
        <label className="report-text-label" htmlFor="report-conclusion">Conclusion</label>
        <textarea
          id="report-conclusion"
          value={conclusion}
          onChange={(e) => setConclusion(e.target.value)}
          placeholder="Ex : installations en état de fonctionner, sous réserve du remplacement de l'extincteur EXT-02."
          disabled={isCompleted}
          className="report-textarea"
        />
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <div className="card-top">
          <span className="card-title">Signature client sur place</span>
        </div>

        {/* Choix du statut signature (P1) */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: '0.9rem' }}>
          {(['signed', 'client_absent', 'client_refused', 'not_required'] as const).map((s) => (
            <button
              key={s}
              type="button"
              className={`filter-pill${signatureStatus === s ? ' on' : ''}`}
              onClick={() => setSignatureStatus(s)}
              disabled={isCompleted}
            >
              {s === 'signed' && '✓ '}
              {s === 'client_absent' && '⊘ '}
              {s === 'client_refused' && '✗ '}
              {s === 'not_required' && '– '}
              {SIGNATURE_STATUS_LABELS[s]}
            </button>
          ))}
        </div>

        {/* Cas normal : nom + pad de signature */}
        {(signatureStatus === 'signed' || signatureStatus === 'pending') && (
          <>
            <input
              type="text"
              value={signedBy}
              onChange={(e) => setSignedBy(e.target.value)}
              placeholder="Nom du responsable signataire"
              disabled={isCompleted}
              className="report-input"
              style={{ marginBottom: '1rem' }}
            />
            <SignaturePad
              value={signature}
              onChange={setSignature}
              readOnly={isCompleted}
            />
          </>
        )}

        {/* Cas alternatif : motif obligatoire (refus / absence / non requis) */}
        {(signatureStatus === 'client_absent'
          || signatureStatus === 'client_refused'
          || signatureStatus === 'not_required') && (
          <div>
            <label
              style={{
                display: 'block',
                fontSize: 12.5,
                fontWeight: 600,
                color: 'var(--ink2)',
                marginBottom: 6,
              }}
            >
              {signatureStatus === 'client_absent' && 'Motif d\'absence du client'}
              {signatureStatus === 'client_refused' && 'Motif du refus de signature'}
              {signatureStatus === 'not_required' && 'Raison de non-requérence'}
              {(signatureStatus === 'client_absent' || signatureStatus === 'client_refused') && (
                <span style={{ color: 'var(--red, #A83A3A)', marginLeft: 4 }}>*</span>
              )}
            </label>
            <textarea
              rows={3}
              value={signatureNote}
              onChange={(e) => setSignatureNote(e.target.value)}
              placeholder={
                signatureStatus === 'client_absent'
                  ? 'Ex : client parti avant la fin de l\'intervention, absent au poste convenu, injoignable au téléphone…'
                  : signatureStatus === 'client_refused'
                    ? 'Ex : refus verbal du représentant client (motif à préciser). Un exemplaire du rapport lui a été laissé.'
                    : 'Ex : contrat cadre annuel, régie interne, intervention sur site sans représentant.'
              }
              disabled={isCompleted}
              className="report-textarea"
            />
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--ink3)',
                marginTop: 6,
                lineHeight: 1.4,
              }}
            >
              Ce texte apparaîtra dans le PDF à la place de la signature. Il vaut
              trace formelle du contexte pour couvrir une éventuelle contestation
              ultérieure du client.
            </div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: '1rem' }}>
        <div className="card-top">
          <span className="card-title">Photos complémentaires</span>
          {photos.length > 0 && (
            <span className="text-ink-3 text-xs font-light">{photos.length} photo{photos.length > 1 ? 's' : ''}</span>
          )}
        </div>
        <p className="text-ink-3 text-xs font-light" style={{ marginTop: '-.4rem', marginBottom: '.8rem' }}>
          Photos globales du site ou de contexte. Les photos d'anomalies sont gérées directement sur chaque ligne de la checklist.
        </p>
        <PhotoUploader
          photos={photos}
          onChange={setPhotos}
          organizationId={orgId}
          interventionId={iid}
          readOnly={isCompleted}
        />
      </div>

      {error && (
        <p className="text-red text-sm" style={{ marginTop: '1rem' }}>Erreur : {error}</p>
      )}

      {flash && (
        <p className="text-grn text-sm" style={{ marginTop: '1rem' }}>{flash}</p>
      )}

      {!isCompleted && reopenedAt && (
        <p className="text-sm" style={{ marginTop: '1rem', color: '#8A3D0E', background: '#FDF1E7', border: '1px solid #F0C9A6', borderRadius: 8, padding: '8px 12px' }}>
          Rapport rouvert pour correction le {format(new Date(reopenedAt), 'd MMMM yyyy à HH:mm', { locale: fr })}
          {reopenedBy ? ` par ${reopenedBy}` : ''}. Pensez à le finaliser à nouveau.
        </p>
      )}

      {!isCompleted && (
        <div style={{ display: 'flex', gap: '.7rem', marginTop: '1.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" className="btn-sm" onClick={() => void handleSaveDraft()} disabled={saving}>
            {saving ? 'Enregistrement…' : 'Enregistrer brouillon'}
          </button>
          <button type="button" className="btn-sm acc" onClick={() => void handleFinalize()} disabled={saving}>
            {saving ? 'Finalisation + PDF…' : 'Finaliser + générer PDF'}
          </button>
        </div>
      )}

      {isCompleted && (
        <div style={{ display: 'flex', gap: '.7rem', marginTop: '1.5rem', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <p className="text-ink-3 text-xs font-light" style={{ margin: 0 }}>
              {fromPaper
                ? `Rapport papier du ${format(new Date(completedAt!), 'd MMMM yyyy', { locale: fr })}, repris dans Firovia.`
                : `Ce rapport a été finalisé le ${format(new Date(completedAt!), 'd MMMM yyyy à HH:mm', { locale: fr })}.`}
            </p>
            {sentAt && sentToEmail && (
              <p className="text-grn text-xs" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Mail size={11} strokeWidth={2} />
                Envoyé à {sentToEmail} le {format(new Date(sentAt), 'd MMMM à HH:mm', { locale: fr })}
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
            {facturesEnabled && !intervention.contract_id && visitInvoice !== undefined && (
              visitInvoice ? (
                <Link
                  to={`/factures?open=${visitInvoice.id}`}
                  className="btn-sm"
                  title="Facture de cette visite"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Receipt size={13} /> Facture {visitInvoice.reference}
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => void handleInvoiceVisit()}
                  disabled={preparingInvoice}
                  title="Créer la facture de cette visite"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Receipt size={13} /> {preparingInvoice ? 'Préparation…' : 'Facturer la visite'}
                </button>
              )
            )}
            {conformity.isConform === false && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => setCorrectiveOpen(true)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <CalendarPlus size={13} /> Planifier une correction
              </button>
            )}
            {(profile?.user_role ?? 'admin') === 'admin' && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => void handleReopen()}
                disabled={reopening}
                title="Repasser le rapport en brouillon pour corriger une erreur"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <RotateCcw size={13} /> {reopening ? 'Réouverture…' : 'Rouvrir le rapport'}
              </button>
            )}
            <button
              type="button"
              className="btn-sm"
              onClick={() => void handleRegeneratePdf()}
              disabled={generatingPdf}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <FileText size={14} />
              {generatingPdf ? 'Génération…' : pdfUrl ? 'Régénérer le PDF' : 'Générer le PDF'}
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => void handleFullPdf()}
              disabled={!!fullPdfBusy}
              title="Le rapport et toutes les photos de la visite (repérage, contrôles, anomalies), appareil par appareil"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Images size={14} />
              {fullPdfBusy ?? 'PDF complet avec photos'}
            </button>
            {fullPdfUrl && !fullPdfBusy && (
              <FileLink
                url={fullPdfUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-sm acc"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}
              >
                <Download size={13} /> PDF complet
              </FileLink>
            )}
            {workOrder?.sent_at && (
              <p className="text-ink-3 text-xs" style={{ flexBasis: '100%', textAlign: 'right', margin: 0 }}>
                Bon d'intervention envoyé le {format(new Date(workOrder.sent_at), "d MMMM yyyy 'à' HH'h'mm", { locale: fr })}
                {workOrder.sent_to ? ` à ${workOrder.sent_to}` : ''}
              </p>
            )}
            {fullPdfError && !fullPdfBusy && (
              <p className="text-red text-sm" style={{ flexBasis: '100%', textAlign: 'right', margin: 0 }}>{fullPdfError}</p>
            )}
            {reportId && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => setWorkOrderOpen(true)}
                title="Une page signée par le client : heures, travaux faits et travaux restants"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <ClipboardSignature size={14} /> {workOrder?.pdf_url ? 'Refaire le bon d\'intervention' : 'Bon d\'intervention'}
              </button>
            )}
            {workOrder?.pdf_url && (
              <FileLink
                url={workOrder.pdf_url}
                target="_blank"
                rel="noreferrer"
                className="btn-sm acc"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}
              >
                <Download size={13} /> Bon d'intervention
              </FileLink>
            )}
            {workOrder?.pdf_url && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => setWorkOrderSendOpen(true)}
                title="Envoyer le bon d'intervention au client, en pièce jointe"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Mail size={13} strokeWidth={2} />
                {workOrder.sent_at ? 'Renvoyer le bon' : 'Envoyer le bon'}
              </button>
            )}
            <button
              type="button"
              className="btn-sm acc"
              onClick={() => setSendOpen(true)}
              disabled={!pdfUrl}
              title={pdfUrl ? 'Envoyer le rapport au client' : 'Générez le PDF d\'abord'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Mail size={13} strokeWidth={2} />
              {sentAt ? 'Renvoyer au client' : 'Envoyer au client'}
            </button>
          </div>
        </div>
      )}

      {/* Modale intervention corrective */}
      {correctiveOpen && correctiveSeed && (
        <InterventionModal
          open={correctiveOpen}
          onClose={() => setCorrectiveOpen(false)}
          seed={correctiveSeed}
          onChanged={() => {
            setCorrectiveOpen(false)
            setFlash('Intervention corrective créée.')
            setTimeout(() => setFlash(null), 3000)
          }}
        />
      )}

      {/* Fenêtre « équipements non contrôlés » avant la finalisation */}
      {notCheckedOpen && uncheckedUnits && uncheckedUnits.length > 0 && (
        <div className="overlay open">
          <div className="modal" style={{ maxWidth: 560 }}>
            <div className="modal-head">
              <span className="modal-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={16} strokeWidth={2} />
                Équipements non contrôlés
              </span>
              <button type="button" className="modal-x" onClick={() => setNotCheckedOpen(false)} disabled={saving} aria-label="Fermer">×</button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <p className="text-ink-2 text-sm font-light" style={{ margin: 0 }}>
                <strong>{uncheckedUnits.length} équipement{uncheckedUnits.length > 1 ? 's' : ''}</strong> prévu{uncheckedUnits.length > 1 ? 's' : ''} dans
                cette visite {uncheckedUnits.length > 1 ? 'n\'ont' : 'n\'a'} pas été contrôlé{uncheckedUnits.length > 1 ? 's' : ''} :
              </p>
              <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {groupUncheckedByFamily(uncheckedUnits).map((g) => (
                  <li key={g.label} className="text-sm">
                    <strong>{g.label} ({g.serials.length})</strong>
                    <span className="text-ink-2 font-light">
                      {' : '}{g.serials.slice(0, 15).map(unitNumber).join(', ')}
                      {g.serials.length > 15 ? ` et ${g.serials.length - 15} autres` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-ink-2 text-sm font-light" style={{ margin: 0 }}>
                Contrôlez-les avant de finaliser, ou indiquez pourquoi ils n'ont pas été vus : ils figureront
                comme <strong>non vérifiés</strong> sur le rapport et leur échéance ne sera pas repoussée.
              </p>
              <div className="fg">
                <label>Motif</label>
                <select value={notCheckedReason} onChange={(e) => setNotCheckedReason(e.target.value)} disabled={saving}>
                  {NOT_CHECKED_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <div className="modal-foot">
                <button type="button" className="mf out" onClick={() => setNotCheckedOpen(false)} disabled={saving}>
                  Revenir au contrôle
                </button>
                <button type="button" className="mf prim" onClick={() => void handleConfirmNotChecked()} disabled={saving}>
                  {saving ? 'Finalisation…' : 'Marquer non vérifiés et finaliser'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fenêtre « qui a réalisé la visite ? » avant la finalisation */}
      {techPickOpen && activeTechs && (
        <div className="overlay open">
          <div className="modal" style={{ maxWidth: 480 }}>
            <div className="modal-head">
              <span className="modal-title">Qui a réalisé cette visite ?</span>
              <button type="button" className="modal-x" onClick={() => setTechPickOpen(false)} disabled={techPickSaving} aria-label="Fermer">×</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <p className="text-ink-2 text-sm font-light" style={{ margin: 0 }}>
                Pour finaliser le rapport, la visite doit être attribuée à un technicien actif : son nom figure sur le
                rapport envoyé au client.
              </p>
              {activeTechs.length === 0 ? (
                <p className="text-ink-2 text-sm font-light" style={{ margin: 0 }}>
                  Aucun technicien actif pour l'instant. Ajoutez-le d'abord dans{' '}
                  <Link to="/techniciens">Techniciens</Link>, puis revenez finaliser.
                </p>
              ) : (
                <div className="fg">
                  <label>Technicien</label>
                  <select value={techPickId} onChange={(e) => setTechPickId(e.target.value)} disabled={techPickSaving}>
                    {activeTechs.map((t) => (
                      <option key={t.id} value={t.id}>{technicianFullName(t)}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="modal-foot">
                <button type="button" className="mf out" onClick={() => setTechPickOpen(false)} disabled={techPickSaving}>
                  Annuler
                </button>
                {activeTechs.length > 0 && (
                  <button type="button" className="mf prim" onClick={() => void handleConfirmTechnician()} disabled={techPickSaving || !techPickId}>
                    {techPickSaving ? 'Enregistrement…' : 'Attribuer la visite'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bon d'intervention */}
      {workOrderOpen && reportId && intervention && (
        <WorkOrderModal
          intervention={intervention}
          reportId={reportId}
          equipmentTypes={availableTypes}
          initial={workOrder}
          reportSignature={signatureStatus === 'signed' && signature ? { name: signedBy.trim(), dataUrl: signature } : null}
          completedAt={completedAt}
          organizationId={orgId}
          organizationName={orgName}
          createdByName={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null}
          onClose={() => setWorkOrderOpen(false)}
          onSaved={(wo) => {
            setWorkOrder(wo)
            setWorkOrderOpen(false)
            setFlash(`Bon d'intervention prêt${intervention.dossier_number?.trim() ? ', rangé aussi dans le dossier' : ''}.`)
          }}
        />
      )}

      {/* Envoi du bon d'intervention au client */}
      {reportId && intervention && workOrder?.pdf_url && (
        <SendToClientModal
          open={workOrderSendOpen}
          onClose={() => setWorkOrderSendOpen(false)}
          reportId={reportId}
          pdfUrl={workOrder.pdf_url}
          reference={intervention.reference}
          clientId={intervention.client_id}
          clientName={intervention.client_name}
          equipmentLabel={formatEquipmentTypes(intervention.equipment_types)}
          organizationName={orgName}
          scheduledDate={intervention.scheduled_date}
          isConform={null}
          nokCount={0}
          previousEmail={workOrder.sent_to ?? sentToEmail}
          variant={(() => {
            const visitDay = completedAt ?? intervention.scheduled_date
            const dayLabel = visitDay ? ` du ${format(new Date(visitDay), 'd MMMM yyyy', { locale: fr })}` : ''
            return {
              title: 'Envoyer le bon d’intervention au client',
              intro: 'Le bon d’intervention part en pièce jointe (PDF), au nom de votre entreprise. Si le client répond, sa réponse arrive sur votre adresse.',
              subject: `Bon d'intervention ${intervention.reference} — ${formatEquipmentTypes(intervention.equipment_types)}`,
              body: `Bonjour,\n\nSuite à notre intervention${dayLabel} chez ${intervention.client_name}, vous trouverez ci-joint le bon d'intervention.\n\nJe reste à votre disposition pour toute question.\n\nCordialement,\n${orgName}`,
              markSent: async (to: string) => {
                setWorkOrder(await markWorkOrderSent(reportId, workOrder, to))
              },
            }
          })()}
          onSent={() => {
            setFlash('Bon d’intervention envoyé.')
            setTimeout(() => setFlash(null), 2500)
          }}
        />
      )}

      {/* Modale envoi au client */}
      {reportId && intervention && (
        <SendToClientModal
          open={sendOpen}
          onClose={() => setSendOpen(false)}
          reportId={reportId}
          pdfUrl={pdfUrl}
          reference={intervention.reference}
          clientId={intervention.client_id}
          clientName={intervention.client_name}
          equipmentLabel={equipmentType ? EQUIPMENT_TYPES[equipmentType] : formatEquipmentTypes(intervention.equipment_types)}
          organizationName={orgName}
          scheduledDate={intervention.scheduled_date}
          isConform={conformity.isConform}
          nokCount={conformity.anomalyCount}
          previousEmail={sentToEmail}
          onSent={() => {
            setSentToEmail((prev) => prev) // le modal rappelle avec l'email ; on rafraîchit via re-fetch
            // Simple refresh des infos d'envoi depuis la DB
            void (async () => {
              const { data } = await supabase
                .from('reports')
                .select('sent_to_email, sent_at')
                .eq('id', reportId)
                .maybeSingle()
              if (data) {
                setSentToEmail((data as { sent_to_email: string | null }).sent_to_email)
                setSentAt((data as { sent_at: string | null }).sent_at)
              }
            })()
            setFlash('Rapport marqué comme envoyé.')
            setTimeout(() => setFlash(null), 2500)
          }}
        />
      )}

      {/* Modale création devis correctif (pré-rempli depuis les anomalies) */}
      {invoiceSeed && (
        <InvoiceModal
          open
          onClose={() => setInvoiceSeed(null)}
          seed={invoiceSeed}
          notice={`Facture de la visite ${intervention.reference} : complétez les prix (ou ajoutez des articles du catalogue), puis créez la facture.`}
          onSaved={() => {
            if (interventionId) void findVisitInvoice(interventionId).then(setVisitInvoice).catch(() => {})
          }}
        />
      )}

      {quoteOpen && quoteSeedFull && (
        <QuoteModal
          open={quoteOpen}
          onClose={() => setQuoteOpen(false)}
          seed={quoteSeedFull}
          onSaved={() => {
            setQuoteOpen(false)
            setFlash('Devis correctif créé.')
            setTimeout(() => setFlash(null), 3000)
          }}
        />
      )}
    </>
  )
}
