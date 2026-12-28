// Accès à la blockchain et à IPFS.
import { BrowserProvider, Contract, JsonRpcProvider, ZeroAddress, isError } from "ethers";
import abi from "./FairPass.abi.json";

export const IPFS_API = "http://127.0.0.1:5055";
export const LOCAL_CHAIN = 31337;
export const NOBODY = ZeroAddress;
const LOCAL_RPC = "http://127.0.0.1:8545";
// Les comptes de test Hardhat sont publics et sans valeur ; le nœud local signe pour eux.
export const DEMO_NAMES = ["Organisateur", "Alice", "Bob", "Carol"];

export async function loadDeployment() {
  const response = await fetch("/deployment.json", { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) return null;
  return response.json();
}

export async function connectDemo(index) {
  const provider = new JsonRpcProvider(LOCAL_RPC, LOCAL_CHAIN, { staticNetwork: true, cacheTimeout: -1 });
  return { provider, signer: await provider.getSigner(index), mode: "demo", index };
}

export async function demoAddresses() {
  const provider = new JsonRpcProvider(LOCAL_RPC, LOCAL_CHAIN, { staticNetwork: true });
  try {
    return (await provider.send("eth_accounts", [])).slice(0, DEMO_NAMES.length);
  } finally {
    provider.destroy();
  }
}

export async function connectWallet(chainId) {
  if (!window.ethereum) throw new Error("MetaMask n'est pas installé dans ce navigateur.");
  const hexId = `0x${chainId.toString(16)}`;
  await window.ethereum.request({ method: "eth_requestAccounts" });
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
  } catch (error) {
    if (error.code !== 4902 || chainId !== LOCAL_CHAIN) throw error;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hexId,
          chainName: "Hardhat local",
          rpcUrls: [LOCAL_RPC],
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        },
      ],
    });
  }
  const provider = new BrowserProvider(window.ethereum);
  return { provider, signer: await provider.getSigner(), mode: "wallet" };
}

export const getContract = (address, runner) => new Contract(address, abi, runner);

/** Le bloc en préparation donne l'heure de la chaîne, même si aucun bloc récent n'a été miné. */
async function currentBlock(provider) {
  const pending = await provider.send("eth_getBlockByNumber", ["pending", false]).catch(() => null);
  return pending ?? provider.send("eth_getBlockByNumber", ["latest", false]);
}

/** Lit tout l'état utile à l'interface. */
export async function readState(contract, provider, me) {
  const role = await contract.ORGANIZER_ROLE();
  const [eventCount, swapCount, supply, lastAction, credits, organizer, block, balance] = await Promise.all([
    contract.eventCount(),
    contract.swapCount(),
    contract.totalSupply(),
    contract.lastActionAt(me),
    contract.credits(me),
    contract.hasRole(role, me),
    currentBlock(provider),
    provider.getBalance(me),
  ]);
  const range = (n, from) => Array.from({ length: Number(n) }, (_, i) => i + from);
  const [events, tickets, swaps] = await Promise.all([
    Promise.all(range(eventCount, 1).map(async (id) => toEvent(id, await contract.eventInfo(id)))),
    Promise.all(range(supply, 0).map(async (i) => toTicket(await contract.getTicket(await contract.tokenByIndex(i))))),
    Promise.all(range(swapCount, 1).map(async (id) => toSwap(id, await contract.getSwap(id)))),
  ]);
  return {
    events,
    tickets,
    swaps,
    credits,
    balance,
    organizer,
    cooldownUntil: lastAction === 0n ? 0 : Number(lastAction) + 300,
    // Écart entre l'horloge de la chaîne et celle de l'ordinateur (utile quand on avance le temps en local).
    clockOffset: Number(block.timestamp) - Math.floor(Date.now() / 1000),
  };
}

