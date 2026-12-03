import { CheckCircle2, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../../shared/lib/supabase'
import { isOffline } from '../../../shared/lib/offline/state'
import { useAuthStore } from '../../auth/store'
import { hasDemoData, loadDemoData, removeDemoData } from '../../parametres/demoData'

type Props = {
  organizationId: string
  /** Ouvre la fenêtre « Nouvelle intervention » du tableau de bord */
  onPlanVisit: () => void
}

type Progress = {
  identity: boolean
  clients: boolean
  units: boolean
  technicians: boolean
  visits: boolean
  /** Compte d'exemple chargé (clients en demo.firovia.fr) */
  demo: boolean
}

const hiddenKey = (orgId: string) => `firovia.premiersPas.masque.${orgId}`

function readHidden(orgId: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(orgId)) === '1'
  } catch {
    return false
  }
}

async function hasRows(table: string): Promise<boolean> {
  const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true })
  if (error) throw error
  return (count ?? 0) > 0
}

async function loadProgress(orgId: string): Promise<Progress> {
  const [settings, clients, units, technicians, visits, demo] = await Promise.all([
    supabase
      .from('organization_invoicing_settings')
      .select('siret, legal_address')
      .eq('organization_id', orgId)
      .maybeSingle()
      .then(({ data }) => data as { siret: string | null; legal_address: string | null } | null),
    hasRows('clients'),
    hasRows('equipment_units'),
    hasRows('technicians'),
    hasRows('interventions'),
    hasDemoData().catch(() => false),
  ])
  return {
    identity: !!settings?.siret && !!settings?.legal_address,
    clients,
    units,
    technicians,
    visits,
    demo,
  }
}

const iconBubble = {
  width: 26, height: 26, flex: '0 0 26px', borderRadius: '50%',
  display: 'grid', placeItems: 'center',
  background: 'var(--b-acc-lt)', color: 'var(--acc)',
} as const

/**
 * « Premiers pas » : les 5 étapes pour démarrer, cochées d'après les données
 * de l'entreprise. Disparaît quand tout est fait, ou sur « Masquer »
 * (mémorisé sur ce navigateur).
 */
