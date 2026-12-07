import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { isOffline } from '../../../shared/lib/offline/state'
import { listStockMovements, recordStockMovement } from '../api'
import { STOCK_MOVEMENT_LABELS, formatQty, isLowStock } from '../schemas'
import type { CatalogItem, StockMovement } from '../schemas'

type Props = {
  item: CatalogItem
  /** Quantité changée : la liste du catalogue se met à jour */
  onChanged: () => void
}

type Action = 'entree' | 'sortie' | 'inventaire'

const ACTIONS: Array<{ key: Action; label: string; Icon: typeof ArrowDownToLine }> = [
  { key: 'entree', label: 'Entrée', Icon: ArrowDownToLine },
  { key: 'sortie', label: 'Sortie', Icon: ArrowUpFromLine },
  { key: 'inventaire', label: 'Inventaire', Icon: ClipboardCheck },
]

function parseQty(text: string): number | null {
  const n = Number.parseFloat(text.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

/** Stock du local d'un article : quantité, entrées, sorties, inventaire et historique */
export function StockPanel({ item, onChanged }: Props) {
  const [quantity, setQuantity] = useState(item.stock_quantity)
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState<Action | null>(null)
  const [qtyText, setQtyText] = useState('')
  const [clientName, setClientName] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    listStockMovements(item.id, 30)
      .then((list) => { if (alive) setMovements(list) })
      .catch(() => { if (alive) setMovements([]) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [item.id])

  const qty = parseQty(qtyText)
  const after = qty === null || action === null
    ? null
    : action === 'entree' ? quantity + qty : action === 'sortie' ? quantity - qty : qty
  const low = isLowStock({ stock_tracked: true, stock_quantity: quantity, stock_alert_threshold: item.stock_alert_threshold })

  function choose(next: Action) {
    setAction((a) => (a === next ? null : next))
    setQtyText(next === 'inventaire' ? formatQty(quantity).replace(/\s/g, '') : '')
    setClientName('')
    setNote('')
    setError(null)
  }

  async function submit() {
    if (!action) return
    if (qty === null || (action !== 'inventaire' && qty === 0)) { setError('Indiquez une quantité.'); return }
    if (isOffline()) { setError('Sans réseau : le stock se met à jour dès le retour du réseau.'); return }
    setSaving(true)
    setError(null)
    try {
      const mov = await recordStockMovement(item.id, action, qty, {
        note,
        clientName: action === 'sortie' ? clientName : null,
      })
      setQuantity(mov.quantity_after)
      setMovements((prev) => [mov, ...prev])
      setAction(null)
      setQtyText('')
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur inconnue')
    } finally {
      setSaving(false)
    }
  }

  /** Entrée dans un champ : enregistre le mouvement (et pas la fiche article) */
  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') { e.preventDefault(); void submit() }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '.75rem' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '.6rem', flexWrap: 'wrap' }}>
        <span className="text-ink-2 text-sm">Dans le local :</span>
        <span style={{ fontSize: '1.35rem', fontWeight: 700, color: quantity < 0 || low ? 'var(--red)' : 'var(--ink)' }}>
          {formatQty(quantity)} <span className="text-ink-3 text-sm" style={{ fontWeight: 400 }}>{item.unit}</span>
        </span>
        {low && <span className="badge b-red">Stock bas</span>}
        {item.stock_alert_threshold != null && (
          <span className="text-ink-3 text-xs">alerte à {formatQty(item.stock_alert_threshold)} {item.unit} ou moins</span>
        )}
      </div>

      <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
        {ACTIONS.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            className={`filter-pill${action === key ? ' on' : ''}`}
            onClick={() => choose(key)}
            disabled={saving}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Icon size={13} strokeWidth={2} /> {label}
          </button>
        ))}
      </div>

      {action && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '.6rem', padding: '.8rem', border: '1px solid var(--brd)', borderRadius: 10 }}>
          <div className="mrow">
            <div className="fg">
              <label>
                {action === 'entree' && 'Quantité reçue'}
                {action === 'sortie' && 'Quantité sortie du local'}
                {action === 'inventaire' && 'Quantité comptée dans le local'}
              </label>
              <input type="text" inputMode="decimal" value={qtyText} onChange={(e) => setQtyText(e.target.value)} onKeyDown={onEnter} autoFocus />
            </div>
            {action === 'sortie' ? (
              <div className="fg">
                <label>Pour quel client ? (facultatif)</label>
                <input type="text" value={clientName} onChange={(e) => setClientName(e.target.value)} onKeyDown={onEnter} placeholder="Ex : Résidence Les Tilleuls" />
              </div>
            ) : (
              <div className="fg">
                <label>Note (facultatif)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={onEnter}
                  placeholder={action === 'entree' ? 'Ex : commande fournisseur n° 1234' : 'Ex : inventaire de fin d\'année'}
                />
              </div>
            )}
          </div>
          {action === 'sortie' && (
            <div className="fg">
              <label>Note (facultatif)</label>
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={onEnter} placeholder="Ex : pris par Julien pour la tournée de lundi" />
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', flexWrap: 'wrap' }}>
            <span className="text-ink-2 text-sm" style={{ flex: 1 }}>
              {after !== null && (
                <>Après : <strong style={{ color: after < 0 ? 'var(--red)' : 'var(--ink)' }}>{formatQty(after)} {item.unit}</strong></>
              )}
              {after !== null && after < 0 && ' (le compte ne suit plus : pensez à un inventaire)'}
            </span>
            <button type="button" className="btn-sm" onClick={() => setAction(null)} disabled={saving}>Annuler</button>
            <button type="button" className="btn-sm acc" onClick={() => void submit()} disabled={saving}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
          {error && <span className="ferr on">{error}</span>}
        </div>
      )}

      <div>
        <div className="text-ink-3 text-xs" style={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '.35rem' }}>
          Historique
        </div>
        {loading && <p className="text-ink-3 text-xs">Chargement…</p>}
        {!loading && movements.length === 0 && (
          <p className="text-ink-3 text-xs" style={{ margin: 0 }}>Aucun mouvement pour l'instant.</p>
        )}
        {!loading && movements.length > 0 && (
          <div style={{ maxHeight: 220, overflowY: 'auto', borderTop: '1px solid var(--brd)' }}>
            {movements.map((m) => {
              const details = [
                m.client_name,
                m.delivery_reference,
                m.note,
              ].filter(Boolean).join(' · ')
              return (
                <div key={m.id} style={{ display: 'flex', alignItems: 'baseline', gap: '.6rem', padding: '.45rem 0', borderBottom: '1px solid var(--brd)', fontSize: '.8rem' }}>
                  <span className="text-ink-3" style={{ whiteSpace: 'nowrap', minWidth: 92 }}>
                    {format(new Date(m.created_at), 'dd/MM/yyyy HH:mm', { locale: fr })}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 500 }}>{STOCK_MOVEMENT_LABELS[m.kind]}</span>
                    {details && <span className="text-ink-3"> · {details}</span>}
                  </span>
                  <span style={{ whiteSpace: 'nowrap', fontWeight: 600, color: m.quantity < 0 ? 'var(--red)' : m.quantity > 0 ? 'var(--grn)' : 'var(--ink3)' }}>
                    {m.quantity > 0 ? '+' : m.quantity < 0 ? '−' : '±'}{formatQty(Math.abs(m.quantity))}
                  </span>
                  <span className="text-ink-3" style={{ whiteSpace: 'nowrap', minWidth: 48, textAlign: 'right' }}>→ {formatQty(m.quantity_after)}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
