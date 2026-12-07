import { ArrowRight, CheckCircle2, ClipboardCheck, Coins, Copy, Download, FileText, Mail, PenLine, Plus, Stamp, Trash2, Truck, Undo2, X, XCircle } from 'lucide-react'
import { AddressAutocomplete } from '../../../shared/ui/AddressAutocomplete'
import { cleanLineFormat } from '../../../shared/lib/lineFormat'
import type { LinePart } from '../../../shared/lib/lineFormat'
import { SignaturePad } from '../../../shared/ui/SignaturePad'
import { useEffect, useState } from 'react'
import { useAuthStore } from '../../auth/store'
import { getClientNumber } from '../../clients/api'
import { loadDocumentContext } from '../../clients/documentContext'
import { listClientDossierNumbers } from '../../equipment/api'
import { getInvoicingSettings } from '../../parametres/api'
import { formatCompanyNumber, parseCompanyNumber } from '../../clients/companyLookup'
import { ClientAutocomplete } from '../../planning/components/ClientAutocomplete'
import {
  createQuote,
  deleteQuote,
  getQuote,
  markQuoteAccepted,
  markQuoteRefused,
  markQuoteSent,
  setQuotePdfUrl,
  setQuoteStatusDraft,
  signQuoteOnSite,
  updateQuote,
} from '../api'
import { VAT_RATES, computeQuoteTotals, formatAmount } from '../constants'
import type { QuoteStatus } from '../constants'
import type { QuoteLineInput, QuoteWithLines, UpsertQuoteInput } from '../schemas'
import { generateAndUploadQuotePdf } from '../pdf/generateQuotePdf'
import { QuotePdf } from '../pdf/QuotePdf'
import { createInvoiceFromQuote, listQuoteDeposits } from '../../factures/api'
import { DepositModal } from '../../factures/components/DepositModal'
import { sendDocumentEmail } from '../../email/api'
import { isValidEmail, recipientsForClientId, splitEmails } from '../../clients/recipients'
import { useNavigate } from 'react-router-dom'
import { CatalogPicker } from '../../catalogue/components/CatalogPicker'
import { LineDescriptionField } from './LineDescriptionField'
import { LineFormatToolbar } from './LineFormatToolbar'
import type { CatalogItem } from '../../catalogue/schemas'
import { FileLink } from '../../../shared/ui/FileLink'
import { isPrivateFile } from '../../../shared/lib/privateFiles'
import { OrderAckModal } from './OrderAckModal'
import { DeliveryNoteModal } from './DeliveryNoteModal'
import { ReceptionReportModal } from './ReceptionReportModal'
import { deleteReceptionReport, lastReceptionReport, listReceptionReports, markReceptionReportSent } from '../receptionReports'
import type { ReceptionReport } from '../receptionReports'
import { buildReceptionReportPdf } from '../pdf/receptionReportFile'
import { standardsFor } from '../../rapports/workOrder'
import { deleteDeliveryNote, deliveryProgress, listDeliveryNotes, markDeliveryNoteSent } from '../deliveryNotes'
import { buildDeliveryNotePdf } from '../pdf/deliveryNoteFile'
import { DELIVERY_MODE_LABELS } from '../schemas'
import type { DeliveryNoteWithLines } from '../schemas'

type Props = {
  open: boolean
  onClose: () => void
  onSaved?: (quoteId: string) => void
  /** Mode édition : id du devis à charger. Sinon mode création. */
  quoteId?: string | null
  /** Pré-remplissage en mode création (ex: depuis un rapport non-conforme) */
  seed?: Partial<UpsertQuoteInput>
  /** Bouton « Dupliquer » : le parent rouvre la modale en création avec ce pré-remplissage */
  onDuplicate?: (seed: Partial<UpsertQuoteInput>, fromReference: string) => void
  /** Message affiché en haut en mode création (ex : copie d'un devis) */
  notice?: string
}

