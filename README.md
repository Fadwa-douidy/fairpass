# FairPass

Groupe : Fadwa Douidy et Rania Chanoun

Billetterie anti-spéculation pour salles indépendantes, sur Ethereum. Les billets sont des NFT à trois niveaux. Ils se revendent au plus à leur prix d'origine, s'échangent à valeur égale et se convertissent entre eux.

- [Présentation du cas d'usage](docs/presentation-cas-usage.md)
- [Rapport technique](docs/rapport-technique.md)

## Lancer la démo

Il faut [Node.js](https://nodejs.org) 22.13 ou plus récent.

```bash
npm install
npm run demo
```

Sous Windows, si PowerShell répond que « l'exécution de scripts est désactivée », écrivez `npm.cmd` à la place de `npm`.

Quand le message « Interface : http://localhost:5173 » apparaît, ouvrez cette adresse. La commande lance une blockchain locale, un nœud IPFS, le déploiement et l'interface. `Ctrl+C` arrête tout. La blockchain locale repart de zéro à chaque lancement.

Le menu « Compte » permet de passer d'Alice à Bob, Carol ou l'organisateur sans portefeuille. Les liens « +5 min », « +10 min » et « +1 j » avancent l'horloge pour montrer le cooldown et le verrou sans attendre.

### Scénario conseillé (3 minutes)

1. Alice, « Reventes et échanges » : proposer ses 2 Confort contre le Premium de Bob.
2. Bob : accepter. Dans « Mes billets », montrer le cooldown, le verrou et les métadonnées.
3. Avancer de 10 minutes, puis fusionner les 2 Confort en 1 Premium.
4. Essayer de vendre un billet plus cher que son prix : l'interface refuse, et le contrat aussi.
5. Organisateur : annuler un événement, puis se faire rembourser avec un détenteur.

### Avec MetaMask

Cliquez sur « MetaMask » : le réseau local est proposé automatiquement. Importez une des clés de test affichées par `npm run node`. Ces clés sont publiques : n'y envoyez jamais de vrais fonds.

## Tests

```bash
npm test
npm run coverage   # rapport détaillé dans coverage/html
```

## Refaire les PDF

Après une modification des fichiers `.md` de `docs/`, fermez les PDF puis lancez `npm run pdf`. La commande utilise Edge ou Chrome.

## Organisation

| Dossier | Contenu |
|---|---|
| `contracts/` | `FairPass.sol`, et un contrat utilisé par les tests |
| `test/` | Tests Hardhat |
| `ipfs/` | Nœud IPFS local |
| `scripts/` | Déploiement et contrôle de taille |
| `frontend/` | Interface React |
| `docs/` | Présentation et rapport, en Markdown et en PDF |

## Déployer sur Sepolia (facultatif)

Renseignez les variables de `.env.example` dans votre terminal, compte de test approvisionné en ETH Sepolia, puis lancez `npm run deploy:sepolia`. Ce déploiement n'a pas été testé. Il ne crée pas d'événement : l'organisateur le fait depuis l'interface, avec le nœud IPFS lancé.
