// Déploie FairPass, puis écrit l'adresse pour l'interface.
// En local, crée aussi trois événements et quelques billets de démonstration.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { network } from "hardhat";
import { publishEventFiles } from "../frontend/src/ticketArt.js";

const IPFS_API = `http://127.0.0.1:${process.env.IPFS_PORT ?? 5055}`;
const DAY = 24 * 60 * 60;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(label, action) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= 60) throw new Error(`${label} ne répond pas : ${error.message}`);
      await wait(1000);
    }
  }
}

async function add(content) {
  const response = await fetch(`${IPFS_API}/add`, { method: "POST", body: content });
  const body = await response.json();
  if (!response.ok) throw new Error(`IPFS : ${body.error}`);
  return body.cid;
}

const { ethers } = await network.create();
const { chainId } = await retry("La blockchain", () => ethers.provider.getNetwork());
const local = chainId === 31337n;
const [admin, alice, bob] = await ethers.getSigners();

const pass = await ethers.deployContract("FairPass", [admin.address]);
await pass.waitForDeployment();
const address = await pass.getAddress();
console.log(`FairPass déployé à ${address} (réseau ${chainId})`);

if (local) {
  await retry("Le nœud IPFS", async () => {
    const response = await fetch(`${IPFS_API}/health`);
    if (!response.ok) throw new Error(response.status);
  });
  const now = (await ethers.provider.getBlock("latest")).timestamp;
  const events = [
    { name: "Nuit du Jazz", venue: "Le Petit Théâtre", days: 12, capacity: [60, 30, 10] },
    { name: "Scène ouverte Slam", venue: "La Halle aux Grains", days: 20, capacity: [40, 20, 8] },
    { name: "Electro sous verrière", venue: "L'Ancienne Gare", days: 35, capacity: [90, 40, 12] },
  ];
  for (const { name, venue, days, capacity } of events) {
    const date = now + days * DAY;
    const files = await publishEventFiles({ add, name, venue, date, faceValue: (tier) => pass.faceValue(tier) });
    await (await pass.createEvent(name, venue, date, capacity, files.documentCid, files.metadataCid)).wait();
  }

  // Alice et Bob ont déjà quelques billets, dont les verrous sont terminés.
  const buy = async (user, eventId, tier) => {
    await (await pass.connect(user).buyTicket(eventId, tier, { value: await pass.faceValue(tier) })).wait();
  };
  const elapse = async (seconds) => {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine", []);
  };
  await buy(alice, 1, 1);
  await buy(bob, 1, 2);
  await elapse(301);
  await buy(alice, 1, 1);
  await buy(bob, 2, 0);
  await elapse(601);
  await (await pass.connect(bob).listTicket(4, await pass.faceValue(0), ethers.ZeroAddress)).wait();
  console.log("Trois événements et quatre billets de démonstration créés");
}

// L'interface n'a besoin que de l'ABI et de l'adresse.
const { abi } = JSON.parse(await readFile("artifacts/contracts/FairPass.sol/FairPass.json", "utf8"));
await writeFile("frontend/src/FairPass.abi.json", `${JSON.stringify(abi, null, 2)}\n`);
await mkdir("frontend/public", { recursive: true });
await writeFile("frontend/public/deployment.json", JSON.stringify({ address, chainId: Number(chainId) }, null, 2));
if (local) console.log("Interface : http://localhost:5173");
