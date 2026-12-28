import { useState } from "react";
import { NOBODY } from "../chain.js";
import { eth, euroDate, Ticket, TierTag, totalValue, useApp } from "../shared.jsx";

function PickList({ tickets, selected, onChange, empty }) {
  const { state, now } = useApp();
  if (tickets.length === 0) return <p className="hint">{empty}</p>;
  return tickets.map((t) => {
    const event = state.events.find((e) => e.id === t.eventId);
    const locked = now < t.lockedUntil;
    return (
      <label className="pick" key={t.id}>
        <input
          type="checkbox"
          disabled={locked}
          checked={selected.includes(t.id)}
          onChange={() => onChange(selected.includes(t.id) ? selected.filter((x) => x !== t.id) : [...selected, t.id])}
        />
        <span>
          <TierTag tier={t.tier} /> n° {t.id}, {event.name}, {eth(t.value)}
          {locked && " (verrouillé)"}
        </span>
      </label>
    );
  });
}

function SwapForm() {
  const { state, mine, me, now, busy, run, who } = useApp();
  const [partner, setPartner] = useState("");
  const [give, setGive] = useState([]);
  const [take, setTake] = useState([]);
  const tradable = (t) => {
    const event = state.events.find((e) => e.id === t.eventId);
    return !event.cancelled && now < event.date;
  };
  const others = [...new Set(state.tickets.filter(tradable).map((t) => t.owner))].filter((o) => o.toLowerCase() !== me);
  const owner = others.includes(partner) ? partner : "";
  const mineOk = mine.filter(tradable);
  const theirs = state.tickets.filter((t) => t.owner === owner && tradable(t));
  // Un billet a pu changer de main entre-temps : on ne garde que ceux encore disponibles.
  const giving = mineOk.filter((t) => give.includes(t.id));
  const taking = theirs.filter((t) => take.includes(t.id));
  const given = totalValue(giving);
  const taken = totalValue(taking);
  const ready = giving.length > 0 && taking.length > 0 && given === taken;

  const submit = async (e) => {
    e.preventDefault();
    const ids = (list) => list.map((t) => t.id);
    if (await run("Proposition d'échange", (c) => c.proposeSwap(owner, ids(giving), ids(taking)))) {
      setGive([]);
      setTake([]);
    }
  };
  return (
    <form className="swap-form" onSubmit={submit}>
      <fieldset>
        <legend>Vous donnez ({eth(given)})</legend>
        <PickList tickets={mineOk} selected={give} onChange={setGive} empty="Vous n'avez aucun billet à échanger." />
      </fieldset>
      <fieldset>
        <legend>Vous recevez ({eth(taken)})</legend>
        <label className="partner">
          Échanger avec
          <select
            value={owner}
            onChange={(e) => {
              setPartner(e.target.value);
              setTake([]);
            }}
          >
            <option value="">Choisir une personne</option>
            {others.map((o) => (
              <option key={o} value={o}>
                {who(o)}
              </option>
            ))}
          </select>
        </label>
        {owner && <PickList tickets={theirs} selected={take} onChange={setTake} empty="Aucun billet." />}
      </fieldset>
      <div className="swap-submit">
        <button disabled={!ready || !!busy}>Proposer l'échange</button>
        <span className="hint">Les deux côtés doivent avoir la même valeur. La proposition dure 24 heures.</span>
      </div>
    </form>
  );
}

function SwapSide({ ids }) {
  const { state } = useApp();
  return ids.map((id) => {
    const t = state.tickets.find((x) => x.id === id);
    if (!t) return <li key={id}>Billet n° {id}, disparu</li>;
    return (
      <li key={id}>
        <TierTag tier={t.tier} /> n° {id}, {state.events.find((e) => e.id === t.eventId).name}
      </li>
    );
  });
}

export function Market() {
  const { state, me, mine, now, cooling, busy, run, who } = useApp();
  const listed = state.tickets.filter((t) => {
    const event = state.events.find((e) => e.id === t.eventId);
    const open = t.listing.reservedFor === NOBODY || t.listing.reservedFor.toLowerCase() === me;
    return t.listing.active && t.owner.toLowerCase() !== me && open && !event.cancelled && now < event.date;
  });
  const swaps = state.swaps.filter(
    (s) => s.open && s.expiresAt >= now && [s.proposer.toLowerCase(), s.counterparty.toLowerCase()].includes(me),
  );
  return (
    <>
      <h1>Reventes et échanges</h1>
      <h2>Billets en revente</h2>
      {listed.length === 0 && <p className="empty">Personne d'autre ne vend de billet pour le moment.</p>}
      <div className="tickets">
        {listed.map((t) => (
          <Ticket key={t.id} ticket={t}>
            <button
              disabled={!!busy || cooling > 0 || mine.length >= 4}
              onClick={() => run("Achat en revente", (c) => c.buyListedTicket(t.id, { value: t.listing.price }))}
            >
              {t.listing.price === 0n ? "Accepter ce don" : `Acheter ${eth(t.listing.price)}`} de {who(t.owner)}
            </button>
          </Ticket>
        ))}
      </div>

      <h2>Propositions d'échange en cours</h2>
      {swaps.length === 0 && <p className="empty">Aucune proposition ne vous concerne.</p>}
      {swaps.map((s) => {
        const received = s.counterparty.toLowerCase() === me;
        return (
          <article className="swap" key={s.id}>
            <div>
              <h3>{who(s.proposer)} {s.proposer.toLowerCase() === me ? "donnez" : "donne"}</h3>
              <ul>
                <SwapSide ids={s.offered} />
              </ul>
            </div>
            <div>
              <h3>{who(s.counterparty)} {received ? "donnez" : "donne"}</h3>
              <ul>
                <SwapSide ids={s.requested} />
              </ul>
            </div>
            <div className="actions">
              {received && (
                <button
                  disabled={!!busy || cooling > 0}
                  onClick={() => run("Échange", (c) => c.acceptSwap(s.id))}
                >
                  Accepter
                </button>
              )}
              <button
                className="quiet"
                disabled={!!busy}
                onClick={() => run(received ? "Refus" : "Annulation", (c) => c.cancelSwap(s.id))}
              >
                {received ? "Refuser" : "Annuler"}
              </button>
              <span className="hint">Expire le {euroDate(s.expiresAt, true)}</span>
            </div>
          </article>
        );
      })}

      <h2>Proposer un échange</h2>
      <SwapForm />
    </>
  );
}
