/**
 * Visites en retard (prévues à une date passée, pas faites) : deux sorties
 * depuis la liste du planning.
 *  - « Replanifier » : nouvelle date (et technicien), la visite garde ce qui
 *    a déjà été saisi ;
 *  - « Rapport papier » (administrateurs) : la visite a été faite sur papier,
 *    on la clôture avec sa date réelle, son résultat et le scan du rapport.
 */

import { addDays, format, isWeekend, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { useMemo, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { ModalPortal } from '../../../shared/ui/ModalPortal'
import { useAuthStore } from '../../auth/store'
import { closeWithPaperReport } from '../../rapports/paperClosure'
import type { PaperClosureResult } from '../../rapports/paperClosure'
import { technicianFullName } from '../../technicians/schemas'
import type { Technician } from '../../technicians/schemas'
import { rescheduleVisit } from '../api'
import { isAssignedTo } from '../schemas'
import type { Intervention } from '../schemas'

const PAPER_FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif'

function dayOf(i: Intervention): string {
  return i.scheduled_date?.slice(0, 10) ?? ''
}

function frShort(iso: string): string {
  return iso ? iso.split('-').reverse().join('/') : ''
}

function visitTitle(i: Intervention): string {
  return `${i.reference} · ${i.client_name}${i.site_name ? `, ${i.site_name}` : ''}`
}

/** Les n prochains jours ouvrés après aujourd'hui */
function nextWorkingDays(today: string, n: number): string[] {
  const out: string[] = []
  let d = parseISO(today)
  while (out.length < n) {
    d = addDays(d, 1)
    if (!isWeekend(d)) out.push(format(d, 'yyyy-MM-dd'))
  }
  return out
}

function dayLabel(iso: string, today: string): string {
  if (iso === format(addDays(parseISO(today), 1), 'yyyy-MM-dd')) return 'Demain'
  const s = format(parseISO(iso), 'EEE dd/MM', { locale: fr })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// ─── Boutons de la ligne ───

type ActionsProps = {
  intervention: Intervention
  isAdmin: boolean
  onReplan: (i: Intervention) => void
  onPaper: (i: Intervention) => void
}

export function LateVisitActions({ intervention, isAdmin, onReplan, onPaper }: ActionsProps) {
  function click(e: MouseEvent<HTMLButtonElement>, fn: (i: Intervention) => void) {
    e.stopPropagation()
    fn(intervention)
  }
  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
      <button type="button" className="act-btn" onClick={(e) => click(e, onReplan)}>
        Replanifier
      </button>
      {isAdmin ? (
        <button
          type="button"
          className="act-btn subtle"
          onClick={(e) => click(e, onPaper)}
          title="La visite a été faite sur papier : la clôturer avec le rapport papier"
        >
          Rapport papier
        </button>
      ) : (
        <Link
          to={`/rapports/${intervention.id}`}
          className="act-btn subtle"
          onClick={(e) => e.stopPropagation()}
          style={{ textAlign: 'center' }}
        >
          Rapport
        </Link>
      )}
    </div>
  )
}

// ─── Replanifier ───

type ReplanProps = {
  intervention: Intervention
  technicians: Technician[]
  /** Toutes les visites, pour afficher la charge du technicien sur chaque jour proposé */
  interventions: Intervention[]
  today: string
  onClose: () => void
  onDone: (updated: Intervention) => void
}

export function ReplanModal({ intervention: i, technicians, interventions, today, onClose, onDone }: ReplanProps) {
  const choices = useMemo(() => {
    const list = technicians
      .filter((t) => t.active || t.id === i.technician_id)
      .map((t) => ({ id: t.id, name: technicianFullName(t) }))
    // Technicien actuel absent de la liste (fiche supprimée) : on le garde tel quel
    if (i.technician_id && !list.some((t) => t.id === i.technician_id)) {
      list.unshift({ id: i.technician_id, name: i.technician_name ?? 'Technicien actuel' })
    }
    return list
  }, [technicians, i.technician_id, i.technician_name])

  const suggestions = useMemo(() => nextWorkingDays(today, 5), [today])
  const [techId, setTechId] = useState<string>(i.technician_id ?? '')
  const [date, setDate] = useState<string>(suggestions[0] ?? today)
  const [custom, setCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function load(day: string): number {
    if (!techId) return 0
    return interventions.filter((x) =>
      x.id !== i.id && x.status !== 'brouillon' && dayOf(x) === day && isAssignedTo(x, techId),
    ).length
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!date || date < today) {
      setError("Choisissez une date à partir d'aujourd'hui.")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const tech = choices.find((t) => t.id === techId) ?? null
      const updated = await rescheduleVisit(i.id, {
        date,
        technicianId: tech?.id ?? null,
        technicianName: tech?.name ?? null,
        clearCoTechnician: !tech || tech.id === i.co_technician_id,
      })
      onDone(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de replanifier cette visite.')
      setSaving(false)
    }
  }

  return (
    <ModalPortal>
      <div className="overlay open" onClick={onClose}>
        <div className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <span className="modal-title">Replanifier la visite</span>
            <button type="button" className="modal-x" onClick={onClose} aria-label="Fermer">×</button>
          </div>
          <p style={{ fontSize: '.82rem', color: 'var(--ink2)', margin: '-.4rem 0 1rem' }}>
            {visitTitle(i)} · prévue le {frShort(dayOf(i))}
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '.9rem' }}>
            <div className="fg">
              <label>Technicien</label>
              <select value={techId} onChange={(e) => setTechId(e.target.value)}>
                <option value="">Non assignée</option>
                {choices.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>

            <div className="fg">
              <label>Nouvelle date</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {suggestions.map((d) => {
                  const n = load(d)
                  const on = !custom && date === d
                  return (
                    <button
                      key={d}
                      type="button"
                      className={`filter-pill${on ? ' on' : ''}`}
                      onClick={() => { setCustom(false); setDate(d) }}
                    >
                      {dayLabel(d, today)}
                      {techId && (
                        <small style={{ marginLeft: 5, fontWeight: 600, color: on ? '#9FE3B8' : n === 0 ? 'var(--grn)' : 'var(--ink3)' }}>
                          {n === 0 ? 'libre' : `${n} visite${n > 1 ? 's' : ''}`}
                        </small>
                      )}
                    </button>
                  )
                })}
                <button
                  type="button"
                  className={`filter-pill${custom ? ' on' : ''}`}
                  onClick={() => setCustom(true)}
                >
                  Choisir…
                </button>
              </div>
              {custom && (
                <input
                  type="date"
                  value={date}
                  min={today}
                  onChange={(e) => setDate(e.target.value)}
                  style={{ marginTop: 8 }}
                  required
                  autoFocus
                />
              )}
              {custom && techId && date && (
                <span style={{ fontSize: '.74rem', color: 'var(--ink3)', marginTop: 4 }}>
                  {load(date) === 0 ? 'Aucune autre visite ce jour-là.' : `${load(date)} autre${load(date) > 1 ? 's' : ''} visite${load(date) > 1 ? 's' : ''} ce jour-là.`}
                </span>
              )}
            </div>

            <p style={{ fontSize: '.76rem', color: 'var(--ink3)', lineHeight: 1.45, margin: 0 }}>
              La visite garde ce qui a déjà été saisi (contrôles, brouillon du rapport, historique).
              {i.status === 'en_cours' && ' Elle avait été commencée : elle repasse en « Planifiée ».'}
              {' '}Le technicien est prévenu comme pour tout déplacement dans le planning.
            </p>

            {error && <span className="ferr on">{error}</span>}

            <div className="modal-foot" style={{ marginTop: '.4rem' }}>
              <button type="button" className="mf out" onClick={onClose} disabled={saving}>Annuler</button>
              <button type="submit" className="mf prim" disabled={saving || !date}>
                {saving ? 'Enregistrement…' : `Replanifier au ${frShort(date)}`}
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  )
}

// ─── Clôturer avec le rapport papier ───

type PaperProps = {
  intervention: Intervention
  today: string
  onClose: () => void
  onDone: (result: PaperClosureResult & { fileGiven: boolean }) => void
}

export function PaperReportModal({ intervention: i, today, onClose, onDone }: PaperProps) {
  const profile = useAuthStore((s) => s.profile)
  const planned = dayOf(i)
  const [date, setDate] = useState<string>(planned && planned < today ? planned : today)
  const [conform, setConform] = useState<boolean | null>(null)
  const [observations, setObservations] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hasDossier = !!i.dossier_number?.trim()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!profile?.organization_id) return
    if (!date || date > today) {
      setError("La date de la visite ne peut pas être dans le futur.")
      return
    }
    if (conform === null) {
      setError('Choisissez le résultat : Conforme ou À traiter.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const result = await closeWithPaperReport({
        intervention: i,
        organizationId: profile.organization_id,
        organizationName: profile.organizations?.name ?? '',
        date,
        conform,
        observations,
        file: hasDossier ? file : null,
        createdByName: `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || null,
      })
      onDone({ ...result, fileGiven: hasDossier && !!file })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de clôturer cette visite.')
      setSaving(false)
    }
  }

  return (
    <ModalPortal>
      <div className="overlay open" onClick={saving ? undefined : onClose}>
        <div className="modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <span className="modal-title">Clôturer avec le rapport papier</span>
            <button type="button" className="modal-x" onClick={onClose} aria-label="Fermer" disabled={saving}>×</button>
          </div>
          <p style={{ fontSize: '.82rem', color: 'var(--ink2)', margin: '-.4rem 0 1rem' }}>
            {visitTitle(i)} · prévue le {frShort(planned)}
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '.9rem' }}>
            <div className="fg">
              <label>Date réelle de la visite</label>
              <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
            </div>

            <div className="fg">
              <label>Résultat</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className={`filter-pill${conform === true ? ' on' : ''}`} onClick={() => setConform(true)}>
                  Conforme
                </button>
                <button type="button" className={`filter-pill${conform === false ? ' on' : ''}`} onClick={() => setConform(false)}>
                  À traiter
                </button>
              </div>
            </div>

            <div className="fg">
              <label>Observations (facultatif)</label>
              <textarea
                className="report-textarea"
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                rows={3}
                placeholder={conform === false ? 'Ce qui est à traiter, d’après le rapport papier' : 'Ce que dit le rapport papier'}
                style={{ resize: 'vertical' }}
              />
            </div>

            <div className="fg">
              <label>Scan ou photo du rapport papier</label>
              {hasDossier ? (
                <>
                  <input type="file" accept={PAPER_FILE_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  <span style={{ fontSize: '.74rem', color: 'var(--ink3)', marginTop: 4 }}>
                    Rangé dans le dossier {i.dossier_number} (PDF ou photo).
                  </span>
                </>
              ) : (
                <span style={{ fontSize: '.76rem', color: 'var(--ink3)', lineHeight: 1.4 }}>
                  Cette visite n'a pas de N° de dossier : le scan ne peut pas être rangé. Ajoutez un N° de dossier à la visite pour le joindre.
                </span>
              )}
            </div>

            <p style={{ fontSize: '.76rem', color: 'var(--ink3)', lineHeight: 1.45, margin: 0 }}>
              Le PDF Firovia indiquera que le rapport a été établi sur papier le {frShort(date)} et repris dans Firovia.
              {i.recurrence_active !== false && ' La visite suivante est programmée comme d’habitude.'}
              {' '}Rien n'est envoyé au client.
            </p>

            {error && <span className="ferr on">{error}</span>}

            <div className="modal-foot" style={{ marginTop: '.4rem' }}>
              <button type="button" className="mf out" onClick={onClose} disabled={saving}>Annuler</button>
              <button type="submit" className="mf prim" disabled={saving}>
                {saving ? 'Clôture en cours…' : 'Clôturer la visite'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  )
}
