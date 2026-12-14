import { pdfSafe } from './pdfText'
import { pdfPhotoSrc } from '../../../shared/lib/privateFiles'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import {
  ANOMALY_ACTION_LABELS,
  ANOMALY_PRIORITY_LABELS,
  ANOMALY_STATUS_LABELS,
} from '../../anomalies/schemas'
import type { Anomaly } from '../../anomalies/schemas'
import {
  EQUIPMENT_TYPES,
  formatEquipmentTypes,
} from '../../../shared/constants/interventions'
import type { EquipmentType } from '../../../shared/constants/interventions'
import { EQUIPMENT_FAMILIES } from '../../equipment/schemas'
import { SITE_SAFETY_PDF_INTRO, SITE_SAFETY_PDF_NOTE, SITE_SAFETY_PDF_TITLE } from '../../equipment/siteSafety'
import type { SiteSafetyPdfRow } from '../../equipment/siteSafety'
import type { InvoicingSettings } from '../../parametres/api'
import { PdfLogo } from '../../parametres/pdf/PdfLogo'
import { clientInfoLines } from './clientInfo'
import type { ReportClientInfo } from './clientInfo'
import { FullPhotosPages } from './FullPhotosPages'
import type { FullPhotoGroup } from './FullPhotosPages'
import { technicianLabel } from '../../planning/schemas'
import type { Intervention } from '../../planning/schemas'
import type { ChecklistItem } from '../checklists'
import { computeConformity } from '../conformity'
import {
  RECOMMENDED_ACTION_LABEL,
  computeReportSummary,
  decodeChecklistId,
  responsesToByType,
} from '../schemas'
import type { ChecklistResponse, Report } from '../schemas'

// ─── Helpers date safe ───────────────────────────────────────────────
// Un rapport peut contenir des dates mal formées (start_time "HH:MM" seul,
// scheduled_date null, due_date invalide). new Date(bad) donne Invalid Date
// puis date-fns format() lance RangeError "Invalid time value" qui crash tout
// le PDF. Ces helpers filtrent les cas invalides pour toujours retourner un
// Date valide ou null.

function safeParseDate(input: string | null | undefined): Date | null {
  if (!input) return null
  const s = String(input).trim()
  if (!s) return null
  const d = new Date(s)
  if (isNaN(d.getTime())) return null
  return d
}

/**
 * Combine intervention.scheduled_date (YYYY-MM-DD ou ISO) et
 * intervention.start_time (HH:MM ou ISO) pour produire des Date valides.
 */
function safeInterventionTimings(intervention: Intervention): {
  start: Date
  end: Date | null
} | null {
  if (!intervention.start_time) return null
  const st = String(intervention.start_time).trim()
  if (!st) return null

  let start: Date | null = null

  // Cas 1 : format "HH:MM" ou "HH:MM:SS" seul → combiner avec scheduled_date
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(st)) {
    const dateStr =
      intervention.scheduled_date?.split('T')[0]
      ?? new Date().toISOString().split('T')[0]
    const timeStr = st.length === 5 ? `${st}:00` : st
    start = safeParseDate(`${dateStr}T${timeStr}`)
  } else {
    // Cas 2 : format ISO complet
    start = safeParseDate(st)
  }

  if (!start) return null

  const end = intervention.duration_minutes
    ? new Date(start.getTime() + intervention.duration_minutes * 60_000)
    : null

  return { start, end }
}

const colors = {
  ink: '#1C2130',
  ink2: '#5A6070',
  ink3: '#9AA0AE',
  acc: '#3A5CA8',
  grn: '#2E7D5E',
  grnLt: '#D4EDE5',
  red: '#A83A3A',
  redLt: '#F0DADA',
  org: '#C45A1A',
  orgLt: '#F4D9BF',
  gry: '#6B7A8D',
  gryLt: '#DDE2EA',
  border: '#E6E8EC',
  borderLight: '#F2F3F5',
  bg: '#F8F9FB',
}

const styles = StyleSheet.create({
  page: {
    padding: 36,
    paddingBottom: 50,
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: colors.ink,
    lineHeight: 1.4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: 18,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.ink,
  },
  orgName: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
  },
  headerMeta: {
    alignItems: 'flex-end',
  },
  reportLabel: {
    fontSize: 8,
    color: colors.ink3,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 2,
  },
  reportRef: {
    fontSize: 13,
    fontFamily: 'Helvetica-Bold',
    color: colors.acc,
  },
  // Synthèse
  summaryBox: {
    backgroundColor: colors.bg,
    padding: 10,
    borderRadius: 4,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftStyle: 'solid',
  },
  summaryBoxNonConform: {
    borderLeftColor: colors.red,
    backgroundColor: colors.redLt,
  },
  summaryBoxConform: {
    borderLeftColor: colors.grn,
    backgroundColor: colors.grnLt,
  },
  summaryTitle: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 11,
    marginBottom: 4,
  },
  summaryItem: {
    fontSize: 9,
    marginTop: 2,
  },
  section: {
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: colors.acc,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom: 6,
  },
  infoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  infoItemHalf: {
    width: '50%',
    marginBottom: 6,
    paddingRight: 4,
  },
  infoItemFull: {
    width: '100%',
    marginBottom: 6,
  },
  infoLabel: {
    fontSize: 7,
    color: colors.ink3,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
  },
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 0.5,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.border,
  },
  checklistLabel: {
    flex: 1,
    fontSize: 10,
    color: colors.ink,
    paddingRight: 10,
  },
  badge: {
    width: 42,
    paddingVertical: 3,
    paddingHorizontal: 2,
    textAlign: 'center',
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    borderRadius: 3,
  },
  badgeOk: { backgroundColor: colors.grnLt, color: colors.grn },
  badgeNok: { backgroundColor: colors.redLt, color: colors.red },
  badgeNa: { backgroundColor: colors.gryLt, color: colors.gry },
  badgeEmpty: { backgroundColor: colors.borderLight, color: colors.ink3 },
  // Détail NOK : action + note + photos
  nokDetailBlock: {
    backgroundColor: colors.redLt,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: colors.red,
    padding: 8,
    marginTop: 4,
    marginBottom: 8,
  },
  nokLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9,
    color: colors.red,
    marginBottom: 3,
  },
  nokText: {
    fontSize: 9,
    marginBottom: 2,
  },
  nokActionBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.red,
    color: '#FFFFFF',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 2,
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  nokPhotos: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 4,
  },
  nokPhoto: {
    width: 110,
    height: 80,
    objectFit: 'cover',
    marginRight: 4,
    marginBottom: 4,
    borderRadius: 2,
  },
  observations: {
    fontSize: 10,
    backgroundColor: colors.bg,
    padding: 10,
    borderRadius: 4,
    lineHeight: 1.5,
  },
  photosGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  photo: {
    width: 150,
    height: 112,
    objectFit: 'cover',
    marginRight: 8,
    marginBottom: 8,
    borderRadius: 3,
  },
  signatureBox: {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.border,
    borderRadius: 4,
    padding: 10,
    minHeight: 90,
  },
  signatureName: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 10,
    marginBottom: 6,
  },
  signatureImage: {
    maxHeight: 70,
    objectFit: 'contain',
  },
  footer: {
    position: 'absolute',
    bottom: 18,
    left: 36,
    right: 36,
    fontSize: 7,
    color: colors.ink3,
    textAlign: 'center',
    paddingTop: 6,
    borderTopWidth: 0.5,
    borderTopStyle: 'solid',
    borderTopColor: colors.border,
  },
  // ─── Registre APSAD nominatif ───
  unitStatsRow: {
    flexDirection: 'row',
    marginBottom: 10,
    gap: 6,
  },
  unitStatChip: {
    flexGrow: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 4,
    borderWidth: 0.5,
    borderStyle: 'solid',
  },
  unitStatLabel: {
    fontSize: 7,
    color: colors.ink3,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  unitStatValue: {
    fontSize: 14,
    fontFamily: 'Helvetica-Bold',
    marginTop: 2,
  },
  regFamilyHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 10,
    marginBottom: 4,
  },
  regFamilyTitle: {
    fontSize: 9.5,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
  },
  regFamilyCounts: {
    fontSize: 7.5,
    color: colors.ink2,
    marginLeft: 6,
  },
  regTable: {
    borderWidth: 0.5,
    borderStyle: 'solid',
    borderColor: colors.border,
  },
  regRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.border,
  },
  regRowLast: {
    borderBottomWidth: 0,
  },
  regRowHead: {
    backgroundColor: colors.bg,
  },
  regCell: {
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRightWidth: 0.5,
    borderRightStyle: 'solid',
    borderRightColor: colors.border,
    fontSize: 8,
  },
  regCellHead: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 7,
    color: colors.ink2,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  regCellLast: {
    borderRightWidth: 0,
  },
  regVerdictConforme: { color: colors.grn },
  regVerdictSurveiller: { color: colors.org },
  regVerdictReformer: { color: colors.red, fontFamily: 'Helvetica-Bold' },
  regVerdictNonVerifie: { color: colors.ink3, fontStyle: 'italic' },
})

