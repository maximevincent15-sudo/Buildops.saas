import { MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { isOffline } from '../../../shared/lib/offline/state'
import { listSites } from '../../equipment/api'
import type { Site } from '../../equipment/schemas'
import { findClientByName } from '../../clients/api'
import { SiteQuickCreate } from '../../equipment/components/SiteQuickCreate'

export type SitePatch = {
  client_id: string
  client_name: string
  site_id: string
  site_name: string
}

type Props = {
  organizationId: string
  interventionId: string
  clientId: string | null
  clientName: string
  defaultAddress?: string | null
  onAttached: (patch: SitePatch) => void
}

/**
 * Visite sans site enregistré : sans site, pas de liste d'appareils, donc pas
 * de rapport appareil par appareil ni d'inventaire au scan. Cette carte
 * remplace le vide : choisir un site du client, ou le créer sur place.
 */
export function AttachSiteCard({ organizationId, interventionId, clientId, clientName, defaultAddress, onAttached }: Props) {
  const [client, setClient] = useState<{ id: string; name: string } | null>(null)
  const [sites, setSites] = useState<Site[]>([])
  const [choice, setChoice] = useState('')
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Le client de la visite : sa fiche, ou une fiche existante du même nom
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const found = clientId
          ? { id: clientId, name: clientName }
          : clientName.trim() ? await findClientByName(clientName.trim()) : null
        if (!alive) return
        setClient(found)
        const list = found ? await listSites(found.id) : []
        if (!alive) return
        setSites(list)
        if (list.length === 1) setChoice(list[0]!.id)
      } catch {
        // Sans réseau ou en cas d'erreur : on propose quand même la création
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [clientId, clientName])

  async function attach(target: { id: string; name: string }, site: Site) {
    setError(null)
    if (isOffline()) {
      setError('Il faut du réseau pour rattacher le site. Réessayez dès que le réseau revient.')
      return
    }
    setBusy(true)
    const patch: SitePatch = {
      client_id: target.id,
      client_name: target.name,
      site_id: site.id,
      site_name: site.name,
    }
    try {
      const { error: updErr } = await supabase.from('interventions').update(patch).eq('id', interventionId)
      if (updErr) throw updErr
      onAttached(patch)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setBusy(false)
    }
  }

  const chosen = sites.find((s) => s.id === choice) ?? null
  const showCreate = creating || sites.length === 0

  return (
    <div className="card">
      <div className="card-top">
        <span className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <MapPin size={16} aria-hidden /> Cette visite n'est rattachée à aucun site
        </span>
      </div>
      <p className="text-ink-2 text-sm font-light" style={{ marginTop: 0 }}>
        Le rapport se fait appareil par appareil, sur un site enregistré. Rattachez la visite à un site :
        vous pourrez ensuite ajouter les appareils pendant la visite, en scannant leur étiquette ou à la main.
      </p>

      {loading && <p className="text-ink-3 text-sm font-light">Chargement…</p>}

      {!loading && sites.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: showCreate ? 16 : 0 }}>
          <div className="fg">
            <label>Site de {client?.name ?? clientName}</label>
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">— Choisir le site —</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}{s.city ? ` · ${s.city}` : ''}</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-sm acc"
              disabled={!chosen || !client || busy}
              onClick={() => { if (chosen && client) void attach(client, chosen) }}
            >
              {busy ? 'Enregistrement…' : 'Rattacher ce site'}
            </button>
            {!creating && (
              <button type="button" className="btn-sm" onClick={() => setCreating(true)}>
                Créer un autre site
              </button>
            )}
          </div>
        </div>
      )}

      {!loading && showCreate && (
        <SiteQuickCreate
          organizationId={organizationId}
          clientId={client?.id ?? null}
          clientName={client?.name ?? clientName}
          defaultAddress={defaultAddress}
          onCreated={({ client: c, site }) => attach(c, site)}
        />
      )}

      {error && <span className="ferr on" style={{ display: 'block', marginTop: 8 }}>{error}</span>}
    </div>
  )
}
