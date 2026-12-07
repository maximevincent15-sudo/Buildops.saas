// Types miroir de la table public.catalog_items
// (migration 20261014150000_catalog_items.sql).

export type CatalogCategory = 'fourniture' | 'prestation' | 'main_oeuvre' | 'deplacement' | 'autre'

export const CATALOG_CATEGORIES: CatalogCategory[] = ['prestation', 'fourniture', 'main_oeuvre', 'deplacement', 'autre']

export const CATALOG_CATEGORY_LABELS: Record<CatalogCategory, string> = {
  prestation: 'Prestation (vérification, recharge…)',
  fourniture: 'Fourniture (matériel)',
  main_oeuvre: "Main-d'œuvre",
  deplacement: 'Déplacement',
  autre: 'Autre',
}

/** Libellé court pour les badges et les listes */
export const CATALOG_CATEGORY_SHORT: Record<CatalogCategory, string> = {
  prestation: 'Prestation',
  fourniture: 'Fourniture',
  main_oeuvre: "Main-d'œuvre",
  deplacement: 'Déplacement',
  autre: 'Autre',
}

export const CATALOG_UNITS = ['u', 'h', 'forfait', 'ml', 'm²', 'kg', 'lot'] as const

export type CatalogItem = {
  id: string
  organization_id: string
  reference: string | null
  label: string
  category: CatalogCategory
  unit: string
  unit_price_ht: number
  purchase_price_ht: number | null
  vat_rate: number
  notes: string | null
  active: boolean
  /** Stock suivi dans le local (migration 20261207170000_stock_du_local.sql) */
  stock_tracked: boolean
  /** Quantité dans le local : écrite seulement par les mouvements de stock */
  stock_quantity: number
  /** Stock bas quand la quantité est inférieure ou égale à ce seuil */
  stock_alert_threshold: number | null
  created_at: string
  updated_at: string
  created_by: string | null
}

export type CatalogItemInput = {
  reference?: string | null
  label: string
  category: CatalogCategory
  unit: string
  unit_price_ht: number
  purchase_price_ht?: number | null
  vat_rate: number
  notes?: string | null
  active?: boolean
  stock_tracked?: boolean
  stock_alert_threshold?: number | null
}

/** Marge brute en % du prix de vente (null si le prix d'achat est inconnu) */
export function marginRate(item: Pick<CatalogItem, 'unit_price_ht' | 'purchase_price_ht'>): number | null {
  if (item.purchase_price_ht == null || item.unit_price_ht <= 0) return null
  return ((item.unit_price_ht - item.purchase_price_ht) / item.unit_price_ht) * 100
}

// ─── Stock du local ────────────────────────────────────────

/** Catégories dont on peut suivre le stock (le matériel, pas les prestations) */
export const STOCKABLE_CATEGORIES: CatalogCategory[] = ['fourniture', 'autre']

export type StockMovementKind = 'entree' | 'sortie' | 'inventaire' | 'livraison' | 'retour'

export const STOCK_MOVEMENT_LABELS: Record<StockMovementKind, string> = {
  entree: 'Entrée',
  sortie: 'Sortie',
  inventaire: 'Inventaire',
  livraison: 'Bon de livraison',
  retour: 'Retour',
}

export type StockMovement = {
  id: string
  catalog_item_id: string
  kind: StockMovementKind
  /** Variation : positive pour une entrée, négative pour une sortie */
  quantity: number
  quantity_after: number
  note: string | null
  client_name: string | null
  delivery_note_id: string | null
  delivery_reference: string | null
  created_by: string | null
  created_at: string
}

/** Quantité lisible : « 12 », « 2,5 » */
export function formatQty(n: number): string {
  return n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
}

/** Stock bas : quantité inférieure ou égale au seuil (articles suivis avec un seuil) */
export function isLowStock(item: Pick<CatalogItem, 'stock_tracked' | 'stock_quantity' | 'stock_alert_threshold'>): boolean {
  return item.stock_tracked && item.stock_alert_threshold != null && item.stock_quantity <= item.stock_alert_threshold
}

/** Valeur du stock au prix d'achat (articles suivis avec un prix d'achat, quantités positives) */
export function stockValue(items: Array<Pick<CatalogItem, 'stock_tracked' | 'stock_quantity' | 'purchase_price_ht'>>): number {
  return items.reduce((sum, i) => (
    i.stock_tracked && i.purchase_price_ht != null && i.stock_quantity > 0 ? sum + i.stock_quantity * i.purchase_price_ht : sum
  ), 0)
}
