import { addDays, format, subDays } from 'date-fns'
import { fr } from 'date-fns/locale'
import { CalendarPlus, CloudDownload, MapPin, PanelRightClose, PanelRightOpen, Search, Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import { QuickActions } from '../shared/ui/QuickActions'
import { PrepareDayModal } from '../features/planning/components/PrepareDayModal'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useAuthStore } from '../features/auth/store'
import { listAnomalies, updateAnomaly } from '../features/anomalies/api'
import { ANOMALY_ACTION_LABELS } from '../features/anomalies/schemas'
import type { Anomaly } from '../features/anomalies/schemas'
import { QuoteModal } from '../features/devis/components/QuoteModal'
import { useModuleEnabled } from '../features/parametres/modules'
import { notifyAssignmentIfNeeded } from '../features/notifications/api'
import type { UpsertQuoteInput } from '../features/devis/schemas'
import { createIntervention, listInterventions, scheduleIntervention } from '../features/planning/api'
import { PlanningTeamView } from '../features/planning/team/PlanningTeamView'
import { PlanningTodoPanel } from '../features/planning/team/PlanningTodoPanel'
import type { FollowItem, PanelTab } from '../features/planning/team/PlanningTodoPanel'
import {
  assignmentAfterDrop,
  durationMinutes,
  formatDueShort,
  formatTime,
  isNoReport,
  normalizeName,
  siteLabel,
  sortTodos,
  startOfWeekMonday,
  toTodoItem,
  todayIso,
} from '../features/planning/team/teamUtils'
import type { TeamRow, TodoItem } from '../features/planning/team/teamUtils'
import { listTechnicians } from '../features/technicians/api'
import type { Technician } from '../features/technicians/schemas'
import { listBlocksForRange } from '../features/planning/blocksApi'
import type { PlanningBlock } from '../features/planning/blocksApi'
import { PlanningEventModal } from '../features/planning/events/PlanningEventModal'
import { InterventionModal } from '../features/planning/components/InterventionModal'
import { InterventionSheet } from '../features/planning/components/InterventionSheet'
import { LIST_TABS, currentWeek, daysLate, estimatedDue, groupForList, isLate, matchesQuery, matchesTab } from '../features/planning/listView'
import { interventionAddress } from '../features/planning/address'
import type { ListTab } from '../features/planning/listView'
import { normalizeSearch } from '../shared/lib/search'
import { InterventionRowActions } from '../features/planning/components/InterventionRowActions'
import { LateVisitActions, PaperReportModal, ReplanModal } from '../features/planning/components/LateVisitModals'
import { InterventionStatusBadge } from '../features/planning/components/InterventionStatusBadge'
import { PlanningDayView } from '../features/planning/components/PlanningDayView'
import { PlanningMonthView } from '../features/planning/components/PlanningMonthView'
import { PlanningWeekGridView } from '../features/planning/components/PlanningWeekGridView'
import { TYPE_COLORS, readStoredColorMode, storeColorMode } from '../features/planning/typeColors'
import type { PlanningColorMode } from '../features/planning/typeColors'
import { buildIcsCalendar, buildIcsForIntervention, downloadIcs } from '../features/planning/icsExport'
import { isAssignedTo, technicianLabel } from '../features/planning/schemas'
import type { CreateInterventionInput, Intervention } from '../features/planning/schemas'
import {
  INTERVENTION_PRIORITIES,
  formatEquipmentTypesShort,
} from '../shared/constants/interventions'
import type { InterventionPriority } from '../shared/constants/interventions'

type ViewMode = 'team' | 'week' | 'day' | 'month'

const VIEW_STORAGE_KEY = 'firovia.planning.view'
const MINE_STORAGE_KEY = 'firovia.planning.mine'

function readStoredView(): ViewMode {
  try {
    const v = localStorage.getItem(VIEW_STORAGE_KEY)
    if (v === 'team' || v === 'week' || v === 'day' || v === 'month') return v
  } catch {
    // stockage indisponible (navigation privée…) : vue par défaut
  }
  return 'team'
}

const listFieldStyle: React.CSSProperties = {
  padding: '.5rem .75rem',
  fontSize: 13,
  border: '1px solid var(--brd2)',
  borderRadius: 'var(--r)',
  background: 'var(--wht)',
  color: 'var(--ink)',
  fontFamily: 'inherit',
}

function formatDate(d: string | null) {
  if (!d) return '—'
  try {
    return format(new Date(d), 'd MMM yyyy', { locale: fr })
  } catch {
    return d
  }
}

function lateLabel(days: number): string {
  return `${days} jour${days > 1 ? 's' : ''} de retard`
}