const BADGE_LABELS: Record<string, string> = { ok: 'OK', nok: 'NOK', na: 'N/A' }

export type ReportPdfSection = {
  type: string              // 'extincteurs', 'ria', etc.
  label: string             // 'Extincteurs', 'RIA', etc.
  items: ChecklistItem[]    // items de checklist du type
  responses: ChecklistResponse[] // réponses (avec id sans préfixe)
}

/** Une anomalie enrichie pour le PDF, avec les infos d'unité résolues. */
export type AnomalyPdfEntry = {
  anomaly: Anomaly
  unitSerial: string | null
  unitFamilyLabel: string | null
  unitSubtype: string | null
  unitImplantation: string | null
  unitZoneName: string | null
}

/** Une ligne du registre APSAD nominatif. Préparée par le caller. */
export type UnitReportEntry = {
  unitSerial: string
  zoneName: string | null
  parentZone: string | null
  implantation: string | null
  /** Famille (extincteurs, ria…) : le registre est découpé par famille */
  family?: string
  familyLabel: string
  subtype: string | null
  brand: string | null
  installYear: number | null
  verdict: 'non_verifie' | 'conforme' | 'surveiller' | 'reformer'
  verdictLabel: string
  observation: string | null
  /** Opérations réalisées (libellés), « Vérification » par défaut */
  operations?: string[]
  /** Type pour le récapitulatif du parc : agent et capacité, sinon le type saisi */
  recapType?: string
  /** Détail checklist de l'unité (absent pour les appels legacy). */
  checkedCount?: number
  totalItems?: number
  naItems?: string[]
  uncheckedItems?: string[]
  /** Nom de la liste de contrôle utilisée et ses points (rapport compact : « points contrôlés ») */
  listName?: string
  pointLabels?: string[]
}

export type ReportPdfProps = Props

type Props = {
  intervention: Intervention
  report: Report
  sections: ReportPdfSection[]
  organizationName: string
  /** Contrôles unitaires (Slice E). Optionnel : si vide, la section n'apparaît pas. */
  unitEntries?: UnitReportEntry[]
  /** Identité juridique de l'entreprise intervenante (SIRET, adresse, etc.). Optionnel. */
  settings?: InvoicingSettings | null
  /** Anomalies persistantes (Slice M6) — remplace le résumé auto si fourni. */
  anomalyEntries?: AnomalyPdfEntry[]
  /** Anomalies encore ouvertes, signalées lors de visites précédentes du site (rapport compact) */
  previousAnomalyEntries?: AnomalyPdfEntry[]
  /** Type d'intervention affiché dans le bandeau (Préventive/Corrective/…). */
  interventionType?: string | null
  /** Date de la prochaine intervention planifiée (ISO date). */
  nextInterventionDate?: string | null
  /** N° client de la fiche client (si renseigné). */
  clientNumber?: string | null
  /** Coordonnées du client (fiche client) : nom, adresse, téléphone, mail, SIRET */
  clientInfo?: ReportClientInfo | null
  /** PDF complet : toutes les photos de la visite en annexe, par équipement */
  fullPhotos?: FullPhotoGroup[]
  /** N° de dossier du site (si renseigné). */
  dossierNumber?: string | null
  /** Moyens de secours du site : qui entretient chaque famille (si renseigné) */
  siteSafety?: SiteSafetyPdfRow[]
}

/** Rapport PDF standard (textes nettoyés pour la police du PDF : « CO₂ »…) */
export function ReportPdf(props: Props) {
  return <ReportPdfContent {...pdfSafe(props)} />
}

