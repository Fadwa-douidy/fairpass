import { useCallback, useEffect, useRef, useState } from "react";
import { formatEther } from "ethers";
import * as chain from "./chain.js";
import { AppContext, countdown, euroDate } from "./shared.jsx";
import { Events } from "./pages/Events.jsx";
import { MyTickets } from "./pages/MyTickets.jsx";
import { Market } from "./pages/Market.jsx";
import { Organizer } from "./pages/Organizer.jsx";

const PAGES = [
  { key: "events", label: "Événements", Page: Events },
  { key: "tickets", label: "Mes billets", Page: MyTickets },
  { key: "market", label: "Reventes et échanges", Page: Market },
  { key: "organizer", label: "Organisateur", Page: Organizer },
];

export function App() {
  const [deployment, setDeployment] = useState(null);
  const [session, setSession] = useState(null); // provider, signer, contract, me
  const [state, setState] = useState(null);
  const [names, setNames] = useState({});
  const [page, setPage] = useState("events");
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  const current = useRef(null);

  const local = deployment?.chainId === chain.LOCAL_CHAIN;

  // Le script de déploiement écrit deployment.json : on attend qu'il ait terminé.
  useEffect(() => {
    if (deployment) return undefined;
    const check = () => chain.loadDeployment().then((d) => d && setDeployment(d), () => {});
    check();
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [deployment]);

  const refresh = useCallback(async (target) => {
    const next = await chain.readState(target.contract, target.provider, target.me);
    if (current.current === target) setState(next);
  }, []);

  const open = useCallback(
    async (connecting) => {
      try {
        const { provider, signer, mode, index } = await connecting;
        const me = await signer.getAddress();
        const target = { provider, signer, mode, index, me, contract: chain.getContract(deployment.address, signer) };
        current.current = target;
        setState(null);
        setSession(target);
        setNotice(null);
        await refresh(target);
      } catch (error) {
        setNotice({ kind: "error", text: chain.explain(error) });
      }
    },
    [deployment, refresh],
  );

  useEffect(() => {
    if (!local) return;
    chain.demoAddresses().then(
      (list) => {
        setNames(Object.fromEntries(list.map((address, i) => [address.toLowerCase(), chain.DEMO_NAMES[i]])));
        open(chain.connectDemo(1));
      },
      () => setNotice({ kind: "error", text: "La blockchain locale ne répond pas. Lancez « npm run demo »." }),
    );
  }, [local, open]);

  useEffect(() => {
    if (!session) return undefined;
    const timer = setInterval(() => refresh(session).catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [session, refresh]);

  useEffect(() => {
    if (!window.ethereum?.on || session?.mode !== "wallet") return undefined;
    const reconnect = () => open(chain.connectWallet(deployment.chainId));
    window.ethereum.on("accountsChanged", reconnect);
    return () => window.ethereum.removeListener("accountsChanged", reconnect);
  }, [session, deployment, open]);

  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000) + (state?.clockOffset ?? 0));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [state?.clockOffset]);

  /** Envoie une transaction, attend sa validation, puis recharge l'état. */
  const run = async (label, action) => {
    setBusy(label);
    setNotice(null);
    try {
      const tx = await action(session.contract);
      if (tx?.wait) await tx.wait();
      setNotice({ kind: "success", text: `${label} : c'est fait.` });
      await refresh(session);
      return true;
    } catch (error) {
      setNotice({ kind: "error", text: `${label} : ${chain.explain(error, session.contract)}` });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const elapse = (minutes) =>
    run(`Avance de ${minutes >= 1440 ? `${minutes / 1440} jour(s)` : `${minutes} minutes`}`, async () => {
      await session.provider.send("evm_increaseTime", [minutes * 60]);
      await session.provider.send("evm_mine", []);
    });

  const me = session?.me.toLowerCase();
  const who = (address) =>
    address.toLowerCase() === me
      ? "vous"
      : (names[address.toLowerCase()] ?? `${address.slice(0, 6)}…${address.slice(-4)}`);
  const mine = state?.tickets.filter((t) => t.owner.toLowerCase() === me) ?? [];
  const cooling = state ? Math.max(0, state.cooldownUntil - now) : 0;
  const context = { state, session, now, cooling, busy, run, who, mine, me, setPage };
  const { Page } = PAGES.find((p) => p.key === page);

  return (
    <AppContext.Provider value={context}>
      <header>
        <div className="bar">
          <a className="brand" href="#contenu">
            FairPass
          </a>
          <nav aria-label="Pages">
            {PAGES.map(({ key, label }) => (
              <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => setPage(key)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="account">
            {local && (
              <label>
                <span>Compte</span>
                <select
                  value={session?.mode === "demo" ? session.index : ""}
                  onChange={(e) => open(chain.connectDemo(Number(e.target.value)))}
                >
                  {session?.mode !== "demo" && <option value="">MetaMask</option>}
                  {chain.DEMO_NAMES.map((name, i) => (
                    <option key={name} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="quiet" disabled={!deployment} onClick={() => open(chain.connectWallet(deployment.chainId))}>
              {session?.mode === "wallet" ? who(session.me).replace("vous", "MetaMask connecté") : "MetaMask"}
            </button>
          </div>
        </div>
      </header>

      {state && (
        <div className="status">
          <span>
            <strong>{mine.length} / 4</strong> billets
          </span>
          <span>
            Solde :{" "}
            <strong>
              {Number(formatEther(state.balance)).toLocaleString("fr-FR", { maximumFractionDigits: 3 })} ETH
            </strong>
          </span>
          <span>
            {cooling > 0 ? (
              <>
                Prochaine transaction dans <strong>{countdown(cooling)}</strong>
              </>
            ) : (
              "Transaction possible maintenant"
            )}
          </span>
          {local && (
            <span className="clock">
              Horloge de démo : {euroDate(now, true)}
              {[5, 10, 1440].map((minutes) => (
                <button key={minutes} className="link" disabled={!!busy} onClick={() => elapse(minutes)}>
                  +{minutes === 1440 ? "1 j" : `${minutes} min`}
                </button>
              ))}
            </span>
          )}
        </div>
      )}

      <div className="notice-area" role="status">
        {busy && <p className="notice">{busy} : en attente de validation…</p>}
        {!busy && notice && (
          <p className={`notice ${notice.kind}`}>
            {notice.text}
            <button className="link" onClick={() => setNotice(null)}>
              Fermer
            </button>
          </p>
        )}
      </div>

      <main id="contenu">
        {state ? (
          <Page />
        ) : (
          <p className="empty">
            {!deployment
              ? "En attente du déploiement du contrat…"
              : session || local
                ? "Lecture de la blockchain…"
                : "Connectez MetaMask pour voir les événements."}
          </p>
        )}
      </main>
    </AppContext.Provider>
  );
}
