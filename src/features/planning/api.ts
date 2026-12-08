import { supabase } from '../../shared/lib/supabase'
import { INSPECTION_FREQUENCIES_DAYS } from '../alertes/frequencies'
import { suggestDossierNumber, syncSiteDossierNumber } from '../dossiers/numbers'
import type { EquipmentType } from '../../shared/constants/interventions'
import { isRecurringInterventionType, normalizeIntervention } from './schemas'
import type { CreateInterventionInput, Intervention } from './schemas'

function coTechnicianPayload(input: CreateInterventionInput) {
  const mainId = input.technician_id || null
  const coId = input.co_technician_id || null
  if (!mainId || !coId || coId === mainId) return { co_technician_id: null, co_technician_name: null }
  return { co_technician_id: coId, co_technician_name: input.co_technician_name || null }
}

function toDbPayload(input: CreateInterventionInput) {
  // equipment_type (legacy) = premier du tableau pour compat arrière
  const firstEquipment = input.equipment_types[0] ?? null
  return {
    client_name: input.client_name,
    client_id: input.client_id || null,
    site_name: input.site_name || null,
    site_id: input.site_id || null,
    // Absent de l'entrée : on ne touche pas au numéro déjà enregistré
    ...(input.dossier_number !== undefined ? { dossier_number: input.dossier_number.trim() || null } : {}),
    address: input.address || null,
    equipment_type: firstEquipment,
    equipment_types: input.equipment_types,
    technician_name: input.technician_name || null,
    technician_id: input.technician_id || null,
    // Équipier : jamais sans technicien principal, jamais le même
    ...coTechnicianPayload(input),
    scheduled_date: input.scheduled_date || null,
    priority: input.priority,
    intervention_type: input.intervention_type ?? 'preventive',
    notes: input.notes || null,
    // Par défaut : récurrent seulement pour la maintenance préventive et les vérifications contractuelles
    recurrence_active: input.recurrence_active ?? isRecurringInterventionType(input.intervention_type),
    // Localisation chantier
    chantier_address: input.chantier_address || null,
    chantier_postal_code: input.chantier_postal_code || null,
    chantier_city: input.chantier_city || null,
    chantier_contact_name: input.chantier_contact_name || null,
    chantier_contact_phone: input.chantier_contact_phone || null,
    // Modalités d'accès
    chantier_access_parking: input.chantier_access_parking || null,
    chantier_access_digicode: input.chantier_access_digicode || null,
    chantier_access_building: input.chantier_access_building || null,
    chantier_access_hours: input.chantier_access_hours || null,
    // Planning détaillé
    slot: input.slot || null,
    start_time: input.start_time || null,
    duration_minutes: input.duration_minutes ?? null,
    // Zones + matériel + recommandations
    zone_ids: input.zone_ids && input.zone_ids.length > 0 ? input.zone_ids : null,
    material_needed: input.material_needed ?? [],
    recommendations: input.recommendations || null,
  }
}

export async function createIntervention(
  input: CreateInterventionInput,
  organizationId: string,
): Promise<Intervention> {
  const { data, error } = await supabase
    .from('interventions')
    .insert({
      organization_id: organizationId,
      ...toDbPayload(input),
      status: input.scheduled_date ? 'planifiee' : 'a_planifier',
    })
    .select()
    .single()
  if (error) throw error
  const created = normalizeIntervention(data as Intervention)
  await syncSiteDossierNumber(created).catch(() => {})
  return created
}

export async function listInterventions(): Promise<Intervention[]> {
  const { data, error } = await supabase
    .from('interventions')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as Intervention[]).map(normalizeIntervention)
}

