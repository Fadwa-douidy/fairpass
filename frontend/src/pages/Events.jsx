import { useState } from "react";
import { eth, euroDate, IpfsImage, useApp } from "../shared.jsx";
import { TIERS } from "../ticketArt.js";

export function Events() {
  const { state, now, cooling, busy, run, mine } = useApp();
  const [search, setSearch] = useState("");
  const upcoming = state.events.filter((e) => !e.cancelled && e.date > now);
  const query = search.trim().toLowerCase();
  const found = upcoming.filter((e) => `${e.name} ${e.venue}`.toLowerCase().includes(query));
  const full = mine.length >= 4;
  return (
    <>
      <h1>Des billets au prix de la salle, même en revente</h1>
      <p className="intro">
        Choisissez une zone. Le prix est fixé une fois pour toutes : personne ne peut revendre plus cher.
      </p>
      {upcoming.length === 0 && <p className="empty">Aucun événement à venir. Un organisateur peut en créer un.</p>}
      {upcoming.length > 0 && (
        <label className="search">
          Chercher un événement ou une salle
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      )}
      {upcoming.length > 0 && found.length === 0 && (
        <p className="empty">Aucun événement ne correspond à « {search.trim()} ».</p>
      )}
      {found.map((event) => (
        <section className="event" key={event.id}>
          <div className="event-title">
            <h2>{event.name}</h2>
            <p>
              {event.venue}, {euroDate(event.date)}
            </p>
          </div>
          <div className="zones">
            {TIERS.map((tier) => {
              const price = 10n ** 16n << BigInt(tier.id);
              const left = event.remaining[tier.id];
              return (
                <div className="zone" key={tier.id} style={{ "--tier": tier.color }}>
                  <IpfsImage cid={event.documentCid[tier.id]} alt={`Plan de salle, zone ${tier.label}`} />
                  <h3>{tier.label}</h3>
                  <p>
                    {eth(price)}, {left === 0 ? "complet" : `${left} place${left > 1 ? "s" : ""}`}
                  </p>
                  <button
                    disabled={!!busy || left === 0 || full || cooling > 0}
                    onClick={() => run("Achat", (c) => c.buyTicket(event.id, tier.id, { value: price }))}
                  >
                    Acheter
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {full && <p className="hint">Vous avez déjà 4 billets, le maximum par personne.</p>}
    </>
  );
}
