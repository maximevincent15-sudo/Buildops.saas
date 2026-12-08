import { FolderInput, FolderOpen, Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listDossiers } from '../features/dossiers/api'
import { DossierImportModal } from '../features/dossiers/components/DossierImportModal'
import type { DossierSummary } from '../features/dossiers/api'
import { DOSSIER_FILTER_LABELS, dossierMatchReason, matchesDossierFilter, matchesDossierSearch } from '../features/dossiers/summary'
import type { DossierFilter } from '../features/dossiers/summary'

const FILTERS: DossierFilter[] = ['all', 'a_planifier', 'faits', 'a_facturer']

const frDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** État du dossier en quelques pastilles : visites, rapports, facture */
function DossierBadges({ d }: { d: DossierSummary }) {
  const { done, planned, toPlan } = d.visits
  const badges: Array<{ label: string; cls: string }> = []
  if (done > 0) badges.push({ label: plural(done, 'visite faite', 'visites faites'), cls: 'badge b-grn' })
  if (planned > 0) badges.push({ label: plural(planned, 'visite planifiée', 'visites planifiées'), cls: 'badge b-blu' })
  if (toPlan > 0) badges.push({ label: plural(toPlan, 'visite à planifier', 'visites à planifier'), cls: 'badge b-org' })
  if (d.reportCount > 0) badges.push({ label: plural(d.reportCount, 'rapport', 'rapports'), cls: 'badge b-gry' })
  if (d.invoice) {
    const cls = { grn: 'badge b-grn', org: 'badge b-org', red: 'badge b-red', gry: 'badge b-gry' }[d.invoice.tone]
    badges.push({ label: d.invoice.label, cls })
  } else if (d.toInvoice) {
    badges.push({ label: 'Pas de facture', cls: 'badge b-gry' })
  }
  if (badges.length === 0) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }}>
      {badges.map((b) => <span key={b.label} className={b.cls}>{b.label}</span>)}
    </div>
  )
}

