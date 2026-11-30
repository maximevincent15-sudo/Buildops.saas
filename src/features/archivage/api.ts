import { supabase } from '../../shared/lib/supabase'

/**
 * Représente un document archivé (rapport / devis / facture).
 * On agrège les 3 sources pour avoir une vue unifiée dans la page Archivage.
 */
export type ArchivedDocument = {
  id: string
  kind: 'report' | 'quote' | 'invoice'
  reference: string
  /** Date d'émission / finalisation */
  date: string
  client_name: string
  client_id: string | null
  site_name: string | null
  pdf_url: string | null
  /** Pour les rapports : id de l'intervention parent (pour ouvrir le rapport) */
  intervention_id?: string
  /** Statut affichable */
  status: string
  /** Montant TTC (devis/factures uniquement) */
  amount_ttc?: number
  /** true si le document a été importé depuis un PDF externe (legacy) */
  is_legacy?: boolean
  /** Texte complémentaire pour la recherche : adresse, ville, technicien, notes, observations… */
  search_text?: string
}

function joinText(parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/**
 * Récupère tous les documents archivés de l'organisation, fusionnés et triés
 * par date descendante.
 *
 * Sources :
 * - Rapports finalisés (completed_at non null) + intervention pour la référence
 * - Devis (sauf draft) + ses infos client
 * - Factures (sauf draft) + ses infos client
 */
export async function listArchivedDocuments(): Promise<ArchivedDocument[]> {
  const docs: ArchivedDocument[] = []

  // ─── Rapports finalisés ─────────────────────────────────────────────
  try {
    const { data: reports, error: rErr } = await supabase
      .from('reports')
      .select(`
        id, intervention_id, completed_at, pdf_url, created_at, observations,
        intervention:interventions (
          id, reference, client_name, client_id, site_name, status, address,
          chantier_address, chantier_postal_code, chantier_city, technician_name, co_technician_name, notes, recommendations
        )
      `)
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: false })

    if (!rErr && reports) {
      for (const r of reports as unknown as Array<{
        id: string
        intervention_id: string
        completed_at: string | null
        pdf_url: string | null
        created_at: string
        observations: string | null
        intervention: {
          id: string
          reference: string
          client_name: string
          client_id: string | null
          site_name: string | null
          status: string
          address: string | null
          chantier_address: string | null
          chantier_postal_code: string | null
          chantier_city: string | null
          technician_name: string | null
          co_technician_name?: string | null
          notes: string | null
          recommendations: string | null
        } | null
      }>) {
        const interv = r.intervention
        if (!interv) continue
        docs.push({
          id: r.id,
          kind: 'report',
          reference: interv.reference,
          date: r.completed_at ?? r.created_at,
          client_name: interv.client_name,
          client_id: interv.client_id,
          site_name: interv.site_name,
          pdf_url: r.pdf_url,
          intervention_id: r.intervention_id,
          status: 'finalisé',
          search_text: joinText([
            interv.address, interv.chantier_address, interv.chantier_postal_code, interv.chantier_city,
            interv.technician_name, interv.co_technician_name, interv.notes, interv.recommendations, r.observations,
          ]),
        })
      }
    }
  } catch (e) {
    console.warn('Erreur chargement rapports archivés:', e)
  }

  // ─── Devis (sauf draft) ─────────────────────────────────────────────
  try {
    const { data: quotes, error: qErr } = await supabase
      .from('quotes')
      .select('id, reference, issue_date, client_name, client_id, site_name, site_address, client_address, notes, pdf_url, status, total_ttc')
      .neq('status', 'draft')
      .order('issue_date', { ascending: false })

    if (!qErr && quotes) {
      for (const q of quotes as unknown as Array<{
        id: string
        reference: string
        issue_date: string
        client_name: string
        client_id: string | null
        site_name: string | null
        site_address: string | null
        client_address: string | null
        notes: string | null
        pdf_url: string | null
        status: string
        total_ttc: number
      }>) {
        docs.push({
          search_text: joinText([q.site_address, q.client_address, q.notes]),
          id: q.id,
          kind: 'quote',
          reference: q.reference,
          date: q.issue_date,
          client_name: q.client_name,
          client_id: q.client_id,
          site_name: q.site_name,
          pdf_url: q.pdf_url,
          status: q.status,
          amount_ttc: Number(q.total_ttc),
        })
      }
    }
  } catch (e) {
    console.warn('Erreur chargement devis archivés:', e)
  }

  // ─── Factures (sauf draft) ──────────────────────────────────────────
  try {
    const { data: invoices, error: iErr } = await supabase
      .from('invoices')
      .select('id, reference, issue_date, client_name, client_id, site_name, site_address, client_address, notes, pdf_url, status, total_ttc, kind')
      .neq('status', 'draft')
      .order('issue_date', { ascending: false })

    if (!iErr && invoices) {
      for (const inv of invoices as unknown as Array<{
        id: string
        reference: string
        issue_date: string
        client_name: string
        client_id: string | null
        site_name: string | null
        site_address: string | null
        client_address: string | null
        notes: string | null
        pdf_url: string | null
        status: string
        total_ttc: number
        kind?: string | null
      }>) {
        docs.push({
          search_text: joinText([inv.site_address, inv.client_address, inv.notes]),
          id: inv.id,
          kind: 'invoice',
          reference: inv.reference,
          date: inv.issue_date,
          client_name: inv.client_name,
          client_id: inv.client_id,
          site_name: inv.site_name,
          pdf_url: inv.pdf_url,
          status: inv.status,
          // Avoir : montant en négatif
          amount_ttc: inv.kind === 'credit_note' ? -Number(inv.total_ttc) : Number(inv.total_ttc),
        })
      }
    }
  } catch (e) {
    console.warn('Erreur chargement factures archivées:', e)
  }

  // ─── Documents legacy (PDF importés) ───────────────────────────────
  try {
    const { data: legacy, error: lErr } = await supabase
      .from('legacy_documents')
      .select('id, kind, reference, document_date, client_name, site_name, pdf_url, amount_ttc')
      .order('document_date', { ascending: false })

    if (!lErr && legacy) {
      for (const l of legacy as unknown as Array<{
        id: string
        kind: 'report' | 'quote' | 'invoice'
        reference: string
        document_date: string
        client_name: string
        site_name: string | null
        pdf_url: string
        amount_ttc: number | null
      }>) {
        docs.push({
          id: l.id,
          kind: l.kind,
          reference: l.reference,
          date: l.document_date,
          client_name: l.client_name,
          client_id: null,
          site_name: l.site_name,
          pdf_url: l.pdf_url,
          status: 'imported',
          amount_ttc: l.amount_ttc ?? undefined,
          is_legacy: true,
        })
      }
    }
  } catch (e) {
    console.warn('Erreur chargement documents legacy:', e)
  }

  // Tri unifié par date descendante
  docs.sort((a, b) => b.date.localeCompare(a.date))
  return docs
}
