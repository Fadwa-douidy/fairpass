// Visuel et métadonnées d'un billet. Utilisé par l'interface et par le script de déploiement.
export const TIERS = [
  { id: 0, key: "Decouverte", label: "Découverte", color: "#0f766e", rows: [6, 7, 8] },
  { id: 1, key: "Confort", label: "Confort", color: "#3f4fb8", rows: [3, 4, 5] },
  { id: 2, key: "Premium", label: "Premium", color: "#b3480f", rows: [0, 1, 2] },
];

const escapeXml = (text) =>
  text.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

/** Plan de salle : les rangs du niveau acheté sont allumés, les autres restent éteints. */
export function ticketSvg(tier, name, venue) {
  let seats = "";
  for (let row = 0; row < 9; row++) {
    const radius = 120 + row * 34;
    const count = 11 + row * 3;
    const lit = tier.rows.includes(row);
    for (let i = 0; i < count; i++) {
      const angle = Math.PI * (0.1 + (0.8 * i) / (count - 1));
      const x = (400 - radius * Math.cos(angle)).toFixed(1);
      const y = (40 + radius * Math.sin(angle)).toFixed(1);
      seats += `<circle cx="${x}" cy="${y}" r="9" fill="#fff" fill-opacity="${lit ? 1 : 0.2}"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450"><title>${escapeXml(
    `${name}, ${venue}, ${tier.label}`,
  )}</title><rect width="800" height="450" fill="${tier.color}"/><rect x="310" y="0" width="180" height="56" rx="6" fill="#fff"/>${seats}</svg>`;
}

/** Fichier JSON placé sur IPFS. */
export function ticketMetadata({ tier, name, venue, date, value, documentCid }) {
  return {
    name,
    description: `Billet ${tier.label} pour « ${name} », ${venue}. Revente plafonnée au prix d'origine.`,
    type: tier.key,
    value: value.toString(),
    hash: documentCid,
    image: `ipfs://${documentCid}`,
    venue,
    eventDate: String(date),
    // Ces champs changent à chaque transfert alors qu'un fichier IPFS est immuable :
    // le contrat les fournit, à jour, avec metadataJSON(tokenId).
    onChainFields: ["previousOwners", "createdAt", "lastTransferAt", "lockedUntil"],
    attributes: [
      { trait_type: "Niveau", value: tier.label },
      { trait_type: "Salle", value: venue },
      { trait_type: "Date", display_type: "date", value: Number(date) },
    ],
  };
}

/** Envoie les visuels puis les métadonnées des trois niveaux sur IPFS. */
export async function publishEventFiles({ add, name, venue, date, faceValue, image }) {
  const documentCid = [];
  const metadataCid = [];
  for (const tier of TIERS) {
    const doc = await add(image ?? ticketSvg(tier, name, venue));
    const metadata = ticketMetadata({ tier, name, venue, date, value: await faceValue(tier.id), documentCid: doc });
    documentCid.push(doc);
    metadataCid.push(await add(JSON.stringify(metadata, null, 2)));
  }
  return { documentCid, metadataCid };
}
