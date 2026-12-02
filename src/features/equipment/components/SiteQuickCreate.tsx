import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { isOffline } from '../../../shared/lib/offline/state'
import { createClient, findClientByName, suggestNextClientNumber } from '../../clients/api'
import { createSite } from '../api'
import type { Site } from '../schemas'

export type QuickSiteResult = {
  client: { id: string; name: string }
  site: Site
}

type Props = {
  organizationId: string
  /** Client déjà enregistré : on ne crée que le site */
  clientId: string | null
  /** Nom du client tel qu'il a été saisi (pré-rempli) */
  clientName: string
  /** Adresse proposée pour le site (adresse de l'intervention, du client…) */
  defaultAddress?: string | null
  onCreated: (result: QuickSiteResult) => void | Promise<void>
}

/**
 * Création express d'un site (et de son client s'il n'existe pas encore),
 * sans quitter l'écran en cours : une visite rattachée à un site enregistré
 * permet le rapport appareil par appareil et l'inventaire au scan.
 */
export function SiteQuickCreate({ organizationId, clientId, clientName, defaultAddress, onCreated }: Props) {
  const [name, setName] = useState(clientName)
  const [siteName, setSiteName] = useState(clientName)
  const [address, setAddress] = useState(defaultAddress ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setError(null)
    const clientLabel = name.trim()
    const siteLabel = siteName.trim()
    if (!clientId && !clientLabel) {
      setError('Indiquez le nom du client.')
      return
    }
    if (!siteLabel) {
      setError('Indiquez le nom du site.')
      return
    }
    if (isOffline()) {
      setError('Il faut du réseau pour enregistrer un client ou un site. Réessayez dès que le réseau revient.')
      return
    }
    setBusy(true)
    try {
      let client: { id: string; name: string }
      if (clientId) {
        client = { id: clientId, name: clientLabel || clientName }
      } else {
        // Un client du même nom existe déjà : on le reprend plutôt que de créer un doublon
        const existing = await findClientByName(clientLabel)
        if (existing) {
          client = existing
        } else {
          const number = await suggestNextClientNumber(organizationId).catch(() => undefined)
          const created = await createClient({ name: clientLabel, client_number: number }, organizationId)
          client = { id: created.id, name: created.name }
        }
      }
      const site = await createSite(
        { client_id: client.id, name: siteLabel, address: address.trim() || undefined },
        organizationId,
      )
      await onCreated({ client, site })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setBusy(false)
    }
  }

  // Entrée dans un champ : crée le site au lieu de valider le formulaire englobant
  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (!busy) void submit()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {!clientId && (
        <div className="fg">
          <label>Nom du client</label>
          <input type="text" onKeyDown={onEnter} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex : Résidence Les Lilas, Mairie de…" />
        </div>
      )}
      <div className="fg">
        <label>Nom du site</label>
        <input type="text" onKeyDown={onEnter} value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Ex : Bâtiment A, Siège, Entrepôt…" />
      </div>
      <div className="fg">
        <label>Adresse du site <span className="text-ink-3 text-xs font-light">(facultatif)</span></label>
        <input type="text" onKeyDown={onEnter} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="N°, rue, code postal, ville" />
      </div>
      {error && <span className="ferr on">{error}</span>}
      <div>
        <button type="button" className="btn-sm acc" onClick={() => void submit()} disabled={busy}>
          {busy ? 'Enregistrement…' : clientId ? 'Créer le site' : 'Créer le client et le site'}
        </button>
      </div>
    </div>
  )
}
