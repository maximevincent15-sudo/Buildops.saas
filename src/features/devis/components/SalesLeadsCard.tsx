import { Lightbulb, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { listSitesWithSafetySystems } from '../../equipment/api'
import type { Site } from '../../equipment/schemas'
import { SAFETY_SYSTEM_KEYS, SAFETY_SYSTEM_LABELS, parseSafetySystems } from '../../equipment/siteSafety'
import type { SafetySystemKey } from '../../equipment/siteSafety'
import { QUOTE_STATUS_LABEL } from '../constants'
import type { QuoteStatus } from '../constants'
import type { Quote, UpsertQuoteInput } from '../schemas'

type Props = {
  /** Devis existants : une piste déjà chiffrée affiche son devis */
  quotes: Quote[]
  /** Ouvre la modale de devis pré-remplie */
  onCreateQuote: (seed: Partial<UpsertQuoteInput>, notice: string) => void
  /** Ouvre un devis existant */
  onOpenQuote: (quoteId: string) => void
}

type Lead = {
  site: Site & { client_name: string | null }
  /** Présent, sans entretien connu */
  none: SafetySystemKey[]
  /** Entretenu par une autre entreprise */
  other: SafetySystemKey[]
}

const VISIBLE = 5

function siteAddress(site: Site): string {
  return [site.address, [site.postal_code, site.city].filter(Boolean).join(' ')].filter((p) => p && p.trim()).join(', ')
}

/**
 * Pistes de devis : les familles présentes sur un site sans entretien connu,
 * ou suivies par une autre entreprise, relevées par les techniciens dans
 * « Moyens de secours du site ». Un clic prépare le devis du site.
 */
export function SalesLeadsCard({ quotes, onCreateQuote, onOpenQuote }: Props) {
  const [sites, setSites] = useState<Array<Site & { client_name: string | null }>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    let alive = true
    listSitesWithSafetySystems()
      .then((rows) => { if (alive) setSites(rows) })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'Erreur') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  const leads = useMemo<Lead[]>(() => {
    const out: Lead[] = []
    for (const site of sites) {
      const systems = parseSafetySystems(site.safety_systems)
      const none = SAFETY_SYSTEM_KEYS.filter((k) => systems[k] === 'aucun')
      const other = SAFETY_SYSTEM_KEYS.filter((k) => systems[k] === 'autre')
      if (none.length || other.length) out.push({ site, none, other })
    }
    // Sans entretien connu d'abord (le plus simple à proposer), puis le plus de familles
    return out.sort((a, b) =>
      Number(b.none.length > 0) - Number(a.none.length > 0)
      || (b.none.length + b.other.length) - (a.none.length + a.other.length)
      || (a.site.client_name ?? '').localeCompare(b.site.client_name ?? '', 'fr'))
  }, [sites])

  /** Dernier devis du même client pour le même site */
  const quoteBySite = useMemo(() => {
    const map = new Map<string, Quote>()
    for (const q of quotes) {
      if (!q.client_id || !q.site_name) continue
      const key = `${q.client_id}|${q.site_name.trim().toLowerCase()}`
      const prev = map.get(key)
      if (!prev || (q.issue_date ?? '') > (prev.issue_date ?? '')) map.set(key, q)
    }
    return map
  }, [quotes])

  function createQuote(lead: Lead) {
    const families = lead.none.length ? lead.none : lead.other
    const labels = families.map((k) => SAFETY_SYSTEM_LABELS[k])
    const { site } = lead
    onCreateQuote(
      {
        client_id: site.client_id,
        client_name: site.client_name ?? site.name,
        site_name: site.name,
        site_address: siteAddress(site) || undefined,
        dossier_number: site.dossier_number ?? undefined,
        notes: `Proposition d'entretien des moyens de secours du site ${site.name}.`,
        lines: labels.map((label, i) => ({
          position: i,
          description: `Vérification et entretien : ${label} (${site.name})`,
          quantity: 1,
          unit_price_ht: 0,
          vat_rate: 20,
        })),
      },
      `Piste de devis : ${labels.join(', ')} sur le site ${site.name}. Complétez les quantités et les prix, puis créez le devis.`,
    )
  }

  const visible = showAll ? leads : leads.slice(0, VISIBLE)

  return (
    <div className="card" style={{ marginBottom: '1rem' }}>
      <div className="card-top">
        <span className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Lightbulb size={15} strokeWidth={2} />
          Pistes de devis
          {!loading && leads.length > 0 && <span className="text-ink-3 text-xs font-light">({leads.length} site{leads.length > 1 ? 's' : ''})</span>}
        </span>
      </div>

      {loading && <p className="text-ink-3 text-sm font-light" style={{ margin: 0 }}>Chargement…</p>}
      {error && !loading && <p className="text-red text-sm" style={{ margin: 0 }}>Erreur : {error}</p>}

      {!loading && !error && leads.length === 0 && (
        <p className="text-ink-3 text-sm font-light" style={{ margin: 0 }}>
          Aucune piste pour l'instant. Vos techniciens indiquent, pour chaque site, qui entretient les extincteurs, le désenfumage, le SSI…
          (carte « Moyens de secours du site » du rapport de visite, ou page Équipements). Ce qui n'a pas d'entretien connu apparaît ici.
        </p>
      )}

      {!loading && !error && leads.length > 0 && (
        <>
          <p className="text-ink-3 text-sm font-light" style={{ margin: '0 0 .6rem' }}>
            Familles présentes sur vos sites, sans entretien connu ou suivies par une autre entreprise.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {visible.map((lead) => {
              const existing = quoteBySite.get(`${lead.site.client_id}|${lead.site.name.trim().toLowerCase()}`)
              return (
                <div
                  key={lead.site.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '.6rem 0', borderTop: '1px solid var(--brd)' }}
                >
                  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink)' }}>
                      {lead.site.client_name && lead.site.client_name !== lead.site.name ? `${lead.site.client_name} · ` : ''}{lead.site.name}
                      {lead.site.city && <span className="text-ink-3 font-light"> · {lead.site.city}</span>}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 4 }}>
                      {lead.none.map((k) => (
                        <span key={k} className="badge b-org" title="Présent sur le site, sans entretien connu">{SAFETY_SYSTEM_LABELS[k]} · sans entretien</span>
                      ))}
                      {lead.other.map((k) => (
                        <span key={k} className="badge b-gry" title="Entretenu par une autre entreprise">{SAFETY_SYSTEM_LABELS[k]} · autre entreprise</span>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {existing && (
                      <button type="button" className="btn-sm" onClick={() => onOpenQuote(existing.id)} title="Dernier devis de ce site">
                        {existing.reference} · {QUOTE_STATUS_LABEL[existing.status as QuoteStatus]}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                      onClick={() => createQuote(lead)}
                    >
                      <Plus size={13} strokeWidth={2} />
                      Créer un devis
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {leads.length > VISIBLE && (
            <button type="button" className="btn-sm" style={{ marginTop: '.4rem' }} onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Réduire' : `Voir les ${leads.length} pistes`}
            </button>
          )}
        </>
      )}
    </div>
  )
}
