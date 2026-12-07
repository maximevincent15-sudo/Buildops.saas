import { supabase } from '../../shared/lib/supabase'
import type { CatalogItem, CatalogItemInput, StockMovement, StockMovementKind } from './schemas'

function toRow(input: CatalogItemInput) {
  return {
    reference: input.reference?.trim() || null,
    label: input.label.trim(),
    category: input.category,
    unit: input.unit.trim() || 'u',
    unit_price_ht: Math.max(0, Math.round(input.unit_price_ht * 100) / 100),
    purchase_price_ht: input.purchase_price_ht == null ? null : Math.max(0, Math.round(input.purchase_price_ht * 100) / 100),
    vat_rate: input.vat_rate,
    notes: input.notes?.trim() || null,
    ...(input.active === undefined ? {} : { active: input.active }),
    ...(input.stock_tracked === undefined ? {} : { stock_tracked: input.stock_tracked }),
    ...(input.stock_alert_threshold === undefined
      ? {}
      : { stock_alert_threshold: input.stock_alert_threshold == null ? null : Math.max(0, Math.round(input.stock_alert_threshold * 100) / 100) }),
  }
}

function normalize(row: CatalogItem): CatalogItem {
  return {
    ...row,
    unit_price_ht: Number(row.unit_price_ht),
    purchase_price_ht: row.purchase_price_ht == null ? null : Number(row.purchase_price_ht),
    vat_rate: Number(row.vat_rate),
    stock_tracked: !!row.stock_tracked,
    stock_quantity: Number(row.stock_quantity ?? 0),
    stock_alert_threshold: row.stock_alert_threshold == null ? null : Number(row.stock_alert_threshold),
  }
}

/** Catalogue de l'organisation (RLS), trié par désignation. */
export async function listCatalogItems(options: { activeOnly?: boolean } = {}): Promise<CatalogItem[]> {
  let q = supabase.from('catalog_items').select('*').order('label', { ascending: true })
  if (options.activeOnly) q = q.eq('active', true)
  const { data, error } = await q
  if (error) throw error
  return ((data ?? []) as CatalogItem[]).map(normalize)
}

export async function createCatalogItem(input: CatalogItemInput, organizationId: string): Promise<CatalogItem> {
  const { data, error } = await supabase
    .from('catalog_items')
    .insert({ organization_id: organizationId, ...toRow(input) })
    .select()
    .single()
  if (error) throw error
  return normalize(data as CatalogItem)
}

export async function createCatalogItems(inputs: CatalogItemInput[], organizationId: string): Promise<number> {
  if (inputs.length === 0) return 0
  const { error, count } = await supabase
    .from('catalog_items')
    .insert(inputs.map((i) => ({ organization_id: organizationId, ...toRow(i) })), { count: 'exact' })
  if (error) throw error
  return count ?? inputs.length
}

export async function updateCatalogItem(id: string, input: CatalogItemInput): Promise<CatalogItem> {
  const { data, error } = await supabase
    .from('catalog_items')
    .update(toRow(input))
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return normalize(data as CatalogItem)
}

export async function deleteCatalogItem(id: string): Promise<void> {
  const { error } = await supabase.from('catalog_items').delete().eq('id', id)
  if (error) throw error
}

// ─── Stock du local ────────────────────────────────────────

function normalizeMovement(row: StockMovement): StockMovement {
  return { ...row, quantity: Number(row.quantity), quantity_after: Number(row.quantity_after) }
}

/**
 * Entrée, sortie ou inventaire (quantité comptée). La base calcule la
 * nouvelle quantité et garde le mouvement (administrateurs seulement).
 */
export async function recordStockMovement(
  itemId: string,
  kind: Extract<StockMovementKind, 'entree' | 'sortie' | 'inventaire'>,
  quantity: number,
  options: { note?: string | null; clientName?: string | null } = {},
): Promise<StockMovement> {
  const { data, error } = await supabase.rpc('record_stock_movement', {
    p_item_id: itemId,
    p_kind: kind,
    p_quantity: Math.round(quantity * 100) / 100,
    p_note: options.note?.trim() || null,
    p_client_name: options.clientName?.trim() || null,
  })
  if (error) throw error
  return normalizeMovement(data as StockMovement)
}

/** Derniers mouvements d'un article, du plus récent au plus ancien */
export async function listStockMovements(itemId: string, limit = 50): Promise<StockMovement[]> {
  const { data, error } = await supabase
    .from('stock_movements')
    .select('*')
    .eq('catalog_item_id', itemId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return ((data ?? []) as StockMovement[]).map(normalizeMovement)
}

/** Articles suivis en stock (actifs ou non), triés par désignation */
export async function listStockItems(): Promise<CatalogItem[]> {
  const { data, error } = await supabase
    .from('catalog_items')
    .select('*')
    .eq('stock_tracked', true)
    .order('label', { ascending: true })
  if (error) throw error
  return ((data ?? []) as CatalogItem[]).map(normalize)
}
