import { createContext, useContext, useState } from "react";
import { formatEther } from "ethers";
import { IPFS_API } from "./chain.js";
import { TIERS } from "./ticketArt.js";

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export const eth = (value) => `${formatEther(value).replace(/\.0$/, "").replace(".", ",")} ETH`;

export const euroDate = (seconds, time = false) =>
  new Date(seconds * 1000).toLocaleString("fr-FR", {
    day: "numeric",
    month: "long",
    ...(time ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
  });

export const countdown = (seconds) =>
  `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;

export const totalValue = (tickets) => tickets.reduce((sum, t) => sum + t.value, 0n);

export function TierTag({ tier }) {
  return (
    <span className="tier" style={{ "--tier": TIERS[tier].color }}>
      {TIERS[tier].label}
    </span>
  );
}

/** Image lue sur IPFS à partir de son CID. */
export function IpfsImage({ cid, alt }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="missing">Image IPFS indisponible</div>;
  return <img src={`${IPFS_API}/ipfs/${cid}`} alt={alt} onError={() => setFailed(true)} />;
}

/** Billet complet : visuel IPFS, informations et actions. */
export function Ticket({ ticket, children }) {
  const { state, now, who, session } = useApp();
  const [json, setJson] = useState(null);
  const event = state.events.find((e) => e.id === ticket.eventId);
  const locked = Math.max(0, ticket.lockedUntil - now);
  const tier = TIERS[ticket.tier];
  const toggle = async (e) => {
    if (e.currentTarget.open) setJson(JSON.parse(await session.contract.metadataJSON(ticket.id)));
  };
  return (
    <article className="ticket" style={{ "--tier": tier.color }}>
      <IpfsImage cid={event.documentCid[ticket.tier]} alt={`Plan de salle, zone ${tier.label}`} />
      <div className="stub">
        <h3>{event.name}</h3>
        <p>
          {event.venue}, {euroDate(event.date)}
        </p>
        <p className="facts">
          <TierTag tier={ticket.tier} /> n° {ticket.id}, {eth(ticket.value)}
        </p>
        <p className="state">
          {event.cancelled
            ? "Événement annulé"
            : locked > 0
              ? `Verrouillé encore ${countdown(locked)}`
              : ticket.listing.active
                ? `En vente à ${eth(ticket.listing.price)}`
                : `Détenu par ${who(ticket.owner)}`}
        </p>
        {children && <div className="actions">{children}</div>}
        <details onToggle={toggle}>
          <summary>Métadonnées</summary>
          {json && <pre>{JSON.stringify(json, null, 2)}</pre>}
          <a href={`${IPFS_API}/ipfs/${event.metadataCid[ticket.tier]}`} target="_blank" rel="noreferrer">
            Fichier sur IPFS
          </a>
        </details>
      </div>
    </article>
  );
}