function ReportPdfContent({
  intervention, report, sections, organizationName,
  unitEntries, settings, anomalyEntries,
  interventionType, nextInterventionDate, clientNumber, dossierNumber, clientInfo, fullPhotos, siteSafety,
}: Props) {
  const interventionEquipsLabel = formatEquipmentTypes(intervention.equipment_types)

  const dateLabel = (() => {
    const d = safeParseDate(intervention.started_at || intervention.scheduled_date)
    return d ? format(d, 'd MMMM yyyy', { locale: fr }) : '—'
  })()
  const completedLabel = (() => {
    const d = safeParseDate(report.completed_at)
    return d ? format(d, "d MMMM yyyy 'à' HH:mm", { locale: fr }) : '—'
  })()
  // Rapport papier repris : la date seule (l'heure de saisie n'a pas de sens)
  const completedDay = (() => {
    const d = safeParseDate(report.completed_at)
    return d ? format(d, 'd MMMM yyyy', { locale: fr }) : '—'
  })()

  // Si `sections` est vide (ex: rapport legacy, ou appel direct avec ancien format),
  // on reconstitue depuis report.checklist.
  let effectiveSections = sections
  if (effectiveSections.length === 0 && report.checklist.length > 0) {
    // Legacy : on essaye de décoder au moins quelque chose
    const byType = responsesToByType(report.checklist, report.equipment_type)
    effectiveSections = Object.entries(byType).map(([t, responses]) => ({
      type: t,
      label: EQUIPMENT_TYPES[t as EquipmentType] ?? t,
      items: [], // pas de liste connue — on affiche juste les réponses par id
      responses,
    }))
    // Dans ce cas, on préfère utiliser les id comme labels
  }

  // Calculs globaux (tous les équipements)
  let totalItems = 0
  let okCount = 0
  let nokCount = 0
  let naCount = 0
  type AnomalyLine = { label: string; action?: string; note?: string; photos: { path: string; url: string }[]; reason?: string; typeLabel: string }
  const anomalies: AnomalyLine[] = []
  for (const sec of effectiveSections) {
    totalItems += sec.items.length || sec.responses.length
    for (const it of sec.items.length > 0 ? sec.items : sec.responses) {
      const r = sec.items.length > 0
        ? sec.responses.find((x) => x.id === (it as ChecklistItem).id)
        : (it as ChecklistResponse)
      if (!r) continue
      if (r.value === 'ok') okCount++
      else if (r.value === 'nok') {
        nokCount++
        const label =
          sec.items.length > 0
            ? (it as ChecklistItem).label
            : decodeChecklistId((it as ChecklistResponse).id)[1]
        anomalies.push({
          label,
          action: r.action,
          note: r.note,
          photos: r.photos ?? [],
          reason: r.noPhotoReason,
          typeLabel: sec.label,
        })
      }
      else if (r.value === 'na') naCount++
    }
  }
  const answered = okCount + nokCount + naCount

  // Même calcul que l'écran du rapport, l'email et le portail client
  const conformity = computeConformity(
    { answered, total: totalItems, nokCount },
    (unitEntries ?? []).map((e) => e.verdict),
  )
  const unitControlsActive = conformity.unitControlsActive
  const isConform = conformity.isConform
  // Le registre ne liste que les équipements contrôlés ; les non vérifiés ont leur rubrique
  const verifiedEntries = (unitEntries ?? []).filter((e) => e.verdict !== 'non_verifie')
  const notVerifiedEntries = (unitEntries ?? []).filter((e) => e.verdict === 'non_verifie')
  const summary = { answered, total: totalItems, okCount, nokCount, naCount, isConform }
  void computeReportSummary // évite l'avertissement lint (on garde l'import pour compat future)

  function badgeStyle(value: string | null | undefined) {
    if (value === 'ok') return [styles.badge, styles.badgeOk]
    if (value === 'nok') return [styles.badge, styles.badgeNok]
    if (value === 'na') return [styles.badge, styles.badgeNa]
    return [styles.badge, styles.badgeEmpty]
  }

  // ─── Slice M6 : map "label du contrôle NOK" → [serials d'unités] ──────
  // Permet de préfixer chaque NOK dans la checklist par l'équipement précis
  // (ex : "EXT-07 — Date de péremption non dépassée")
  const nokUnitMap = new Map<string, string[]>()
  if (anomalyEntries) {
    for (const e of anomalyEntries) {
      const key = e.anomaly.checklist_item_label
      if (!key || !e.unitSerial) continue
      const prefix =
        e.unitFamilyLabel === 'Extincteurs' ? 'EXT'
        : e.unitFamilyLabel === 'RIA' ? 'RIA'
        : e.unitFamilyLabel === 'Désenfumage' ? 'DES'
        : e.unitFamilyLabel === 'BAES' ? 'BAES'
        : e.unitFamilyLabel === 'Portes coupe-feu' ? 'PCF'
        : e.unitFamilyLabel === 'Détection incendie' ? 'DET'
        : e.unitFamilyLabel === 'Colonnes sèches' ? 'COL'
        : 'EQP'
      const serial = e.unitSerial.padStart(2, '0')
      const arr = nokUnitMap.get(key) ?? []
      arr.push(`${prefix}-${serial}`)
      nokUnitMap.set(key, arr)
    }
  }

  // ─── Identité entreprise intervenante (P0 #2) ─────────────────────────
  const companyAddressLine = [
    settings?.legal_address?.trim(),
    [settings?.legal_postal_code, settings?.legal_city].filter(Boolean).join(' ').trim(),
  ]
    .filter(Boolean)
    .join(', ')
  const companyContactLine = [
    settings?.legal_phone?.trim(),
    settings?.legal_email?.trim(),
  ]
    .filter(Boolean)
    .join(' · ')
  const companyLegalLine = [
    settings?.siret ? `SIRET ${settings.siret}` : null,
    settings?.vat_number ? `TVA ${settings.vat_number}` : null,
    settings?.ape_code ? `APE ${settings.ape_code}` : null,
    settings?.certification_rules?.trim()
      ? `Certification ${settings.certification_rules.trim()}${settings.certification_number?.trim() ? ` n° ${settings.certification_number.trim()}` : ''}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const hasCompanyBlock = companyAddressLine || companyContactLine || companyLegalLine

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* HEADER */}
        <View style={styles.header} fixed>
          <View style={{ flex: 1 }}>
            <PdfLogo url={settings?.logo_url} height={34} />
            <Text style={styles.orgName}>{organizationName || 'Maintenance'}</Text>
          </View>
          <View style={styles.headerMeta}>
            <Text style={styles.reportLabel}>Rapport d'intervention</Text>
            <Text style={styles.reportRef}>{intervention.reference}</Text>
          </View>
        </View>

        {/* IDENTITÉ ENTREPRISE INTERVENANTE (P0 #2) */}
        {hasCompanyBlock && (
          <View
            style={{
              marginBottom: 10,
              paddingBottom: 8,
              borderBottomWidth: 0.5,
              borderBottomStyle: 'solid',
              borderBottomColor: colors.border,
            }}
          >
            {companyAddressLine && (
              <Text style={{ fontSize: 9, color: colors.ink2, marginBottom: 2 }}>
                {companyAddressLine}
              </Text>
            )}
            {companyContactLine && (
              <Text style={{ fontSize: 9, color: colors.ink2, marginBottom: 2 }}>
                {companyContactLine}
              </Text>
            )}
            {companyLegalLine && (
              <Text style={{ fontSize: 8, color: colors.ink3 }}>
                {companyLegalLine}
              </Text>
            )}
          </View>
        )}

        {/* SYNTHÈSE — Slice M6 : si anomalyEntries fourni, on ne montre PAS le
            résumé auto-calculé (les blocs anomalies persistantes sont mieux) */}
        {(!anomalyEntries || anomalyEntries.length === 0)
          && summary.isConform === false
          && anomalies.length > 0 ? (
          <View style={[styles.summaryBox, styles.summaryBoxNonConform]}>
            <Text style={styles.summaryTitle}>
              {summary.nokCount} anomalie{summary.nokCount > 1 ? 's' : ''} détectée{summary.nokCount > 1 ? 's' : ''}
            </Text>
            {anomalies.map((a, i) => {
              const anomalyText = a.note?.trim() || a.label
              const actionLabel = a.action
                ? RECOMMENDED_ACTION_LABEL[a.action as keyof typeof RECOMMENDED_ACTION_LABEL]
                : null
              const showControlLabel = a.note?.trim() && a.note.trim() !== a.label
              return (
                <View key={i} style={{ marginBottom: 4 }}>
                  <Text style={styles.summaryItem}>
                    • [{a.typeLabel}] {anomalyText}
                    {actionLabel ? ` — Action : ${actionLabel}` : ''}
                  </Text>
                  {showControlLabel && (
                    <Text
                      style={{
                        fontSize: 8,
                        color: colors.ink3,
                        marginLeft: 8,
                        marginTop: 1,
                      }}
                    >
                      Point de contrôle : {a.label}
                    </Text>
                  )}
                </View>
              )
            })}
          </View>
        ) : summary.isConform === true ? (
          <View style={[styles.summaryBox, styles.summaryBoxConform]}>
            <Text style={styles.summaryTitle}>
              {unitControlsActive
                ? `Aucun point à traiter : ${conformity.unitsChecked} équipement${conformity.unitsChecked > 1 ? 's' : ''} contrôlé${conformity.unitsChecked > 1 ? 's' : ''}.`
                : `Aucun point à traiter (${summary.okCount} OK${summary.naCount > 0 ? ` · ${summary.naCount} N/A` : ''}).`}
            </Text>
          </View>
        ) : null}

        {/* Slice M6 — Petites stats compactes remplaçant le bloc rose redondant */}
        {anomalyEntries && anomalyEntries.length > 0 && (
          <View
            style={{
              flexDirection: 'row',
              gap: 8,
              marginTop: 6,
              marginBottom: 14,
            }}
          >
            <View style={{ flex: 1, padding: 6, backgroundColor: '#F3F5F7', borderRadius: 4 }}>
              <Text style={{ fontSize: 7, color: colors.ink3, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Contrôlés
              </Text>
              <Text style={{ fontSize: 13, fontFamily: 'Helvetica-Bold', color: colors.ink, marginTop: 1 }}>
                {verifiedEntries.length || summary.total}
              </Text>
            </View>
            <View style={{ flex: 1, padding: 6, backgroundColor: '#FDECEC', borderRadius: 4 }}>
              <Text style={{ fontSize: 7, color: colors.red, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Anomalies
              </Text>
              <Text style={{ fontSize: 13, fontFamily: 'Helvetica-Bold', color: colors.red, marginTop: 1 }}>
                {anomalyEntries.length}
              </Text>
            </View>
            <View style={{ flex: 1, padding: 6, backgroundColor: '#FDF3E0', borderRadius: 4 }}>
              <Text style={{ fontSize: 7, color: colors.org, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Actions ouvertes
              </Text>
              <Text style={{ fontSize: 13, fontFamily: 'Helvetica-Bold', color: colors.org, marginTop: 1 }}>
                {anomalyEntries.filter((e) => e.anomaly.status === 'open' || e.anomaly.status === 'planned').length}
              </Text>
            </View>
          </View>
        )}

        {/* INTERVENTION INFO */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Intervention</Text>
          <View style={styles.infoGrid}>
            {interventionType && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>Type d'intervention</Text>
                <Text style={styles.infoValue}>{interventionType}</Text>
              </View>
            )}
            <View style={styles.infoItemHalf}>
              <Text style={styles.infoLabel}>Client</Text>
              <Text style={styles.infoValue}>{clientInfo?.name || intervention.client_name}</Text>
              {clientInfo && clientInfoLines(clientInfo).map((l, i) => (
                <Text key={i} style={{ fontSize: 8, color: colors.ink2, marginTop: 1.5 }}>{l}</Text>
              ))}
            </View>
            {clientNumber && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>N° client</Text>
                <Text style={styles.infoValue}>{clientNumber}</Text>
              </View>
            )}
            {intervention.site_name && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>Site</Text>
                <Text style={styles.infoValue}>{intervention.site_name}</Text>
              </View>
            )}
            {dossierNumber && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>N° de dossier</Text>
                <Text style={styles.infoValue}>{dossierNumber}</Text>
              </View>
            )}
            {intervention.address && (
              <View style={styles.infoItemFull}>
                <Text style={styles.infoLabel}>Adresse</Text>
                <Text style={styles.infoValue}>{intervention.address}</Text>
              </View>
            )}
            <View style={styles.infoItemFull}>
              <Text style={styles.infoLabel}>{notVerifiedEntries.length > 0 ? 'Équipements prévus' : 'Équipements contrôlés'}</Text>
              <Text style={styles.infoValue}>{interventionEquipsLabel}</Text>
            </View>
            <View style={styles.infoItemHalf}>
              <Text style={styles.infoLabel}>Date prévue</Text>
              <Text style={styles.infoValue}>{dateLabel}</Text>
            </View>
            {technicianLabel(intervention) && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>{intervention.co_technician_name ? 'Techniciens' : 'Technicien'}</Text>
                <Text style={styles.infoValue}>{technicianLabel(intervention)}</Text>
              </View>
            )}
            {/* P1 — Bandeau enrichi : horaires réels + contact site */}
            {(() => {
              const timings = safeInterventionTimings(intervention)
              if (!timings) return null
              return (
                <>
                  <View style={styles.infoItemHalf}>
                    <Text style={styles.infoLabel}>Début d'intervention</Text>
                    <Text style={styles.infoValue}>
                      {format(timings.start, "d MMMM yyyy 'à' HH:mm", { locale: fr })}
                    </Text>
                  </View>
                  {timings.end && intervention.duration_minutes && (
                    <View style={styles.infoItemHalf}>
                      <Text style={styles.infoLabel}>Fin d'intervention</Text>
                      <Text style={styles.infoValue}>
                        {format(timings.end, 'HH:mm', { locale: fr })}
                        {' '}({intervention.duration_minutes} min)
                      </Text>
                    </View>
                  )}
                </>
              )
            })()}
            {intervention.chantier_contact_name && (
              <View style={styles.infoItemHalf}>
                <Text style={styles.infoLabel}>Contact sur site</Text>
                <Text style={styles.infoValue}>
                  {intervention.chantier_contact_name}
                  {intervention.chantier_contact_phone
                    ? ` · ${intervention.chantier_contact_phone}`
                    : ''}
                </Text>
              </View>
            )}
            {nextInterventionDate && (() => {
              const nextDate = safeParseDate(`${nextInterventionDate}T00:00:00`)
              if (!nextDate) return null
              return (
                <View style={styles.infoItemFull}>
                  <Text style={styles.infoLabel}>Prochaine intervention prévue</Text>
                  <Text style={[styles.infoValue, { color: colors.acc, fontFamily: 'Helvetica-Bold' }]}>
                    {format(nextDate, 'd MMMM yyyy', { locale: fr })}
                  </Text>
                </View>
              )
            })()}
          </View>
        </View>

        {/* ANOMALIES PERSISTANTES (Slice M6) — bloc par unité avec toutes les infos */}
        {anomalyEntries && anomalyEntries.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Anomalies détectées et enregistrées ({anomalyEntries.length})
            </Text>
            {anomalyEntries.map((entry, i) => (
              <AnomalyBlock key={entry.anomaly.id ?? i} entry={entry} />
            ))}
          </View>
        )}

        {/* ÉQUIPEMENTS NON VÉRIFIÉS : prévus dans la visite mais pas contrôlés */}
        {notVerifiedEntries.length > 0 && (
          <View style={[styles.summaryBox, { borderLeftColor: colors.org, backgroundColor: colors.orgLt }]}>
            <Text style={styles.summaryTitle}>
              {notVerifiedEntries.length} équipement{notVerifiedEntries.length > 1 ? 's' : ''} non vérifié{notVerifiedEntries.length > 1 ? 's' : ''} lors de cette visite
            </Text>
            <Text style={[styles.summaryItem, { color: colors.ink2, marginBottom: 2 }]}>
              Ce rapport ne {notVerifiedEntries.length > 1 ? 'les' : 'le'} couvre pas : leur contrôle reste à faire.
            </Text>
            {groupNotVerified(notVerifiedEntries).map((g) => (
              <Text key={g.key} style={styles.summaryItem}>
                <Text style={{ fontFamily: 'Helvetica-Bold' }}>{g.familyLabel} ({g.serials.length})</Text>
                {` : ${g.serials.map(unitNumber).join(', ')}`}
                {g.reason ? ` — ${g.reason}` : ''}
              </Text>
            ))}
          </View>
        )}

        {/* ÉQUIPEMENTS CONTRÔLÉS (si contrôles unitaires) : la liste de cette visite */}
        {verifiedEntries.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle} minPresenceAhead={80}>
              Équipements contrôlés ({verifiedEntries.length})
            </Text>

            {/* Compteurs par verdict */}
            {(() => {
              const cnt = { conforme: 0, surveiller: 0, reformer: 0, non_verifie: notVerifiedEntries.length }
              for (const e of verifiedEntries) cnt[e.verdict]++
              return (
                <View style={styles.unitStatsRow} wrap={false}>
                  <View style={[styles.unitStatChip, { borderColor: colors.grn, backgroundColor: colors.grnLt }]}>
                    <Text style={styles.unitStatLabel}>Conformes</Text>
                    <Text style={[styles.unitStatValue, { color: colors.grn }]}>{cnt.conforme}</Text>
                  </View>
                  <View style={[styles.unitStatChip, { borderColor: colors.org, backgroundColor: colors.orgLt }]}>
                    <Text style={styles.unitStatLabel}>À traiter</Text>
                    <Text style={[styles.unitStatValue, { color: colors.org }]}>{cnt.surveiller}</Text>
                  </View>
                  {/* « À réformer » : seulement sur les anciens rapports qui en ont */}
                  {cnt.reformer > 0 && (
                    <View style={[styles.unitStatChip, { borderColor: colors.red, backgroundColor: colors.redLt }]}>
                      <Text style={styles.unitStatLabel}>À réformer</Text>
                      <Text style={[styles.unitStatValue, { color: colors.red }]}>{cnt.reformer}</Text>
                    </View>
                  )}
                  {cnt.non_verifie > 0 && (
                    <View style={[styles.unitStatChip, { borderColor: colors.border, backgroundColor: colors.bg }]}>
                      <Text style={styles.unitStatLabel}>Non vérifiés</Text>
                      <Text style={[styles.unitStatValue, { color: colors.ink3 }]}>{cnt.non_verifie}</Text>
                    </View>
                  )}
                </View>
              )
            })()}

            {/* Un tableau par famille d'équipement (extincteurs, RIA, BAES…), comme les rapports */}
            {groupRegistryByFamily(verifiedEntries).map((g) => {
              const c = { conforme: 0, surveiller: 0, reformer: 0, non_verifie: 0 }
              for (const e of g.entries) c[e.verdict]++
              const counts = [
                `${g.entries.length} équipement${g.entries.length > 1 ? 's' : ''}`,
                c.conforme > 0 && `${c.conforme} conforme${c.conforme > 1 ? 's' : ''}`,
                c.surveiller > 0 && `${c.surveiller} à traiter`,
                c.reformer > 0 && `${c.reformer} à réformer`,
                c.non_verifie > 0 && `${c.non_verifie} non vérifié${c.non_verifie > 1 ? 's' : ''}`,
              ].filter(Boolean).join(' · ')
              return (
                <View key={g.key}>
                  <View style={styles.regFamilyHead} minPresenceAhead={60}>
                    <Text style={styles.regFamilyTitle}>{g.label}</Text>
                    <Text style={styles.regFamilyCounts}>{counts}</Text>
                  </View>
                  <View style={styles.regTable}>
                    {/* En-tête */}
                    <View style={[styles.regRow, styles.regRowHead]} wrap={false}>
                      <View style={[styles.regCell, { width: '7%' }]}><Text style={styles.regCellHead}>N°</Text></View>
                      <View style={[styles.regCell, { width: '15%' }]}><Text style={styles.regCellHead}>Niv / Zone</Text></View>
                      <View style={[styles.regCell, { width: '14%' }]}><Text style={styles.regCellHead}>Implantation</Text></View>
                      <View style={[styles.regCell, { width: '14%' }]}><Text style={styles.regCellHead}>Type</Text></View>
                      <View style={[styles.regCell, { width: '10%' }]}><Text style={styles.regCellHead}>Marque</Text></View>
                      <View style={[styles.regCell, { width: '7%' }]}><Text style={styles.regCellHead}>Année</Text></View>
                      <View style={[styles.regCell, { width: '7%' }]}><Text style={styles.regCellHead}>Points</Text></View>
                      <View style={[styles.regCell, styles.regCellLast, { width: '26%' }]}><Text style={styles.regCellHead}>Verdict · Observation</Text></View>
                    </View>

                    {/* Lignes */}
                    {g.entries.map((e, i) => {
                      const verdictStyle =
                        e.verdict === 'conforme' ? styles.regVerdictConforme
                        : e.verdict === 'surveiller' ? styles.regVerdictSurveiller
                        : e.verdict === 'reformer' ? styles.regVerdictReformer
                        : styles.regVerdictNonVerifie
                      const zoneLabel = [e.parentZone, e.zoneName].filter(Boolean).join(' · ') || '—'
                      const verdictText = `${e.verdictLabel}${e.observation ? ` — ${e.observation}` : ''}`
                      // Points vérifiés sur les points applicables (les « sans objet » ne
                      // comptent pas) ; « — » si le verdict a été posé sans cocher les points
                      const na = e.naItems?.length ?? 0
                      const pointsText = e.totalItems && (e.checkedCount ?? 0) > 0
                        ? `${(e.checkedCount ?? 0) - na}/${e.totalItems - na}`
                        : '—'
                      const isLast = i === g.entries.length - 1
                      return (
                        <View
                          key={i}
                          style={isLast ? [styles.regRow, styles.regRowLast] : styles.regRow}
                          wrap={false}
                        >
                          <View style={[styles.regCell, { width: '7%' }]}><Text style={{ fontFamily: 'Helvetica-Bold', fontSize: 8 }}>{e.unitSerial}</Text></View>
                          <View style={[styles.regCell, { width: '15%' }]}><Text style={{ fontSize: 8 }}>{zoneLabel}</Text></View>
                          <View style={[styles.regCell, { width: '14%' }]}><Text style={{ fontSize: 8 }}>{e.implantation ?? '—'}</Text></View>
                          <View style={[styles.regCell, { width: '14%' }]}><Text style={{ fontSize: 8 }}>{e.subtype ?? e.familyLabel}</Text></View>
                          <View style={[styles.regCell, { width: '10%' }]}><Text style={{ fontSize: 8 }}>{e.brand ?? '—'}</Text></View>
                          <View style={[styles.regCell, { width: '7%' }]}><Text style={{ fontSize: 8 }}>{e.installYear ?? '—'}</Text></View>
                          <View style={[styles.regCell, { width: '7%' }]}><Text style={{ fontSize: 8 }}>{pointsText}</Text></View>
                          {/* Case colorée pour les appareils à traiter ou à réformer */}
                          <View style={[styles.regCell, styles.regCellLast, { width: '26%' },
                            e.verdict === 'surveiller' ? { backgroundColor: '#FBEBDD' } : e.verdict === 'reformer' ? { backgroundColor: '#F6E3E3' } : {}]}>
                            <Text style={[{ fontSize: 8 }, verdictStyle]}>{verdictText}</Text>
                          </View>
                        </View>
                      )
                    })}
                  </View>
                </View>
              )
            })}
          </View>
        )}

        {/* DÉTAIL — seulement les équipements qui ont quelque chose à signaler (le registre liste tout) */}
        {unitControlsActive && (() => {
          const withAnomaly = new Set((anomalyEntries ?? []).map((a) => a.unitSerial).filter(Boolean))
          return (
            <ZoneControls
              entries={verifiedEntries.filter((e) => needsDetail(e) && !withAnomaly.has(e.unitSerial))}
              anomaliesAbove={withAnomaly.size > 0}
            />
          )
        })()}

        {/* CHECKLIST — une section par famille (rapports legacy sans contrôles unitaires) */}
        {!unitControlsActive && effectiveSections.map((section) => {
          const secOk = section.responses.filter((r) => r.value === 'ok').length
          const secNok = section.responses.filter((r) => r.value === 'nok').length
          const secNa = section.responses.filter((r) => r.value === 'na').length
          const displayItems: Array<{ id: string; label: string; response: ChecklistResponse | undefined }> =
            section.items.length > 0
              ? section.items.map((it) => ({
                  id: it.id,
                  label: it.label,
                  response: section.responses.find((r) => r.id === it.id),
                }))
              : section.responses.map((r) => ({
                  id: r.id,
                  label: decodeChecklistId(r.id)[1],
                  response: r,
                }))
          return (
            <View key={section.type} style={styles.section}>
              <Text style={styles.sectionTitle}>
                Checklist — {section.label}
                {' · '}{secOk} conforme{secOk > 1 ? 's' : ''}
                {secNok > 0 ? ` · ${secNok} non conforme${secNok > 1 ? 's' : ''}` : ''}
                {secNa > 0 ? ` · ${secNa} N/A` : ''}
              </Text>
              {displayItems.map((item) => {
                const resp = item.response
                const value = resp?.value ?? null
                const label = value ? BADGE_LABELS[value] : '—'
                const isNok = value === 'nok'
                const nokUnits = isNok ? nokUnitMap.get(item.label) : null
                return (
                  <View key={item.id}>
                    <View style={styles.checklistRow} wrap={false}>
                      <Text style={styles.checklistLabel}>
                        {nokUnits && nokUnits.length > 0 && (
                          <Text style={{ fontFamily: 'Helvetica-Bold', color: colors.red }}>
                            {nokUnits.join(', ')} —{' '}
                          </Text>
                        )}
                        {item.label}
                      </Text>
                      <Text style={badgeStyle(value)}>{label}</Text>
                    </View>
                    {isNok && (resp?.action || resp?.note || (resp?.photos && resp.photos.length > 0) || resp?.noPhotoReason) && (
                      <View style={styles.nokDetailBlock} wrap={false}>
                        {resp?.action && (
                          <Text style={styles.nokActionBadge}>
                            Action : {RECOMMENDED_ACTION_LABEL[resp.action]}
                          </Text>
                        )}
                        {resp?.note && (
                          <Text style={styles.nokText}>
                            <Text style={styles.nokLabel}>Précisions : </Text>
                            {resp.note}
                          </Text>
                        )}
                        {resp?.noPhotoReason && (
                          <Text style={styles.nokText}>
                            <Text style={styles.nokLabel}>Justification sans photo : </Text>
                            {resp.noPhotoReason}
                          </Text>
                        )}
                        {resp?.photos && resp.photos.length > 0 && (
                          <View style={styles.nokPhotos}>
                            {resp.photos.map((p) => (
                              <Image key={p.path} src={pdfPhotoSrc(p.url)} style={styles.nokPhoto} />
                            ))}
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          )
        })}

        {/* OBSERVATIONS, NON-CONFORMITÉS ET CONCLUSION DU TECHNICIEN */}
        {report.observations ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Observations générales</Text>
            <Text style={styles.observations}>{report.observations}</Text>
          </View>
        ) : null}
        {report.nonconformities?.trim() ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Non-conformités constatées</Text>
            <Text style={styles.observations}>{report.nonconformities.trim()}</Text>
          </View>
        ) : null}
        {report.conclusion?.trim() ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Conclusion</Text>
            <Text style={styles.observations}>{report.conclusion.trim()}</Text>
          </View>
        ) : null}

        {/* PHOTOS COMPLÉMENTAIRES */}
        {report.photos.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Photos complémentaires ({report.photos.length})
            </Text>
            <View style={styles.photosGrid}>
              {report.photos.map((photo) => (
                <Image key={photo.path} src={pdfPhotoSrc(photo.url)} style={styles.photo} />
              ))}
            </View>
          </View>
        ) : null}

        {/* MOYENS DE SECOURS DU SITE — qui entretient chaque famille */}
        {siteSafety && siteSafety.length > 0 ? (
          <View style={styles.section} wrap={false}>
            <Text style={styles.sectionTitle}>{SITE_SAFETY_PDF_TITLE}</Text>
            <Text style={{ fontSize: 8, color: colors.ink3, marginBottom: 4 }}>{SITE_SAFETY_PDF_INTRO}</Text>
            {siteSafety.map((r) => (
              <View key={r.label} style={{ flexDirection: 'row', paddingVertical: 2.5, borderBottomWidth: 0.5, borderBottomStyle: 'solid', borderBottomColor: colors.border }}>
                <Text style={{ width: '45%', fontSize: 9 }}>{r.label}</Text>
                <Text style={{ width: '55%', fontSize: 9, fontFamily: r.status === 'aucun' ? 'Helvetica-Bold' : 'Helvetica', color: r.status === 'aucun' ? colors.org : colors.ink }}>{r.text}</Text>
              </View>
            ))}
            {siteSafety.some((r) => r.status === 'aucun') && (
              <Text style={{ fontSize: 8, color: colors.ink2, marginTop: 4 }}>{SITE_SAFETY_PDF_NOTE}</Text>
            )}
          </View>
        ) : null}

        {/* SIGNATURES — technicien + client */}
        <View style={styles.section} wrap={false}>
          <Text style={styles.sectionTitle}>Signatures</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {/* Technicien */}
            <View style={[styles.signatureBox, { flexGrow: 1, flexBasis: '50%' }]}>
              <Text style={{ fontSize: 7, color: colors.ink3, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                {intervention.co_technician_name ? 'Techniciens qualifiés' : 'Technicien qualifié'}
              </Text>
              <Text style={styles.signatureName}>
                {technicianLabel(intervention) ?? '—'}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <View style={{ paddingVertical: 2, paddingHorizontal: 6, backgroundColor: report.from_paper ? colors.gryLt : colors.grnLt, borderRadius: 3 }}>
                  <Text style={{ fontSize: 7, fontFamily: 'Helvetica-Bold', color: report.from_paper ? colors.gry : colors.grn }}>
                    {report.from_paper ? 'Rapport papier' : 'Signé électroniquement'}
                  </Text>
                </View>
              </View>
              <Text style={{ fontSize: 7, color: colors.ink3, marginTop: 4 }}>
                {report.from_paper ? `Établi sur papier le ${completedDay} — repris dans Firovia` : `Le ${completedLabel} — Firovia`}
              </Text>
            </View>

            {/* Client : encadré seulement s'il a signé, refusé ou si la signature est attendue */}
            {showClientBox(report) && <ClientSignatureBox report={report} completedLabel={completedLabel} />}
          </View>

          {/* Client absent : simple mention (trace de la visite), sans encadré */}
          {report.signature_status === 'client_absent' && (
            <Text style={{ fontSize: 8, color: colors.ink2, marginTop: 8, lineHeight: 1.4 }}>
              <Text style={{ fontFamily: 'Helvetica-Bold' }}>Client absent lors de la visite</Text>
              {report.signature_note ? ` : ${report.signature_note}` : '.'}
            </Text>
          )}
          {report.signature_status === 'not_required' && report.signature_note && (
            <Text style={{ fontSize: 8, color: colors.ink2, marginTop: 8, lineHeight: 1.4 }}>{report.signature_note}</Text>
          )}

          {/* Mention technique (P0 #14 : plus de déclaration eIDAS non justifiée) */}
          <View
            style={{
              marginTop: 10,
              padding: 6,
              backgroundColor: '#F0F5FF',
              borderWidth: 0.5,
              borderStyle: 'solid',
              borderColor: '#C8D6EF',
              borderRadius: 3,
            }}
          >
            <Text style={{ fontSize: 7, color: '#3A4E7A', lineHeight: 1.4 }}>
              {report.from_paper
                ? `Rapport repris dans Firovia d'après le rapport papier du ${completedDay}.`
                : `Rapport généré électroniquement le ${completedLabel}.`}
              {' '}Identifiant unique : {intervention.reference}.
              {clientHasSigned(report)
                ? ' La signature apposée par le représentant client atteste de la prise de connaissance du présent rapport et de ses constats.'
                : ''}
            </Text>
          </View>
        </View>

        {/* FOOTER — mention discrète Firovia (P0 #2) */}
        <Text style={styles.footer} fixed>
          {organizationName ? `${organizationName} — ` : ''}Rapport {intervention.reference} finalisé le {completedLabel}
          {'  ·  '}Généré avec Firovia
        </Text>
      </Page>
      {fullPhotos && fullPhotos.length > 0 && <FullPhotosPages groups={fullPhotos} footer={`${organizationName} · Rapport ${intervention.reference}`} />}
    </Document>
  )
}

