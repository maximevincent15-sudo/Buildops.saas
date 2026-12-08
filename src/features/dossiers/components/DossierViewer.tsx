import { ChevronLeft, ChevronRight, ExternalLink, Eye, FileText, Image as ImageIcon, Paperclip } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { openableUrl } from '../../../shared/lib/privateFiles'
import { FileLink } from '../../../shared/ui/FileLink'
import { StoredImg } from '../../../shared/ui/StoredImg'
import { loadPdfLib } from '../classify'
import type { DossierDetail } from '../api'
import { VIEWER_GROUPS, buildViewerItems } from '../viewer'
import type { ViewerItem } from '../viewer'

/** Au-delà, on invite à ouvrir le PDF (gros rapports avec beaucoup de photos) */
const MAX_PAGES = 60

type Props = {
  dossier: DossierDetail
  open: boolean
  onClose: () => void
}

/** Écran étroit (téléphone) : liste remplacée par un menu déroulant */
function useNarrow(): boolean {
  const query = '(max-width: 768px)'
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setNarrow(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return narrow
}

type PdfState = { url: string; status: 'ready' | 'error'; total: number; shown: number }

/**
 * PDF affiché page par page avec pdf.js (marche aussi sur téléphone, où le
 * navigateur n'affiche pas un PDF dans la page). Les pages se dessinent quand
 * elles approchent de l'écran.
 */
function PdfView({ url }: { url: string }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<PdfState | null>(null)
  const status = result && result.url === url ? result.status : 'loading'

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    let alive = true
    let doc: PDFDocumentProxy | null = null
    let observer: IntersectionObserver | null = null
    box.replaceChildren()
    box.scrollTop = 0

    async function renderPage(pageNumber: number, slot: HTMLDivElement) {
      if (!doc || !alive) return
      const page = await doc.getPage(pageNumber)
      if (!alive) return
      const base = page.getViewport({ scale: 1 })
      slot.style.aspectRatio = `${base.width} / ${base.height}`
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const viewport = page.getViewport({ scale: (slot.clientWidth / base.width) * ratio })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.style.cssText = 'display:block;width:100%;height:auto'
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      await page.render({ canvasContext: ctx, viewport }).promise
      if (alive) slot.replaceChildren(canvas)
    }

    void (async () => {
      const [lib, signed] = await Promise.all([loadPdfLib(), openableUrl(url)])
      const res = await fetch(signed)
      if (!res.ok) throw new Error(String(res.status))
      const data = new Uint8Array(await res.arrayBuffer())
      if (!alive) return
      const loaded = await lib.getDocument({ data, isEvalSupported: false }).promise
      if (!alive) { void loaded.destroy(); return }
      doc = loaded
      const first = await loaded.getPage(1)
      const base = first.getViewport({ scale: 1 })
      const shown = Math.min(loaded.numPages, MAX_PAGES)
      const slots: HTMLDivElement[] = []
      for (let p = 1; p <= shown; p++) {
        const slot = document.createElement('div')
        slot.dataset.page = String(p)
        slot.style.cssText = `width:100%;max-width:900px;margin:0 auto 14px;background:#fff;box-shadow:0 1px 4px rgba(28,33,48,.18);aspect-ratio:${base.width} / ${base.height};display:flex;align-items:center;justify-content:center;color:#9AA0AE;font-size:.8rem`
        slot.textContent = `Page ${p}…`
        box.appendChild(slot)
        slots.push(slot)
      }
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const slot = entry.target as HTMLDivElement
          observer?.unobserve(slot)
          void renderPage(Number(slot.dataset.page), slot).catch(() => { /* page illisible : on laisse la page blanche */ })
        }
      }, { root: box, rootMargin: '800px 0px' })
      for (const slot of slots) observer.observe(slot)
      if (alive) setResult({ url, status: 'ready', total: loaded.numPages, shown })
    })().catch(() => {
      if (alive) setResult({ url, status: 'error', total: 0, shown: 0 })
    })

    return () => {
      alive = false
      observer?.disconnect()
      if (doc) void doc.destroy()
      box.replaceChildren()
    }
  }, [url])

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {status === 'loading' && <p className="text-ink-3 text-sm" style={{ margin: '1.2rem', textAlign: 'center' }}>Chargement du PDF…</p>}
      {status === 'error' && (
        <p className="text-ink-2 text-sm" style={{ margin: '1.2rem', textAlign: 'center' }}>
          Ce PDF ne s'affiche pas ici (réseau ou fichier illisible). Utilisez « Ouvrir ».
        </p>
      )}
      {status === 'ready' && result && result.total > result.shown && (
        <p className="text-ink-3 text-xs" style={{ margin: '.6rem 1rem 0', textAlign: 'center' }}>
          Les {result.shown} premières pages sur {result.total} sont affichées : utilisez « Ouvrir » pour la suite.
        </p>
      )}
      <div ref={boxRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 12px' }} />
    </div>
  )
}