export function FirstStepsCard({ organizationId, onPlanVisit }: Props) {
  const organizationName = useAuthStore((s) => s.profile?.organizations?.name ?? '')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [hidden, setHidden] = useState(() => readHidden(organizationId))
  const [demoBusy, setDemoBusy] = useState(false)
  const [demoStep, setDemoStep] = useState<{ label: string; current: number; total: number } | null>(null)
  const [demoError, setDemoError] = useState<string | null>(null)

  // Compte d'exemple complet en un clic, pour voir l'app remplie avant de saisir quoi que ce soit
  async function tryDemo() {
    setDemoError(null)
    if (isOffline()) {
      setDemoError('Il faut du réseau pour charger le compte d’exemple.')
      return
    }
    if (!window.confirm(
      'Charger un compte d’exemple ?\n\n' +
      '13 clients fictifs avec leur parc, des rapports signés, le planning de la semaine, ' +
      'des devis et des factures. Comptez 3 à 5 minutes, sans fermer la page.\n\n' +
      'Vous le retirerez en un clic avant de saisir vos vrais clients.',
    )) return
    setDemoBusy(true)
    try {
      await loadDemoData(organizationId, organizationName, (label, current, total) => setDemoStep({ label, current, total }))
      window.location.reload()
    } catch (e) {
      setDemoError(e instanceof Error ? e.message : 'Chargement du compte d’exemple impossible')
      setDemoBusy(false)
      setDemoStep(null)
    }
  }

  async function removeDemo() {
    setDemoError(null)
    if (isOffline()) {
      setDemoError('Il faut du réseau pour retirer les données de démo.')
      return
    }
    if (!window.confirm(
      'Retirer les données de démo ?\n\n' +
      'Les clients fictifs, leur parc, leurs visites, rapports, devis, factures et contrats, ' +
      'ainsi que les techniciens et véhicules de démo seront supprimés définitivement. ' +
      'Ce que vous avez saisi vous-même reste.\n\nContinuer ?',
    )) return
    setDemoBusy(true)
    try {
      await removeDemoData()
      window.location.reload()
    } catch (e) {
      setDemoError(e instanceof Error ? `Retrait impossible : ${e.message}` : 'Retrait impossible')
      setDemoBusy(false)
    }
  }

  useEffect(() => {
    if (hidden) return
    let alive = true
    loadProgress(organizationId)
      .then((p) => { if (alive) setProgress(p) })
      .catch(() => { /* le tableau de bord reste utilisable sans ce guide */ })
    return () => { alive = false }
  }, [organizationId, hidden])

  if (hidden || !progress) return null

  function hide() {
    try {
      localStorage.setItem(hiddenKey(organizationId), '1')
    } catch { /* navigateur sans stockage : masqué jusqu'au rechargement */ }
    setHidden(true)
  }

  const head = (subtitle: string) => (
    <div className="b-section-head" style={{ marginBottom: 8 }}>
      <div>
        <div className="b-section-h" style={{ fontSize: 15 }}>Premiers pas</div>
        <div className="b-section-s" style={{ fontSize: 12 }}>{subtitle}</div>
      </div>
      <button type="button" className="b-section-link" style={{ background: 'none', border: 'none', padding: 0 }} onClick={hide}>
        Masquer
      </button>
    </div>
  )
  const errorLine = demoError && <p className="text-red text-sm" style={{ margin: '10px 0 0' }}>{demoError}</p>

  // Compte d'exemple en cours d'exploration : les étapes reviendront après le retrait
  if (progress.demo) {
    return (
      <div className="b-section">
        <div className="b-card">
          {head('Vous explorez un compte d’exemple')}
          <div className="b-list">
            <div className="b-list-item" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div aria-hidden style={iconBubble}><Sparkles size={14} strokeWidth={2} /></div>
              <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                  Les clients, rapports et factures affichés sont fictifs
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink2)', marginTop: 2 }}>
                  Ouvrez le planning, puis une visite terminée pour voir le rapport du technicien.
                  Quand vous êtes prêt, retirez la démo : les étapes pour saisir vos vrais clients s’afficheront ici.
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Link to="/planning" className="b-section-link">Ouvrir le planning</Link>
                <button type="button" className="b-btn" onClick={() => void removeDemo()} disabled={demoBusy}>
                  {demoBusy ? 'Retrait en cours…' : 'Retirer la démo'}
                </button>
              </div>
            </div>
          </div>
          {errorLine}
        </div>
      </div>
    )
  }

  // Compte encore vide : proposer d'abord de voir l'app remplie
  const demoOffer = !progress.clients && (
    <div className="b-list-item" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <div aria-hidden style={iconBubble}><Sparkles size={14} strokeWidth={2} /></div>
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Voir d’abord un compte d’exemple</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink2)', marginTop: 2 }}>
          {demoStep
            ? `${demoStep.current} / ${demoStep.total} · ${demoStep.label} (gardez la page ouverte)`
            : '13 clients fictifs avec leur parc, des rapports signés et le planning de la semaine. Vous le retirerez en un clic.'}
        </div>
        {demoStep && (
          <div className="demo-progress" style={{ marginTop: 6 }}>
            <div className="demo-progress-fill" style={{ width: `${(demoStep.current / demoStep.total) * 100}%` }} />
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="b-btn" onClick={() => void tryDemo()} disabled={demoBusy}>
          <Sparkles size={13} strokeWidth={2} />
          {demoBusy ? 'Chargement…' : 'Essayer avec des données de démo'}
        </button>
      </div>
    </div>
  )

  const steps: Array<{
    done: boolean
    title: string
    sub: string
    action: ReactNode
    secondary?: ReactNode
  }> = [
    {
      done: progress.identity,
      title: 'Vérifier l’identité de l’entreprise',
      sub: 'SIRET, adresse du siège, TVA : imprimés sur les devis, factures et rapports. Repris de votre SIRET, à vérifier.',
      action: <Link to="/parametres" className="b-btn acc">Ouvrir les paramètres</Link>,
    },
    {
      done: progress.clients,
      title: 'Ajouter vos clients',
      sub: 'Un par un, ou d’un coup depuis votre fichier Excel.',
      action: <Link to="/clients/import" className="b-btn acc">Importer un Excel</Link>,
      secondary: <Link to="/clients" className="b-section-link">ou un par un</Link>,
    },
    {
      done: progress.units,
      title: 'Enregistrer le parc d’équipements',
      sub: 'Extincteurs, BAES, désenfumage… site par site. Les sites se créent à l’import.',
      action: <Link to="/equipements/import" className="b-btn acc">Importer un Excel</Link>,
      secondary: <Link to="/equipements" className="b-section-link">ou à la main</Link>,
    },
    {
      done: progress.technicians,
      title: 'Ajouter vos techniciens',
      sub: 'Pour leur attribuer des visites et leur donner accès à l’app sur téléphone.',
      action: <Link to="/techniciens" className="b-btn acc">Ajouter un technicien</Link>,
    },
    {
      done: progress.visits,
      title: 'Planifier une première visite',
      sub: 'Le technicien la retrouve sur son téléphone et y fait le rapport.',
      action: <button type="button" className="b-btn acc" onClick={onPlanVisit}>Planifier une visite</button>,
      secondary: <Link to="/planning/import" className="b-section-link">ou importer un planning</Link>,
    },
  ]
  const doneCount = steps.filter((s) => s.done).length
  if (doneCount === steps.length) return null

  return (
    <div className="b-section">
      <div className="b-card">
        {head(`${doneCount}/${steps.length} étapes faites · les cases se cochent toutes seules`)}
        <div className="b-list">
          {demoOffer}
          {steps.map((s, i) => (
            <div key={s.title} className="b-list-item" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div
                aria-hidden
                style={{
                  width: 26, height: 26, flex: '0 0 26px', borderRadius: '50%',
                  display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700,
                  background: s.done ? 'var(--grn-lt)' : 'var(--bg)',
                  color: s.done ? 'var(--grn)' : 'var(--ink2)',
                }}
              >
                {s.done ? <CheckCircle2 size={16} strokeWidth={2.2} /> : i + 1}
              </div>
              <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: s.done ? 'var(--ink3)' : 'var(--ink)', textDecoration: s.done ? 'line-through' : 'none' }}>
                  {s.title}
                </div>
                {!s.done && <div style={{ fontSize: 12.5, color: 'var(--ink2)', marginTop: 2 }}>{s.sub}</div>}
              </div>
              {!s.done && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {s.secondary}
                  {s.action}
                </div>
              )}
            </div>
          ))}
        </div>
        {errorLine}
      </div>
    </div>
  )
}