// ─── P1 — Bloc signature client (statuts signed / absent / refused / not_required)
// Refactor : plus d'IIFE, composant classique qui retourne un View unique.
// ────────────────────────────────────────────────────────────────────────

/** Le client a signé sur le téléphone */
function clientHasSigned(report: Report): boolean {
  const status = report.signature_status ?? 'pending'
  return !!report.signature_data_url && (status === 'signed' || status === 'pending')
}

/** Encadré client : signature, refus ou signature attendue ; rien si absent ou non requise */
function showClientBox(report: Report): boolean {
  const status = report.signature_status ?? 'pending'
  return clientHasSigned(report) || status === 'client_refused' || status === 'pending' || status === 'signed'
}

function ClientSignatureBox({
  report,
  completedLabel,
}: {
  report: Report
  completedLabel: string
}) {
  const status = report.signature_status ?? 'pending'
  const hasSignature = !!report.signature_data_url

  // Cas 1 — Signé électroniquement (avec dessin)
  if (hasSignature && (status === 'signed' || status === 'pending')) {
    return (
      <View style={[styles.signatureBox, { flexGrow: 1, flexBasis: '50%' }]}>
        <Text style={{ fontSize: 7, color: colors.ink3, textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Représentant client
        </Text>
        <Text style={styles.signatureName}>{report.signed_by_name ?? '—'}</Text>
        <Image src={report.signature_data_url as string} style={styles.signatureImage} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
          <View style={{ paddingVertical: 2, paddingHorizontal: 6, backgroundColor: colors.grnLt, borderRadius: 3 }}>
            <Text style={{ fontSize: 7, fontFamily: 'Helvetica-Bold', color: colors.grn }}>
              Signé électroniquement
            </Text>
          </View>
        </View>
        <Text style={{ fontSize: 7, color: colors.ink3, marginTop: 4 }}>Le {completedLabel}</Text>
      </View>
    )
  }

  // Cas 2 — Alternatifs (absent / refus / non requis / en attente)
  const cfg: { label: string; bg: string; fg: string; icon: string } =
    status === 'client_absent'
      ? { label: 'Client absent', bg: colors.orgLt, fg: colors.org, icon: '–' }
      : status === 'client_refused'
        ? { label: 'Refus de signature', bg: colors.redLt, fg: colors.red, icon: '×' }
        : status === 'not_required'
          ? { label: 'Signature non requise', bg: colors.gryLt, fg: colors.gry, icon: '–' }
          : { label: 'En attente de signature', bg: colors.gryLt, fg: colors.gry, icon: '·' }

  return (
    <View style={[styles.signatureBox, { flexGrow: 1, flexBasis: '50%' }]}>
      <Text style={{ fontSize: 7, color: colors.ink3, textTransform: 'uppercase', letterSpacing: 0.5 }}>
        Représentant client
      </Text>
      {report.signed_by_name && (
        <Text style={styles.signatureName}>{report.signed_by_name}</Text>
      )}
      <View
        style={{
          paddingVertical: 3,
          paddingHorizontal: 8,
          backgroundColor: cfg.bg,
          borderRadius: 3,
          marginTop: 6,
          alignSelf: 'flex-start',
        }}
      >
        <Text style={{ fontSize: 8, fontFamily: 'Helvetica-Bold', color: cfg.fg }}>
          {cfg.icon} {cfg.label}
        </Text>
      </View>
      {report.signature_note && (
        <Text style={{ fontSize: 9, color: colors.ink, marginTop: 8, lineHeight: 1.4 }}>
          {report.signature_note}
        </Text>
      )}
      <Text style={{ fontSize: 7, color: colors.ink3, marginTop: 6 }}>
        Constaté sur site par le technicien le {completedLabel}.
      </Text>
    </View>
  )
}

// ─── Contrôles par zone : chaque zone du site et le détail de ses équipements ──

const VERDICT_COLORS: Record<UnitReportEntry['verdict'], { fg: string; bg: string }> = {
  conforme: { fg: colors.grn, bg: colors.grnLt },
  surveiller: { fg: colors.org, bg: colors.orgLt },
  reformer: { fg: colors.red, bg: colors.redLt },
  non_verifie: { fg: colors.gry, bg: colors.gryLt },
}

/** « N°12 » pour un numéro simple, « EXT-03 » tel quel s'il a déjà un préfixe */
function unitNumber(serial: string): string {
  return /^\d/.test(serial) ? `N°${serial}` : serial
}

/** Équipements non vérifiés regroupés par famille et par motif, numéros triés */
function groupNotVerified(entries: UnitReportEntry[]): Array<{ key: string; familyLabel: string; reason: string | null; serials: string[] }> {
  const out: Array<{ key: string; familyLabel: string; reason: string | null; serials: string[] }> = []
  for (const family of groupRegistryByFamily(entries)) {
    const byReason = new Map<string, string[]>()
    for (const e of family.entries) {
      const reason = e.observation?.trim() ?? ''
      byReason.set(reason, [...(byReason.get(reason) ?? []), e.unitSerial])
    }
    for (const [reason, serials] of byReason) {
      out.push({
        key: `${family.key}::${reason}`,
        familyLabel: family.label,
        reason: reason || null,
        serials: serials.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })),
      })
    }
  }
  return out
}