function ItemIcon({ item }: { item: ViewerItem }) {
  if (item.kind === 'image') return <ImageIcon size={13} strokeWidth={2} />
  if (item.group === 'Documents') return <Paperclip size={13} strokeWidth={2} />
  return <FileText size={13} strokeWidth={2} />
}

function ItemContent({ item }: { item: ViewerItem }) {
  if (item.kind === 'pdf') return <PdfView key={item.url} url={item.url} />
  if (item.kind === 'image') {
    return (
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
        <StoredImg src={item.url} alt={item.title} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 6 }} />
      </div>
    )
  }
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '.8rem', padding: '2rem', textAlign: 'center' }}>
      <Paperclip size={28} strokeWidth={1.6} className="text-ink-3" />
      <p className="text-ink-2 text-sm" style={{ margin: 0, maxWidth: 380 }}>
        Ce fichier (Word, Excel ou autre) ne s'affiche pas dans le navigateur. Ouvrez-le pour le lire.
      </p>
      <FileLink url={item.url} className="btn-sm acc" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <ExternalLink size={13} strokeWidth={2} /> Ouvrir
      </FileLink>
    </div>
  )
}

/**
 * Aperçu du dossier : toutes les pièces (rapports, devis, accusés de
 * réception, bons de livraison, factures, documents, photos) dans une même
 * fenêtre, pour tout montrer sans rien télécharger. Flèches ← → (boutons ou
 * clavier) pour passer d'une pièce à l'autre, Échap pour fermer.
 */