const toEvent = (id, e) => ({
  id,
  name: e.name,
  venue: e.venue,
  organizer: e.organizer,
  date: Number(e.date),
  cancelled: e.cancelled,
  paidOut: e.paidOut,
  escrow: e.escrow,
  remaining: e.remaining.map(Number),
  documentCid: [...e.documentCid],
  metadataCid: [...e.metadataCid],
});

const toTicket = (t) => ({
  id: Number(t.id),
  owner: t.owner,
  eventId: Number(t.eventId),
  tier: Number(t.tier),
  value: t.value,
  createdAt: Number(t.createdAt),
  lastTransferAt: Number(t.lastTransferAt),
  lockedUntil: Number(t.lockedUntil),
  presentedUntil: Number(t.presentedUntil),
  previousOwners: [...t.previousOwners],
  listing: { active: t.listing.active, price: t.listing.price, reservedFor: t.listing.reservedFor },
});

const toSwap = (id, s) => ({
  id,
  proposer: s.proposer,
  counterparty: s.counterparty,
  expiresAt: Number(s.expiresAt),
  open: s.open,
  offered: s.offered.map(Number),
  requested: s.requested.map(Number),
});

export async function addToIpfs(content) {
  let response;
  try {
    response = await fetch(`${IPFS_API}/add`, { method: "POST", body: content });
  } catch {
    throw new Error("Le nœud IPFS local ne répond pas. Lancez « npm run ipfs ».");
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body.cid;
}

const MESSAGES = {
  CooldownActive: "Cooldown en cours : 5 minutes entre deux transactions, pour chaque participant.",
  TicketLocked: "Ce billet est verrouillé pendant 10 minutes après son acquisition.",
  TicketLimitExceeded: "Limite atteinte : 4 billets au maximum par personne.",
  PriceAboveFaceValue: "Le prix de revente ne peut pas dépasser le prix d'origine.",
  UnequalSwapValue: "Les deux côtés de l'échange doivent avoir la même valeur.",
  SoldOut: "Ce niveau est complet pour cet événement.",
  EventNotTradable: "Les billets de cet événement ne peuvent plus être échangés.",
  NotTicketOwner: "Un des billets a changé de propriétaire.",
  TicketsNotMergeable: "Choisissez deux billets différents du même événement et du même niveau.",
  TierNotConvertible: "Ce niveau ne peut pas être converti dans ce sens.",
  NotListed: "Ce billet n'est plus en vente.",
  ReservedListing: "Cette annonce est réservée à une autre personne.",
  SwapExpired: "Cette proposition a expiré.",
  UnknownSwap: "Cette proposition n'est plus ouverte.",
  DoorsClosed: "Les portes ouvrent 6 heures avant l'événement et ferment 12 heures après son début.",
  DoorsAlreadyOpen: "Les portes sont ouvertes : l'événement ne peut plus être annulé.",
  TicketNotPresented: "Le détenteur doit d'abord présenter ce billet (valable 15 minutes).",
  EventNotFinished: "Disponible une fois l'événement terminé.",
  InvalidEventDate: "La date doit être dans plus de 6 heures.",
  NotEventOrganizer: "Seul l'organisateur de cet événement peut faire cela.",
  AccessControlUnauthorizedAccount: "Ce compte n'a pas le rôle nécessaire.",
  ERC721NonexistentToken: "Ce billet n'existe pas ou a déjà été utilisé.",
};

export function explain(error, contract) {
  if (isError(error, "ACTION_REJECTED")) return "Transaction refusée dans le portefeuille.";
  if (isError(error, "INSUFFICIENT_FUNDS")) return "Solde insuffisant.";
  const data = error.data ?? error.info?.error?.data?.data ?? error.info?.error?.data;
  let name = error.revert?.name;
  if (!name && typeof data === "string") {
    try {
      name = contract?.interface.parseError(data)?.name;
    } catch {
      // Données d'erreur illisibles : on garde le message d'origine.
    }
  }
  return MESSAGES[name] ?? name ?? error.shortMessage ?? error.message;
}