/** Lignes du registre regroupées par famille, dans l'ordre habituel (extincteurs, RIA, BAES…) */
function groupRegistryByFamily(entries: UnitReportEntry[]): Array<{ key: string; label: string; entries: UnitReportEntry[] }> {
  const groups = new Map<string, { key: string; label: string; entries: UnitReportEntry[] }>()
  for (const e of entries) {
    const key = e.family ?? e.familyLabel
    if (!groups.has(key)) groups.set(key, { key, label: e.familyLabel, entries: [] })
    groups.get(key)!.entries.push(e)
  }
  const rank = (key: string) => {
    const i = (EQUIPMENT_FAMILIES as readonly string[]).indexOf(key)
    return i === -1 ? EQUIPMENT_FAMILIES.length : i
  }
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label, 'fr'))
}

function zoneKey(e: UnitReportEntry): string {
  return [e.parentZone, e.zoneName].filter(Boolean).join(' · ')
}

/** Points non cochés à signaler : verdict posé avec une partie des points seulement */
function shouldShowUnchecked(e: UnitReportEntry): boolean {
  const checklistEmpty = !!e.totalItems && (e.checkedCount ?? 0) === 0
  return e.verdict !== 'non_verifie' && !checklistEmpty && !!e.uncheckedItems && e.uncheckedItems.length > 0
}