export function PlanningPage() {
  const [interventions, setInterventions] = useState<Intervention[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Intervention | null>(null)
  const [view, setViewState] = useState<ViewMode>(readStoredView)
  const [colorMode, setColorModeState] = useState<PlanningColorMode>(readStoredColorMode)
  function setColorMode(mode: PlanningColorMode) {
    setColorModeState(mode)
    storeColorMode(mode)
  }
  const [exporting, setExporting] = useState(false)
  const profile = useAuthStore((s) => s.profile)
  const myTechnicianId = useAuthStore((s) => s.myTechnicianId)
  const [prepareOpen, setPrepareOpen] = useState(false)
  // Devis : administrateurs uniquement (et module affiché)
  const devisEnabled = useModuleEnabled()('devis') && (profile?.user_role ?? 'admin') === 'admin'
  // Technicien (compte membre) : ses interventions par défaut ; l'administrateur voit toute l'équipe
  const [mine, setMineState] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(MINE_STORAGE_KEY)
      if (v === '1' || v === '0') return v === '1'
    } catch {
      // stockage indisponible : réglage par défaut
    }
    return (profile?.user_role ?? 'admin') !== 'admin'
  })
  function setMine(v: boolean) {
    setMineState(v)
    try {
      localStorage.setItem(MINE_STORAGE_KEY, v ? '1' : '0')
    } catch {
      // préférence non mémorisée : sans conséquence
    }
  }

  // ─── Planning « Équipe » ───
  const [technicians, setTechnicians] = useState<Technician[]>([])
  const techniciansByName = useMemo(() => {
    const m = new Map<string, Technician>()
    for (const t of technicians) m.set(normalizeName(`${t.first_name} ${t.last_name}`), t)
    return m
  }, [technicians])
  // Liste des interventions : onglet, recherche, technicien, affichage par 50
  const [listTab, setListTab] = useState<ListTab>('todo')
  const [listQuery, setListQuery] = useState('')
  const [listTech, setListTech] = useState<string>('all')
  const [listMore, setListMore] = useState<{ key: string; n: number }>({ key: '', n: 50 })
  const [openAnomalies, setOpenAnomalies] = useState<Anomaly[]>([])
  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeekMonday(new Date()))
  const [panelTab, setPanelTab] = useState<PanelTab>('todo')
  const [panelVisible, setPanelVisible] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null)
  const [quoteSeed, setQuoteSeed] = useState<Partial<UpsertQuoteInput> | null>(null)
  // Événements d'agenda (visio, rendez-vous…) : « + » sur chaque jour
  const [events, setEvents] = useState<PlanningBlock[]>([])
  const [eventModal, setEventModal] = useState<{ event: PlanningBlock | null; date: string; key: number } | null>(null)
  // Visites en retard : replanifier, ou clôturer avec le rapport papier (administrateurs)
  const [replanFor, setReplanFor] = useState<Intervention | null>(null)
  const [paperFor, setPaperFor] = useState<Intervention | null>(null)
  const isAdmin = (profile?.user_role ?? 'admin') === 'admin'
  const listRef = useRef<HTMLDivElement>(null)

  function setView(v: ViewMode) {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, v)
    } catch {
      // préférence non mémorisée : sans conséquence
    }
  }

  /** Événements de -3 mois à +1 an (volume faible, filtrés par jour dans les vues) */
  async function loadEvents(): Promise<PlanningBlock[]> {
    const now = new Date()
    const from = new Date(now.getFullYear(), now.getMonth() - 3, 1)
    const to = new Date(now.getFullYear() + 1, now.getMonth(), 1)
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return listBlocksForRange(iso(from), iso(to)).catch(() => [] as PlanningBlock[])
  }

  function openEventModal(event: PlanningBlock | null, date: string) {
    setEventModal({ event, date, key: Date.now() })
  }

  function showToast(msg: string, err = false) {
    setToast({ msg, err })
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 3500)
  }

  async function load() {
    setLoading(true)
    try {
      const [data, techs, anomalies, evts] = await Promise.all([
        listInterventions(),
        listTechnicians().catch(() => [] as Technician[]),
        listAnomalies({ status: 'open' }).catch(() => [] as Anomaly[]),
        loadEvents(),
      ])
      setInterventions(data)
      setTechnicians(techs)
      setOpenAnomalies(anomalies)
      setEvents(evts)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  function openCreate() {
    setEditing(null)
    setModalOpen(true)
  }

  function openEdit(i: Intervention) {
    setEditing(i)
    setModalOpen(true)
  }

  // Sur téléphone, toucher une intervention ouvre la fiche rapide (« Démarrer »),
  // la modification complète reste à un bouton
  const [sheet, setSheet] = useState<Intervention | null>(null)
  function openIntervention(i: Intervention) {
    if (window.matchMedia('(max-width: 768px)').matches) setSheet(i)
    else openEdit(i)
  }

  function closeModal() {
    setModalOpen(false)
    setEditing(null)
  }

  const today = todayIso()
  const todos = useMemo<TodoItem[]>(
    () => sortTodos(interventions.map((i) => toTodoItem(i, today)).filter((t): t is TodoItem => t !== null)),
    [interventions, today],
  )
  const noReports = useMemo(
    () => interventions
      .filter((i) => isNoReport(i, today))
      .sort((a, b) => (a.scheduled_date ?? '').localeCompare(b.scheduled_date ?? '')),
    [interventions, today],
  )
  const follows = useMemo<FollowItem[]>(() => {
    const byIntervention = new Map<string, Anomaly[]>()
    for (const a of openAnomalies) {
      if (!a.intervention_id) continue
      byIntervention.set(a.intervention_id, [...(byIntervention.get(a.intervention_id) ?? []), a])
    }
    return interventions
      .filter((i) => i.status === 'terminee' && byIntervention.has(i.id))
      .map((i) => ({ intervention: i, anomalies: byIntervention.get(i.id) ?? [] }))
      .sort((a, b) => (b.intervention.scheduled_date ?? '').localeCompare(a.intervention.scheduled_date ?? ''))
  }, [interventions, openAnomalies])
  const followCounts = useMemo(
    () => new Map(follows.map((f) => [f.intervention.id, f.anomalies.length])),
    [follows],
  )
  function showLateList() {
    setListTab('late')
    setListQuery('')
    setListTech('all')
    window.setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  function focusPanel(tab: PanelTab) {
    setView('team')
    setPanelVisible(true)
    setPanelTab(tab)
  }

  async function handleSchedule(interventionId: string, row: TeamRow, date: string, startMin: number, fromKey: string | null) {
    const i = interventions.find((x) => x.id === interventionId)
    if (!i) return
    if (i.status === 'terminee' || i.status === 'en_cours') {
      showToast('Une intervention en cours ou terminée ne peut pas être déplacée.', true)
      return
    }
    try {
      // Binôme : qui remplace qui dépend de la ligne d'où la carte a été prise
      const assignment = assignmentAfterDrop(i, fromKey, row, techniciansByName)
      const updated = await scheduleIntervention(interventionId, {
        ...assignment,
        date,
        startTime: formatTime(startMin),
        durationMinutes: durationMinutes(i),
      })
      setInterventions((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      // Le technicien reçoit le détail par mail (attribution ou déplacement)
      notifyAssignmentIfNeeded(i, updated)
      showToast(`✓ ${siteLabel(i)} : ${technicianLabel(updated) ?? row.name} · ${formatDueShort(date)} à ${formatTime(startMin)}`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Impossible de planifier cette intervention.', true)
    }
  }

  function handleCreateQuote(f: FollowItem) {
    const i = f.intervention
    setQuoteSeed({
      client_id: i.client_id ?? undefined,
      client_name: i.client_name,
      site_name: i.site_name ?? undefined,
      site_address: interventionAddress(i) || undefined,
      intervention_id: i.id,
      notes: `Suite à l'intervention ${i.reference} — anomalies à corriger.`,
      lines: f.anomalies.map((a, n) => ({
        position: n,
        description: `${a.title}${a.action ? ` — ${ANOMALY_ACTION_LABELS[a.action]}` : ''}${a.description ? `\n${a.description}` : ''}`,
        quantity: 1,
        unit_price_ht: 0,
        vat_rate: 20,
      })),
    })
  }

  async function handleScheduleRevisit(f: FollowItem) {
    if (!profile?.organization_id) return
    const i = f.intervention
    setBusyId(i.id)
    try {
      await createIntervention(
        {
          client_name: i.client_name,
          client_id: i.client_id ?? undefined,
          site_name: i.site_name ?? undefined,
          site_id: i.site_id ?? undefined,
          address: i.address ?? undefined,
          equipment_types: i.equipment_types as CreateInterventionInput['equipment_types'],
          priority: f.anomalies.some((a) => a.priority === 'high') ? 'urgente' : 'normale',
          intervention_type: 'corrective',
          recurrence_active: false,
          notes: `Repasse suite à ${i.reference} — anomalies à traiter :\n${f.anomalies
            .map((a) => `• ${a.title}${a.action ? ` (${ANOMALY_ACTION_LABELS[a.action]})` : ''}`)
            .join('\n')}`,
          chantier_address: i.chantier_address ?? undefined,
          chantier_postal_code: i.chantier_postal_code ?? undefined,
          chantier_city: i.chantier_city ?? undefined,
          chantier_contact_name: i.chantier_contact_name ?? undefined,
          chantier_contact_phone: i.chantier_contact_phone ?? undefined,
          chantier_access_parking: i.chantier_access_parking ?? undefined,
          chantier_access_digicode: i.chantier_access_digicode ?? undefined,
          chantier_access_building: i.chantier_access_building ?? undefined,
          chantier_access_hours: i.chantier_access_hours ?? undefined,
        },
        profile.organization_id,
      )
      // Les anomalies passent en « Planifiée » : la suite est décidée
      await Promise.all(f.anomalies.map((a) => updateAnomaly(a.id, { status: 'planned' })))
      await load()
      setPanelTab('todo')
      showToast('✓ Repasse ajoutée à « À planifier » : glissez-la sur un technicien.')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Impossible de créer la repasse.', true)
    } finally {
      setBusyId(null)
    }
  }

  async function handleExportIcs() {
    setExporting(true)
    try {
      // Exporte les blocs de -30 jours à +180 jours (6 mois à venir)
      const today = new Date()
      const start = subDays(today, 30)
      const end = addDays(today, 180)
      const toIso = (d: Date) => {
        const y = d.getFullYear()
        const m = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        return `${y}-${m}-${day}`
      }
      const blocks = await listBlocksForRange(toIso(start), toIso(end))
      const orgName = profile?.organizations?.name ?? 'Firovia'
      const ics = buildIcsCalendar(interventions, blocks, `Planning ${orgName}`)
      const stamp = format(today, 'yyyyMMdd')
      downloadIcs(`planning-${stamp}.ics`, ics)
    } catch (e) {
      alert(`Erreur lors de l'export : ${e instanceof Error ? e.message : 'inconnue'}`)
    } finally {
      setExporting(false)
    }
  }

  const total = interventions.length
  // « Mes interventions » : celles du technicien connecté (compte relié à sa fiche)
  const mineOnly = !!myTechnicianId && mine
  // (binôme : celles où il est équipier comptent aussi)
  const shown = mineOnly ? interventions.filter((i) => isAssignedTo(i, myTechnicianId)) : interventions
  // « En retard » partout = visite prévue à une date passée, pas faite (même définition que l'onglet de la liste)
  const lateCount = shown.filter((i) => isLate(i, today)).length

  // Liste classée : onglet + recherche + technicien, sans date d'abord puis par mois
  const week = currentWeek()
  const listQ = normalizeSearch(listQuery)
  const listBase = shown.filter((i) => matchesQuery(i, listQ)
    && (listTech === 'all' || (listTech === 'none' ? !i.technician_id : isAssignedTo(i, listTech))))
  const tabCounts = new Map(LIST_TABS.map((tb) => [tb.key, listBase.filter((i) => matchesTab(i, tb.key, today, week)).length]))
  const listItems = listBase.filter((i) => matchesTab(i, listTab, today, week))
  const dueById = new Map(listItems.filter((i) => !i.scheduled_date).map((i) => [i.id, estimatedDue(i, interventions)]))
  // « À faire » : en retard, à planifier, puis du plus proche au plus lointain ; terminées : les plus récentes en haut
  const listGroups = groupForList(listItems, dueById, listTab, today)
  const listKey = `${listTab}|${listQ}|${listTech}|${mineOnly}`
  const listLimit = listMore.key === listKey ? listMore.n : 50
  // Groupes affichés : les listLimit premières lignes, intertitres compris
  const visibleGroups: Array<{ key: string; label: string; count: number; items: Intervention[] }> = []
  for (let budget = listLimit, k = 0; budget > 0 && k < listGroups.length; k++) {
    const g = listGroups[k]!
    const items = g.items.slice(0, budget)
    budget -= items.length
    visibleGroups.push({ key: g.key, label: g.label, count: g.items.length, items })
  }

  return (
    <>
      <div className="dash-top">
        <div>
          <div className="dash-title">Planning des interventions</div>
          {myTechnicianId && (
            <div style={{ display: 'flex', gap: 6, margin: '6px 0 4px' }}>
              <button type="button" className={`filter-pill${mineOnly ? ' on' : ''}`} onClick={() => setMine(true)}>
                Mes interventions
              </button>
              <button type="button" className={`filter-pill${!mineOnly ? ' on' : ''}`} onClick={() => setMine(false)}>
                Toute l'équipe
              </button>
            </div>
          )}
          {total === 0 ? (
            <div className="dash-sub">Aucune intervention pour le moment</div>
          ) : (
            <div className="pt-summary">
              <button
                type="button"
                className={`pt-chip red${lateCount === 0 ? ' zero' : ''}`}
                onClick={showLateList}
                title="Visites prévues à une date passée et pas faites"
              >
                <b>{lateCount}</b> en retard
              </button>
              <button type="button" className={`pt-chip acc${todos.length === 0 ? ' zero' : ''}`} onClick={() => focusPanel('todo')}>
                <b>{todos.length}</b> à planifier
              </button>
              <button type="button" className={`pt-chip org${follows.length === 0 ? ' zero' : ''}`} onClick={() => focusPanel('follow')}>
                <b>{follows.length}</b> suite{follows.length > 1 ? 's' : ''} à décider
              </button>
            </div>
          )}
        </div>
        <div className="dash-acts">
          <button
            type="button"
            className="btn-sm"
            onClick={() => setPrepareOpen(true)}
            title="Garder les rapports du jour sur cet appareil pour travailler sans réseau"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <CloudDownload size={14} strokeWidth={2} />
            Préparer ma journée
          </button>
          {prepareOpen && <PrepareDayModal technicianId={myTechnicianId} onClose={() => setPrepareOpen(false)} />}
          {total > 0 && (
            <button
              type="button"
              className="btn-sm"
              onClick={() => void handleExportIcs()}
              disabled={exporting}
              title="Télécharge un fichier .ics à importer dans Google Calendar, Outlook, Apple Calendar, Teams…"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <CalendarPlus size={14} strokeWidth={2} />
              {exporting ? 'Export…' : 'Exporter (.ics)'}
            </button>
          )}
          <Link
            to="/planning/import"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Upload size={13} strokeWidth={2} />
            Importer
          </Link>
          <button type="button" className="btn-sm acc" onClick={openCreate}>
            + Nouvelle intervention
          </button>
        </div>
      </div>

      {loading && <p className="text-ink-2 text-sm font-light">Chargement…</p>}
      {error && !loading && <p className="text-red text-sm">Erreur : {error}</p>}

      {!loading && !error && total === 0 && (
        <div className="card">
          <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>
              Aucune intervention pour le moment.
            </p>
            <p className="text-ink-3 text-xs font-light" style={{ marginBottom: '1.2rem' }}>
              Créez votre première intervention pour la voir apparaître ici.
            </p>
            <button type="button" className="btn-sm acc" onClick={openCreate}>
              + Créer une intervention
            </button>
          </div>
        </div>
      )}

      {!loading && !error && total > 0 && (
        <>
          {/* ═══ Calendrier (en haut) ═══ */}
          <div style={{ display: 'flex', gap: '.5rem', marginBottom: '.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className={`filter-pill${view === 'team' ? ' on' : ''}`}
              onClick={() => setView('team')}
              title="Techniciens en lignes, jours en colonnes : répartir le travail de l'équipe"
            >
              Équipe
            </button>
            <button
              type="button"
              className={`filter-pill${view === 'week' ? ' on' : ''}`}
              onClick={() => setView('week')}
            >
              Semaine
            </button>
            <button
              type="button"
              className={`filter-pill${view === 'day' ? ' on' : ''}`}
              onClick={() => setView('day')}
              title="Vue par technicien pour la journée"
            >
              Journée
            </button>
            <button
              type="button"
              className={`filter-pill${view === 'month' ? ' on' : ''}`}
              onClick={() => setView('month')}
            >
              Mois
            </button>
            <select
              className="pt-select"
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as PlanningColorMode)}
              aria-label="Couleur des interventions"
            >
              <option value="type">Couleurs : par type</option>
              <option value="status">Couleurs : par statut</option>
            </select>
            {view === 'team' && (
              <button
                type="button"
                className="btn-sm"
                onClick={() => setPanelVisible((v) => !v)}
                style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                {panelVisible ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                {panelVisible ? 'Masquer le panneau' : `À planifier (${todos.length})`}
              </button>
            )}
          </div>

          {colorMode === 'type' && (
            <div className="pt-legend" style={{ marginBottom: '.6rem' }}>
              {Object.entries(TYPE_COLORS).map(([key, c]) => (
                <span key={key}><i className="pt-lg" style={{ background: c.light, borderColor: c.strong, borderLeft: `3px solid ${c.strong}` }} />{c.label}</span>
              ))}
              <span className="text-ink-3">Terminées : atténuées</span>
            </div>
          )}

          <div style={{ marginBottom: '1.5rem' }}>
            {view === 'team' && (
              <div className={`pt-layout${panelVisible ? '' : ' full'}`}>
                <PlanningTeamView
                  interventions={shown}
                  technicians={technicians}
                  followCounts={followCounts}
                  colorMode={colorMode}
                  weekStart={weekStart}
                  onWeekChange={(d) => setWeekStart(startOfWeekMonday(d))}
                  onOpen={openIntervention}
                  onSchedule={(id, row, date, start, fromKey) => void handleSchedule(id, row, date, start, fromKey)}
                />
                {panelVisible && (
                  <PlanningTodoPanel
                    tab={panelTab}
                    onTabChange={setPanelTab}
                    todos={todos}
                    follows={follows}
                    noReports={noReports}
                    technicians={technicians}
                    busyId={busyId}
                    onOpen={openIntervention}
                    onCreateQuote={devisEnabled ? handleCreateQuote : undefined}
                    onScheduleRevisit={(f) => void handleScheduleRevisit(f)}
                  />
                )}
              </div>
            )}
            {view === 'week' && (
              <PlanningWeekGridView
                interventions={shown}
                colorMode={colorMode}
                onClickIntervention={openIntervention}
                events={events}
                onAddEvent={(date) => openEventModal(null, date)}
                onOpenEvent={(e) => openEventModal(e, e.date)}
              />
            )}
            {view === 'day' && (
              <PlanningDayView
                interventions={shown}
                colorMode={colorMode}
                onClickIntervention={openIntervention}
                events={events}
                onAddEvent={(date) => openEventModal(null, date)}
                onOpenEvent={(e) => openEventModal(e, e.date)}
              />
            )}
            {view === 'month' && (
              <PlanningMonthView
                interventions={shown}
                colorMode={colorMode}
                onClickIntervention={openIntervention}
                events={events}
                onAddEvent={(date) => openEventModal(null, date)}
                onOpenEvent={(e) => openEventModal(e, e.date)}
              />
            )}
          </div>

          {/* ═══ Liste des interventions (en bas, toujours visible) ═══ */}
          <div className="card" ref={listRef} style={{ scrollMarginTop: 16 }}>
            <div className="card-top">
              <span className="card-title">{mineOnly ? 'Mes interventions' : 'Interventions'} ({listItems.length})</span>
              <span className="text-ink-3 text-xs font-light">
                Cliquez sur une ligne pour l'ouvrir
              </span>
            </div>
            <div style={{ display: 'flex', gap: '.4rem', flexWrap: 'wrap', marginBottom: '.7rem' }}>
              {LIST_TABS.map((tb) => (
                <button
                  key={tb.key}
                  type="button"
                  className={`filter-pill${listTab === tb.key ? ' on' : ''}`}
                  onClick={() => setListTab(tb.key)}
                >
                  {tb.label} ({tabCounts.get(tb.key) ?? 0})
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', marginBottom: '.8rem' }}>
              <div style={{ position: 'relative', flex: '1 1 260px' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink3)' }} />
                <input
                  type="search"
                  placeholder="Client, site, réf., n° de dossier, technicien…"
                  value={listQuery}
                  onChange={(e) => setListQuery(e.target.value)}
                  style={{ ...listFieldStyle, width: '100%', padding: '.5rem .75rem .5rem 30px' }}
                />
              </div>
              {!mineOnly && (
                <select value={listTech} onChange={(e) => setListTech(e.target.value)} style={listFieldStyle}>
                  <option value="all">Tous les techniciens</option>
                  <option value="none">Non assignées</option>
                  {technicians.filter((tc) => tc.active).map((tc) => (
                    <option key={tc.id} value={tc.id}>{tc.first_name} {tc.last_name}</option>
                  ))}
                </select>
              )}
            </div>
            {listItems.length === 0 ? (
              <p className="text-ink-3 text-sm font-light" style={{ margin: '.5rem 0' }}>
                Aucune intervention{listQ || listTech !== 'all' ? ' ne correspond à ces filtres' : ' dans cet onglet'}.
              </p>
            ) : (
            <>
            <table className="dtbl plan-list-table">
              <thead>
                <tr>
                  <th>Réf.</th>
                  <th>Client / Site</th>
                  <th>Équipement</th>
                  <th>Technicien</th>
                  <th>Date prévue</th>
                  <th>Priorité</th>
                  <th>Statut</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleGroups.map((g) => (
                  <Fragment key={g.key}>
                  <tr className="dtbl-group">
                    <td colSpan={8} style={{ background: g.key === 'late' ? 'var(--red-lt)' : 'var(--bg)', fontSize: 12, fontWeight: 700, color: g.key === 'late' ? 'var(--red)' : 'var(--ink2)', textTransform: 'uppercase', letterSpacing: '.04em', padding: '.45rem .75rem' }}>
                      {g.label} <span style={{ fontWeight: 500, color: 'var(--ink3)' }}>· {g.count}</span>
                      {g.key === 'late' && (
                        <span style={{ display: 'block', textTransform: 'none', letterSpacing: 0, fontWeight: 400, fontSize: '.74rem', color: 'var(--ink2)', marginTop: 3 }}>
                          {isAdmin
                            ? "Ces visites devaient être faites et n'ont pas de rapport : replanifiez-les, ou clôturez-les avec le rapport papier."
                            : "Ces visites devaient être faites et n'ont pas de rapport : replanifiez-les, ou finissez le rapport."}
                        </span>
                      )}
                    </td>
                  </tr>
                  {g.items.map((i) => (
                  <tr
                    key={i.id}
                    onClick={() => openIntervention(i)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <strong>{i.reference}</strong>
                      {i.auto_generated && (
                        <span
                          title="Visite récurrente générée automatiquement"
                          style={{
                            marginLeft: 6,
                            display: 'inline-flex',
                            alignItems: 'center',
                            fontSize: '.62rem',
                            fontWeight: 700,
                            color: 'var(--acc)',
                            background: 'var(--acc-lt, #E8EEF8)',
                            border: '1px solid var(--acc)',
                            borderRadius: 999,
                            padding: '1px 6px',
                            verticalAlign: 'middle',
                            letterSpacing: '.4px',
                            textTransform: 'uppercase',
                          }}
                        >
                          Auto
                        </span>
                      )}
                      {i.recurrence_active === false && (
                        <span
                          title="Intervention ponctuelle : ne créera pas de prochaine visite à la clôture"
                          style={{
                            marginLeft: 6,
                            display: 'inline-flex',
                            alignItems: 'center',
                            fontSize: '.62rem',
                            fontWeight: 700,
                            color: '#8A4A00',
                            background: '#FFF4E5',
                            border: '1px solid #F5C88F',
                            borderRadius: 999,
                            padding: '1px 6px',
                            verticalAlign: 'middle',
                            letterSpacing: '.4px',
                            textTransform: 'uppercase',
                          }}
                        >
                          One-shot
                        </span>
                      )}
                    </td>
                    <td>
                      <div>{i.client_name}</div>
                      {i.site_name && (
                        <div style={{ fontSize: '.72rem', color: 'var(--ink2)' }}>
                          {i.site_name}
                        </div>
                      )}
                      {interventionAddress(i) && (
                        <div style={{ fontSize: '.68rem', color: 'var(--ink3)', marginTop: '2px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <MapPin size={10} strokeWidth={2} />
                          {interventionAddress(i)}
                        </div>
                      )}
                      {(interventionAddress(i) || i.scheduled_date) && (
                        <div style={{ marginTop: '4px' }}>
                          <QuickActions
                            address={interventionAddress(i) || null}
                            onAddToCalendar={
                              i.scheduled_date
                                ? () => {
                                    const ics = buildIcsForIntervention(i)
                                    downloadIcs(`${i.reference}.ics`, ics)
                                  }
                                : undefined
                            }
                          />
                        </div>
                      )}
                    </td>
                    <td>{formatEquipmentTypesShort(i)}</td>
                    <td>{technicianLabel(i) ?? '—'}</td>
                    <td>
                      {i.scheduled_date && isLate(i, today) ? (
                        <>
                          <span style={{ color: 'var(--red)', fontWeight: 600 }}>{formatDate(i.scheduled_date)}</span>
                          <span style={{ display: 'block', fontSize: '.68rem', color: 'var(--red)', marginTop: 2 }}>{lateLabel(daysLate(i, today))}</span>
                        </>
                      ) : i.scheduled_date ? formatDate(i.scheduled_date) : dueById.get(i.id) ? (
                        <span style={{ color: dueById.get(i.id)! < today ? 'var(--red)' : 'var(--ink2)', fontSize: '.8rem' }} title="Échéance estimée : dernière visite du site + fréquence du contrôle">
                          Échéance {formatDate(dueById.get(i.id)!)}
                        </span>
                      ) : '—'}
                    </td>
                    <td>{INTERVENTION_PRIORITIES[i.priority as InterventionPriority] ?? i.priority}</td>
                    <td><InterventionStatusBadge status={i.status} /></td>
                    <td>
                      {isLate(i, today) ? (
                        <LateVisitActions intervention={i} isAdmin={isAdmin} onReplan={setReplanFor} onPaper={setPaperFor} />
                      ) : (
                        <InterventionRowActions intervention={i} onChanged={() => void load()} />
                      )}
                    </td>
                  </tr>
                  ))}
                  </Fragment>
                ))}
              </tbody>
            </table>

            {/* Téléphone : une carte par intervention à la place du tableau */}
            <div className="plan-cards">
              {visibleGroups.map((g) => (
                <Fragment key={g.key}>
                  <div className="plan-cards-group">{g.label} <span>· {g.count}</span></div>
                  {g.items.map((i) => {
                    const due = i.scheduled_date ? undefined : dueById.get(i.id)
                    const address = interventionAddress(i)
                    return (
                      <div
                        key={i.id}
                        className="plan-card"
                        role="button"
                        tabIndex={0}
                        onClick={() => openIntervention(i)}
                        onKeyDown={(e) => { if (e.key === 'Enter') openIntervention(i) }}
                      >
                        <div className="plan-card-top">
                          <strong>{i.reference}</strong>
                          <InterventionStatusBadge status={i.status} />
                        </div>
                        <div className="plan-card-client">{i.client_name}</div>
                        {i.site_name && <div className="plan-card-site">{i.site_name}</div>}
                        <div className="plan-card-meta">
                          <span>
                            {i.scheduled_date && isLate(i, today)
                              ? <span style={{ color: 'var(--red)', fontWeight: 600 }}>{formatDate(i.scheduled_date)} · {lateLabel(daysLate(i, today))}</span>
                              : i.scheduled_date
                              ? formatDate(i.scheduled_date)
                              : due
                                ? <span style={{ color: due < today ? 'var(--red)' : undefined }}>Échéance {formatDate(due)}</span>
                                : 'Sans date'}
                          </span>
                          <span>{formatEquipmentTypesShort(i)}</span>
                          <span>{technicianLabel(i) ?? 'Non assignée'}</span>
                        </div>
                        {i.priority && i.priority !== 'normale' && (
                          <div className="plan-card-prio">{INTERVENTION_PRIORITIES[i.priority as InterventionPriority] ?? i.priority}</div>
                        )}
                        <div className="plan-card-foot" onClick={(e) => e.stopPropagation()}>
                          {(address || i.scheduled_date) && (
                            <QuickActions
                              address={address || null}
                              onAddToCalendar={
                                i.scheduled_date
                                  ? () => downloadIcs(`${i.reference}.ics`, buildIcsForIntervention(i))
                                  : undefined
                              }
                            />
                          )}
                          {isLate(i, today) ? (
                            <LateVisitActions intervention={i} isAdmin={isAdmin} onReplan={setReplanFor} onPaper={setPaperFor} />
                          ) : (
                            <InterventionRowActions intervention={i} onChanged={() => void load()} />
                          )}
                        </div>
                      </div>
                    )
                  })}
                </Fragment>
              ))}
            </div>
            </>
            )}
            {listItems.length > listLimit && (
              <div style={{ textAlign: 'center', padding: '12px 0 4px' }}>
                <button type="button" className="mf out" onClick={() => setListMore({ key: listKey, n: listLimit + 50 })}>
                  Afficher plus ({listItems.length - listLimit} restantes)
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <InterventionModal
        open={modalOpen}
        onClose={closeModal}
        onChanged={() => void load()}
        intervention={editing}
      />

      {replanFor && (
        <ReplanModal
          intervention={replanFor}
          technicians={technicians}
          interventions={interventions}
          today={today}
          onClose={() => setReplanFor(null)}
          onDone={(updated) => {
            const before = replanFor
            setReplanFor(null)
            setInterventions((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
            // Le technicien reçoit le détail par mail, comme pour un déplacement dans le planning
            notifyAssignmentIfNeeded(before, updated)
            showToast(`✓ ${updated.reference} replanifiée au ${formatDate(updated.scheduled_date)}${technicianLabel(updated) ? ` · ${technicianLabel(updated)}` : ''}`)
          }}
        />
      )}

      {paperFor && (
        <PaperReportModal
          intervention={paperFor}
          today={today}
          onClose={() => setPaperFor(null)}
          onDone={(r) => {
            const ref = paperFor.reference
            setPaperFor(null)
            const warnings = [
              !r.pdf && 'PDF à refaire depuis le rapport',
              r.fileGiven && !r.scan && 'scan non rangé, ajoutez-le depuis le dossier',
            ].filter(Boolean)
            showToast(`✓ ${ref} clôturée avec le rapport papier${warnings.length ? ` (${warnings.join(' ; ')})` : ''}`, warnings.length > 0)
            void load()
          }}
        />
      )}

      {sheet && (
        <InterventionSheet
          intervention={sheet}
          onClose={() => setSheet(null)}
          onEdit={() => {
            const i = sheet
            setSheet(null)
            openEdit(i)
          }}
        />
      )}

      {/* Devis correctif pré-rempli depuis les anomalies (« Suite à décider ») */}
      {quoteSeed && (
        <QuoteModal
          open
          onClose={() => setQuoteSeed(null)}
          seed={quoteSeed}
          onSaved={() => {
            setQuoteSeed(null)
            showToast("✓ Devis créé. Programmez la repasse quand le client l'accepte.")
          }}
        />
      )}

      {eventModal && profile?.organization_id && (
        <PlanningEventModal
          key={eventModal.key}
          organizationId={profile.organization_id}
          event={eventModal.event}
          defaultDate={eventModal.date}
          onClose={() => setEventModal(null)}
          onSaved={() => {
            setEventModal(null)
            void loadEvents().then(setEvents)
          }}
        />
      )}

      {toast && <div className={`pt-toast${toast.err ? ' err' : ''}`} role="status">{toast.msg}</div>}
    </>
  )
}
