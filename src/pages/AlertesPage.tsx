import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { AlertCircle, Award, Calendar, CalendarPlus, Car, CheckCircle2, Clock, FileSignature, HardHat, MapPin, PackageOpen, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { classifyAlert, computeRegulatoryAlerts, listSitesWithoutVisit, plannedVisitCovers, regulatoryAlertSeverity } from '../features/alertes/api'
import type { AlertSeverity, RegulatoryAlert, SiteWithoutVisit } from '../features/alertes/api'
import { useAuthStore } from '../features/auth/store'
import { listStockItems } from '../features/catalogue/api'
import { formatQty, isLowStock } from '../features/catalogue/schemas'
import type { CatalogItem } from '../features/catalogue/schemas'
import { typesForFamilies } from '../features/equipment/identification'
import { EQUIPMENT_FAMILIES, EQUIPMENT_FAMILY_LABELS } from '../features/equipment/schemas'
import type { EquipmentFamily } from '../features/equipment/schemas'
import { InterventionModal } from '../features/planning/components/InterventionModal'
import type { CreateInterventionInput } from '../features/planning/schemas'
import { INSPECTION_FREQUENCIES_LABEL } from '../features/alertes/frequencies'
import { fetchContractAlerts } from '../features/contrats/alerts'
import type { ContractAlert } from '../features/contrats/alerts'
import { useModuleEnabled } from '../features/parametres/modules'
import { computeCertificationAlerts } from '../features/technicians/certificationsApi'
import type { CertificationAlert } from '../features/technicians/certificationsApi'
import { computeVehicleAlerts } from '../features/vehicles/api'
import type { VehicleAlert } from '../features/vehicles/api'
import { VEHICLE_CHECK_ICON, VEHICLE_CHECK_LABEL, formatPlate } from '../features/vehicles/constants'
import { EQUIPMENT_TYPES } from '../shared/constants/interventions'
import type { EquipmentType } from '../shared/constants/interventions'

function formatDate(d: string): string {
  try {
    return format(new Date(d), 'd MMM yyyy', { locale: fr })
  } catch {
    return d
  }
}

function formatDaysLabel(days: number): string {
  if (days < 0) {
    const abs = Math.abs(days)
    return `En retard de ${abs} jour${abs > 1 ? 's' : ''}`
  }
  if (days === 0) return "Aujourd'hui"
  if (days === 1) return 'Demain'
  return `Dans ${days} jours`
}

function formatExpiryLabel(days: number): string {
  if (days < 0) {
    const abs = Math.abs(days)
    return `Expirée depuis ${abs} jour${abs > 1 ? 's' : ''}`
  }
  if (days === 0) return "Expire aujourd'hui"
  if (days === 1) return 'Expire demain'
  return `Dans ${days} jours`
}

const SEVERITY_META: Record<AlertSeverity, { label: string; cls: string; icon: typeof AlertCircle }> = {
  overdue: { label: 'En retard', cls: 'sev-overdue', icon: AlertCircle },
  urgent: { label: 'Urgent (≤ 30 jours)', cls: 'sev-urgent', icon: Clock },
  soon: { label: 'Bientôt (≤ 90 jours)', cls: 'sev-soon', icon: Calendar },
  ok: { label: 'Dans + de 90 jours', cls: 'sev-ok', icon: CheckCircle2 },
}

type Category = 'equipment' | 'certifications' | 'vehicles' | 'contracts'

export function AlertesPage() {
  const [regAlerts, setRegAlerts] = useState<RegulatoryAlert[]>([])
  const [certAlerts, setCertAlerts] = useState<CertificationAlert[]>([])
  const [vehAlerts, setVehAlerts] = useState<VehicleAlert[]>([])
  const [ctrAlerts, setCtrAlerts] = useState<ContractAlert[]>([])
  const [sitesWithoutVisit, setSitesWithoutVisit] = useState<SiteWithoutVisit[]>([])
  const [planSite, setPlanSite] = useState<SiteWithoutVisit | null>(null)
  const [showAllSites, setShowAllSites] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [category, setCategory] = useState<Category>('equipment')
  const [filter, setFilter] = useState<AlertSeverity | 'all'>('all')
  const contratsEnabled = useModuleEnabled()('contrats')
  const catalogueEnabled = useModuleEnabled()('catalogue')
  const isAdmin = (useAuthStore((s) => s.profile)?.user_role ?? 'admin') === 'admin'
  const [lowStock, setLowStock] = useState<CatalogItem[]>([])

  // Stock bas dans le local (catalogue : administrateurs)
  useEffect(() => {
    if (!isAdmin || !catalogueEnabled) return
    let alive = true
    listStockItems()
      .then((items) => { if (alive) setLowStock(items.filter((i) => i.active && isLowStock(i))) })
      .catch(() => { /* le reste des alertes s'affiche quand même */ })
    return () => { alive = false }
  }, [isAdmin, catalogueEnabled])

  useEffect(() => {
    let alive = true
    Promise.all([
      computeRegulatoryAlerts(),
      computeCertificationAlerts(),
      computeVehicleAlerts(),
      contratsEnabled ? fetchContractAlerts().catch(() => []) : Promise.resolve([] as ContractAlert[]),
      listSitesWithoutVisit().catch(() => [] as SiteWithoutVisit[]),
    ])
      .then(([reg, certs, veh, ctr, noVisit]) => {
        if (!alive) return
        setRegAlerts(reg)
        setSitesWithoutVisit(noVisit)
        setCertAlerts(certs)
        setVehAlerts(veh)
        setCtrAlerts(ctr)
      })
      .catch((e: unknown) => {
        console.error('Erreur chargement alertes', e)
        if (!alive) return
        if (e && typeof e === 'object') {
          const err = e as { message?: string; details?: string; hint?: string; code?: string }
          setError(err.message ?? err.details ?? err.hint ?? err.code ?? JSON.stringify(e))
        } else {
          setError(String(e))
        }
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [contratsEnabled])

  const regCounts = {
    overdue: regAlerts.filter((a) => regulatoryAlertSeverity(a) === 'overdue').length,
    urgent: regAlerts.filter((a) => regulatoryAlertSeverity(a) === 'urgent').length,
    soon: regAlerts.filter((a) => regulatoryAlertSeverity(a) === 'soon').length,
    ok: regAlerts.filter((a) => regulatoryAlertSeverity(a) === 'ok').length,
  }
  const certCounts = {
    overdue: certAlerts.filter((a) => classifyAlert(a.daysUntilExpiry) === 'overdue').length,
    urgent: certAlerts.filter((a) => classifyAlert(a.daysUntilExpiry) === 'urgent').length,
    soon: certAlerts.filter((a) => classifyAlert(a.daysUntilExpiry) === 'soon').length,
    ok: certAlerts.filter((a) => classifyAlert(a.daysUntilExpiry) === 'ok').length,
  }
  const vehCounts = {
    overdue: vehAlerts.filter((a) => classifyAlert(a.daysUntilDue) === 'overdue').length,
    urgent: vehAlerts.filter((a) => classifyAlert(a.daysUntilDue) === 'urgent').length,
    soon: vehAlerts.filter((a) => classifyAlert(a.daysUntilDue) === 'soon').length,
    ok: vehAlerts.filter((a) => classifyAlert(a.daysUntilDue) === 'ok').length,
  }

  const ctrCounts = {
    overdue: ctrAlerts.filter((a) => classifyAlert(a.daysUntil) === 'overdue').length,
    urgent: ctrAlerts.filter((a) => classifyAlert(a.daysUntil) === 'urgent').length,
    soon: ctrAlerts.filter((a) => classifyAlert(a.daysUntil) === 'soon').length,
    ok: ctrAlerts.filter((a) => classifyAlert(a.daysUntil) === 'ok').length,
  }

  const activeList =
    category === 'equipment' ? regAlerts : category === 'certifications' ? certAlerts : category === 'vehicles' ? vehAlerts : ctrAlerts
  const activeCounts =
    category === 'equipment' ? regCounts : category === 'certifications' ? certCounts : category === 'vehicles' ? vehCounts : ctrCounts

  const filteredReg =
    category === 'equipment'
      ? regAlerts.filter((a) => filter === 'all' || regulatoryAlertSeverity(a) === filter)
      : []
  const filteredCert =
    category === 'certifications'
      ? certAlerts.filter((a) => filter === 'all' || classifyAlert(a.daysUntilExpiry) === filter)
      : []
  const filteredVeh =
    category === 'vehicles'
      ? vehAlerts.filter((a) => filter === 'all' || classifyAlert(a.daysUntilDue) === filter)
      : []
  const filteredCtr =
    category === 'contracts'
      ? ctrAlerts.filter((a) => filter === 'all' || classifyAlert(a.daysUntil) === filter)
      : []

  return (
    <>
      <div className="dash-top">
        <div>
          <div className="dash-title">Alertes</div>
          <div className="dash-sub">
            Échéances réglementaires sur les équipements de vos clients + expirations des
            habilitations de vos techniciens.
          </div>
        </div>
      </div>

      {lowStock.length > 0 && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-top">
            <span className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PackageOpen size={15} strokeWidth={2} />
              Stock bas dans le local ({lowStock.length})
            </span>
            <Link to="/catalogue?stock=bas" className="text-xs" style={{ color: 'var(--acc)', fontWeight: 600 }}>
              Voir dans le catalogue
            </Link>
          </div>
          <div className="alerts-list">
            {lowStock.slice(0, 5).map((i) => (
              <div key={i.id} className="alert-row">
                <div className="alert-icon">
                  <PackageOpen size={18} strokeWidth={2} />
                </div>
                <div className="alert-main">
                  <div className="alert-title">{i.label}</div>
                  <div className="alert-meta">
                    Reste {formatQty(i.stock_quantity)} {i.unit} · alerte à {formatQty(i.stock_alert_threshold ?? 0)} {i.unit}
                  </div>
                </div>
              </div>
            ))}
            {lowStock.length > 5 && (
              <p className="text-ink-3 text-xs" style={{ margin: '.4rem 0 0' }}>
                Et {lowStock.length - 5} autre{lowStock.length - 5 > 1 ? 's' : ''} dans le catalogue.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Toggle catégorie */}
      <div style={{ display: 'flex', gap: '.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`filter-pill${category === 'equipment' ? ' on' : ''}`}
          onClick={() => { setCategory('equipment'); setFilter('all') }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Wrench size={13} strokeWidth={2} />
          Équipements ({regAlerts.length})
        </button>
        <button
          type="button"
          className={`filter-pill${category === 'certifications' ? ' on' : ''}`}
          onClick={() => { setCategory('certifications'); setFilter('all') }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <HardHat size={13} strokeWidth={2} />
          Habilitations ({certAlerts.length})
        </button>
        <button
          type="button"
          className={`filter-pill${category === 'vehicles' ? ' on' : ''}`}
          onClick={() => { setCategory('vehicles'); setFilter('all') }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Car size={13} strokeWidth={2} />
          Véhicules ({vehAlerts.length})
        </button>
        {contratsEnabled && (
          <button
            type="button"
            className={`filter-pill${category === 'contracts' ? ' on' : ''}`}
            onClick={() => { setCategory('contracts'); setFilter('all') }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileSignature size={13} strokeWidth={2} />
            Contrats ({ctrAlerts.length})
          </button>
        )}
      </div>

      {/* Sites avec un parc mais aucune visite : pas encore d'échéance calculable */}
      {!loading && category === 'equipment' && sitesWithoutVisit.length > 0 && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-top">
            <span className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={15} strokeWidth={2} />
              Sites sans visite prévue ({sitesWithoutVisit.length})
            </span>
            <span className="text-ink-3 text-xs font-light">
              Équipements enregistrés, aucune visite planifiée ni faite
            </span>
          </div>
          <div className="alerts-list">
            {(showAllSites ? sitesWithoutVisit : sitesWithoutVisit.slice(0, 5)).map((s) => (
              <div key={s.siteId} className="alert-row">
                <div className="alert-icon">
                  <MapPin size={18} strokeWidth={2} />
                </div>
                <div className="alert-main">
                  <div className="alert-title">
                    {s.clientName}
                    <span className="alert-site"> — {s.siteName}</span>
                  </div>
                  <div className="alert-meta">
                    {s.unitCount} équipement{s.unitCount > 1 ? 's' : ''} · {EQUIPMENT_FAMILIES
                      .filter((f) => s.families.includes(f))
                      .map((f) => EQUIPMENT_FAMILY_LABELS[f as EquipmentFamily])
                      .join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-sm acc"
                  onClick={() => setPlanSite(s)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'center' }}
                >
                  <CalendarPlus size={13} /> Planifier
                </button>
              </div>
            ))}
          </div>
          {sitesWithoutVisit.length > 5 && (
            <button type="button" className="btn-sm" style={{ marginTop: '.5rem' }} onClick={() => setShowAllSites((v) => !v)}>
              {showAllSites ? 'Réduire' : `Afficher les ${sitesWithoutVisit.length} sites`}
            </button>
          )}
        </div>
      )}

      {planSite && (
        <InterventionModal
          open
          onClose={() => setPlanSite(null)}
          seed={{
            client_id: planSite.clientId,
            client_name: planSite.clientName,
            site_id: planSite.siteId,
            site_name: planSite.siteName,
            address: planSite.address ?? undefined,
            equipment_types: typesForFamilies(planSite.families) as CreateInterventionInput['equipment_types'],
            priority: 'reglementaire',
            intervention_type: 'preventive',
          }}
          onChanged={() => {
            const planned = planSite.siteId
            setPlanSite(null)
            setSitesWithoutVisit((list) => list.filter((x) => x.siteId !== planned))
          }}
        />
      )}

      {/* Filtres par gravité */}
      {activeList.length > 0 && (
        <div style={{ display: 'flex', gap: '.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`filter-pill${filter === 'all' ? ' on' : ''}`}
            onClick={() => setFilter('all')}
          >
            Toutes ({activeList.length})
          </button>
          <button
            type="button"
            className={`filter-pill${filter === 'overdue' ? ' on' : ''}`}
            onClick={() => setFilter('overdue')}
          >
            {category === 'equipment' || category === 'contracts' ? 'En retard' : category === 'certifications' ? 'Expirées' : 'Dépassées'} ({activeCounts.overdue})
          </button>
          <button
            type="button"
            className={`filter-pill${filter === 'urgent' ? ' on' : ''}`}
            onClick={() => setFilter('urgent')}
          >
            Urgent ({activeCounts.urgent})
          </button>
          <button
            type="button"
            className={`filter-pill${filter === 'soon' ? ' on' : ''}`}
            onClick={() => setFilter('soon')}
          >
            Bientôt ({activeCounts.soon})
          </button>
          <button
            type="button"
            className={`filter-pill${filter === 'ok' ? ' on' : ''}`}
            onClick={() => setFilter('ok')}
          >
            Ok ({activeCounts.ok})
          </button>
        </div>
      )}

      <div className="card">
        {loading && <p className="text-ink-2 text-sm font-light">Calcul en cours…</p>}

        {error && !loading && (
          <p className="text-red text-sm">Erreur : {error}</p>
        )}

        {/* Mode Équipements */}
        {!loading && !error && category === 'equipment' && regAlerts.length === 0 && (
          <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>
              Aucune alerte équipement pour le moment.
            </p>
            <p className="text-ink-3 text-xs font-light" style={{ maxWidth: 420, margin: '0 auto' }}>
              Les alertes sont calculées à partir des interventions terminées. Dès que vous terminez
              votre premier rapport, la prochaine échéance apparaîtra ici automatiquement.
            </p>
          </div>
        )}

        {!loading && !error && category === 'equipment' && filteredReg.length > 0 && (
          <div className="alerts-list">
            {filteredReg.map((a) => {
              const sev = regulatoryAlertSeverity(a)
              const meta = SEVERITY_META[sev]
              const Icon = meta.icon
              const covered = plannedVisitCovers(a)
              const plannedPast = !!a.plannedVisit && a.plannedVisit.date < new Date().toISOString().slice(0, 10)
              const equipLabel =
                EQUIPMENT_TYPES[a.equipmentType as EquipmentType] ?? a.equipmentType
              const freqLabel =
                INSPECTION_FREQUENCIES_LABEL[a.equipmentType as EquipmentType] ?? 'Annuel'
              return (
                <div key={a.key} className={`alert-row ${meta.cls}`}>
                  <div className="alert-icon">
                    <Icon size={18} strokeWidth={2} />
                  </div>
                  <div className="alert-main">
                    <div className="alert-title">
                      {a.clientName}
                      {a.siteName && <span className="alert-site"> — {a.siteName}</span>}
                    </div>
                    <div className="alert-meta">
                      {equipLabel} · contrôle {freqLabel.toLowerCase()} · dernière interv. {formatDate(a.lastInterventionDate)} ({a.lastInterventionReference})
                    </div>
                    {a.plannedVisit && (
                      <div className="alert-meta" style={{ color: covered ? '#0E7A3F' : '#A83A3A' }}>
                        {covered
                          ? <>Visite prévue le {formatDate(a.plannedVisit.date)} ({a.plannedVisit.reference})</>
                          : plannedPast
                            ? <>Visite prévue le {formatDate(a.plannedVisit.date)} ({a.plannedVisit.reference}) mais pas encore faite</>
                            : <>Visite prévue le {formatDate(a.plannedVisit.date)} ({a.plannedVisit.reference}), trop tard pour cette échéance</>}
                      </div>
                    )}
                    {a.uncheckedCount > 0 && (
                      <div className="alert-meta" style={{ color: '#C45A1A' }}>
                        {a.uncheckedCount} équipement{a.uncheckedCount > 1 ? 's' : ''} non vérifié{a.uncheckedCount > 1 ? 's' : ''} lors de cette intervention : contrôle à reprendre
                      </div>
                    )}
                  </div>
                  <div className="alert-due">
                    <div className="alert-due-date">{formatDate(covered ? a.plannedVisit!.date : a.nextDueDate)}</div>
                    <div className="alert-due-days">{covered ? 'Visite planifiée' : formatDaysLabel(a.daysUntilDue)}</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Mode Habilitations */}
        {!loading && !error && category === 'certifications' && certAlerts.length === 0 && (
          <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>
              Aucune habilitation enregistrée.
            </p>
            <p className="text-ink-3 text-xs font-light" style={{ maxWidth: 420, margin: '0 auto' }}>
              Allez dans la fiche d'un technicien et cliquez sur "Ajouter" dans la section Habilitations.
              Les certifs qui approchent de leur expiration apparaîtront ici.
            </p>
          </div>
        )}

        {!loading && !error && category === 'certifications' && filteredCert.length > 0 && (
          <div className="alerts-list">
            {filteredCert.map((a) => {
              const sev = classifyAlert(a.daysUntilExpiry)
              const meta = SEVERITY_META[sev]
              const Icon = meta.icon
              return (
                <div key={a.key} className={`alert-row ${meta.cls}`}>
                  <div className="alert-icon">
                    <Icon size={18} strokeWidth={2} />
                  </div>
                  <div className="alert-main">
                    <div className="alert-title">
                      {a.technicianName}
                      <span className="alert-site"> — {a.certificationName}</span>
                    </div>
                    <div className="alert-meta">
                      <Award size={11} strokeWidth={2} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 4 }} />
                      {a.issuingBody ?? 'Habilitation / formation'} · expire le {formatDate(a.expiresAt)}
                    </div>
                  </div>
                  <div className="alert-due">
                    <div className="alert-due-date">{formatDate(a.expiresAt)}</div>
                    <div className="alert-due-days">{formatExpiryLabel(a.daysUntilExpiry)}</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Mode Véhicules */}
        {!loading && !error && category === 'vehicles' && vehAlerts.length === 0 && (
          <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>
              Aucune alerte véhicule pour le moment.
            </p>
            <p className="text-ink-3 text-xs font-light" style={{ maxWidth: 420, margin: '0 auto' }}>
              Allez dans RH → Véhicules et enregistrez vos véhicules avec leurs dates clés
              (contrôle technique, assurance, vidange). Les alertes apparaîtront ici automatiquement.
            </p>
          </div>
        )}

        {!loading && !error && category === 'vehicles' && filteredVeh.length > 0 && (
          <div className="alerts-list">
            {filteredVeh.map((a) => {
              const sev = classifyAlert(a.daysUntilDue)
              const meta = SEVERITY_META[sev]
              const Icon = meta.icon
              const CheckIcon = VEHICLE_CHECK_ICON[a.type]
              const vehicleLabel = a.brand || a.model
                ? `${a.brand ?? ''} ${a.model ?? ''}`.trim()
                : null
              return (
                <div key={a.key} className={`alert-row ${meta.cls}`}>
                  <div className="alert-icon">
                    <Icon size={18} strokeWidth={2} />
                  </div>
                  <div className="alert-main">
                    <div className="alert-title">
                      {formatPlate(a.licensePlate)}
                      {vehicleLabel && <span className="alert-site"> — {vehicleLabel}</span>}
                    </div>
                    <div className="alert-meta">
                      <CheckIcon size={11} strokeWidth={2} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 4 }} />
                      {VEHICLE_CHECK_LABEL[a.type]}
                      {a.technicianName ? ` · ${a.technicianName}` : ' · Pool commun'}
                      {' · '}échéance {formatDate(a.dueDate)}
                    </div>
                  </div>
                  <div className="alert-due">
                    <div className="alert-due-date">{formatDate(a.dueDate)}</div>
                    <div className="alert-due-days">{formatExpiryLabel(a.daysUntilDue)}</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Mode Contrats */}
        {!loading && !error && category === 'contracts' && ctrAlerts.length === 0 && (
          <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>
              Aucune échéance de contrat dans les 90 prochains jours.
            </p>
            <p className="text-ink-3 text-xs font-light" style={{ maxWidth: 420, margin: '0 auto' }}>
              Les reconductions, fins de contrat et révisions de prix apparaîtront ici 90 jours à l'avance.
            </p>
          </div>
        )}

        {!loading && !error && category === 'contracts' && filteredCtr.length > 0 && (
          <div className="alerts-list">
            {filteredCtr.map((a) => {
              const sev = classifyAlert(a.daysUntil)
              const meta = SEVERITY_META[sev]
              const Icon = meta.icon
              return (
                <Link key={a.key} to={`/contrats?open=${a.contract.id}`} className={`alert-row ${meta.cls}`} style={{ textDecoration: 'none', color: 'inherit' }}>
                  <div className="alert-icon">
                    <Icon size={18} strokeWidth={2} />
                  </div>
                  <div className="alert-main">
                    <div className="alert-title">
                      {a.contract.client_name}
                      <span className="alert-site"> — {a.title}</span>
                    </div>
                    <div className="alert-meta">
                      <FileSignature size={11} strokeWidth={2} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 4 }} />
                      {a.contract.reference} · {a.detail}
                    </div>
                  </div>
                  <div className="alert-due">
                    <div className="alert-due-date">{formatDate(a.date)}</div>
                    <div className="alert-due-days">{a.kind === 'revision' ? 'À appliquer' : formatDaysLabel(a.daysUntil)}</div>
                  </div>
                </Link>
              )
            })}
          </div>
        )}

        {!loading && !error && activeList.length > 0 && (() => {
          const visible =
            category === 'equipment'
              ? filteredReg.length
              : category === 'certifications'
                ? filteredCert.length
                : category === 'vehicles'
                  ? filteredVeh.length
                  : filteredCtr.length
          return visible === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
              <p className="text-ink-3 text-sm font-light">Aucune alerte dans ce filtre.</p>
            </div>
          ) : null
        })()}
      </div>
    </>
  )
}