/**
 * Équipement à détailler sous le registre : verdict autre que conforme,
 * observation, opération en plus de la vérification ou point non vérifié.
 * Les équipements conformes sans remarque ne sont pas répétés.
 */
function needsDetail(e: UnitReportEntry): boolean {
  return e.verdict !== 'conforme'
    || !!e.observation
    || (e.operations ?? []).some((op) => op !== 'Vérification')
    || shouldShowUnchecked(e)
}

function ZoneControls({ entries, anomaliesAbove }: { entries: UnitReportEntry[]; anomaliesAbove: boolean }) {
  if (entries.length === 0) return null
  // Regroupement par zone en conservant l'ordre d'apparition ; "Sans zone" en dernier.
  const groups = new Map<string, UnitReportEntry[]>()
  for (const e of entries) {
    const key = zoneKey(e)
    const list = groups.get(key) ?? []
    list.push(e)
    groups.set(key, list)
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : 0))

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Autres points à signaler</Text>
      <Text style={{ fontSize: 8, color: colors.ink3, marginTop: -4, marginBottom: 2 }}>
        {anomaliesAbove
          ? 'Les équipements avec une anomalie sont décrits plus haut ; les autres sont conformes, sans remarque.'
          : 'Les autres équipements contrôlés sont conformes, sans remarque.'}
      </Text>
      {ordered.map(([zone, list]) => {
        const counts = { conforme: 0, surveiller: 0, reformer: 0, non_verifie: 0 }
        for (const e of list) counts[e.verdict]++
        const summaryParts = [
          `${list.length} équipement${list.length > 1 ? 's' : ''}`,
          counts.conforme > 0 ? `${counts.conforme} conforme${counts.conforme > 1 ? 's' : ''}` : null,
          counts.surveiller > 0 ? `${counts.surveiller} à traiter` : null,
          counts.reformer > 0 ? `${counts.reformer} à réformer` : null,
          counts.non_verifie > 0 ? `${counts.non_verifie} non vérifié${counts.non_verifie > 1 ? 's' : ''}` : null,
        ].filter(Boolean)

        return (
          <View key={zone || 'sans-zone'} style={{ marginTop: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                paddingBottom: 4,
                borderBottomWidth: 1,
                borderBottomStyle: 'solid',
                borderBottomColor: colors.ink,
              }}
              wrap={false}
              minPresenceAhead={60}
            >
              <Text style={{ fontSize: 10.5, fontFamily: 'Helvetica-Bold', color: colors.ink, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                {zone || 'Sans zone'}
              </Text>
              <Text style={{ fontSize: 8, color: colors.ink2 }}>{summaryParts.join(' · ')}</Text>
            </View>

            {list.map((e, i) => {
              const c = VERDICT_COLORS[e.verdict]
              const title = [unitNumber(e.unitSerial), e.familyLabel, e.subtype].filter(Boolean).join(' · ')
              const checked = e.checkedCount ?? 0
              const pointsLine = e.totalItems && checked > 0
                ? `${checked}/${e.totalItems} points vérifiés${e.naItems && e.naItems.length > 0 ? ` · ${e.naItems.length} N/A` : ''}`
                : null
              // Verdict posé sans cocher les points (validation globale, « Tout
              // conforme ») : le verdict du technicien suffit, rien à lister.
              const showUnchecked = shouldShowUnchecked(e)
              const extraOps = (e.operations ?? []).filter((op) => op !== 'Vérification')
              const hasDetail =
                !!e.observation
                || extraOps.length > 0
                || showUnchecked
                || (e.naItems && e.naItems.length > 0)

              return (
                <View
                  key={`${e.unitSerial}-${i}`}
                  style={{
                    paddingVertical: 5,
                    borderBottomWidth: 0.5,
                    borderBottomStyle: 'solid',
                    borderBottomColor: colors.border,
                  }}
                  wrap={false}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ fontSize: 9, fontFamily: 'Helvetica-Bold', color: colors.ink }}>{title}</Text>
                      {(e.implantation || pointsLine) && (
                        <Text style={{ fontSize: 8, color: colors.ink3, marginTop: 1 }}>
                          {[e.implantation, pointsLine].filter(Boolean).join(' · ')}
                        </Text>
                      )}
                    </View>
                    <View style={{ paddingVertical: 2, paddingHorizontal: 6, backgroundColor: c.bg, borderRadius: 3 }}>
                      <Text style={{ fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: c.fg }}>{e.verdictLabel}</Text>
                    </View>
                  </View>

                  {hasDetail && (
                    <View style={{ marginTop: 3, marginLeft: 8 }}>
                      {extraOps.length > 0 && (
                        <Text style={{ fontSize: 8, color: colors.ink2 }}>
                          <Text style={{ fontFamily: 'Helvetica-Bold' }}>Opérations : </Text>
                          {extraOps.join(' · ')}
                        </Text>
                      )}
                      {e.observation && (
                        <Text style={{ fontSize: 8, color: colors.ink2 }}>
                          <Text style={{ fontFamily: 'Helvetica-Bold' }}>Observation : </Text>
                          {e.observation}
                        </Text>
                      )}
                      {showUnchecked && (
                        <Text style={{ fontSize: 8, color: colors.org, marginTop: 1 }}>
                          <Text style={{ fontFamily: 'Helvetica-Bold' }}>Non vérifié : </Text>
                          {e.uncheckedItems!.join(' · ')}
                        </Text>
                      )}
                      {e.naItems && e.naItems.length > 0 && (
                        <Text style={{ fontSize: 8, color: colors.ink3, marginTop: 1 }}>
                          <Text style={{ fontFamily: 'Helvetica-Bold' }}>Non applicable : </Text>
                          {e.naItems.join(' · ')}
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

// ─── Slice M6 — Bloc rendu d'une anomalie dans le PDF ─────────────────

function AnomalyBlock({ entry }: { entry: AnomalyPdfEntry }) {
  const {
    anomaly,
    unitSerial,
    unitFamilyLabel,
    unitSubtype,
    unitImplantation,
    unitZoneName,
  } = entry

  // Palette selon priorité
  const prioBg =
    anomaly.priority === 'high' ? '#FDECEC'
    : anomaly.priority === 'normal' ? '#FDF3E0'
    : '#F3F5F7'
  const prioBorder =
    anomaly.priority === 'high' ? '#F0BFBF'
    : anomaly.priority === 'normal' ? '#F0D9A6'
    : colors.border
  // « • » : les symboles ● ○ n'existent pas dans la police Helvetica du PDF (affichés « Ï »)
  const prioIcon = '•'
  const prioColor =
    anomaly.priority === 'high' ? colors.red
    : anomaly.priority === 'normal' ? colors.org
    : colors.gry

  const dueLabel = (() => {
    if (!anomaly.due_date) return null
    const d = safeParseDate(`${anomaly.due_date}T00:00:00`)
    return d ? format(d, 'd MMM yyyy', { locale: fr }) : null
  })()

  const unitHeader = [
    unitSerial ? unitNumber(unitSerial) : null,
    unitFamilyLabel,
    unitSubtype,
  ]
    .filter(Boolean)
    .join(' · ')

  const locationLine = [
    unitZoneName ? `Zone ${unitZoneName}` : null,
    unitImplantation,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <View
      style={{
        marginTop: 8,
        padding: 10,
        backgroundColor: prioBg,
        borderWidth: 0.5,
        borderStyle: 'solid',
        borderColor: prioBorder,
        borderRadius: 4,
        borderLeftWidth: 3,
        borderLeftColor: prioColor,
      }}
      wrap={false}
    >
      {/* Header : équipement + statut */}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
        <Text style={{ fontSize: 10, fontFamily: 'Helvetica-Bold', color: colors.ink }}>
          <Text style={{ color: prioColor }}>{prioIcon} </Text>
          {unitHeader || 'Équipement'}
        </Text>
        <Text
          style={{
            fontSize: 7,
            fontFamily: 'Helvetica-Bold',
            color: prioColor,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
          }}
        >
          {ANOMALY_STATUS_LABELS[anomaly.status]}
        </Text>
      </View>

      {/* Localisation */}
      {locationLine && (
        <Text style={{ fontSize: 8.5, color: colors.ink3, marginBottom: 3 }}>
          {locationLine}
        </Text>
      )}

      {/* Titre + description */}
      <Text style={{ fontSize: 9.5, color: colors.ink, marginTop: 3 }}>
        <Text style={{ fontFamily: 'Helvetica-Bold' }}>Anomalie : </Text>
        {anomaly.title}
      </Text>
      {anomaly.description && (
        <Text style={{ fontSize: 9, color: colors.ink2, marginTop: 2, fontStyle: 'italic' }}>
          {anomaly.description}
        </Text>
      )}

      {/* Meta ligne : action + priorité + échéance */}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 5 }}>
        {anomaly.action && (
          <Text style={{ fontSize: 8, color: colors.ink2 }}>
            <Text style={{ fontFamily: 'Helvetica-Bold' }}>Action : </Text>
            {ANOMALY_ACTION_LABELS[anomaly.action]}
          </Text>
        )}
        <Text style={{ fontSize: 8, color: colors.ink2 }}>
          <Text style={{ fontFamily: 'Helvetica-Bold' }}>Priorité : </Text>
          {ANOMALY_PRIORITY_LABELS[anomaly.priority]}
        </Text>
        {dueLabel && (
          <Text style={{ fontSize: 8, color: colors.ink2 }}>
            <Text style={{ fontFamily: 'Helvetica-Bold' }}>Échéance : </Text>
            {dueLabel}
          </Text>
        )}
      </View>

      {/* Photos (jusqu'à 3) */}
      {anomaly.photos.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
          {anomaly.photos.slice(0, 3).map((p, i) => (
            <Image
              key={`${p.path}-${i}`}
              src={pdfPhotoSrc(p.url)}
              style={{
                width: 60,
                height: 60,
                borderRadius: 3,
                objectFit: 'cover',
                borderWidth: 0.5,
                borderStyle: 'solid',
                borderColor: colors.border,
              }}
            />
          ))}
          {anomaly.photos.length > 3 && (
            <Text style={{ fontSize: 8, color: colors.ink3, alignSelf: 'center', marginLeft: 4 }}>
              + {anomaly.photos.length - 3}
            </Text>
          )}
        </View>
      )}
    </View>
  )
}
