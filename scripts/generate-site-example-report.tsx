/**
 * Exemple de rapport de vérification publié sur firovia.fr (données fictives).
 * Même modèle que les rapports de l'app (CompactReportPdf, « rapport Firovia »).
 *
 * Usage :
 *   cd /Users/macbookair/buildops-saas
 *   npx tsx scripts/generate-site-example-report.tsx <signature.b64> <sortie.pdf>
 */

import { renderToFile } from '@react-pdf/renderer'
import { readFile } from 'node:fs/promises'
import React from 'react'
import type { Anomaly } from '../src/features/anomalies/schemas'
import type { InvoicingSettings } from '../src/features/parametres/api'
import { CHECKLISTS } from '../src/features/rapports/checklists'
import { CODE_UNIT_LISTS } from '../src/features/checklists/builtins'
import type { AnomalyPdfEntry, ReportPdfSection, UnitReportEntry } from '../src/features/rapports/pdf/ReportPdf'
import { CompactReportPdf } from '../src/features/rapports/pdf/CompactReportPdf'
import type { ChecklistResponse, Report } from '../src/features/rapports/schemas'
import { encodeChecklistId } from '../src/features/rapports/schemas'
import type { Intervention } from '../src/features/planning/schemas'

const DAY = '2026-11-24'

const EXT_POINTS = [
  'Emplacement conforme au plan de sécurité',
  'Signalisation présente et lisible (pictogramme, hauteur)',
  "Accessibilité dégagée (aucun obstacle devant l'appareil)",
  'Fixation murale solide, support intact',
  'État général du corps (absence corrosion, chocs, déformation)',
  "Étiquette d'identification lisible (marque, modèle, date fabrication)",
  'Plombage de sécurité intact',
  'Goupille de sécurité présente et libre',
  'Manomètre en zone verte (pression conforme)',
  "Poids ou pesée dans les tolérances du fabricant",
  "Tuyau d'aspersion / diffuseur sans craquelure ni pliure",
  'Lance / gâchette fonctionnelle et propre',
  'État du joint de cuve et du joint de bouchon',
  "Révision décennale à jour ; remplacement à 20 ans pour l'eau et la poudre",
  'Étiquette de vérification annuelle apposée (date + prestataire)',
]
const RIA_POINTS = [
  "Emplacement conforme au plan (près des accès, couverture du local)",
  "Signalisation 'RIA' visible et normalisée",
  'Accessibilité dégagée (aucun stockage devant le poste)',
  'État général du coffret ou de la niche (pas de rouille, porte fonctionnelle)',
  "Vanne d'arrêt en position ouverte et opérante",
  "Pression relevée au manomètre (au moins 2,5 bars en fonctionnement au RIA le plus défavorisé en ERP)",
  'Intégrité du dévidoir, rotation libre sans grippage',
  'Tuyau semi-rigide sans coupure, craquelure ni pliure permanente',
  "Longueur du tuyau conforme à la fiche du RIA",
  'Raccord robinet-tuyau étanche, joints en état',
  'Lance-diffuseur : jet plein / diffusé / arrêt fonctionnels',
  'Essai de mise en eau réussi (pression dynamique maintenue)',
  "Débit à la lance satisfaisant (selon la norme en vigueur)",
  'Purge / vidange effectuée après essai (anti-gel si extérieur)',
  'Étiquette de contrôle annuel apposée (date + signataire)',
]
const BAES_POINTS = [
  "Emplacement conforme au plan d'évacuation (sorties, changements de direction)",
  'Voyant de contrôle allumé (LED verte - présence tension secteur)',
  "Étiquette d'identification lisible (marque, référence, date mise en service)",
  'Fixation murale ou plafond solide, absence de fissure',
  'Diffuseur / vasque en bon état (pas de fissure, pas de décoloration)',
  "Pictogramme d'évacuation visible et conforme (NF EN ISO 7010)",
  "Essai fonctionnel via SATI ou test manuel (LED s'allume à pleine puissance)",
  'Autonomie batterie ≥ 1 h en cas de coupure secteur',
  "Indice de protection (IP) adapté à l'environnement",
  'Absence de dépôt de poussière obstruant le diffuseur',
  'Cohérence entre nombre de BAES et effectif du bâtiment (registre)',
  'Étiquette de contrôle annuel apposée',
]
const DSF_LIST = CODE_UNIT_LISTS.find((l) => l.family === 'desenfumage')!
const DSF_POINTS = DSF_LIST.items.map((it) => it.label)

type UnitSpec = {
  serial: string
  zone: string
  where: string
  subtype: string
  brand: string
  year: number
  todo?: string
  na?: string[]
}

