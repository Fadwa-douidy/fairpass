import { useState } from "react";
import { addToIpfs } from "../chain.js";
import { eth, euroDate, TierTag, useApp } from "../shared.jsx";
import { publishEventFiles, TIERS } from "../ticketArt.js";

const HOUR = 3600;

function CreateForm() {
  const { run, busy, now } = useApp();
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = data.get("name").trim();
    const venue = data.get("venue").trim();
    const date = Math.floor(new Date(data.get("date")).getTime() / 1000);
    const image = data.get("image");
    if (!name || !venue) return setError("Indiquez un nom et un lieu.");
    if (!(date > now + 6 * HOUR)) return setError("La date doit être dans plus de 6 heures.");
    if (image.size > 2 * 1024 * 1024) return setError("L'image doit peser moins de 2 Mo.");
    setError(null);
    const created = await run("Création de l'événement", async (contract) => {
      const files = await publishEventFiles({
        add: addToIpfs,
        name,
        venue,
        date,
        faceValue: (tier) => contract.faceValue(tier),
        image: image.size > 0 ? image : undefined,
      });
      const capacity = TIERS.map((tier) => Number(data.get(tier.key)));
      return contract.createEvent(name, venue, date, capacity, files.documentCid, files.metadataCid);
    });
    if (created) form.reset();
    return undefined;
  };
  return (
    <form className="create" onSubmit={submit}>
      <label>
        Nom
        <input name="name" required maxLength={80} />
      </label>
      <label>
        Lieu
        <input name="venue" required maxLength={80} />
      </label>
      <label>
        Date et heure
        <input name="date" type="datetime-local" required />
      </label>
      <label>
        Visuel (facultatif, PNG ou JPEG)
        <input name="image" type="file" accept="image/png,image/jpeg" />
      </label>
      {TIERS.map((tier) => (
        <label key={tier.id}>
          Places {tier.label}
          <input name={tier.key} type="number" min="0" max="100000" defaultValue={20} required />
        </label>
      ))}
      {error && <p className="field-error">{error}</p>}
      <button disabled={!!busy}>Créer l'événement</button>
    </form>
  );
}

function confirmCancel(event) {
  return window.confirm(
    `Annuler « ${event.name} » ? C'est définitif : les ventes s'arrêtent et les détenteurs pourront se faire rembourser.`,
  );
}

export function Organizer() {
  const { state, me, now, busy, run, who } = useApp();
  if (!state.organizer) {
    return (
      <>
        <h1>Espace organisateur</h1>
        <p className="empty">Ce compte n'a pas le rôle organisateur. En démo, choisissez le compte « Organisateur ».</p>
      </>
    );
  }
  const events = state.events.filter((e) => e.organizer.toLowerCase() === me);
  return (
    <>
      <h1>Espace organisateur</h1>
      {events.map((event) => {
        const tickets = state.tickets.filter((t) => t.eventId === event.id);
        const presented = tickets.filter((t) => t.presentedUntil >= now);
        const over = now >= event.date + 12 * HOUR;
        return (
          <article className="managed" key={event.id}>
            <h2>{event.name}</h2>
            <p>
              {event.venue}, {euroDate(event.date, true)}. {tickets.length} billet(s) en circulation,{" "}
              {event.paidOut ? "recette versée" : `${eth(event.escrow)} sous séquestre`}.
            </p>
            {event.cancelled && <p className="state">Annulé : les détenteurs peuvent se faire rembourser.</p>}
            {presented.map((t) => (
              <p className="entry" key={t.id}>
                <span>
                  <TierTag tier={t.tier} /> n° {t.id} présenté par {who(t.owner)}
                </span>
                <button disabled={!!busy} onClick={() => run("Entrée", (c) => c.checkIn(t.id))}>
                  Valider l'entrée
                </button>
              </p>
            ))}
            <div className="actions">
              {!event.cancelled && now < event.date - 6 * HOUR && (
                <button
                  className="danger"
                  disabled={!!busy}
                  onClick={() =>
                    confirmCancel(event) && run("Annulation de l'événement", (c) => c.cancelEvent(event.id))
                  }
                >
                  Annuler l'événement
                </button>
              )}
              {!event.cancelled && over && !event.paidOut && (
                <button disabled={!!busy} onClick={() => run("Versement", (c) => c.withdrawProceeds(event.id))}>
                  Retirer la recette
                </button>
              )}
            </div>
          </article>
        );
      })}
      <h2>Créer un événement</h2>
      <CreateForm />
    </>
  );
}
