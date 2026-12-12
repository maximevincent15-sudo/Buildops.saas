import { Building2, FolderOpen, Layers, Pencil, Plus, Printer, QrCode, Search, Table2, Upload, X } from 'lucide-react'
import { StoredImg } from '../shared/ui/StoredImg'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '../features/auth/store'
import { listClients } from '../features/clients/api'
import type { Client } from '../features/clients/schemas'
import { listEquipmentUnits, listSites } from '../features/equipment/api'
import { attributesSummary, unitRepere, unitTypeLine } from '../features/equipment/identification'
import { BatchAddUnitsModal } from '../features/equipment/components/BatchAddUnitsModal'
import { EquipmentUnitModal } from '../features/equipment/components/EquipmentUnitModal'
import { LabelsModal } from '../features/equipment/components/LabelsModal'
import { QrScanner } from '../features/equipment/components/QrScanner'
import { SiteModal } from '../features/equipment/components/SiteModal'
import { SiteSafetyCard } from '../features/equipment/components/SiteSafetyCard'
import {
  EQUIPMENT_FAMILIES,
  EQUIPMENT_FAMILY_LABELS,
  NEVER_CHECKED_HINT,
  computeNextReplacementYear,
  isNeverChecked,
  unitStatusLabel,
} from '../features/equipment/schemas'
import type {
  EquipmentFamily,
  EquipmentStatus,
  EquipmentUnit,
  Site,
} from '../features/equipment/schemas'
import { matchUnitByQr } from '../shared/lib/qr'
import { normalizeSearch } from '../shared/lib/search'

/** Lignes affichées d'un coup (puis « Afficher plus ») : un parc de milliers d'équipements reste fluide */
const ROWS_STEP = 200

type FamilyFilter = 'all' | EquipmentFamily
/** « unchecked » : en service, jamais contrôlé */
type StatusFilter = 'all' | EquipmentStatus | 'unchecked'

const STATUS_BADGE: Record<EquipmentStatus, string> = {
  active: 'b-grn',
  to_watch: 'b-org',
  to_replace: 'b-red',
  replaced: 'b-gry',
  removed: 'b-gry',
}

