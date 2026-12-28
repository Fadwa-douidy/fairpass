import path from "node:path";
import { defineConfig } from "hardhat/config";
import hardhatToolbox from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const solidity = {
  version: "0.8.28",
  // Compilateur fourni par le paquet npm "solc" : aucun téléchargement au moment de compiler.
  path: path.join(import.meta.dirname, "node_modules/solc/soljson.js"),
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
};

const networks = {
  localhost: { type: "http", chainType: "l1", url: "http://127.0.0.1:8545" },
};

// Réseau de test public, activé seulement si les deux variables d'environnement existent.
if (process.env.SEPOLIA_RPC_URL && process.env.SEPOLIA_PRIVATE_KEY) {
  networks.sepolia = {
    type: "http",
    chainType: "l1",
    url: process.env.SEPOLIA_RPC_URL,
    accounts: [process.env.SEPOLIA_PRIVATE_KEY],
  };
}

export default defineConfig({
  plugins: [hardhatToolbox],
  solidity: { profiles: { default: solidity, production: solidity } },
  networks,
});
