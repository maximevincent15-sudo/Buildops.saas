import { ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { updateSiteSafetySystems } from '../api'
import {
  SAFETY_STATUSES,
  SAFETY_STATUS_LABELS,
  SAFETY_SYSTEM_KEYS,
  SAFETY_SYSTEM_LABELS,
  countFilledSafety,
  parseSafetySystems,
} from '../siteSafety'
import type { SafetyStatus, SafetySystemKey, SiteSafetySystems } from '../siteSafety'

type Props = {
  siteId: string
  /** Valeur de sites.safety_systems */
  initial: unknown
  readOnly?: boolean
  /** Ouverte d'emblée (sinon : une ligne de résumé et « Renseigner ») */
  defaultOpen?: boolean
  onSaved?: (systems: SiteSafetySystems) => void
  /** Sans marge au-dessus (posée sous une barre de filtres) */
  flush?: boolean
}

/**
 * Moyens de secours du site : pour chaque famille, qui l'entretient.
 * Chaque choix est enregistré tout de suite (y compris hors ligne : il part
 * dans la file d'attente). Un second clic sur le même choix l'efface.
 * Changer de site : donner key={siteId} pour repartir de sa valeur.
 */
export function SiteSafetyCard({ siteId, initial, readOnly, defaultOpen, onSaved, flush }: Props) {
  const [systems, setSystems] = useState<SiteSafetySystems>(() => parseSafetySystems(initial))
  const [open, setOpen] = useState(!!defaultOpen)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const saveSeq = useRef(0)

  const filled = countFilledSafety(systems)
  const leads = SAFETY_SYSTEM_KEYS.filter((k) => systems[k] === 'aucun' || systems[k] === 'autre').length

  async function choose(key: SafetySystemKey, status: SafetyStatus) {
    if (readOnly) return
    const next: SiteSafetySystems = { ...systems }
    if (next[key] === status) delete next[key]
    else next[key] = status
    setSystems(next)
    const seq = ++saveSeq.current
    setState('saving')
    try {
      await updateSiteSafetySystems(siteId, next)
      if (seq !== saveSeq.current) return
      setState('saved')
      onSaved?.(next)
    } catch {
      if (seq !== saveSeq.current) return
      setState('error')
    }
  }

  return (
    <div className="card" style={{ marginTop: flush ? 0 : '1rem' }}>
      <div className="card-top">
        <span className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={15} strokeWidth={2} />
          Moyens de secours du site
          <span className="text-ink-3 text-xs font-light">({filled}/{SAFETY_SYSTEM_KEYS.length} renseignés)</span>
        </span>
        <button type="button" className="btn-sm" onClick={() => setOpen((v) => !v)}>
          {open ? 'Masquer' : readOnly ? 'Afficher' : filled === 0 ? 'Renseigner' : 'Modifier'}
        </button>
      </div>

      {!open && (
        <p className="text-ink-3 text-sm font-light" style={{ margin: 0 }}>
          {filled === 0
            ? "Qui entretient les extincteurs, le désenfumage, le SSI… de ce site ? Le client le verra dans le rapport, et les familles sans entretien connu deviennent des pistes de devis."
            : leads > 0
              ? `${leads} famille${leads > 1 ? 's' : ''} suivie${leads > 1 ? 's' : ''} par une autre entreprise ou sans entretien connu : ${leads > 1 ? 'elles apparaissent' : 'elle apparaît'} dans les pistes de devis.`
              : 'Tout ce qui est renseigné est entretenu par vous.'}
        </p>
      )}

      {open && (
        <>
          <p className="text-ink-3 text-sm font-light" style={{ margin: '0 0 .6rem' }}>
            Une fois par site, puis à corriger si ça change. Les familles absentes du site ne figurent pas dans le rapport.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {SAFETY_SYSTEM_KEYS.map((key) => (
              <div key={key}>
                <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)', marginBottom: 4 }}>
                  {SAFETY_SYSTEM_LABELS[key]}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {SAFETY_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={`filter-pill${systems[key] === status ? ' on' : ''}`}
                      style={{ padding: '.3rem .7rem' }}
                      disabled={readOnly}
                      aria-pressed={systems[key] === status}
                      onClick={() => void choose(key, status)}
                    >
                      {SAFETY_STATUS_LABELS[status]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs font-light" style={{ margin: '.7rem 0 0', minHeight: 16, color: state === 'error' ? 'var(--red)' : 'var(--ink3)' }}>
            {state === 'saving' && 'Enregistrement…'}
            {state === 'saved' && 'Enregistré.'}
            {state === 'error' && "L'enregistrement a échoué. Réessayez."}
          </p>
        </>
      )}
    </div>
  )
}
