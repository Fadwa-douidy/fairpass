// Vérifie que le bytecode déployé respecte la limite Ethereum de 24 576 octets (EIP-170).
import { readFileSync } from "node:fs";
const { deployedBytecode } = JSON.parse(readFileSync("artifacts/contracts/FairPass.sol/FairPass.json", "utf8"));
const size = (deployedBytecode.length - 2) / 2;
console.log(`FairPass : ${size} octets sur 24576`);
if (size > 24576) process.exit(1);