function units(
  family: string,
  familyLabel: string,
  listName: string,
  points: string[],
  specs: UnitSpec[],
): UnitReportEntry[] {
  return specs.map((u) => ({
    unitSerial: u.serial,
    zoneName: u.zone,
    parentZone: null,
    implantation: u.where,
    family,
    familyLabel,
    subtype: u.subtype,
    brand: u.brand,
    installYear: u.year,
    verdict: u.todo ? 'surveiller' : 'conforme',
    verdictLabel: u.todo ? 'À traiter' : 'Conforme',
    observation: u.todo ?? null,
    operations: ['Vérification'],
    totalItems: points.length,
    checkedCount: points.length,
    naItems: u.na ?? [],
    uncheckedItems: [],
    listName,
    pointLabels: points,
  }))
}

const unitEntries: UnitReportEntry[] = [
  ...units('extincteurs', 'Extincteurs', 'Contrôle extincteurs mobiles — Vérification annuelle', EXT_POINTS, [
    { serial: 'EXT-01', zone: 'Rez-de-chaussée', where: 'Hall d\'accueil, près de la réception', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2021 },
    { serial: 'EXT-02', zone: 'Rez-de-chaussée', where: 'Salle de restaurant, sortie de secours', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2021 },
    { serial: 'EXT-03', zone: 'Rez-de-chaussée', where: 'Cuisine, à côté de la porte', subtype: 'CO2 2 kg', brand: 'Desautel', year: 2019 },
    { serial: 'EXT-04', zone: 'Rez-de-chaussée', where: 'Cuisine, près des friteuses', subtype: 'Classe F 6 L', brand: 'Desautel', year: 2022 },
    { serial: 'EXT-05', zone: 'Sous-sol', where: 'Local chaufferie, entrée', subtype: 'Poudre ABC 6 kg', brand: 'Andrieu', year: 2018 },
    { serial: 'EXT-06', zone: 'Sous-sol', where: 'Local TGBT', subtype: 'CO2 5 kg', brand: 'Andrieu', year: 2014, todo: 'Épreuve décennale dépassée (appareil de 2014)' },
    { serial: 'EXT-07', zone: '1er étage', where: 'Palier ascenseur', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2021 },
    { serial: 'EXT-08', zone: '1er étage', where: 'Couloir des chambres, fond', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2021 },
    { serial: 'EXT-09', zone: '2e étage', where: 'Palier ascenseur', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2023 },
    { serial: 'EXT-10', zone: '2e étage', where: 'Couloir des chambres, fond', subtype: 'Eau pulvérisée + additif 6 L', brand: 'Sicli', year: 2023 },
  ]),
  ...units('ria', 'RIA', 'Contrôle Robinets Incendie Armés — Vérification annuelle', RIA_POINTS, [
    { serial: 'RIA-01', zone: 'Rez-de-chaussée', where: 'Hall d\'accueil, niche murale', subtype: 'DN 25 · 30 m', brand: 'Pons', year: 2017 },
    { serial: 'RIA-02', zone: 'Sous-sol', where: 'Parking, poteau P4', subtype: 'DN 25 · 30 m', brand: 'Pons', year: 2017, todo: 'Fuite au raccord robinet-tuyau pendant la mise en eau' },
    { serial: 'RIA-03', zone: '1er étage', where: 'Palier escalier principal', subtype: 'DN 19 · 20 m', brand: 'Pons', year: 2017 },
  ]),
  ...units('baes', 'BAES', 'Contrôle Blocs Autonomes d\'Éclairage de Sécurité — Vérification annuelle', BAES_POINTS, [
    { serial: 'BAES-01', zone: 'Rez-de-chaussée', where: 'Hall, au-dessus de l\'entrée', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-02', zone: 'Rez-de-chaussée', where: 'Restaurant, sortie de secours', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-03', zone: 'Rez-de-chaussée', where: 'Restaurant, ambiance', subtype: 'Ambiance 400 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-04', zone: 'Rez-de-chaussée', where: 'Couloir de service', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-05', zone: 'Sous-sol', where: 'Parking, rampe d\'accès', subtype: 'Évacuation 45 lm', brand: 'Kaufel', year: 2016, na: ["Indice de protection (IP) adapté à l'environnement"] },
    { serial: 'BAES-06', zone: 'Sous-sol', where: 'Escalier, palier bas', subtype: 'Évacuation 45 lm', brand: 'Kaufel', year: 2016 },
    { serial: 'BAES-07', zone: '1er étage', where: 'Couloir, côté ascenseur', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-08', zone: '1er étage', where: 'Couloir, changement de direction', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-09', zone: '1er étage', where: 'Escalier de secours', subtype: 'Évacuation 45 lm', brand: 'Kaufel', year: 2016, todo: 'Autonomie inférieure à 1 h au test : batterie à remplacer' },
    { serial: 'BAES-10', zone: '2e étage', where: 'Couloir, côté ascenseur', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-11', zone: '2e étage', where: 'Couloir, changement de direction', subtype: 'Évacuation 45 lm', brand: 'Legrand', year: 2020 },
    { serial: 'BAES-12', zone: '2e étage', where: 'Escalier de secours', subtype: 'Évacuation 45 lm', brand: 'Kaufel', year: 2016 },
  ]),
  ...units('desenfumage', 'Désenfumage', DSF_LIST.name, DSF_POINTS, [
    { serial: 'DSF-01', zone: 'Escalier principal', where: 'Commande au rez-de-chaussée, exutoire en toiture', subtype: 'Exutoire 1 m² · cartouche CO2', brand: 'Bluekit', year: 2017, na: ['Commande bizone (le cas échéant) : essai de chaque déclenchement, bizone bien réalisé'] },
    { serial: 'DSF-02', zone: 'Escalier de secours', where: 'Commande au rez-de-chaussée, ouvrant en façade', subtype: 'Ouvrant 0,8 m² · treuil', brand: 'Mingardi', year: 2017, todo: 'Treuil de commande dur à manœuvrer, câble à reprendre', na: ['Commande bizone (le cas échéant) : essai de chaque déclenchement, bizone bien réalisé', "Cartouche(s) d'ouverture percutée(s) puis remplacée(s)", "Cartouches adaptées au PV de l'ouvrant (marque et dimensions relevées)", 'Cartouche de fermeture percutée puis remplacée (commande ouverture / fermeture)'] },
    { serial: 'DSF-03', zone: 'Restaurant', where: 'Coffret près de la sortie, lanterneau en toiture', subtype: 'Lanterneau 1,2 m² · cartouche CO2', brand: 'Bluekit', year: 2019, na: ['Commande bizone (le cas échéant) : essai de chaque déclenchement, bizone bien réalisé'] },
  ]),
]

const interventionTypes = ['extincteurs', 'ria', 'baes', 'desenfumage'] as const
const LABELS: Record<string, string> = { extincteurs: 'Extincteurs', ria: 'RIA', baes: 'BAES', desenfumage: 'Désenfumage' }

// Liste du site (visite) : tout est bon, les points à traiter viennent des appareils
const sections: ReportPdfSection[] = interventionTypes.map((t) => ({
  type: t,
  label: LABELS[t],
  items: (CHECKLISTS as Record<string, ReportPdfSection['items']>)[t] ?? [],
  responses: ((CHECKLISTS as Record<string, ReportPdfSection['items']>)[t] ?? []).map((it): ChecklistResponse => ({ id: it.id, value: 'ok' })),
}))

function anomaly(id: string, o: Partial<Anomaly> & Pick<Anomaly, 'title'>): Anomaly {
  return {
    id,
    organization_id: 'exemple',
    equipment_unit_id: null,
    intervention_id: 'exemple',
    equipment_check_id: null,
    title: o.title,
    description: o.description ?? null,
    checklist_item_id: null,
    checklist_item_label: o.checklist_item_label ?? null,
    action: o.action ?? null,
    priority: o.priority ?? 'normal',
    status: 'open',
    due_date: o.due_date ?? null,
    resolved_at: null,
    resolved_by: null,
    resolution_notes: null,
    photos: [],
    detected_at: `${DAY}T10:00:00+01:00`,
    detected_by: null,
    detected_by_name: 'Thomas Leroy',
    created_at: `${DAY}T10:00:00+01:00`,
    updated_at: `${DAY}T10:00:00+01:00`,
    created_by: null,
  } as Anomaly
}

const anomalyEntries: AnomalyPdfEntry[] = [
  {
    anomaly: anomaly('a1', { title: 'Épreuve décennale dépassée', description: 'Appareil de 2014, épreuve non réalisée', action: 'replacement', priority: 'high', due_date: '2026-12-15' }),
    unitSerial: 'EXT-06', unitFamilyLabel: 'Extincteurs', unitSubtype: 'CO2 5 kg', unitImplantation: 'Local TGBT', unitZoneName: 'Sous-sol',
  },
  {
    anomaly: anomaly('a2', { title: 'Fuite au raccord robinet-tuyau', description: 'Constatée pendant la mise en eau, joint à changer', action: 'repair', priority: 'normal', due_date: '2027-01-15' }),
    unitSerial: 'RIA-02', unitFamilyLabel: 'RIA', unitSubtype: 'DN 25 · 30 m', unitImplantation: 'Parking, poteau P4', unitZoneName: 'Sous-sol',
  },
  {
    anomaly: anomaly('a3', { title: 'Autonomie inférieure à 1 h', description: 'Batterie à remplacer', action: 'replacement', priority: 'normal', due_date: '2027-01-15' }),
    unitSerial: 'BAES-09', unitFamilyLabel: 'BAES', unitSubtype: 'Évacuation 45 lm', unitImplantation: 'Escalier de secours', unitZoneName: '1er étage',
  },
  {
    anomaly: anomaly('a4', { title: 'Treuil de commande dur à manœuvrer', description: 'Ouverture complète obtenue, câble à reprendre', action: 'repair', priority: 'normal', due_date: '2027-01-15' }),
    unitSerial: 'DSF-02', unitFamilyLabel: 'Désenfumage', unitSubtype: 'Ouvrant 0,8 m² · treuil', unitImplantation: 'Commande au rez-de-chaussée', unitZoneName: 'Escalier de secours',
  },
]

const settings = {
  organization_id: 'exemple',
  legal_form: 'SARL',
  siret: '000 000 000 00000',
  ape_code: null,
  vat_number: null,
  capital: null,
  legal_address: '8 rue des Artisans',
  legal_city: 'Lyon',
  legal_postal_code: '69007',
  legal_phone: '04 00 00 00 00',
  legal_email: 'contact@exemple-securite.fr',
  iban: null, bic: null, bank_name: null, payment_terms: null, late_penalty_text: null, no_discount_text: null,
  logo_url: null, quote_prefix: null, invoice_prefix: null,
  updated_at: new Date().toISOString(),
} as unknown as InvoicingSettings

async function main() {
  const [sigPath, outPath] = process.argv.slice(2)
  const signature = (await readFile(sigPath, 'utf8')).trim()

  const intervention = {
    id: 'exemple',
    organization_id: 'exemple',
    reference: 'INT-0128',
    client_name: 'Hôtel du Parc',
    client_id: 'exemple-client',
    site_name: 'Hôtel du Parc',
    site_id: 'exemple-site',
    address: '24 avenue des Tilleuls, 69006 Lyon',
    equipment_type: 'extincteurs',
    equipment_types: [...interventionTypes],
    technician_name: 'Thomas Leroy',
    co_technician_name: null,
    scheduled_date: `${DAY}T08:30:00+01:00`,
    started_at: `${DAY}T08:30:00+01:00`,
    status: 'terminee',
  } as unknown as Intervention

  const flat: ChecklistResponse[] = sections.flatMap((s) => s.responses.map((r) => ({ ...r, id: encodeChecklistId(s.type as never, r.id) })))

  const report = {
    id: 'exemple-rapport',
    intervention_id: 'exemple',
    organization_id: 'exemple',
    equipment_type: 'extincteurs',
    checklist: flat,
    observations:
      "Visite annuelle des extincteurs, RIA, blocs d'éclairage de sécurité et désenfumage. 28 équipements contrôlés, 4 points à traiter détaillés ci-dessus. Un devis pour les remplacements et réparations vous est adressé séparément.",
    conclusion: null,
    signed_by_name: 'M. Garnier (directeur)',
    signature_data_url: signature,
    signature_status: 'signed',
    signature_note: null,
    photos: [],
    pdf_url: null,
    sent_to_email: null,
    sent_at: null,
    completed_at: `${DAY}T11:40:00+01:00`,
    created_at: `${DAY}T08:35:00+01:00`,
    updated_at: `${DAY}T11:40:00+01:00`,
  } as unknown as Report

  await renderToFile(
    <CompactReportPdf
      intervention={intervention}
      report={report}
      sections={sections}
      organizationName="Exemple Sécurité Incendie"
      unitEntries={unitEntries}
      settings={settings}
      anomalyEntries={anomalyEntries}
      previousAnomalyEntries={[]}
      interventionType="Maintenance préventive"
      nextInterventionDate="2027-11-24"
      clientNumber="C-0057"
      dossierNumber="26-11-014-M"
      clientInfo={{ name: 'Hôtel du Parc', address: '24 avenue des Tilleuls, 69006 Lyon', phone: '04 00 00 00 01', email: null, companyId: null }}
    />,
    outPath,
  )
  console.log(`PDF : ${outPath}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