const EMPTY_LINE: QuoteLineInput = {
  position: 0,
  description: '',
  quantity: 1,
  unit_price_ht: 0,
  vat_rate: 20,
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

function defaultValidityDate(): string {
  const d = new Date()
  d.setDate(d.getDate() + 30)
  return d.toISOString().slice(0, 10)
}

export function QuoteModal({ open, onClose, onSaved, quoteId: quoteIdProp, seed, onDuplicate, notice }: Props) {
  const profile = useAuthStore((s) => s.profile)
  const navigate = useNavigate()
  // « Créer et faire signer » : le devis créé reste ouvert, en édition
  const [createdId, setCreatedId] = useState<string | null>(null)
  // Devis créé mais parent pas encore prévenu (on attend la signature, sinon la fermeture)
  const [pendingNotify, setPendingNotify] = useState(false)
  const quoteId = quoteIdProp ?? createdId
  const isEdit = !!quoteId
  const [convertingToInvoice, setConvertingToInvoice] = useState(false)
  const [depositOpen, setDepositOpen] = useState(false)

  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [generatingPdf, setGeneratingPdf] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [currentStatus, setCurrentStatus] = useState<QuoteStatus>('draft')
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [sentAt, setSentAt] = useState<string | null>(null)
  const [acceptedAt, setAcceptedAt] = useState<string | null>(null)
  const [refusedAt, setRefusedAt] = useState<string | null>(null)
  const [refusedReason, setRefusedReason] = useState<string | null>(null)
  const [reference, setReference] = useState<string>('')
  const [signedAt, setSignedAt] = useState<string | null>(null)
  const [signedByName, setSignedByName] = useState<string | null>(null)

  // Signature sur place
  const [signOpen, setSignOpen] = useState(false)
  const [signName, setSignName] = useState('')
  const [signData, setSignData] = useState<string | null>(null)
  const [signing, setSigning] = useState(false)

  const [clientName, setClientName] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientContact, setClientContact] = useState('')
  const [clientEmail, setClientEmail] = useState('')
  const [clientAddress, setClientAddress] = useState('')
  const [clientSiren, setClientSiren] = useState('')
  const [siteName, setSiteName] = useState('')
  const [siteAddress, setSiteAddress] = useState('')
  // N° de dossier du chantier (repris du site de la visite) et suggestions du client
  const [dossierNumber, setDossierNumber] = useState('')
  const [dossierOptions, setDossierOptions] = useState<string[]>([])
  const [issueDate, setIssueDate] = useState(todayIso())
  const [validityDate, setValidityDate] = useState(defaultValidityDate())
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<QuoteLineInput[]>([{ ...EMPTY_LINE }])
  /** Autoliquidation de la TVA (sous-traitance) : lignes à 0 % et mention légale */
  const [reverseCharge, setReverseCharge] = useState(false)
  // Zone de texte où se trouve le curseur, mise en forme par la barre
  const [formatTarget, setFormatTarget] = useState<{ index: number; part: LinePart } | null>(null)
  // Intervention d'origine (devis correctif) : conservée à l'enregistrement
  const [interventionId, setInterventionId] = useState('')
  // Accusé de réception de commande et bons de livraison (devis accepté)
  const [orderAckPdfUrl, setOrderAckPdfUrl] = useState<string | null>(null)
  const [orderAckSentAt, setOrderAckSentAt] = useState<string | null>(null)
  const [ackModal, setAckModal] = useState<{ quote: QuoteWithLines; paymentTerms: string | null } | null>(null)
  const [deliveryNotes, setDeliveryNotes] = useState<DeliveryNoteWithLines[]>([])
  const [savedLines, setSavedLines] = useState<QuoteWithLines['lines']>([])
  const [dnModal, setDnModal] = useState<{ quote: QuoteWithLines; toSign: DeliveryNoteWithLines | null } | null>(null)
  // Procès-verbaux de réception (installation terminée)
  const [receptionReports, setReceptionReports] = useState<ReceptionReport[]>([])
  const [pvModal, setPvModal] = useState<{ quote: QuoteWithLines; previous: ReceptionReport | null; city: string | null; standards: string[] } | null>(null)
  const [orderBusy, setOrderBusy] = useState(false)

  // Charge si édition
  useEffect(() => {
    if (!open) return
    setError(null)
    setCreatedId(null)
    setPendingNotify(false)
    if (quoteIdProp) {
      setLoading(true)
      void getQuote(quoteIdProp)
        .then((q) => {
          if (!q) {
            setError('Devis introuvable.')
            return
          }
          setClientName(q.client_name)
          setClientId(q.client_id ?? '')
          setInterventionId(q.intervention_id ?? '')
          setClientContact(q.client_contact_name ?? '')
          setClientEmail(q.client_email ?? '')
          setClientAddress(q.client_address ?? '')
          setClientSiren(q.client_siren ?? '')
          setSiteName(q.site_name ?? '')
          setSiteAddress(q.site_address ?? '')
          setDossierNumber(q.dossier_number ?? '')
          setIssueDate(q.issue_date)
          setValidityDate(q.validity_date ?? '')
          setNotes(q.notes ?? '')
          setReverseCharge(!!q.vat_reverse_charge)
          setLines(
            q.lines.length > 0
              ? q.lines.map((l) => ({
                  id: l.id,
                  position: l.position,
                  description: l.description,
                  format: l.format ?? null,
                  quantity: Number(l.quantity),
                  unit_price_ht: Number(l.unit_price_ht),
                  vat_rate: Number(l.vat_rate),
                  catalog_item_id: l.catalog_item_id ?? null,
                }))
              : [{ ...EMPTY_LINE }],
          )
          setReference(q.reference)
          setCurrentStatus(q.status as QuoteStatus)
          setPdfUrl(q.pdf_url ?? null)
          setSentAt(q.sent_at ?? null)
          setAcceptedAt(q.accepted_at ?? null)
          setRefusedAt(q.refused_at ?? null)
          setRefusedReason(q.refused_reason ?? null)
          setSignedAt(q.signed_at ?? null)
          setSignedByName(q.signed_by_name ?? null)
          setOrderAckPdfUrl(q.order_ack_pdf_url ?? null)
          setOrderAckSentAt(q.order_ack_sent_at ?? null)
          setSavedLines(q.lines)
          setDeliveryNotes([])
          setReceptionReports([])
          if (q.status === 'accepted') {
            void listDeliveryNotes(q.id).then(setDeliveryNotes).catch(() => setDeliveryNotes([]))
            void listReceptionReports(q.id).then(setReceptionReports).catch(() => setReceptionReports([]))
          }
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Erreur'))
        .finally(() => setLoading(false))
    } else {
      // Création : applique le seed si présent
      setClientName(seed?.client_name ?? '')
      setClientId(seed?.client_id ?? '')
      setInterventionId(seed?.intervention_id ?? '')
      setClientContact(seed?.client_contact_name ?? '')
      setClientEmail(seed?.client_email ?? '')
      setClientAddress(seed?.client_address ?? '')
      setClientSiren(seed?.client_siren ?? '')
      setSiteName(seed?.site_name ?? '')
      setSiteAddress(seed?.site_address ?? '')
      setDossierNumber(seed?.dossier_number ?? '')
      // Complète avec la fiche client et le N° de dossier du site (devis correctif, suite de visite)
      void loadDocumentContext({ clientId: seed?.client_id, interventionId: seed?.intervention_id }).then(({ client, dossierNumber: dossier }) => {
        if (client) {
          setClientContact((v) => v || client.contact_name || '')
          setClientEmail((v) => v || client.contact_email || '')
          setClientAddress((v) => v || client.address || '')
          setClientSiren((v) => v || client.siren || '')
          // Client en autoliquidation (sauf si le devis d'origine précise le contraire)
          if (client.vat_reverse_charge && seed?.vat_reverse_charge === undefined) toggleReverseCharge(true)
        }
        if (dossier) setDossierNumber((v) => v || dossier)
      })
      setReverseCharge(!!seed?.vat_reverse_charge)
      setIssueDate(seed?.issue_date ?? todayIso())
      setValidityDate(seed?.validity_date ?? defaultValidityDate())
      setNotes(seed?.notes ?? '')
      setLines(
        seed?.lines && seed.lines.length > 0
          ? seed.lines
          : [{ ...EMPTY_LINE }],
      )
      setReference('')
      setCurrentStatus('draft')
      setPdfUrl(null)
      setSentAt(null)
      setAcceptedAt(null)
      setRefusedAt(null)
      setRefusedReason(null)
      setSignedAt(null)
      setSignedByName(null)
      setOrderAckPdfUrl(null)
      setOrderAckSentAt(null)
      setSavedLines([])
      setDeliveryNotes([])
      setReceptionReports([])
    }
    setSignOpen(false)
    setAckModal(null)
    setDnModal(null)
    setPvModal(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quoteIdProp])

  // Suggestions de N° de dossier : ceux des sites du client
  useEffect(() => {
    let alive = true
    void listClientDossierNumbers(clientId).then((list) => { if (alive) setDossierOptions(list) })
    return () => { alive = false }
  }, [clientId])

  function updateLine(index: number, patch: Partial<QuoteLineInput>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)))
  }

  function addLine() {
    setLines((prev) => [...prev, { ...EMPTY_LINE, position: prev.length, vat_rate: reverseCharge ? 0 : EMPTY_LINE.vat_rate }])
  }

  /** Autoliquidation : TVA à 0 % sur toutes les lignes ; décocher remet 20 % sur les lignes à 0 % */
  function toggleReverseCharge(on: boolean) {
    setReverseCharge(on)
    setLines((prev) => prev.map((l) => ({ ...l, vat_rate: on ? 0 : l.vat_rate === 0 ? 20 : l.vat_rate })))
  }

  /** Article du catalogue : remplace la dernière ligne si elle est vide, sinon ajoute une ligne */
  function addCatalogItem(item: CatalogItem) {
    setLines((prev) => {
      const line: QuoteLineInput = { ...EMPTY_LINE, description: item.label, unit_price_ht: item.unit_price_ht, vat_rate: reverseCharge ? 0 : item.vat_rate, catalog_item_id: item.id }
      const last = prev[prev.length - 1]
      const lastIsEmpty = !!last && !last.description.trim() && !last.unit_price_ht
      const next = lastIsEmpty ? [...prev.slice(0, -1), line] : [...prev, line]
      return next.map((l, i) => ({ ...l, position: i }))
    })
  }

  function removeLine(index: number) {
    setLines((prev) => prev.length > 1 ? prev.filter((_, i) => i !== index) : prev)
    setFormatTarget(null)
  }

  const totals = computeQuoteTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      unit_price_ht: l.unit_price_ht,
      vat_rate: l.vat_rate,
    })),
  )

  /** Valide le formulaire et construit l'objet à enregistrer (null + message d'erreur si invalide) */
  function buildInput(): UpsertQuoteInput | null {
    if (!clientName.trim()) {
      setError('Le nom du client est requis.')
      return null
    }
    // Filtre les lignes vides éventuelles
    const cleanLines = lines.filter((l) => l.description.trim())
    if (cleanLines.length === 0) {
      setError('Au moins une ligne avec description requise.')
      return null
    }
    return {
      client_id: clientId || undefined,
      client_name: clientName.trim(),
      client_contact_name: clientContact || undefined,
      client_email: clientEmail || undefined,
      client_address: clientAddress || undefined,
      client_siren: parseCompanyNumber(clientSiren).ok
        ? clientSiren.replace(/\D/g, '').slice(0, 9) || undefined
        : undefined,
      intervention_id: interventionId || undefined,
      site_name: siteName || undefined,
      site_address: siteAddress || undefined,
      dossier_number: dossierNumber || undefined,
      issue_date: issueDate,
      validity_date: validityDate || undefined,
      notes: notes || undefined,
      vat_reverse_charge: reverseCharge,
      lines: cleanLines.map((l, i) => ({ ...l, position: i })),
    }
  }

  /** Création puis signature immédiate du client (devis fait sur place) */
  async function handleCreateAndSign() {
    if (!profile?.organization_id) {
      setError('Profil non chargé.')
      return
    }
    const input = buildInput()
    if (!input) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await createQuote(input, profile.organization_id)
      setCreatedId(created.id)
      setReference(created.reference)
      setCurrentStatus('draft')
      // Parent prévenu après la signature : depuis le planning, il fermerait la modale
      setPendingNotify(true)
      openSignPanel()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setSubmitting(false)
    }
  }

  /** Copie du devis : mêmes client, lieu, lignes et notes ; date du jour, nouveau numéro à la création */
  function handleDuplicate() {
    if (!onDuplicate) return
    onDuplicate({
      client_id: clientId || undefined,
      client_name: clientName,
      client_contact_name: clientContact || undefined,
      client_email: clientEmail || undefined,
      client_address: clientAddress || undefined,
      client_siren: clientSiren || undefined,
      site_name: siteName || undefined,
      site_address: siteAddress || undefined,
      dossier_number: dossierNumber || undefined,
      notes: notes || undefined,
      vat_reverse_charge: reverseCharge,
      lines: lines
        .filter((l) => l.description.trim())
        .map((l, i) => ({ position: i, description: l.description, format: cleanLineFormat(l.format), quantity: l.quantity, unit_price_ht: l.unit_price_ht, vat_rate: l.vat_rate })),
    }, reference)
  }

  async function handleSubmit() {
    if (!profile?.organization_id) {
      setError('Profil non chargé.')
      return
    }
    const input = buildInput()
    if (!input) return
    if (isEdit && signedAt && !window.confirm(
      'Ce devis a été signé par le client.\n\n' +
      'Si vous le modifiez, la signature est annulée et le devis repasse en brouillon. Continuer ?'
    )) return

    setSubmitting(true)
    setError(null)
    try {
      let savedId: string
      if (isEdit && quoteId) {
        await updateQuote(quoteId, input)
        if (signedAt) await setQuoteStatusDraft(quoteId)
        savedId = quoteId
      } else {
        const created = await createQuote(input, profile.organization_id)
        savedId = created.id
      }
      onSaved?.(savedId)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete() {
    if (!quoteId) return
    if (!window.confirm('Supprimer ce devis définitivement ?')) return
    setDeleting(true)
    try {
      await deleteQuote(quoteId)
      onSaved?.('')
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setDeleting(false)
    }
  }

  async function handleGeneratePdf(successMessage = 'PDF généré.') {
    if (!quoteId || !profile?.organization_id) return
    setGeneratingPdf(true)
    setError(null)
    setFlash(null)
    try {
      // Recharge la version la plus à jour du devis
      const fresh = await getQuote(quoteId)
      if (!fresh) throw new Error('Devis introuvable')
      const [settings, clientNumber] = await Promise.all([
        getInvoicingSettings(profile.organization_id),
        getClientNumber(fresh.client_id),
      ])
      const orgName = profile.organizations?.name ?? 'Maintenance'
      const element = (
        <QuotePdf quote={fresh as QuoteWithLines} organizationName={orgName} settings={settings} clientNumber={clientNumber} />
      )
      const url = await generateAndUploadQuotePdf(
        element,
        profile.organization_id,
        quoteId,
        fresh.reference,
      )
      await setQuotePdfUrl(quoteId, url)
      setPdfUrl(url)
      setFlash(successMessage)
      setTimeout(() => setFlash(null), 4000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur PDF')
    } finally {
      setGeneratingPdf(false)
    }
  }

  /**
   * Destinataires : email du devis (sinon principal du client) + ceux de la
   * fiche client qui reçoivent les devis. Demandé s'il n'y en a aucun.
   */
  async function resolveRecipients(): Promise<string | null> {
    let list = await recipientsForClientId(clientId || null, 'quotes', clientEmail.trim())
    if (list.length === 0) list = splitEmails(window.prompt('Email du client à enregistrer :') ?? '')
    if (list.length === 0) {
      setError('Email du client requis pour lui envoyer le devis.')
      return null
    }
    if (list.some((e) => !isValidEmail(e))) {
      setError('Email invalide.')
      return null
    }
    return list.join(', ')
  }

  async function handleMarkSent() {
    if (!quoteId) return
    const recipient = await resolveRecipients()
    if (!recipient) return
    try {
      await markQuoteSent(quoteId, recipient)
      setCurrentStatus('sent')
      setSentAt(new Date().toISOString())

      // Construit le contenu de l'email
      const subject = `Devis ${reference}`.trim()
      const orgName = profile?.organizations?.name ?? 'Maintenance'
      const greet = clientContact ? `Bonjour ${clientContact.trim()},` : 'Bonjour,'
      const totalsLine = `Montant : ${formatAmount(totals.total_ttc)} TTC.`
      // PDF privé : joint au mail, sans lien (il faudrait être connecté pour l'ouvrir)
      const pdfLine = pdfUrl
        ? isPrivateFile(pdfUrl)
          ? `\n\n📄 Le devis est joint à ce mail.`
          : `\n\n📄 Le devis est joint à ce mail (ou téléchargeable ici : ${pdfUrl})`
        : `\n\n(Le PDF est disponible sur demande.)`
      const body =
        `${greet}\n\nVeuillez trouver ci-après le devis pour la prestation envisagée.\n\n${totalsLine}${pdfLine}\n\nJe reste à votre disposition pour toute question.\n\nCordialement,\n${orgName}`

      // Tente Resend, fallback mailto:
      const result = await sendDocumentEmail({
        kind: 'quote',
        documentId: quoteId,
        recipientEmail: recipient,
        subject,
        body,
        pdfUrl,
      })

      if (result.mode === 'resend') {
        setFlash(`Devis envoyé à ${recipient} avec le PDF en pièce jointe ✓`)
      } else {
        setFlash('Devis marqué comme envoyé.')
      }
      setTimeout(() => setFlash(null), 3000)
      onSaved?.(quoteId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function handleAccept() {
    if (!quoteId) return
    try {
      await markQuoteAccepted(quoteId)
      setCurrentStatus('accepted')
      setAcceptedAt(new Date().toISOString())
      setFlash('Devis marqué comme accepté ✅ — vous pouvez envoyer l\'accusé de réception de la commande.')
      setTimeout(() => setFlash(null), 5000)
      onSaved?.(quoteId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function handleRefuse() {
    if (!quoteId) return
    const reason = window.prompt('Raison du refus (optionnelle) :') ?? ''
    try {
      await markQuoteRefused(quoteId, reason.trim())
      setCurrentStatus('refused')
      setRefusedAt(new Date().toISOString())
      setRefusedReason(reason.trim() || null)
      setFlash('Devis marqué comme refusé.')
      setTimeout(() => setFlash(null), 2500)
      onSaved?.(quoteId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  function openSignPanel() {
    setError(null)
    setSignName(clientContact.trim())
    setSignData(null)
    setSignOpen(true)
  }

  async function handleSignOnSite() {
    if (!quoteId) return
    const name = signName.trim()
    if (!name || !signData) return
    // Enregistre d'abord le formulaire : le client signe exactement ce qu'il voit
    const input = buildInput()
    if (!input) {
      setSignOpen(false)
      return
    }
    setSigning(true)
    setError(null)
    try {
      await updateQuote(quoteId, input)
      await signQuoteOnSite(quoteId, { signedByName: name, signatureDataUrl: signData })
      const now = new Date().toISOString()
      setCurrentStatus('accepted')
      setAcceptedAt(now)
      setSignedAt(now)
      setSignedByName(name)
      setRefusedAt(null)
      setRefusedReason(null)
      setSignOpen(false)
      onSaved?.(quoteId)
      setPendingNotify(false)
      // Régénère le PDF avec la signature
      await handleGeneratePdf(`Devis signé par ${name} ✓ — PDF mis à jour. Vous pouvez l'envoyer au client, avec l'accusé de réception de la commande.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur lors de la signature')
    } finally {
      setSigning(false)
    }
  }

  async function handleSendSigned() {
    if (!quoteId) return
    const recipient = await resolveRecipients()
    if (!recipient) return
    try {
      const subject = `Devis ${reference} signé`.trim()
      const orgName = profile?.organizations?.name ?? 'Maintenance'
      const greet = clientContact ? `Bonjour ${clientContact.trim()},` : 'Bonjour,'
      const pdfLine = pdfUrl
        ? isPrivateFile(pdfUrl)
          ? `\n\n📄 Le devis signé est joint à ce mail.`
          : `\n\n📄 Le devis signé est joint à ce mail (ou téléchargeable ici : ${pdfUrl})`
        : ''
      const body =
        `${greet}\n\nMerci pour votre accord. Vous trouverez ci-joint votre exemplaire du devis ${reference}, signé.\n\nMontant : ${formatAmount(totals.total_ttc)} TTC.${pdfLine}\n\nJe reste à votre disposition pour toute question.\n\nCordialement,\n${orgName}`
      const result = await sendDocumentEmail({
        kind: 'quote',
        documentId: quoteId,
        recipientEmail: recipient,
        subject,
        body,
        pdfUrl,
      })
      if (result.mode === 'error') throw new Error(result.error)
      setFlash(result.mode === 'resend' ? `Devis signé envoyé à ${recipient} avec le PDF ✓` : 'Message préparé dans votre messagerie.')
      setTimeout(() => setFlash(null), 3000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function handleResetDraft() {
    if (!quoteId) return
    if (!window.confirm('Remettre ce devis en brouillon ?')) return
    try {
      await setQuoteStatusDraft(quoteId)
      setCurrentStatus('draft')
      setSentAt(null)
      setAcceptedAt(null)
      setRefusedAt(null)
      setRefusedReason(null)
      setSignedAt(null)
      setSignedByName(null)
      onSaved?.(quoteId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function handleConvertToInvoice() {
    if (!quoteId || !profile?.organization_id) return
    // Acomptes de ce devis : émis → déduits ; en brouillon → à envoyer d'abord
    const deposits = await listQuoteDeposits(quoteId).catch(() => [])
    const toDeduct = deposits.filter((d) => d.status !== 'draft' && d.status !== 'cancelled' && !d.deducted_in)
    const drafts = deposits.filter((d) => d.status === 'draft')
    const depositLines = [
      ...(toDeduct.length > 0
        ? [`• Acompte${toDeduct.length > 1 ? 's' : ''} déduit${toDeduct.length > 1 ? 's' : ''} automatiquement : ${toDeduct.map((d) => `${d.reference} (${formatAmount(Number(d.total_ttc) - Number(d.credited_ttc ?? 0))})`).join(', ')}\n`]
        : []),
      ...(drafts.length > 0
        ? [`• Attention : ${drafts.length} facture${drafts.length > 1 ? 's' : ''} d'acompte encore en brouillon ne ser${drafts.length > 1 ? 'ont' : 'a'} pas déduite${drafts.length > 1 ? 's' : ''} (envoyez-la${drafts.length > 1 ? 's' : ''} d'abord)\n`]
        : []),
    ].join('')
    if (!window.confirm(
      'Créer une facture à partir de ce devis ?\n\n' +
      '• Les lignes seront copiées automatiquement\n' +
      depositLines +
      '• La facture sera créée en brouillon avec une échéance à 30 jours\n' +
      '• Vous pourrez la modifier avant envoi : son numéro et sa date sont attribués à l\'envoi'
    )) return
    setConvertingToInvoice(true)
    setError(null)
    try {
      const invoice = await createInvoiceFromQuote(quoteId, profile.organization_id)
      onClose()
      // Redirige vers la page Factures et ouvre la nouvelle facture
      navigate(`/factures?open=${invoice.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur lors de la transformation')
    } finally {
      setConvertingToInvoice(false)
    }
  }

  /** Devis tel qu'enregistré (l'AR et le BL partent de la version enregistrée) */
  async function loadSavedQuote(): Promise<QuoteWithLines | null> {
    if (!quoteId) return null
    const fresh = await getQuote(quoteId)
    if (!fresh) { setError('Devis introuvable.'); return null }
    setSavedLines(fresh.lines)
    return fresh
  }

  async function openOrderAck() {
    if (!profile?.organization_id) return
    setOrderBusy(true)
    setError(null)
    try {
      const [fresh, settings] = await Promise.all([loadSavedQuote(), getInvoicingSettings(profile.organization_id)])
      if (fresh) setAckModal({ quote: fresh, paymentTerms: settings?.payment_terms ?? null })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setOrderBusy(false)
    }
  }

  async function openDeliveryNote(toSign: DeliveryNoteWithLines | null = null) {
    setOrderBusy(true)
    setError(null)
    try {
      const [fresh, notes] = await Promise.all([loadSavedQuote(), quoteId ? listDeliveryNotes(quoteId) : Promise.resolve([])])
      setDeliveryNotes(notes)
      if (fresh) setDnModal({ quote: fresh, toSign })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setOrderBusy(false)
    }
  }

  async function sendDeliveryNote(note: DeliveryNoteWithLines) {
    if (!quoteId || !note.pdf_url) return
    const recipient = await resolveRecipients()
    if (!recipient) return
    try {
      const greet = clientContact ? `Bonjour ${clientContact.trim()},` : 'Bonjour,'
      const what = note.mode === 'pickup' ? 'le bon pour enlèvement' : 'le bon de livraison'
      const signed = note.signed_at
        ? `, signé le ${new Date(note.signed_at).toLocaleDateString('fr-FR')}${note.signed_by_name ? ` par ${note.signed_by_name}` : ''}`
        : ''
      const body =
        `${greet}\n\nVous trouverez ci-joint ${what} ${note.reference} (devis ${reference})${signed}.\n\nJe reste à votre disposition pour toute question.\n\nCordialement,\n${profile?.organizations?.name ?? 'Maintenance'}`
      const result = await sendDocumentEmail({
        kind: 'quote',
        documentId: quoteId,
        recipientEmail: recipient,
        subject: `${note.mode === 'pickup' ? 'Bon pour enlèvement' : 'Bon de livraison'} ${note.reference}`,
        body,
        pdfUrl: note.pdf_url,
      })
      if (result.mode === 'error') throw new Error(result.error)
      const sentAt = await markDeliveryNoteSent(note.id)
      setDeliveryNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, sent_at: sentAt } : n)))
      setFlash(result.mode === 'resend' ? `${note.reference} envoyé à ${recipient} ✓` : 'Message préparé dans votre messagerie.')
      setTimeout(() => setFlash(null), 3000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function openReceptionReport() {
    if (!profile?.organization_id) return
    setOrderBusy(true)
    setError(null)
    try {
      const [fresh, previous, settings, notes] = await Promise.all([
        loadSavedQuote(),
        lastReceptionReport().catch(() => null),
        getInvoicingSettings(profile.organization_id).catch(() => null),
        quoteId ? listDeliveryNotes(quoteId) : Promise.resolve([]),
      ])
      setDeliveryNotes(notes)
      if (fresh) setPvModal({ quote: fresh, previous, city: settings?.legal_city ?? null, standards: standardsFor(settings?.standards_list) })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setOrderBusy(false)
    }
  }

  async function sendReceptionReport(report: ReceptionReport) {
    if (!quoteId || !report.pdf_url) return
    const recipient = await resolveRecipients()
    if (!recipient) return
    try {
      const greet = report.client_contact_name?.trim() ? `Bonjour ${report.client_contact_name.trim()},` : clientContact ? `Bonjour ${clientContact.trim()},` : 'Bonjour,'
      const body =
        `${greet}\n\nVous trouverez ci-joint le procès-verbal de réception ${report.reference}${report.site_address ? ` (${report.site_address})` : ''}.\n\nJe reste à votre disposition pour toute question.\n\nCordialement,\n${profile?.organizations?.name ?? 'Maintenance'}`
      const result = await sendDocumentEmail({
        kind: 'quote',
        documentId: quoteId,
        recipientEmail: recipient,
        subject: `Procès-verbal de réception ${report.reference}`,
        body,
        pdfUrl: report.pdf_url,
      })
      if (result.mode === 'error') throw new Error(result.error)
      const sentAt = await markReceptionReportSent(report.id)
      setReceptionReports((prev) => prev.map((r) => (r.id === report.id ? { ...r, sent_at: sentAt } : r)))
      setFlash(result.mode === 'resend' ? `${report.reference} envoyé à ${recipient} ✓` : 'Message préparé dans votre messagerie.')
      setTimeout(() => setFlash(null), 3000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function makeReceptionReportPdf(report: ReceptionReport) {
    setOrderBusy(true)
    setError(null)
    try {
      const url = await buildReceptionReportPdf(report, profile?.organizations?.name ?? 'Maintenance', report.signatory_name)
      setReceptionReports((prev) => prev.map((r) => (r.id === report.id ? { ...r, pdf_url: url } : r)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur PDF')
    } finally {
      setOrderBusy(false)
    }
  }

  async function removeReceptionReport(report: ReceptionReport) {
    if (!window.confirm(`Supprimer le procès-verbal ${report.reference} ?\n\nSon numéro ne sera pas réattribué.`)) return
    try {
      await deleteReceptionReport(report)
      setReceptionReports((prev) => prev.filter((r) => r.id !== report.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  async function makeDeliveryNotePdf(note: DeliveryNoteWithLines) {
    if (!quoteId || !profile?.organization_id) return
    setOrderBusy(true)
    setError(null)
    try {
      const url = await buildDeliveryNotePdf(note, profile.organization_id, profile.organizations?.name ?? 'Maintenance', quoteId)
      setDeliveryNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, pdf_url: url } : n)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur PDF')
    } finally {
      setOrderBusy(false)
    }
  }

  async function removeDeliveryNote(note: DeliveryNoteWithLines) {
    if (!window.confirm(`Supprimer le bon ${note.reference} (non signé) ?\n\nLes quantités repasseront « à livrer », et le matériel sorti du stock du local y reviendra.`)) return
    try {
      await deleteDeliveryNote(note)
      setDeliveryNotes((prev) => prev.filter((n) => n.id !== note.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur')
    }
  }

  /** Fermeture : un devis créé puis non signé est quand même signalé au parent (liste à jour) */
  function handleClose() {
    if (pendingNotify && quoteId) onSaved?.(quoteId)
    setPendingNotify(false)
    onClose()
  }

  if (!open) return null

  const anyLoading = submitting || deleting || loading || signing
  // Reste à livrer, d'après les lignes enregistrées du devis
  const progress = deliveryProgress(savedLines, deliveryNotes)
  const remainingCount = progress.filter((p) => p.remaining > 0).length
  const allDelivered = deliveryNotes.length > 0 && savedLines.length > 0 && remainingCount === 0

  return (
    <div className="overlay open">
      <div className="modal" style={{ maxWidth: 920 }}>
        <div className="modal-head">
          <span className="modal-title">
            {isEdit ? `Devis ${reference || ''}`.trim() : 'Nouveau devis'}
          </span>
          <button type="button" className="modal-x" onClick={handleClose} aria-label="Fermer">×</button>
        </div>

        {loading ? (
          <p className="text-ink-2 text-sm">Chargement…</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {notice && !isEdit && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--acc)', background: 'var(--acc-lt, #E8EEF8)', borderRadius: 8, padding: '9px 12px', lineHeight: 1.45 }}>
                <Copy size={14} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{notice}</span>
              </div>
            )}
            {/* Client */}
            <div className="card-section">
              <div className="card-section-title">Client</div>
              <div className="mrow">
                <div className="fg">
                  <label>Nom du client</label>
                  <ClientAutocomplete
                    value={clientName}
                    onChange={(name, c) => {
                      setClientName(name)
                      setClientId(c?.id ?? '')
                      // Pré-remplit les infos du client si dispo
                      if (c) {
                        if (c.contact_name && !clientContact) setClientContact(c.contact_name)
                        if (c.contact_email && !clientEmail) setClientEmail(c.contact_email)
                        if (c.address && !clientAddress) setClientAddress(c.address)
                        if (c.siren && !clientSiren) setClientSiren(c.siren)
                        if (c.vat_reverse_charge && !reverseCharge) toggleReverseCharge(true)
                      }
                    }}
                    placeholder="Tapez le nom du client"
                  />
                </div>
                <div className="fg">
                  <label>Contact</label>
                  <input
                    type="text"
                    placeholder="M. Dupont"
                    value={clientContact}
                    onChange={(e) => setClientContact(e.target.value)}
                  />
                </div>
              </div>
              <div className="mrow">
                <div className="fg">
                  <label>Email</label>
                  <input
                    type="email"
                    placeholder="contact@client.fr"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                  />
                </div>
                <div className="fg">
                  <label>Adresse de facturation</label>
                  <AddressAutocomplete
                    value={clientAddress}
                    onChange={setClientAddress}
                    placeholder="Commencez à taper le numéro et la rue…"
                  />
                </div>
              </div>
              <div className="mrow">
                <div className="fg">
                  <label>SIREN du client <span className="text-ink-3 text-xs font-light">(clients pro)</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="9 chiffres"
                    value={formatCompanyNumber(clientSiren)}
                    onChange={(e) => setClientSiren(e.target.value.replace(/\D/g, '').slice(0, 9))}
                  />
                  {clientSiren.length > 0 && !parseCompanyNumber(clientSiren).ok && (
                    <span className="ferr on">SIREN invalide — il ne sera pas enregistré</span>
                  )}
                </div>
              </div>
            </div>

            {/* Site */}
            <div className="card-section">
              <div className="card-section-title">Lieu d'intervention <span className="text-ink-3 text-xs font-light">(si différent)</span></div>
              <div className="mrow">
                <div className="fg">
                  <label>Site</label>
                  <input
                    type="text"
                    placeholder="Bâtiment A"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                  />
                </div>
                <div className="fg">
                  <label>Adresse du site</label>
                  <AddressAutocomplete
                    value={siteAddress}
                    onChange={setSiteAddress}
                    placeholder="Commencez à taper le numéro et la rue…"
                  />
                </div>
              </div>
              <div className="mrow">
                <div className="fg">
                  <label>N° de dossier</label>
                  <input
                    type="text"
                    placeholder="Ex : D-2026-014"
                    value={dossierNumber}
                    onChange={(e) => setDossierNumber(e.target.value)}
                    list="quote-dossier-numbers"
                  />
                  <datalist id="quote-dossier-numbers">
                    {dossierOptions.map((n) => <option key={n} value={n} />)}
                  </datalist>
                </div>
                <div />
              </div>
            </div>

            {/* Dates */}
            <div className="mrow">
              <div className="fg">
                <label>Date d'émission</label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                />
              </div>
              <div className="fg">
                <label>Date limite d'acceptation par le client</label>
                <input
                  type="date"
                  value={validityDate}
                  onChange={(e) => setValidityDate(e.target.value)}
                />
                <span className="text-ink-3 text-xs font-light" style={{ marginTop: 4 }}>
                  Au-delà de cette date, votre client ne pourra plus accepter ce devis au prix proposé.
                  Mention légale recommandée — par défaut J+30.
                </span>
              </div>
            </div>

            {/* Lignes */}
            <div className="card-section">
              <div className="card-section-title">Lignes du devis</div>
              <LineFormatToolbar
                target={formatTarget && lines[formatTarget.index] ? formatTarget : null}
                style={formatTarget ? lines[formatTarget.index]?.format?.[formatTarget.part] : undefined}
                onChange={(style) => {
                  if (!formatTarget) return
                  const line = lines[formatTarget.index]
                  if (line) updateLine(formatTarget.index, { format: cleanLineFormat({ ...line.format, [formatTarget.part]: style }) })
                }}
              />
              <div className="quote-lines">
                <div className="quote-line-header">
                  <div className="ql-desc">Description</div>
                  <div className="ql-qty">Qté</div>
                  <div className="ql-pu">PU HT</div>
                  <div className="ql-vat">TVA</div>
                  <div className="ql-tot">Total HT</div>
                  <div className="ql-act"></div>
                </div>
                {lines.map((line, i) => {
                  const lineHt = line.quantity * line.unit_price_ht
                  return (
                    <div className="quote-line" key={i}>
                      <div className="ql-desc">
                        <LineDescriptionField
                          placeholder="Ex: Remplacement manomètre extincteur 6kg ABC"
                          value={line.description}
                          format={line.format}
                          onChange={(description) => updateLine(i, { description })}
                          onFocusPart={(part) => setFormatTarget({ index: i, part })}
                        />
                      </div>
                      <div className="ql-qty">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.quantity}
                          onChange={(e) => updateLine(i, { quantity: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="ql-pu">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.unit_price_ht}
                          onChange={(e) => updateLine(i, { unit_price_ht: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="ql-vat">
                        <select
                          value={line.vat_rate}
                          onChange={(e) => updateLine(i, { vat_rate: parseFloat(e.target.value) })}
                          disabled={reverseCharge}
                          title={reverseCharge ? 'TVA autoliquidée : 0 %' : undefined}
                        >
                          {VAT_RATES.map((r) => (
                            <option key={r} value={r}>{r}%</option>
                          ))}
                        </select>
                      </div>
                      <div className="ql-tot">{formatAmount(lineHt)}</div>
                      <div className="ql-act">
                        {lines.length > 1 && (
                          <button
                            type="button"
                            className="ql-remove"
                            onClick={() => removeLine(i)}
                            aria-label="Supprimer cette ligne"
                          >
                            <X size={12} strokeWidth={2.5} />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
                <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="quote-add-line"
                    onClick={addLine}
                  >
                    <Plus size={13} strokeWidth={2} /> Ajouter une ligne
                  </button>
                  <CatalogPicker onPick={addCatalogItem} />
                  <span className="text-ink-3 text-xs font-light">
                    Entrée dans la désignation : ajoute une précision dessous (délai de livraison, référence…). La barre au-dessus met en forme le texte où se trouve le curseur.
                  </span>
                </div>
              </div>
            </div>

            {/* Autoliquidation (sous-traitance du bâtiment) */}
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '.85rem', margin: '.7rem 0 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={reverseCharge} onChange={(e) => toggleReverseCharge(e.target.checked)} style={{ marginTop: 3 }} />
              <span>
                TVA autoliquidée (sous-traitance du bâtiment)
                <span className="text-ink-3 text-xs font-light"> : TVA à 0 % et mention légale sur le PDF</span>
              </span>
            </label>

            {/* Totaux */}
            <div className="quote-totals">
              <div className="quote-total-row">
                <span>Total HT</span>
                <strong>{formatAmount(totals.total_ht)}</strong>
              </div>
              {reverseCharge ? (
                <div className="quote-total-row vat">
                  <span>TVA autoliquidée</span>
                  <span>{formatAmount(0)}</span>
                </div>
              ) : Object.entries(totals.vat_by_rate).map(([rate, vat]) => (
                <div key={rate} className="quote-total-row vat">
                  <span>TVA {rate}%</span>
                  <span>{formatAmount(vat)}</span>
                </div>
              ))}
              <div className="quote-total-row grand">
                <span>Total TTC</span>
                <strong>{formatAmount(totals.total_ttc)}</strong>
              </div>
            </div>

            {/* Notes */}
            <div className="fg">
              <label>Notes / observations <span className="text-ink-3 text-xs font-light">(visibles sur le PDF)</span></label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="report-textarea"
                style={{ minHeight: 80 }}
                placeholder="Précisions sur la prestation, conditions particulières…"
              />
            </div>

            {error && <span className="ferr on">{error}</span>}
            {flash && <p className="text-grn text-sm" style={{ margin: 0 }}>✅ {flash}</p>}

            {/* WORKFLOW : visible uniquement en édition */}
            {isEdit && (
              <div className="quote-workflow">
                <div className="quote-workflow-status">
                  Statut actuel :{' '}
                  <strong>
                    {currentStatus === 'draft' && 'Brouillon'}
                    {currentStatus === 'sent' && `Envoyé${sentAt ? ' (' + new Date(sentAt).toLocaleDateString('fr-FR') + ')' : ''}`}
                    {currentStatus === 'accepted' && (signedAt
                      ? `Accepté — signé sur place le ${new Date(signedAt).toLocaleDateString('fr-FR')} à ${new Date(signedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} par ${signedByName ?? 'le client'}`
                      : `Accepté${acceptedAt ? ' (' + new Date(acceptedAt).toLocaleDateString('fr-FR') + ')' : ''}`)}
                    {currentStatus === 'refused' && `Refusé${refusedAt ? ' (' + new Date(refusedAt).toLocaleDateString('fr-FR') + ')' : ''}`}
                  </strong>
                  {refusedReason && currentStatus === 'refused' && (
                    <span className="text-ink-3"> · {refusedReason}</span>
                  )}
                </div>
                <div className="quote-workflow-actions">
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => void handleGeneratePdf()}
                    disabled={generatingPdf || submitting}
                    title="Régénérer le PDF avec les valeurs actuelles"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <FileText size={13} strokeWidth={2} />
                    {generatingPdf ? 'Génération…' : pdfUrl ? 'Régénérer PDF' : 'Générer PDF'}
                  </button>
                  {pdfUrl && (
                    <FileLink
                      url={pdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-sm"
                      title="Télécharger le PDF"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Download size={13} /> PDF
                    </FileLink>
                  )}
                  {(currentStatus === 'draft' || currentStatus === 'sent') && (
                    <button
                      type="button"
                      className="btn-sm done"
                      onClick={openSignPanel}
                      disabled={submitting || generatingPdf}
                      title="Le client signe le devis sur votre téléphone ou votre tablette"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <PenLine size={13} strokeWidth={2} /> Faire signer sur place
                    </button>
                  )}
                  {currentStatus === 'draft' && pdfUrl && (
                    <button
                      type="button"
                      className="btn-sm acc"
                      onClick={() => void handleMarkSent()}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Mail size={13} strokeWidth={2} /> Envoyer au client
                    </button>
                  )}
                  {currentStatus === 'sent' && (
                    <>
                      <button
                        type="button"
                        className="btn-sm done"
                        onClick={() => void handleAccept()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <CheckCircle2 size={13} strokeWidth={2} /> Marquer accepté
                      </button>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => void handleRefuse()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <XCircle size={13} strokeWidth={2} /> Refusé
                      </button>
                    </>
                  )}
                  {currentStatus === 'accepted' && signedAt && pdfUrl && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void handleSendSigned()}
                      title="Envoyer au client son exemplaire signé"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Mail size={13} strokeWidth={2} /> Envoyer le devis signé
                    </button>
                  )}
                  {currentStatus === 'accepted' && (
                    <button
                      type="button"
                      className={orderAckSentAt ? 'btn-sm' : 'btn-sm acc'}
                      onClick={() => void openOrderAck()}
                      disabled={orderBusy}
                      title="Confirmer au client que sa commande est bien reçue"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <ClipboardCheck size={13} strokeWidth={2} /> Accusé de réception
                    </button>
                  )}
                  {currentStatus === 'accepted' && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void openDeliveryNote()}
                      disabled={orderBusy || allDelivered}
                      title={allDelivered ? 'Tout le devis est livré' : 'Lignes livrées cette fois, sans les prix, signées sur place'}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Truck size={13} strokeWidth={2} /> {allDelivered ? 'Tout est livré' : 'Bon de livraison'}
                    </button>
                  )}
                  {currentStatus === 'accepted' && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void openReceptionReport()}
                      disabled={orderBusy}
                      title="Procès-verbal de réception après une installation : descriptif, référentiels, date de livraison"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Stamp size={13} strokeWidth={2} /> PV de réception
                    </button>
                  )}
                  {currentStatus === 'accepted' && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => setDepositOpen(true)}
                      title="Facture d'un pourcentage ou d'un montant du devis, déduite ensuite de la facture finale"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Coins size={13} strokeWidth={2} /> Facture d'acompte
                    </button>
                  )}
                  {currentStatus === 'accepted' && (
                    <button
                      type="button"
                      className="btn-sm acc"
                      onClick={() => void handleConvertToInvoice()}
                      disabled={convertingToInvoice}
                      title="Créer une facture pré-remplie depuis ce devis"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <ArrowRight size={13} strokeWidth={2} />
                      {convertingToInvoice ? 'Création…' : 'Transformer en facture'}
                    </button>
                  )}
                  {onDuplicate && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={handleDuplicate}
                      title="Nouveau devis avec les mêmes lignes (nouveau numéro)"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Copy size={13} strokeWidth={2} /> Dupliquer
                    </button>
                  )}
                  {(currentStatus === 'sent' || currentStatus === 'accepted' || currentStatus === 'refused') && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void handleResetDraft()}
                      title="Remettre en brouillon"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Undo2 size={13} strokeWidth={2} /> Brouillon
                    </button>
                  )}
                </div>
                {(currentStatus === 'accepted' || deliveryNotes.length > 0 || receptionReports.length > 0 || orderAckPdfUrl) && (
                  <div className="order-docs">
                    <div className="order-docs-row">
                      <ClipboardCheck size={14} strokeWidth={2} />
                      <span className="order-docs-main">
                        <strong>Accusé de réception</strong>
                        <span className="text-ink-3">
                          {orderAckSentAt
                            ? ` · envoyé le ${new Date(orderAckSentAt).toLocaleDateString('fr-FR')}`
                            : orderAckPdfUrl ? ' · prêt, pas encore envoyé' : ' · pas encore fait'}
                        </span>
                      </span>
                      {orderAckPdfUrl && (
                        <FileLink url={orderAckPdfUrl} target="_blank" rel="noreferrer" className="btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Download size={11} strokeWidth={2} /> PDF
                        </FileLink>
                      )}
                    </div>
                    {deliveryNotes.map((n) => (
                      <div key={n.id} className="order-docs-row">
                        <Truck size={14} strokeWidth={2} />
                        <span className="order-docs-main">
                          <strong>{n.reference}</strong>
                          <span className="text-ink-3">
                            {' · '}{DELIVERY_MODE_LABELS[n.mode]} le {new Date(n.delivery_date).toLocaleDateString('fr-FR')}
                            {' · '}{n.lines.length} ligne{n.lines.length > 1 ? 's' : ''}
                            {n.signed_at ? ` · signé${n.signed_by_name ? ` par ${n.signed_by_name}` : ''}` : ' · non signé'}
                            {n.sent_at ? ' · envoyé' : ''}
                          </span>
                        </span>
                        <span className="order-docs-actions">
                          {n.pdf_url && (
                            <FileLink url={n.pdf_url} target="_blank" rel="noreferrer" className="btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Download size={11} strokeWidth={2} /> PDF
                            </FileLink>
                          )}
                          {!n.pdf_url && (
                            <button type="button" className="btn-sm" onClick={() => void makeDeliveryNotePdf(n)} disabled={orderBusy} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <FileText size={11} strokeWidth={2} /> Créer le PDF
                            </button>
                          )}
                          {!n.signed_at && (
                            <button type="button" className="btn-sm" onClick={() => void openDeliveryNote(n)} disabled={orderBusy} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <PenLine size={11} strokeWidth={2} /> Faire signer
                            </button>
                          )}
                          {n.pdf_url && (
                            <button type="button" className="btn-sm" onClick={() => void sendDeliveryNote(n)} title="Envoyer au client" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Mail size={11} strokeWidth={2} />
                            </button>
                          )}
                          {!n.signed_at && (
                            <button type="button" className="btn-sm subtle" onClick={() => void removeDeliveryNote(n)} title="Supprimer ce bon non signé" aria-label={`Supprimer ${n.reference}`}>
                              <Trash2 size={11} strokeWidth={2} />
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                    {receptionReports.map((r) => (
                      <div key={r.id} className="order-docs-row">
                        <Stamp size={14} strokeWidth={2} />
                        <span className="order-docs-main">
                          <strong>{r.reference}</strong>
                          <span className="text-ink-3">
                            {' · '}PV de réception du {new Date(r.issue_date).toLocaleDateString('fr-FR')}
                            {r.sent_at ? ' · envoyé' : ''}
                          </span>
                        </span>
                        <span className="order-docs-actions">
                          {r.pdf_url ? (
                            <FileLink url={r.pdf_url} target="_blank" rel="noreferrer" className="btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Download size={11} strokeWidth={2} /> PDF
                            </FileLink>
                          ) : (
                            <button type="button" className="btn-sm" onClick={() => void makeReceptionReportPdf(r)} disabled={orderBusy} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <FileText size={11} strokeWidth={2} /> Créer le PDF
                            </button>
                          )}
                          {r.pdf_url && (
                            <button type="button" className="btn-sm" onClick={() => void sendReceptionReport(r)} title="Envoyer au client" aria-label={`Envoyer ${r.reference} au client`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Mail size={11} strokeWidth={2} />
                            </button>
                          )}
                          <button type="button" className="btn-sm subtle" onClick={() => void removeReceptionReport(r)} title="Supprimer ce PV" aria-label={`Supprimer ${r.reference}`}>
                            <Trash2 size={11} strokeWidth={2} />
                          </button>
                        </span>
                      </div>
                    ))}
                    {deliveryNotes.length > 0 && (
                      <p className="text-ink-3 text-xs" style={{ margin: '2px 0 0' }}>
                        {allDelivered ? 'Tout le devis est livré.' : `Reste à livrer : ${remainingCount} ligne${remainingCount > 1 ? 's' : ''} sur ${savedLines.length}.`}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="modal-foot">
              {isEdit && (
                <button
                  type="button"
                  className="mf del"
                  onClick={() => void handleDelete()}
                  disabled={anyLoading}
                  style={{ marginRight: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Trash2 size={14} strokeWidth={1.8} />
                  {deleting ? 'Suppression…' : 'Supprimer'}
                </button>
              )}
              <button type="button" className="mf out" onClick={handleClose} disabled={anyLoading}>
                Annuler
              </button>
              {!isEdit && (
                <button
                  type="button"
                  className="mf out"
                  onClick={() => void handleCreateAndSign()}
                  disabled={anyLoading}
                  title="Crée le devis puis le fait signer au client sur ce téléphone"
                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                >
                  <PenLine size={14} strokeWidth={2} /> Créer et faire signer
                </button>
              )}
              <button
                type="button"
                className="mf prim"
                onClick={() => void handleSubmit()}
                disabled={anyLoading}
              >
                {submitting ? 'Enregistrement…' : isEdit ? 'Enregistrer' : 'Créer le devis'}
              </button>
            </div>
          </div>
        )}
      </div>

      {signOpen && (
        <div className="overlay open" style={{ zIndex: 9999 }}>
          <div className="modal" style={{ maxWidth: 560 }}>
            <div className="modal-head">
              <span className="modal-title">Signature du client</span>
              <button type="button" className="modal-x" onClick={() => setSignOpen(false)} disabled={signing} aria-label="Fermer">×</button>
            </div>

            <div className="quote-sign-recap">
              <div className="quote-sign-ref">
                Devis {reference} · {clientName}
              </div>
              <ul className="quote-sign-lines">
                {lines.filter((l) => l.description.trim()).map((l, i) => (
                  <li key={i}>
                    <span style={{ whiteSpace: 'pre-line' }}>{l.description.trim()}{l.quantity !== 1 ? ` × ${l.quantity}` : ''}</span>
                    <span>{formatAmount(l.quantity * l.unit_price_ht)} HT</span>
                  </li>
                ))}
              </ul>
              <div className="quote-sign-total">
                <span>Total TTC</span>
                <strong>{formatAmount(totals.total_ttc)}</strong>
              </div>
            </div>

            <p className="text-ink-2 text-sm" style={{ margin: '0 0 .8rem' }}>
              <strong>Bon pour accord.</strong> En signant, j'accepte le devis {reference} d'un montant de {formatAmount(totals.total_ttc)} TTC et les conditions qui y figurent.
            </p>

            <div className="fg" style={{ marginBottom: '.8rem' }}>
              <label>Nom et fonction du signataire</label>
              <input
                type="text"
                value={signName}
                onChange={(e) => setSignName(e.target.value)}
                placeholder="Ex : Jean Dupont, gérant"
                autoComplete="off"
              />
            </div>

            <SignaturePad value={signData} onChange={setSignData} />

            <div className="modal-foot">
              <button type="button" className="mf out" onClick={() => setSignOpen(false)} disabled={signing}>
                Annuler
              </button>
              <button
                type="button"
                className="mf prim"
                onClick={() => void handleSignOnSite()}
                disabled={signing || !signName.trim() || !signData}
              >
                {signing ? 'Enregistrement…' : 'Valider la signature'}
              </button>
            </div>
          </div>
        </div>
      )}
      {ackModal && profile?.organization_id && (
        <OrderAckModal
          quote={ackModal.quote}
          organizationId={profile.organization_id}
          organizationName={profile.organizations?.name ?? 'Maintenance'}
          defaultPaymentTerms={ackModal.paymentTerms}
          resolveRecipients={resolveRecipients}
          onClose={() => setAckModal(null)}
          onChanged={(q) => {
            setOrderAckPdfUrl(q.order_ack_pdf_url ?? null)
            setOrderAckSentAt(q.order_ack_sent_at ?? null)
          }}
        />
      )}
      {dnModal && profile?.organization_id && (
        <DeliveryNoteModal
          quote={dnModal.quote}
          notes={deliveryNotes}
          toSign={dnModal.toSign}
          organizationId={profile.organization_id}
          organizationName={profile.organizations?.name ?? 'Maintenance'}
          onClose={() => setDnModal(null)}
          onSaved={(note) => {
            setDeliveryNotes((prev) => (prev.some((n) => n.id === note.id) ? prev.map((n) => (n.id === note.id ? note : n)) : [...prev, note]))
            setDnModal(null)
            setFlash(note.signed_at
              ? `${note.reference} signé par ${note.signed_by_name ?? 'le client'} ✓${note.pdf_url ? '' : ' (PDF à refaire)'}`
              : `${note.reference} créé, à imprimer ou à faire signer plus tard.`)
            setTimeout(() => setFlash(null), 4000)
          }}
        />
      )}
      {pvModal && profile?.organization_id && (
        <ReceptionReportModal
          quote={pvModal.quote}
          deliveryNotes={deliveryNotes}
          previous={pvModal.previous}
          standardOptions={pvModal.standards}
          defaultCity={pvModal.city}
          signatoryName={[profile.first_name, profile.last_name].filter(Boolean).join(' ') || null}
          organizationId={profile.organization_id}
          organizationName={profile.organizations?.name ?? 'Maintenance'}
          onClose={() => setPvModal(null)}
          onSaved={(r) => {
            setReceptionReports((prev) => [...prev, r])
            setPvModal(null)
            setFlash(`${r.reference} créé${r.pdf_url ? '' : ' (PDF à refaire)'}${r.dossier_number ? ', rangé aussi dans le dossier' : ''}.`)
            setTimeout(() => setFlash(null), 4000)
          }}
        />
      )}
      {depositOpen && quoteId && profile?.organization_id && (
        <DepositModal
          quoteId={quoteId}
          quoteReference={reference}
          quoteTotalTtc={totals.total_ttc}
          organizationId={profile.organization_id}
          onClose={() => setDepositOpen(false)}
          onCreated={(invoiceId) => {
            setDepositOpen(false)
            onClose()
            navigate(`/factures?open=${invoiceId}`)
          }}
        />
      )}
    </div>
  )
}
