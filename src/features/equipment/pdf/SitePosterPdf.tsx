import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'

const mm = (v: number) => (v * 72) / 25.4

/** Pas de coupure de mot : retour à la ligne entre les mots seulement */
const noHyphen = (word: string) => [word]

const styles = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    color: '#1C2130',
    paddingTop: mm(11),
    paddingBottom: mm(9),
    paddingHorizontal: mm(11),
    alignItems: 'center',
    textAlign: 'center',
  },
  band: {
    width: '100%',
    backgroundColor: '#B3261E',
    borderRadius: mm(2.5),
    paddingVertical: mm(4),
    paddingHorizontal: mm(5),
  },
  bandTitle: { fontFamily: 'Helvetica-Bold', fontSize: 19, color: '#FFFFFF', lineHeight: 1.2 },
  bandSub: { fontSize: 10, color: '#FFFFFF', marginTop: mm(1.5) },
  siteName: { fontFamily: 'Helvetica-Bold', fontSize: 13, marginTop: mm(5), lineHeight: 1.25, maxLines: 2, textOverflow: 'ellipsis' },
  siteAddress: { fontSize: 10.5, color: '#3A4050', marginTop: mm(1) },
  qrBox: {
    marginTop: mm(5),
    padding: mm(4),
    borderWidth: 1.6,
    borderColor: '#1C2130',
    borderRadius: mm(2.5),
  },
  scan: { fontFamily: 'Helvetica-Bold', fontSize: 13.5, marginTop: mm(5) },
  what: { fontSize: 10.5, color: '#3A4050', marginTop: mm(2), lineHeight: 1.4, maxWidth: mm(118) },
  url: { fontSize: 7, color: '#5A6070', marginTop: mm(4) },
  foot: {
    marginTop: 'auto',
    width: '100%',
    borderTopWidth: 0.8,
    borderTopColor: '#C8CCD4',
    paddingTop: mm(3),
    fontSize: 8.5,
    color: '#3A4050',
    lineHeight: 1.45,
  },
})

type Props = {
  /** QR code déjà rendu en image (data URL PNG) */
  qrDataUrl: string
  /** Lien encodé, imprimé en clair sous le QR pour qui ne peut pas scanner */
  url: string
  siteName: string
  /** Adresse complète du site, si elle diffère du nom */
  siteAddress: string | null
  /** Entreprise de maintenance (l'organisation Firovia) */
  maintainer: string
  phone: string | null
}

/** Taille du QR en mm : tient sur une page A5 avec un nom de site sur 2 lignes et une adresse */
const QR_SIZE = 74

/**
 * Affiche A5 d'un site : un QR code vers le registre public des équipements
 * (/registre/<token>), à placer près du registre de sécurité. On écrit
 * « suivi des équipements » pour ne pas laisser croire que la page remplace
 * le registre de sécurité obligatoire de l'établissement.
 */
export function SitePosterPdf({ qrDataUrl, url, siteName, siteAddress, maintainer, phone }: Props) {
  // Espaces insécables dans le numéro : jamais coupé en fin de ligne
  const phoneText = phone ? phone.trim().replace(/\s+/g, '\u00A0') : null
  const maintenanceLine = [maintainer && `Maintenance : ${maintainer}`, phoneText].filter(Boolean).join(' · ')
  return (
    <Document title={`Affiche QR — ${siteName}`} author={maintainer || 'Firovia'} creator="Firovia">
      <Page size="A5" style={styles.page} wrap={false}>
        <View style={styles.band}>
          <Text style={styles.bandTitle} hyphenationCallback={noHyphen}>
            Suivi des équipements{'\n'}de sécurité incendie
          </Text>
          <Text style={styles.bandSub}>État à jour de chaque équipement du site</Text>
        </View>

        <Text style={styles.siteName} hyphenationCallback={noHyphen}>{siteName}</Text>
        {siteAddress ? <Text style={styles.siteAddress} hyphenationCallback={noHyphen}>{siteAddress}</Text> : null}

        <View style={styles.qrBox}>
          <Image src={qrDataUrl} style={{ width: mm(QR_SIZE), height: mm(QR_SIZE) }} />
        </View>

        <Text style={styles.scan}>Scannez avec l'appareil photo de votre téléphone</Text>
        <Text style={styles.what} hyphenationCallback={noHyphen}>
          Vous verrez chaque équipement du site : son emplacement, la date de son dernier contrôle et son état.
          Aucun compte ni application à installer.
        </Text>
        <Text style={styles.url}>{url}</Text>

        <View style={styles.foot}>
          {maintenanceLine ? <Text hyphenationCallback={noHyphen}>{maintenanceLine}</Text> : null}
          <Text>Mis à jour à chaque visite de maintenance.</Text>
          <Text hyphenationCallback={noHyphen}>
            Ce suivi complète le registre de sécurité de l'établissement, il ne le remplace pas.
          </Text>
        </View>
      </Page>
    </Document>
  )
}