export function EquipementsPage() {
  const [units, setUnits] = useState<EquipmentUnit[]>([])
  const [sites, setSites] = useState<Site[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Modales
  const [unitModalOpen, setUnitModalOpen] = useState(false)
  const [editingUnit, setEditingUnit] = useState<EquipmentUnit | null>(null)
  const [siteModalOpen, setSiteModalOpen] = useState(false)
  const [editingSite, setEditingSite] = useState<Site | null>(null)
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [labelsOpen, setLabelsOpen] = useState(false)
  // Étiquette scannée avec l'appareil photo (/e/<code>) → /equipements?open=<id>
  const [searchParams, setSearchParams] = useSearchParams()
  const openId = searchParams.get('open')

  // Filtres
  const [search, setSearch] = useState('')
  // « Afficher plus » : revient à la première tranche dès qu'un filtre change
  const [more, setMore] = useState<{ key: string; n: number }>({ key: '', n: ROWS_STEP })
  const [scanOpen, setScanOpen] = useState(false)
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [familyFilter, setFamilyFilter] = useState<FamilyFilter>('all')
  // Site choisi par lien (?site=<id>, depuis la page d'un dossier)
  const [siteFilter, setSiteFilter] = useState<string>(() => new URLSearchParams(window.location.search).get('site') ?? 'all')
  const isAdmin = (useAuthStore((s) => s.profile)?.user_role ?? 'admin') === 'admin'
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [u, s, c] = await Promise.all([
        listEquipmentUnits(),
        listSites(),
        listClients(),
      ])
      setUnits(u)
      setSites(s)
      setClients(c)
      if (openId) {
        const found = u.find((x) => x.id === openId)
        if (found) {
          setEditingUnit(found)
          setUnitModalOpen(true)
        }
        setSearchParams((p) => { p.delete('open'); return p }, { replace: true })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sitesById = useMemo(() => {
    const map = new Map<string, Site>()
    for (const s of sites) map.set(s.id, s)
    return map
  }, [sites])

  const clientsById = useMemo(() => {
    const map = new Map<string, Client>()
    for (const c of clients) map.set(c.id, c)
    return map
  }, [clients])

  // Compteurs par famille (pour les pills)
  const familyCounts = useMemo(() => {
    const counts: Record<EquipmentFamily, number> = {
      extincteurs: 0,
      ria: 0,
      baes: 0,
      portes_cf: 0,
      desenfumage: 0,
      detection: 0,
      colonnes_seches: 0,
    }
    for (const u of units) counts[u.family]++
    return counts
  }, [units])

  // Sites triés par client puis par nom (menu « Tous sites »)
  const sortedSites = useMemo(
    () =>
      [...sites].sort((a, b) => {
        const ca = clientsById.get(a.client_id)?.name ?? ''
        const cb = clientsById.get(b.client_id)?.name ?? ''
        return ca.localeCompare(cb, 'fr') || a.name.localeCompare(b.name, 'fr')
      }),
    [sites, clientsById],
  )

  const filtered = useMemo(() => {
    const q = normalizeSearch(search)
    const list = units.filter((u) => {
      if (familyFilter !== 'all' && u.family !== familyFilter) return false
      if (siteFilter !== 'all' && u.site_id !== siteFilter) return false
      if (statusFilter === 'unchecked') {
        if (!isNeverChecked(u)) return false
      } else if (statusFilter !== 'all') {
        if (u.status !== statusFilter) return false
        if (statusFilter === 'active' && isNeverChecked(u)) return false
      }
      if (q) {
        // Recherche aussi par client et par site (« Beauséjour », « Tilleuls »…)
        const hay = normalizeSearch([
          clientsById.get(u.client_id)?.name ?? '',
          sitesById.get(u.site_id)?.name ?? '',
          sitesById.get(u.site_id)?.dossier_number ?? '',
          u.serial_number,
          unitRepere(u),
          u.subtype ?? '',
          attributesSummary(u.family, u.attributes),
          u.brand ?? '',
          u.model ?? '',
          u.implantation ?? '',
          u.qr_code ?? '',
          u.notes ?? '',
        ].join(' '))
        if (!hay.includes(q)) return false
      }
      return true
    })
    // Ordre alphabétique : client, site, famille, puis N° (01, 02… 10)
    return list.sort((a, b) => {
      const ca = clientsById.get(a.client_id)?.name ?? ''
      const cb = clientsById.get(b.client_id)?.name ?? ''
      const sa = sitesById.get(a.site_id)?.name ?? ''
      const sb = sitesById.get(b.site_id)?.name ?? ''
      return (
        ca.localeCompare(cb, 'fr') ||
        sa.localeCompare(sb, 'fr') ||
        EQUIPMENT_FAMILY_LABELS[a.family].localeCompare(EQUIPMENT_FAMILY_LABELS[b.family], 'fr') ||
        a.serial_number.localeCompare(b.serial_number, 'fr', { numeric: true })
      )
    })
  }, [units, search, familyFilter, siteFilter, statusFilter, clientsById, sitesById])

  const total = units.length
  const filterKey = `${search}|${familyFilter}|${siteFilter}|${statusFilter}`
  const limit = more.key === filterKey ? more.n : ROWS_STEP
  const shown = filtered.length

  const clearFilters = () => {
    setSearch('')
    setFamilyFilter('all')
    setSiteFilter('all')
    setStatusFilter('all')
  }

  const hasActiveFilters =
    search !== '' ||
    familyFilter !== 'all' ||
    siteFilter !== 'all' ||
    statusFilter !== 'all'

  return (
    <>
      <div className="dash-top">
        <div>
          <div className="dash-title">Inventaire équipements</div>
          <div className="dash-sub">
            {loading && 'Chargement…'}
            {!loading && total === 0 && 'Aucun équipement enregistré'}
            {!loading && total === 1 && '1 équipement suivi'}
            {!loading && total > 1 && `${total} équipements suivis`}
            {!loading && hasActiveFilters && ` · ${shown} affiché${shown > 1 ? 's' : ''}`}
          </div>
        </div>
        <div className="dash-acts">
          <button
            type="button"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => { setScanNotice(null); setScanOpen(true) }}
          >
            <QrCode size={13} strokeWidth={2} />
            Scanner
          </button>
          <button
            type="button"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => setLabelsOpen(true)}
          >
            <Printer size={13} strokeWidth={2} />
            Étiquettes QR
          </button>
          <Link
            to="/equipements/import"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Upload size={13} strokeWidth={2} />
            Importer
          </Link>
          <button
            type="button"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => {
              setEditingSite(null)
              setSiteModalOpen(true)
            }}
          >
            <Building2 size={13} strokeWidth={2} />
            Nouveau site
          </button>
          {isAdmin && (
            <Link
              to={siteFilter !== 'all' ? `/equipements/parc?site=${siteFilter}` : '/equipements/parc'}
              className="btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              title="Remplir le parc d'un site en tableau : zones, emplacements, appareils d'un ancien rapport"
            >
              <Table2 size={13} strokeWidth={2} />
              Parc du site
            </Link>
          )}
          <button
            type="button"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => setBatchModalOpen(true)}
          >
            <Layers size={13} strokeWidth={2} />
            Ajout en lot
          </button>
          <button
            type="button"
            className="btn-sm acc"
            onClick={() => {
              setEditingUnit(null)
              setUnitModalOpen(true)
            }}
          >
            <Plus size={13} strokeWidth={2} style={{ marginRight: 4 }} />
            Nouvelle unité
          </button>
        </div>
      </div>

      {error && (
        <p className="text-red text-sm" style={{ marginBottom: 12 }}>
          Erreur : {error}
        </p>
      )}

      {scanNotice && (
        <div className="card" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: '.6rem', background: '#FDF1E7', border: '1px solid #F0C9A6', color: '#8A3D0E', fontSize: '.85rem' }}>
          <span style={{ flex: 1 }}>{scanNotice}</span>
          <button type="button" onClick={() => setScanNotice(null)} aria-label="Fermer" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Pills famille */}
      <div
        style={{
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          marginBottom: 14,
        }}
      >
        <button
          type="button"
          className={`filter-pill${familyFilter === 'all' ? ' on' : ''}`}
          onClick={() => setFamilyFilter('all')}
        >
          Toutes ({total})
        </button>
        {EQUIPMENT_FAMILIES.map((fam) => (
          <button
            key={fam}
            type="button"
            className={`filter-pill${familyFilter === fam ? ' on' : ''}`}
            onClick={() => setFamilyFilter(fam)}
            disabled={familyCounts[fam] === 0}
            style={familyCounts[fam] === 0 ? { opacity: 0.4 } : undefined}
          >
            {EQUIPMENT_FAMILY_LABELS[fam]} ({familyCounts[fam]})
          </button>
        ))}
      </div>

      {/* Barre filtres secondaires */}
      <div
        style={{
          display: 'flex',
          gap: 8,
          marginBottom: 14,
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            flex: '1 1 240px',
            maxWidth: 320,
          }}
        >
          <Search
            size={14}
            strokeWidth={2}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--ink3)',
            }}
          />
          <input
            className="input-sm"
            type="text"
            placeholder="Rechercher (client, site, n°, marque, implantation…)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ paddingLeft: 30, width: '100%' }}
          />
        </div>
        <select
          className="input-sm"
          style={{ maxWidth: 340 }}
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
        >
          <option value="all">Tous sites</option>
          {sortedSites.map((s) => {
            const clientName = clientsById.get(s.client_id)?.name
            return (
              <option key={s.id} value={s.id}>
                {clientName && clientName !== s.name ? `${clientName} · ${s.name}` : s.name}
                {s.dossier_number ? ` · ${s.dossier_number}` : ''}
              </option>
            )
          })}
        </select>
        {siteFilter !== 'all' && (
          <button
            type="button"
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => {
              const s = sitesById.get(siteFilter)
              if (s) {
                setEditingSite(s)
                setSiteModalOpen(true)
              }
            }}
            title="Modifier le site sélectionné (adresse, contact, lien de partage du registre)"
          >
            <Pencil size={13} strokeWidth={2} />
            Modifier ce site
          </button>
        )}
        {isAdmin && siteFilter !== 'all' && sitesById.get(siteFilter)?.dossier_number && (
          <Link
            to={`/dossiers/${encodeURIComponent(sitesById.get(siteFilter)!.dossier_number!)}`}
            className="btn-sm"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            title="Ouvrir le dossier de ce site : visites, rapports, devis, factures, documents"
          >
            <FolderOpen size={13} strokeWidth={2} />
            Dossier
          </Link>
        )}
        <select
          className="input-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
        >
          <option value="all">Tous statuts</option>
          <option value="unchecked">Non contrôlé</option>
          <option value="active">Conforme</option>
          <option value="to_watch">À traiter</option>
          <option value="to_replace">À réformer</option>
          <option value="replaced">Remplacé</option>
        </select>
        {hasActiveFilters && (
          <button
            type="button"
            className="btn-sm"
            onClick={clearFilters}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <X size={12} strokeWidth={2} />
            Effacer
          </button>
        )}
      </div>

      {/* Moyens de secours du site sélectionné (page du rapport, pistes de devis) */}
      {siteFilter !== 'all' && sitesById.get(siteFilter) && (
        <div style={{ marginBottom: '1rem' }}>
          <SiteSafetyCard
            key={siteFilter}
            flush
            siteId={siteFilter}
            initial={sitesById.get(siteFilter)!.safety_systems}
            onSaved={(systems) => setSites((prev) => prev.map((x) => (x.id === siteFilter ? { ...x, safety_systems: systems } : x)))}
          />
        </div>
      )}

      <div className="card">
        {loading && (
          <p className="text-ink-2 text-sm font-light" style={{ padding: 12 }}>
            Chargement…
          </p>
        )}

        {!loading && total === 0 && (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <div style={{ fontSize: 14, color: 'var(--ink)', fontWeight: 500 }}>
              Aucun équipement pour l'instant
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--ink2)',
                marginTop: 6,
                marginBottom: 16,
              }}
            >
              {sites.length === 0
                ? "Commencez par créer un site pour un client, puis ajoutez des unités."
                : 'Ajoutez votre première unité manuellement ou importez un tableau Excel.'}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              {sites.length === 0 && (
                <button
                  type="button"
                  className="btn-sm acc"
                  onClick={() => {
                    setEditingSite(null)
                    setSiteModalOpen(true)
                  }}
                >
                  Créer un premier site
                </button>
              )}
              {sites.length > 0 && (
                <button
                  type="button"
                  className="btn-sm acc"
                  onClick={() => {
                    setEditingUnit(null)
                    setUnitModalOpen(true)
                  }}
                >
                  + Nouvelle unité
                </button>
              )}
            </div>
          </div>
        )}

        {!loading && total > 0 && shown === 0 && (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <div style={{ fontSize: 13.5, color: 'var(--ink2)' }}>
              Aucun équipement ne correspond à ces filtres.
            </div>
          </div>
        )}

        {!loading && shown > 0 && (
          <div style={{ overflowX: 'auto' }} data-eq-table>
            <table className="dtbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ width: 120 }}>Repère</th>
                  <th>Client · Site</th>
                  <th>Famille</th>
                  <th>Type</th>
                  <th>Marque</th>
                  <th style={{ width: 70 }}>Année</th>
                  <th style={{ width: 90 }}>Réforme</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, limit).map((u) => {
                  const site = sitesById.get(u.site_id)
                  const client = clientsById.get(u.client_id)
                  const nextYear =
                    u.next_replacement_year ??
                    computeNextReplacementYear(u.family, u.install_year, u.subtype)
                  const nowYear = new Date().getFullYear()
                  const isReformOverdue = nextYear !== null && nextYear <= nowYear
                  return (
                    <tr
                      key={u.id}
                      onClick={() => {
                        setEditingUnit(u)
                        setUnitModalOpen(true)
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {u.photo_url && (
                          <StoredImg src={u.photo_url} alt="" loading="lazy"
                            style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 5, verticalAlign: 'middle', marginRight: 6 }} />
                        )}
                        {unitRepere(u)}
                      </td>
                      <td>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                          {client?.name ?? '—'}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink2)' }}>
                          {site?.name ?? '—'}
                          {u.implantation ? ` · ${u.implantation}` : ''}
                        </div>
                      </td>
                      <td>
                        <span className="b-gry">{EQUIPMENT_FAMILY_LABELS[u.family]}</span>
                      </td>
                      <td style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12.5 }}>
                        {unitTypeLine(u) || '—'}
                      </td>
                      <td>{u.brand ?? '—'}</td>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {u.install_year ?? '—'}
                      </td>
                      <td
                        style={{
                          fontVariantNumeric: 'tabular-nums',
                          color: isReformOverdue ? 'var(--red)' : 'var(--ink2)',
                          fontWeight: isReformOverdue ? 600 : 400,
                        }}
                      >
                        {nextYear ?? '—'}
                      </td>
                      <td>
                        {isNeverChecked(u) ? (
                          <span className="b-gry" title={NEVER_CHECKED_HINT}>{unitStatusLabel(u.status, u.last_check_date)}</span>
                        ) : (
                          <span className={STATUS_BADGE[u.status]}>
                            {unitStatusLabel(u.status, u.last_check_date)}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {filtered.length > limit && (
              <div style={{ textAlign: 'center', padding: '12px 0 4px' }}>
                <button type="button" className="mf out" onClick={() => setMore({ key: filterKey, n: limit + ROWS_STEP })}>
                  Afficher plus ({filtered.length - limit} restants)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {scanOpen && (
        <QrScanner
          onClose={() => setScanOpen(false)}
          onResult={(text) => {
            setScanOpen(false)
            const found = matchUnitByQr(units, text)
            if (found) {
              setEditingUnit(found)
              setUnitModalOpen(true)
            } else {
              setScanNotice(`Aucun équipement ne porte ce code (« ${text.trim().slice(0, 60)} »). Ouvrez la fiche d'un équipement pour lui associer cette étiquette.`)
            }
          }}
        />
      )}

      <SiteModal
        open={siteModalOpen}
        onClose={() => {
          setSiteModalOpen(false)
          setEditingSite(null)
        }}
        onChanged={() => void load()}
        site={editingSite}
      />

      {labelsOpen && (
        <LabelsModal
          open
          onClose={() => setLabelsOpen(false)}
          onChanged={() => void load()}
          units={units}
          sites={sites}
          clients={clients}
          defaultSiteId={siteFilter}
        />
      )}

      <BatchAddUnitsModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        onCreated={() => void load()}
      />

      <EquipmentUnitModal
        open={unitModalOpen}
        onClose={() => {
          setUnitModalOpen(false)
          setEditingUnit(null)
        }}
        onChanged={() => void load()}
        unit={editingUnit}
      />
    </>
  )
}
