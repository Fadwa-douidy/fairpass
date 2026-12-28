import { useState } from "react";
import { isAddress, parseEther } from "ethers";
import { NOBODY } from "../chain.js";
import { eth, Ticket, useApp } from "../shared.jsx";
import { TIERS } from "../ticketArt.js";

const HOUR = 3600;

function SellForm({ ticket, onDone }) {
  const { run, busy } = useApp();
  const [price, setPrice] = useState(eth(ticket.value).replace(" ETH", ""));
  const [buyer, setBuyer] = useState("");
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    let value;
    try {
      value = parseEther(price.trim().replace(",", "."));
    } catch {
      return setError("Prix invalide.");
    }
    if (value < 0n || value > ticket.value) return setError(`Le prix maximum est ${eth(ticket.value)}.`);
    if (buyer && !isAddress(buyer.trim())) return setError("Adresse invalide.");
    if (await run("Mise en vente", (c) => c.listTicket(ticket.id, value, buyer.trim() || NOBODY))) onDone();
    return undefined;
  };
  return (
    <form className="sell" onSubmit={submit}>
      <label>
        Prix en ETH
        <input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
      </label>
      <label>
        Réservé à (adresse, facultatif)
        <input value={buyer} placeholder="0x…" onChange={(e) => setBuyer(e.target.value)} />
      </label>
      {error && <p className="field-error">{error}</p>}
      <div className="actions">
        <button disabled={!!busy}>Mettre en vente</button>
        <button type="button" className="quiet" onClick={onDone}>
          Annuler
        </button>
      </div>
    </form>
  );
}

export function MyTickets() {
  const { state, mine, now, cooling, busy, run, setPage } = useApp();
  const [selling, setSelling] = useState(null);
  const [selected, setSelected] = useState([]);
  const chosen = mine.filter((t) => selected.includes(t.id));
  const mergeable =
    chosen.length === 2 &&
    chosen[0].eventId === chosen[1].eventId &&
    chosen[0].tier === chosen[1].tier &&
    chosen[0].tier < 2;

  const toggle = (id) => setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const merge = async () => {
    if (await run("Fusion", (c) => c.mergeTickets(chosen[0].id, chosen[1].id))) setSelected([]);
  };

  return (
    <>
      <h1>Mes billets</h1>
      {state.credits > 0n && (
        <p className="callout">
          Vos ventes vous ont rapporté {eth(state.credits)}.
          <button disabled={!!busy} onClick={() => run("Retrait", (c) => c.withdrawCredits())}>
            Retirer
          </button>
        </p>
      )}
      {mine.length === 0 && (
        <p className="empty">
          Vous n'avez pas encore de billet.{" "}
          <button className="link" onClick={() => setPage("events")}>
            Voir les événements
          </button>
        </p>
      )}
      {mine.length > 1 && (
        <p className="callout">
          {mergeable
            ? `Ces deux billets deviennent un billet ${TIERS[chosen[0].tier + 1].label}.`
            : "Cochez deux billets du même événement et du même niveau pour les fusionner en un billet supérieur."}
          <button disabled={!mergeable || !!busy || cooling > 0} onClick={merge}>
            Fusionner
          </button>
        </p>
      )}
      <div className="tickets">
        {mine.map((ticket) => {
          const event = state.events.find((e) => e.id === ticket.eventId);
          const tradable = !event.cancelled && now < event.date;
          const movable = tradable && now >= ticket.lockedUntil;
          const doorsOpen = !event.cancelled && now >= event.date - 6 * HOUR && now < event.date + 12 * HOUR;
          const over = !event.cancelled && now >= event.date + 12 * HOUR;
          const presented = now <= ticket.presentedUntil;
          return (
            <Ticket key={ticket.id} ticket={ticket}>
              {event.cancelled && (
                <button disabled={!!busy} onClick={() => run("Remboursement", (c) => c.refundTicket(ticket.id))}>
                  Se faire rembourser {eth(ticket.value)}
                </button>
              )}
              {doorsOpen && (
                <button
                  disabled={!!busy || presented}
                  onClick={() => run("Présentation", (c) => c.presentTicket(ticket.id))}
                >
                  {presented ? "Présenté à l'entrée" : "Présenter à l'entrée"}
                </button>
              )}
              {over && (
                <button disabled={!!busy} onClick={() => run("Suppression", (c) => c.discardExpired(ticket.id))}>
                  Supprimer ce billet périmé
                </button>
              )}
              {tradable && selling !== ticket.id && (
                <>
                  {ticket.listing.active ? (
                    <button
                      className="quiet"
                      disabled={!!busy}
                      onClick={() => run("Retrait de la vente", (c) => c.cancelListing(ticket.id))}
                    >
                      Retirer de la vente
                    </button>
                  ) : (
                    <button className="quiet" disabled={!movable} onClick={() => setSelling(ticket.id)}>
                      Vendre
                    </button>
                  )}
                  {ticket.tier > 0 && (
                    <button
                      className="quiet"
                      disabled={!movable || !!busy || cooling > 0 || mine.length >= 4}
                      onClick={() => run("Division", (c) => c.splitTicket(ticket.id))}
                    >
                      Diviser en 2 {TIERS[ticket.tier - 1].label}
                    </button>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={selected.includes(ticket.id)}
                      disabled={!movable}
                      onChange={() => toggle(ticket.id)}
                    />
                    Fusionner
                  </label>
                </>
              )}
              {selling === ticket.id && <SellForm ticket={ticket} onDone={() => setSelling(null)} />}
            </Ticket>
          );
        })}
      </div>
    </>
  );
}