export async function listRecentInterventions(limit = 5): Promise<Intervention[]> {
  const { data, error } = await supabase
    .from('interventions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return ((data ?? []) as Intervention[]).map(normalizeIntervention)
}

export async function updateIntervention(
  id: string,
  input: CreateInterventionInput,
): Promise<Intervention> {
  // Récupère l'état actuel pour transition de statut automatique selon la date
  const { data: current, error: fetchErr } = await supabase
    .from('interventions')
    .select('status, scheduled_date')
    .eq('id', id)
    .single()
  if (fetchErr) throw fetchErr

  const payload = toDbPayload(input) as Record<string, unknown>

  // Transition automatique du statut selon présence/absence de date prévue :
  //  - "a_planifier" + ajout d'une date → "planifiee"
  //  - "planifiee" + retrait de la date → "a_planifier"
  //  - "en_cours" ou "terminee" → on ne touche jamais (workflow métier)
  const hadDate = !!(current as { scheduled_date: string | null }).scheduled_date
  const hasDate = !!input.scheduled_date
  const currentStatus = (current as { status: string }).status

  if (!hadDate && hasDate && currentStatus === 'a_planifier') {
    payload.status = 'planifiee'
  } else if (hadDate && !hasDate && currentStatus === 'planifiee') {
    payload.status = 'a_planifier'
  }

  const { data, error } = await supabase
    .from('interventions')
    .update(payload)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  const updated = normalizeIntervention(data as Intervention)
  await syncSiteDossierNumber(updated).catch(() => {})
  return updated
}

/**
 * Affecte une intervention à un technicien, un jour et une heure (glisser-
 * déposer du planning Équipe). Mise à jour partielle : le reste de la fiche
 * n'est pas touché. « À planifier » passe en « Planifiée » ; une intervention
 * en cours ou terminée n'est jamais déplacée.
 */
export async function scheduleIntervention(
  id: string,
  target: {
    technicianId: string | null
    technicianName: string | null
    /** Équipier (binôme) : absent = inchangé, null = retiré */
    coTechnicianId?: string | null
    coTechnicianName?: string | null
    date: string // YYYY-MM-DD
    startTime: string // HH:MM
    durationMinutes: number
  },
): Promise<Intervention> {
  const { data: current, error: fetchErr } = await supabase
    .from('interventions')
    .select('status')
    .eq('id', id)
    .single()
  if (fetchErr) throw fetchErr
  const status = (current as { status: string }).status
  if (status === 'terminee' || status === 'en_cours') {
    throw new Error('Une intervention en cours ou terminée ne peut pas être déplacée.')
  }

  const { data, error } = await supabase
    .from('interventions')
    .update({
      technician_id: target.technicianId,
      technician_name: target.technicianName,
      ...(target.coTechnicianId !== undefined
        ? {
            co_technician_id: target.technicianId && target.coTechnicianId !== target.technicianId ? target.coTechnicianId : null,
            co_technician_name: target.technicianId && target.coTechnicianId && target.coTechnicianId !== target.technicianId ? target.coTechnicianName ?? null : null,
          }
        : {}),
      scheduled_date: target.date,
      start_time: target.startTime,
      duration_minutes: target.durationMinutes,
      slot: null,
      status: status === 'a_planifier' ? 'planifiee' : status,
    })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return normalizeIntervention(data as Intervention)
}

/**
 * Visite en retard (prévue à une date passée, pas faite) : nouvelle date et,
 * au besoin, nouveau technicien. Une visite commencée repasse « planifiée » ;
 * ce qui a déjà été saisi (contrôles, brouillon du rapport) est gardé.
 */
export async function rescheduleVisit(
  id: string,
  target: {
    date: string
    technicianId: string | null
    technicianName: string | null
    /** Retirer l'équipier (visite non assignée, ou l'équipier devient le technicien) */
    clearCoTechnician?: boolean
  },
): Promise<Intervention> {
  const { data, error } = await supabase
    .from('interventions')
    .update({
      scheduled_date: target.date,
      technician_id: target.technicianId,
      technician_name: target.technicianName,
      ...(target.clearCoTechnician ? { co_technician_id: null, co_technician_name: null } : {}),
      status: 'planifiee',
      started_at: null,
    })
    .eq('id', id)
    .in('status', ['planifiee', 'en_cours'])
    .select()
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Cette visite a déjà été terminée : rechargez la page.')
  return normalizeIntervention(data as Intervention)
}

export async function deleteIntervention(id: string): Promise<void> {
  const { error } = await supabase
    .from('interventions')
    .delete()
    .eq('id', id)
  if (error) throw error
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export async function setInterventionStatus(id: string, status: string): Promise<Intervention> {
  const { data, error } = await supabase
    .from('interventions')
    .update({ status })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  let row = data as Intervention
  // Rapport fait sans date prévue : la visite prend la date du jour, sinon
  // elle sortirait du planning, de l'historique et du calcul des visites
  if (status === 'terminee' && !row.scheduled_date) {
    const { data: dated } = await supabase
      .from('interventions')
      .update({ scheduled_date: localDay(new Date()) })
      .eq('id', id)
      .is('scheduled_date', null)
      .select()
      .maybeSingle()
    if (dated) row = dated as Intervention
  }
  return normalizeIntervention(row)
}

/**
 * Intervention démarrée par erreur : elle revient « planifiée » (ou « à
 * planifier » sans date) et l'heure d'arrivée notée au démarrage est effacée.
 */
export async function cancelInterventionStart(id: string): Promise<Intervention> {
  const { data: current, error: fetchErr } = await supabase
    .from('interventions')
    .select('scheduled_date')
    .eq('id', id)
    .single()
  if (fetchErr) throw fetchErr
  const hasDate = !!(current as { scheduled_date: string | null }).scheduled_date
  const { data, error } = await supabase
    .from('interventions')
    .update({ status: hasDate ? 'planifiee' : 'a_planifier', started_at: null })
    .eq('id', id)
    .eq('status', 'en_cours')
    .select()
    .single()
  if (error) throw error
  return normalizeIntervention(data as Intervention)
}

export async function countInterventionsThisMonth(): Promise<number> {
  const firstOfMonth = new Date()
  firstOfMonth.setDate(1)
  firstOfMonth.setHours(0, 0, 0, 0)

  const { count, error } = await supabase
    .from('interventions')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', firstOfMonth.toISOString())
  if (error) throw error
  return count ?? 0
}

export type InterventionStats = {
  thisMonth: number
  aPlanifier: number
  enCours: number
  termineeThisMonth: number
}

export async function getInterventionStats(): Promise<InterventionStats> {
  const firstOfMonth = new Date()
  firstOfMonth.setDate(1)
  firstOfMonth.setHours(0, 0, 0, 0)
  const monthStart = firstOfMonth.toISOString()

  const [month, planifier, enCours, terminee] = await Promise.all([
    supabase.from('interventions').select('id', { count: 'exact', head: true }).gte('created_at', monthStart),
    supabase.from('interventions').select('id', { count: 'exact', head: true }).eq('status', 'a_planifier'),
    supabase.from('interventions').select('id', { count: 'exact', head: true }).eq('status', 'en_cours'),
    supabase.from('interventions').select('id', { count: 'exact', head: true }).eq('status', 'terminee').gte('created_at', monthStart),
  ])

  return {
    thisMonth: month.count ?? 0,
    aPlanifier: planifier.count ?? 0,
    enCours: enCours.count ?? 0,
    termineeThisMonth: terminee.count ?? 0,
  }
}

export async function listInterventionsByStatus(status: string, limit = 4): Promise<Intervention[]> {
  const { data, error } = await supabase
    .from('interventions')
    .select('*')
    .eq('status', status)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return ((data ?? []) as Intervention[]).map(normalizeIntervention)
}

// ───────────────────────────────────────────────────────────────
// MAINTENANCE PRÉVENTIVE AUTOMATIQUE
// ───────────────────────────────────────────────────────────────

/**
 * Calcule la date de la prochaine visite préventive à partir d'une intervention
 * existante. Utilise la fréquence MINIMUM parmi les équipements présents
 * (ex: RIA 183j prime sur extincteurs 365j si les deux sont présents).
 *
 * Retourne `null` si aucun équipement valide n'est trouvé (cas dégradé,
 * on ne crée pas de visite auto).
 */
function computeNextScheduledDate(
  equipmentTypes: string[],
  fromDate: Date = new Date(),
): string | null {
  const freqs = equipmentTypes
    .map((t) => INSPECTION_FREQUENCIES_DAYS[t as EquipmentType])
    .filter((f): f is number => typeof f === 'number')
  if (freqs.length === 0) return null

  const minDays = Math.min(...freqs)
  const next = new Date(fromDate)
  next.setDate(next.getDate() + minDays)
  // Format YYYY-MM-DD pour la colonne `scheduled_date` (type date)
  return next.toISOString().slice(0, 10)
}

/**
 * Crée automatiquement la prochaine intervention récurrente après la clôture
 * d'un rapport, en se basant sur l'intervention parent.
 *
 * Logique :
 * - Copie les infos client/site/équipement du parent
 * - scheduled_date = (scheduled_date parent OU aujourd'hui) + frequency_days
 * - status = 'planifiee' (l'utilisateur peut modifier la date après)
 * - technician_id = null (à réassigner)
 * - parent_intervention_id = parent.id (traçabilité)
 * - auto_generated = true (badge UI)
 *
 * Idempotence : si une intervention enfant existe déjà pour ce parent,
 * on ne recrée pas (évite les doublons en cas de re-finalization du rapport).
 *
 * Retourne la nouvelle intervention créée, ou `null` si :
 * - Le parent est introuvable
 * - Aucun équipement valide
 * - Une intervention enfant existe déjà
 *
 * Note : ne throw jamais — la maintenance préventive est un BONUS, pas un
 * blocage. Si elle échoue, la clôture du rapport doit quand même réussir.
 */
export async function createNextScheduledIntervention(
  parentInterventionId: string,
): Promise<Intervention | null> {
  // 1) Récupère l'intervention parent
  const { data: parent, error: fetchErr } = await supabase
    .from('interventions')
    .select('*')
    .eq('id', parentInterventionId)
    .single()
  if (fetchErr || !parent) {
    console.warn('[auto-recurrence] parent introuvable', parentInterventionId, fetchErr)
    return null
  }
  const parentInter = normalizeIntervention(parent as Intervention)

  // 2) Si la récurrence est désactivée sur ce parent (one-shot,
  // contrat résilié…), on ne crée pas la suite.
  if (parentInter.recurrence_active === false) {
    return null
  }

  // 2 bis) Visite d'un contrat : la chaîne s'arrête si le contrat n'est plus
  // actif (résilié, suspendu, expiré) ou si la visite suivante tomberait
  // après la date de résiliation
  let contractTerminatedOn: string | null = null
  if (parentInter.contract_id) {
    const { data: contract } = await supabase
      .from('contracts')
      .select('status, terminated_on')
      .eq('id', parentInter.contract_id)
      .maybeSingle()
    if (contract && (contract as { status: string }).status !== 'active') return null
    contractTerminatedOn = (contract as { terminated_on: string | null } | null)?.terminated_on ?? null
  }

  // 3) Idempotence : si un enfant existe déjà, on ne recrée pas
  const { data: existing } = await supabase
    .from('interventions')
    .select('id')
    .eq('parent_intervention_id', parentInterventionId)
    .limit(1)
  if (existing && existing.length > 0) {
    return null
  }

  // 3) Calcule la date de la prochaine visite
  const baseDate = parentInter.scheduled_date
    ? new Date(parentInter.scheduled_date)
    : new Date()
  const nextDate = computeNextScheduledDate(parentInter.equipment_types, baseDate)
  if (!nextDate) {
    console.warn('[auto-recurrence] pas de fréquence connue pour les équipements', parentInter.equipment_types)
    return null
  }
  if (contractTerminatedOn && nextDate > contractTerminatedOn) return null

  // N° de dossier : celui de l'année de la visite suivante (rien s'il faut
  // en saisir un nouveau, l'année ayant changé)
  let dossierNumber: string | null = null
  try {
    dossierNumber = parentInter.site_id
      ? (await suggestDossierNumber(parentInter.site_id, nextDate)).value
      : parentInter.scheduled_date?.slice(0, 4) === nextDate.slice(0, 4) ? parentInter.dossier_number ?? null : null
  } catch {
    dossierNumber = null
  }

  // 4) Crée la nouvelle intervention
  const firstEquipment = parentInter.equipment_types[0] ?? null
  const { data: created, error: createErr } = await supabase
    .from('interventions')
    .insert({
      organization_id: parentInter.organization_id,
      client_name: parentInter.client_name,
      client_id: parentInter.client_id,
      site_name: parentInter.site_name,
      // Lien au site : sans lui, la liste des équipements du site n'apparaît
      // pas dans le rapport de la visite suivante
      site_id: parentInter.site_id,
      dossier_number: dossierNumber,
      zone_ids: parentInter.zone_ids,
      address: parentInter.address,
      equipment_type: firstEquipment,
      equipment_types: parentInter.equipment_types,
      intervention_type: parentInter.intervention_type ?? 'preventive',
      technician_name: null, // À réassigner
      technician_id: null,
      scheduled_date: nextDate,
      // Même créneau et même durée que la visite précédente
      slot: parentInter.slot,
      start_time: parentInter.start_time,
      duration_minutes: parentInter.duration_minutes,
      priority: 'reglementaire', // Visite annuelle = réglementaire par défaut
      notes: `Visite récurrente automatique (suite de ${parentInter.reference}).`,
      // Chantier et consignes d'accès (digicode, parking, horaires…)
      chantier_address: parentInter.chantier_address,
      chantier_postal_code: parentInter.chantier_postal_code,
      chantier_city: parentInter.chantier_city,
      chantier_contact_name: parentInter.chantier_contact_name,
      chantier_contact_phone: parentInter.chantier_contact_phone,
      chantier_access_parking: parentInter.chantier_access_parking,
      chantier_access_digicode: parentInter.chantier_access_digicode,
      chantier_access_building: parentInter.chantier_access_building,
      chantier_access_hours: parentInter.chantier_access_hours,
      material_needed: parentInter.material_needed ?? [],
      status: 'planifiee',
      parent_intervention_id: parentInter.id,
      auto_generated: true,
      // Hérite du flag parent : un contrat récurrent le reste sur toute
      // sa durée. Passer à false stoppe la chaîne au niveau désiré.
      recurrence_active: parentInter.recurrence_active,
      // Reste rattachée au même contrat de maintenance
      contract_id: parentInter.contract_id ?? null,
    })
    .select()
    .single()

  if (createErr) {
    console.warn('[auto-recurrence] échec de la création', createErr)
    return null
  }

  return normalizeIntervention(created as Intervention)
}

/**
 * Interventions d'un technicien pour « Ma journée » : celles en cours, celles
 * d'aujourd'hui, et les prochaines (jusqu'à `days` jours). Celles où il est
 * équipier (binôme) comptent aussi.
 */
export async function listMyInterventions(technicianId: string, days = 7): Promise<Intervention[]> {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const today = new Date()
  const until = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  // Principal OU équipier (binôme), et : en cours, ou prévue dans la période
  const when = `or(status.eq.en_cours,and(scheduled_date.gte.${iso(today)},scheduled_date.lte.${iso(until)}))`
  const { data, error } = await supabase
    .from('interventions')
    .select('*')
    .or(`and(technician_id.eq.${technicianId},${when}),and(co_technician_id.eq.${technicianId},${when})`)
    .order('scheduled_date', { ascending: true, nullsFirst: true })
    .order('start_time', { ascending: true, nullsFirst: false })
  if (error) throw error
  return ((data ?? []) as Intervention[]).map(normalizeIntervention)
}

/**
 * Visite à ouvrir pour un site au moment d'un scan : celle en cours, sinon
 * celle prévue aujourd'hui. Null s'il n'y en a pas.
 */
export async function findOpenVisitForSite(siteId: string): Promise<{ id: string; reference: string } | null> {
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const { data, error } = await supabase
    .from('interventions')
    .select('id, reference, status, scheduled_date')
    .eq('site_id', siteId)
    .in('status', ['en_cours', 'planifiee'])
    .limit(20)
  if (error) throw error
  const rows = (data ?? []) as Array<{ id: string; reference: string; status: string; scheduled_date: string | null }>
  const visit = rows.find((r) => r.status === 'en_cours')
    ?? rows.find((r) => r.status === 'planifiee' && r.scheduled_date?.slice(0, 10) === today)
  return visit ? { id: visit.id, reference: visit.reference } : null
}