/** Liste des dossiers (un par N° de dossier) : recherche sur tout, filtres rapides, état de chaque dossier */
export function DossiersPage() {
  const [dossiers, setDossiers] = useState<DossierSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<DossierFilter>('all')
  const [year, setYear] = useState('all')
  const [importOpen, setImportOpen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    listDossiers()
      .then((list) => { if (alive) { setDossiers(list); setError(null) } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'Erreur inconnue') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [reloadKey])

  const years = useMemo(
    () => Array.from(new Set(dossiers.flatMap((d) => d.years))).sort().reverse(),
    [dossiers],
  )

  // Recherche et année d'abord : les compteurs des filtres portent sur ce résultat
  const searched = useMemo(
    () => dossiers.filter((d) => (year === 'all' || d.years.includes(year)) && matchesDossierSearch(search, d)),
    [dossiers, search, year],
  )
  const counts = useMemo(() => {
    const c = {} as Record<DossierFilter, number>
    for (const f of FILTERS) c[f] = searched.filter((d) => matchesDossierFilter(d, f)).length
    return c
  }, [searched])
  const filtered = useMemo(() => searched.filter((d) => matchesDossierFilter(d, filter)), [searched, filter])

  const hasActiveFilters = search.trim() !== '' || filter !== 'all' || year !== 'all'
  const clearFilters = () => { setSearch(''); setFilter('all'); setYear('all') }

  return (
    <>
      <div className="dash-top">
        <div>
          <div className="dash-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <FolderOpen size={22} strokeWidth={2} />
            Dossiers
          </div>
          <div className="dash-sub">
            Chaque chantier et tout ce qui s'y rattache : visites, rapports, devis, factures, documents et photos.
          </div>
        </div>
        <div className="dash-acts">
          <button
            type="button"
            className="btn-sm acc"
            onClick={() => setImportOpen(true)}
            title="Déposer des ZIP, des dossiers ou des fichiers : chaque document est rangé dans son dossier"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FolderInput size={14} strokeWidth={2} /> Importer des documents
          </button>
        </div>
      </div>
      {flash && <p className="text-grn text-sm" style={{ margin: '0 0 .8rem' }}>{flash}</p>}
      {importOpen && (
        <DossierImportModal
          knownNumbers={dossiers.map((d) => d.number)}
          onClose={() => setImportOpen(false)}
          onImported={(count) => {
            setReloadKey((k) => k + 1)
            setFlash(`${count} document${count > 1 ? 's' : ''} rangé${count > 1 ? 's' : ''} dans leurs dossiers.`)
            setTimeout(() => setFlash(null), 5000)
          }}
        />
      )}

      <div className="card">
        {dossiers.length > 0 && (
          <div className="archive-filters" style={{ marginBottom: '1rem' }}>
            <div className="archive-search">
              <Search size={14} strokeWidth={2} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher : N° de dossier, client, site, adresse, ville, N° de visite, technicien, devis, facture…"
              />
            </div>
            <div className="archive-pills" style={{ alignItems: 'center' }}>
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`filter-pill${filter === f ? ' on' : ''}`}
                  onClick={() => setFilter(f)}
                >
                  {DOSSIER_FILTER_LABELS[f]} ({counts[f]})
                </button>
              ))}
              {years.length > 1 && (
                <select value={year} onChange={(e) => setYear(e.target.value)} className="archive-select" aria-label="Année">
                  <option value="all">Toutes les années</option>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              {hasActiveFilters && (
                <button type="button" className="archive-clear" onClick={clearFilters} title="Réinitialiser la recherche et les filtres">
                  <X size={12} strokeWidth={2.5} />
                  Effacer les filtres
                </button>
              )}
            </div>
          </div>
        )}

        {loading && <p className="text-ink-2 text-sm font-light">Chargement des dossiers…</p>}
        {error && !loading && <p className="text-red text-sm">Erreur : {error}</p>}

        {!loading && !error && dossiers.length === 0 && (
          <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
            <FolderOpen size={32} strokeWidth={1.5} className="text-ink-3" style={{ margin: '0 auto .5rem' }} />
            <p className="text-ink-2 font-light" style={{ marginBottom: '.5rem' }}>Aucun dossier pour l'instant.</p>
            <p className="text-ink-3 text-xs font-light" style={{ maxWidth: 460, margin: '0 auto 1rem' }}>
              Donnez un N° de dossier à un site (Équipements, choisissez le site, puis « Modifier ce site ») ou à une visite (Planning) :
              son dossier apparaît ici, avec ses visites, ses rapports, ses devis, ses factures et ses documents. Chaque année a son numéro.
            </p>
            <Link to="/equipements" className="btn-sm">Aller aux équipements</Link>
          </div>
        )}

        {!loading && !error && dossiers.length > 0 && filtered.length === 0 && (
          <p className="text-ink-3 text-sm font-light">
            {search.trim()
              ? <>Aucun dossier ne correspond à « {search} »{filter !== 'all' || year !== 'all' ? ' avec ces filtres' : ''}.</>
              : 'Aucun dossier avec ces filtres.'}
          </p>
        )}

        {!loading && !error && filtered.length > 0 && (
          <div className="archive-list">
            {filtered.map((d) => {
              const reason = dossierMatchReason(search, d)
              return (
                <Link key={d.number} to={`/dossiers/${encodeURIComponent(d.number)}`} className="archive-row b-acc" style={{ textDecoration: 'none', color: 'inherit' }}>
                  <div className="archive-icon b-acc"><FolderOpen size={14} strokeWidth={2} /></div>
                  <div className="archive-main">
                    <div className="archive-title">
                      <strong>{d.number}</strong>
                      {d.years.length > 0 && <span className="archive-light"> · {d.years.join(', ')}</span>}
                      {d.clientNames.length > 0 && <span className="archive-light"> — {d.clientNames.join(', ')}</span>}
                    </div>
                    <div className="archive-meta">
                      {d.siteNames.length === 0
                        ? 'Aucun site rattaché'
                        : `${d.siteNames.length} site${d.siteNames.length > 1 ? 's' : ''} : ${d.siteNames.join(', ')}`}
                      {d.lateVisit && <span style={{ color: 'var(--org)', fontWeight: 400 }}> · Visite prévue le {frDate(d.lateVisit)}, pas encore faite</span>}
                      {d.nextVisit && <> · Prochaine visite le {frDate(d.nextVisit)}</>}
                    </div>
                    {reason && <div className="archive-meta" style={{ color: 'var(--acc)', fontWeight: 400 }}>Trouvé : {reason}</div>}
                    <DossierBadges d={d} />
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}
