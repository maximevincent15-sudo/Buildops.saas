import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { CalendarDays, ChevronDown, HelpCircle, Mail, Search, X } from 'lucide-react'
import { useAuthStore } from '../auth/store'
import { HELP_BOOKING_URL, HELP_CONTACT_EMAIL, HELP_ITEMS, searchHelp } from './helpContent'

// Pages où, sur téléphone, la bulle cacherait les boutons du bas (rapport, parc du site, fiche d'étiquette)
const HIDDEN_ON_MOBILE = [/^\/rapports\/[^/]+/, /^\/equipements\/parc/, /^\/e\//]

function useIsMobile(): boolean {
  const query = '(max-width: 768px)'
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMobile(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return mobile
}

export function HelpBubble() {
  const location = useLocation()
  const isMobile = useIsMobile()
  const profile = useAuthStore((s) => s.profile)
  const isAdmin = (profile?.user_role ?? 'admin') === 'admin'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const items = useMemo(() => HELP_ITEMS.filter((it) => isAdmin || !it.adminOnly), [isAdmin])
  const results = useMemo(() => searchHelp(items, query), [items, query])

  // Échap ferme le panneau ; la recherche prend le focus à l'ouverture
  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  const hidden = isMobile && HIDDEN_ON_MOBILE.some((re) => re.test(location.pathname))
  if (hidden) return null

  const mailHref = `mailto:${HELP_CONTACT_EMAIL}?subject=${encodeURIComponent('Question sur Firovia')}`
  const edge = isMobile ? 14 : 20
  const size = isMobile ? 46 : 50

  return (
    <>
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Aide Firovia"
          style={{
            position: 'fixed',
            right: edge,
            bottom: edge + size + 12,
            width: `min(380px, calc(100vw - ${edge * 2}px))`,
            maxHeight: `min(560px, calc(100vh - ${64 + size + edge + 40}px))`,
            display: 'flex',
            flexDirection: 'column',
            background: '#fff',
            border: '1px solid var(--brd2)',
            borderRadius: 16,
            boxShadow: '0 18px 48px rgba(28, 33, 48, .22)',
            zIndex: 960,
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '14px 16px 10px', borderBottom: '1px solid var(--brd)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--ink)' }}>Aide Firovia</div>
                <div style={{ fontSize: 12, color: 'var(--ink2)' }}>Questions fréquentes, ou écrivez-moi directement.</div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fermer l'aide"
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink2)', padding: 4, display: 'inline-flex' }}
              >
                <X size={18} />
              </button>
            </div>
            <label style={{ position: 'relative', display: 'block', marginTop: 10 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink3)' }} />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setExpanded(null)
                }}
                placeholder="Rechercher : planning, rapport, import…"
                aria-label="Rechercher dans l'aide"
                style={{
                  width: '100%',
                  padding: '.5rem .7rem .5rem 2rem',
                  border: '1px solid var(--brd2)',
                  borderRadius: 10,
                  fontSize: 13,
                  background: 'var(--bg)',
                  color: 'var(--ink)',
                  outline: 'none',
                }}
              />
            </label>
          </div>

          <div style={{ overflowY: 'auto', padding: '6px 8px', flex: 1 }}>
            {results.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--ink2)', padding: '12px 8px', margin: 0 }}>
                Pas de réponse ici pour « {query} ». Écrivez-moi : je vous réponds moi-même.
              </p>
            ) : (
              results.map((it) => {
                const isOpen = expanded === it.id || (results.length === 1 && expanded === null)
                return (
                  <div key={it.id} style={{ borderBottom: '1px solid var(--brd)' }}>
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? '' : it.id)}
                      aria-expanded={isOpen}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '10px 8px',
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        textAlign: 'left',
                        fontSize: 13.5,
                        fontWeight: 500,
                        color: 'var(--ink)',
                      }}
                    >
                      <span>{it.question}</span>
                      <ChevronDown
                        size={15}
                        style={{ flexShrink: 0, color: 'var(--ink3)', transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}
                      />
                    </button>
                    {isOpen && (
                      <div style={{ padding: '0 8px 12px', fontSize: 13, lineHeight: 1.5, color: 'var(--ink2)' }}>
                        <p style={{ margin: 0 }}>{it.answer}</p>
                        {it.link && location.pathname !== it.link.to && (
                          <Link
                            to={it.link.to}
                            onClick={() => setOpen(false)}
                            style={{ display: 'inline-block', marginTop: 8, fontSize: 12.5, fontWeight: 500, color: 'var(--acc)' }}
                          >
                            {it.link.label} →
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>

          <div style={{ padding: '12px 16px 14px', borderTop: '1px solid var(--brd)', background: 'var(--bg)' }}>
            <div style={{ fontSize: 12, color: 'var(--ink2)', marginBottom: 8 }}>
              Une question qui n'est pas ici ? Maxime, le fondateur, vous répond lui-même.
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <a
                href={mailHref}
                style={{
                  flex: '1 1 140px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '.55rem .8rem',
                  borderRadius: 10,
                  background: 'var(--acc)',
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 500,
                  textDecoration: 'none',
                }}
              >
                <Mail size={14} /> Écrire à Maxime
              </a>
              <a
                href={HELP_BOOKING_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  flex: '1 1 140px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '.55rem .8rem',
                  borderRadius: 10,
                  background: '#fff',
                  border: '1px solid var(--brd2)',
                  color: 'var(--ink)',
                  fontSize: 13,
                  fontWeight: 500,
                  textDecoration: 'none',
                }}
              >
                <CalendarDays size={14} /> Réserver une visio
              </a>
            </div>
          </div>
        </div>
      )}

      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          setOpen((v) => !v)
          setExpanded(null)
        }}
        aria-label={open ? "Fermer l'aide" : 'Aide'}
        aria-expanded={open}
        title="Aide"
        style={{
          position: 'fixed',
          right: edge,
          bottom: edge,
          width: size,
          height: size,
          borderRadius: '50%',
          border: 'none',
          background: 'var(--acc)',
          color: '#fff',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          boxShadow: '0 8px 22px rgba(58, 92, 168, .35)',
          zIndex: 960,
        }}
      >
        {open ? <X size={22} /> : <HelpCircle size={24} />}
      </button>
    </>
  )
}
