import { z } from 'zod'
import type { LineFormat } from '../../shared/lib/lineFormat'
import type { QuoteStatus } from './constants'

const lineTextStyleSchema = z.object({
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  size: z.enum(['sm', 'lg']).optional(),
  color: z.enum(['grey', 'blue', 'red', 'green']).optional(),
})

export const quoteLineInputSchema = z.object({
  /** id existant pour update, undefined pour nouvelle ligne */
  id: z.string().optional(),
  position: z.number().int().min(0),
  description: z.string().min(1, 'Description requise'),
  quantity: z.number().positive(),
  unit_price_ht: z.number().min(0),
  vat_rate: z.number().min(0).max(100),
  /** Mise en forme de la désignation et de la précision (null = normal) */
  format: z.object({ main: lineTextStyleSchema.optional(), detail: lineTextStyleSchema.optional() }).nullable().optional(),
  /** Article du catalogue choisi pour cette ligne (proposé à la sortie du stock) */
  catalog_item_id: z.string().nullable().optional(),
})

export type QuoteLineInput = z.infer<typeof quoteLineInputSchema>

export const upsertQuoteSchema = z.object({
  client_id: z.string().optional(),
  client_name: z.string().min(1, 'Client requis'),
  client_contact_name: z.string().optional(),
  client_address: z.string().optional(),
  client_siren: z.string().optional(),
  client_email: z.string().optional(),
  intervention_id: z.string().optional(),
  site_name: z.string().optional(),
  site_address: z.string().optional(),
  /** N° de dossier du chantier (repris du site) */
  dossier_number: z.string().optional(),
  issue_date: z.string().min(1, 'Date d\'émission requise'),
  validity_date: z.string().optional(),
  notes: z.string().optional(),
  /** Autoliquidation de la TVA (sous-traitance) : lignes à 0 % et mention légale */
  vat_reverse_charge: z.boolean().optional(),
  lines: z.array(quoteLineInputSchema).min(1, 'Au moins une ligne'),
})

export type UpsertQuoteInput = z.infer<typeof upsertQuoteSchema>

export type Quote = {
  id: string
  organization_id: string
  reference: string
  client_id: string | null
  client_name: string
  client_contact_name: string | null
  client_address: string | null
  client_siren: string | null
  client_email: string | null
  intervention_id: string | null
  site_name: string | null
  site_address: string | null
  dossier_number: string | null
  issue_date: string
  validity_date: string | null
  /** Autoliquidation de la TVA (sous-traitance) */
  vat_reverse_charge?: boolean
  sent_at: string | null
  accepted_at: string | null
  refused_at: string | null
  refused_reason: string | null
  status: QuoteStatus
  total_ht: number
  total_vat: number
  total_ttc: number
  notes: string | null
  pdf_url: string | null
  sent_to_email: string | null
  /** Devis signé sur place par le client (téléphone / tablette) */
  signed_by_name: string | null
  signature_data_url: string | null
  signed_at: string | null
  /** Accusé de réception de commande (AR) : fait quand le client valide le devis */
  order_reference?: string | null
  order_date?: string | null
  order_lead_time?: string | null
  order_payment_terms?: string | null
  order_ack_date?: string | null
  order_ack_pdf_url?: string | null
  order_ack_sent_at?: string | null
  created_at: string
  created_by: string | null
  updated_at: string
}

export type QuoteLine = {
  id: string
  quote_id: string
  position: number
  description: string
  quantity: number
  unit_price_ht: number
  vat_rate: number
  line_total_ht: number
  format?: LineFormat | null
  catalog_item_id?: string | null
  created_at: string
}

export type QuoteWithLines = Quote & {
  lines: QuoteLine[]
}

// ─── Bons de livraison ─────────────────────────────────────

/** delivered : livré sur chantier ; pickup : bon pour enlèvement (prêt à être récupéré) */
export type DeliveryMode = 'delivered' | 'pickup'

export const DELIVERY_MODE_LABELS: Record<DeliveryMode, string> = {
  delivered: 'Livré sur chantier',
  pickup: 'Bon pour enlèvement',
}

export type DeliveryNoteLine = {
  id: string
  delivery_note_id: string
  quote_position: number | null
  position: number
  description: string
  format?: LineFormat | null
  quantity: number
  /** Article sorti du stock du local par ce bon */
  catalog_item_id?: string | null
}

export type DeliveryNote = {
  id: string
  organization_id: string
  quote_id: string | null
  reference: string
  delivery_date: string
  mode: DeliveryMode
  quote_reference: string | null
  order_reference: string | null
  client_name: string
  client_contact_name: string | null
  client_address: string | null
  site_name: string | null
  site_address: string | null
  dossier_number: string | null
  observations: string | null
  signed_by_name: string | null
  signature_data_url: string | null
  signed_at: string | null
  pdf_url: string | null
  sent_at: string | null
  created_at: string
}

export type DeliveryNoteWithLines = DeliveryNote & { lines: DeliveryNoteLine[] }
