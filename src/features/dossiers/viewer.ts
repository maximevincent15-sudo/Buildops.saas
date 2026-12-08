import { format } from 'date-fns'
import { displayReference, isCreditNote } from '../factures/constants'
import { DOSSIER_DOCUMENT_LABELS } from './api'
import type { DossierDetail } from './api'

/** Rubriques de l'aperçu, dans l'ordre du dossier (le même que le ZIP) */
export const VIEWER_GROUPS = ['Rapports', 'Devis', 'Factures', 'Documents', 'Photos'] as const
export type ViewerGroup = (typeof VIEWER_GROUPS)[number]

/** pdf : affiché page par page ; image : affichée ; other : Word, Excel… à ouvrir */
export type ViewerKind = 'pdf' | 'image' | 'other'

export type ViewerItem = {
  key: string
  group: ViewerGroup
  title: string
  meta: string
  url: string
  kind: ViewerKind
}

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'])

function frDate(d: string | null | undefined): string {
  if (!d) return ''
  try {
    return format(new Date(d), 'dd/MM/yyyy')
  } catch {
    return ''
  }
}

function extension(name: string | null | undefined): string {
  if (!name) return ''
  const clean = name.split(/[?#]/)[0] ?? ''
  const m = /\.([a-z0-9]{2,5})$/i.exec(clean)
  return m?.[1]?.toLowerCase() ?? ''
}

/** Type d'affichage d'un fichier, d'après son type déclaré puis son extension */
export function viewerKind(url: string, mime?: string | null, fileName?: string | null): ViewerKind {
  const m = (mime ?? '').toLowerCase()
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('image/')) return 'image'
  let ext = extension(fileName)
  if (!ext) {
    try { ext = extension(new URL(url).pathname) } catch { ext = '' }
  }
  if (ext === 'pdf') return 'pdf'
  if (IMAGE_EXT.has(ext)) return 'image'
  return 'other'
}

const join = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ')

/**
 * Toutes les pièces du dossier qui ont un fichier, dans l'ordre du dossier :
 * rapports, devis (avec accusé de réception et bons de livraison), factures,
 * documents ajoutés, photos.
 */
export function buildViewerItems(dossier: DossierDetail): ViewerItem[] {
  const items: ViewerItem[] = []
  const add = (item: Omit<ViewerItem, 'url'> & { url: string | null | undefined }) => {
    if (!item.url || !/^https:\/\//.test(item.url)) return
    items.push(item as ViewerItem)
  }

  for (const { intervention: i, report: r } of dossier.visits) {
    add({
      key: `rapport-${i.id}`,
      group: 'Rapports',
      title: `Rapport ${i.reference}`,
      meta: join([frDate(r?.completed_at ?? i.scheduled_date), i.site_name]),
      url: r?.pdf_url,
      kind: 'pdf',
    })
  }
  for (const q of dossier.quotes) {
    add({ key: `devis-${q.id}`, group: 'Devis', title: `Devis ${q.reference}`, meta: join([frDate(q.issue_date), q.site_name]), url: q.pdf_url, kind: 'pdf' })
    add({ key: `ar-${q.id}`, group: 'Devis', title: 'Accusé de réception', meta: `Devis ${q.reference}`, url: q.order_ack_pdf_url, kind: 'pdf' })
    for (const n of q.delivery_notes ?? []) {
      add({
        key: `bl-${n.id}`,
        group: 'Devis',
        title: `${n.mode === 'pickup' ? 'Bon pour enlèvement' : 'Bon de livraison'} ${n.reference}`,
        meta: join([`Devis ${q.reference}`, n.signed_at ? 'signé' : 'non signé']),
        url: n.pdf_url,
        kind: 'pdf',
      })
    }
  }
  for (const f of dossier.invoices) {
    const credit = isCreditNote(f) && f.status !== 'draft'
    add({
      key: `facture-${f.id}`,
      group: 'Factures',
      title: credit ? `Avoir ${f.reference}` : `Facture ${displayReference(f)}`,
      meta: join([frDate(f.issue_date), f.site_name]),
      url: f.pdf_url,
      kind: 'pdf',
    })
  }
  for (const d of dossier.documents) {
    add({
      key: `doc-${d.id}`,
      group: 'Documents',
      title: d.title,
      meta: join([DOSSIER_DOCUMENT_LABELS[d.kind] ?? 'Document', frDate(d.document_date ?? d.created_at)]),
      url: d.file_url,
      kind: viewerKind(d.file_url, d.mime_type, d.file_name),
    })
  }
  dossier.photos.forEach((p, n) => {
    add({ key: `photo-${n}`, group: 'Photos', title: p.label, meta: join([p.reference, frDate(p.date)]), url: p.url, kind: 'image' })
  })
  return items
}