export function DossierViewer({ dossier, open, onClose }: Props) {
  const items = useMemo(() => buildViewerItems(dossier), [dossier])
  const [index, setIndex] = useState(0)
  const narrow = useNarrow()
  const listRef = useRef<HTMLDivElement>(null)
  const current = items[Math.min(index, items.length - 1)]
  const position = Math.min(index, items.length - 1)

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'SELECT' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        if (e.key === 'Escape') onClose()
        return
      }
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, items.length - 1))
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, items.length, onClose])

  // La pièce affichée reste visible dans la liste
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [position, open])

  if (!open) return null

  const go = (i: number) => setIndex(Math.max(0, Math.min(i, items.length - 1)))
  const compact = narrow ? { padding: '6px 9px' } : undefined

  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label={`Aperçu du dossier ${dossier.number}`}>
      <div
        style={{
          background: 'var(--wht)',
          borderRadius: narrow ? 12 : 'var(--rlg)',
          width: '100%',
          maxWidth: 1240,
          height: narrow ? '94dvh' : '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '.8rem', padding: narrow ? '.8rem 1rem' : '1rem 1.4rem', borderBottom: '1px solid var(--brd)' }}>
          <Eye size={18} strokeWidth={2} />
          <span className="modal-title" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Aperçu du dossier {dossier.number}
          </span>
          {items.length > 0 && <span className="text-ink-3 text-sm" style={{ whiteSpace: 'nowrap' }}>{position + 1} / {items.length}</span>}
          <button type="button" className="modal-x" onClick={onClose} aria-label="Fermer">×</button>
        </div>

        {items.length === 0 || !current ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
            <p className="text-ink-2 text-sm" style={{ margin: 0, textAlign: 'center' }}>
              Aucune pièce à afficher : les rapports, devis, factures, documents et photos du dossier apparaîtront ici.
            </p>
          </div>
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            {!narrow && (
              <div ref={listRef} style={{ width: 290, flexShrink: 0, overflowY: 'auto', borderRight: '1px solid var(--brd)', padding: '.6rem .5rem 1rem' }}>
                {VIEWER_GROUPS.map((group) => {
                  const inGroup = items.map((it, i) => ({ it, i })).filter(({ it }) => it.group === group)
                  if (inGroup.length === 0) return null
                  return (
                    <div key={group} style={{ marginBottom: '.5rem' }}>
                      <div className="text-ink-3 text-xs" style={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em', padding: '.5rem .6rem .3rem' }}>
                        {group} ({inGroup.length})
                      </div>
                      {inGroup.map(({ it, i }) => {
                        const active = i === position
                        return (
                          <button
                            key={it.key}
                            type="button"
                            data-active={active}
                            onClick={() => go(i)}
                            style={{
                              display: 'flex',
                              gap: 8,
                              alignItems: 'flex-start',
                              width: '100%',
                              textAlign: 'left',
                              padding: '.45rem .6rem',
                              border: 'none',
                              borderRadius: 8,
                              cursor: 'pointer',
                              background: active ? 'var(--b-acc-lt, #E8EEF8)' : 'transparent',
                              color: active ? 'var(--acc)' : 'var(--ink)',
                            }}
                          >
                            <span style={{ marginTop: 2, flexShrink: 0 }}><ItemIcon item={it} /></span>
                            <span style={{ minWidth: 0 }}>
                              <span style={{ display: 'block', fontSize: '.82rem', fontWeight: active ? 600 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.title}</span>
                              {it.meta && <span className="text-ink-3" style={{ display: 'block', fontSize: '.72rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.meta}</span>}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            )}

            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem', padding: '.6rem .8rem', borderBottom: '1px solid var(--brd)', background: 'var(--wht)' }}>
                <button type="button" className="btn-sm" onClick={() => go(position - 1)} disabled={position === 0} aria-label="Pièce précédente" title="Pièce précédente (←)" style={compact}>
                  <ChevronLeft size={15} strokeWidth={2} />
                </button>
                {narrow ? (
                  <select
                    value={position}
                    onChange={(e) => go(Number(e.target.value))}
                    aria-label="Choisir une pièce"
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {VIEWER_GROUPS.map((group) => {
                      const inGroup = items.map((it, i) => ({ it, i })).filter(({ it }) => it.group === group)
                      if (inGroup.length === 0) return null
                      return (
                        <optgroup key={group} label={group}>
                          {inGroup.map(({ it, i }) => <option key={it.key} value={i}>{it.title}</option>)}
                        </optgroup>
                      )
                    })}
                  </select>
                ) : (
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{current.title}</div>
                    {current.meta && <div className="text-ink-3 text-xs" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{current.meta}</div>}
                  </div>
                )}
                <button type="button" className="btn-sm" onClick={() => go(position + 1)} disabled={position >= items.length - 1} aria-label="Pièce suivante" title="Pièce suivante (→)" style={compact}>
                  <ChevronRight size={15} strokeWidth={2} />
                </button>
                <FileLink url={current.url} className="btn-sm" title="Ouvrir dans un nouvel onglet (pour l'imprimer ou l'enregistrer)" aria-label="Ouvrir dans un nouvel onglet" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, ...compact }}>
                  <ExternalLink size={13} strokeWidth={2} /> {narrow ? '' : 'Ouvrir'}
                </FileLink>
              </div>
              <ItemContent key={current.key} item={current} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
