---
title: "FairPass : rapport technique"
subtitle: "Choix de conception et respect des contraintes métiers"
author: "Groupe : Fadwa Douidy et Rania Chanoun"
lang: fr
---

## 1. Vue d'ensemble

FairPass est une DApp Ethereum. Un seul contrat Solidity, `FairPass.sol`, contient toutes les règles. L'interface ne fait que lire l'état et envoyer des transactions : la contourner ne permet de contourner aucune règle.

| Partie | Technologie | Rôle |
|---|---|---|
| Contrat | Solidity 0.8.28, OpenZeppelin 5 | Billets, règles, séquestre |
| Tests | Hardhat 3, Mocha, Chai, Ethers | Tests unitaires et couverture |
| Fichiers | Nœud IPFS Helia | Visuels et métadonnées |
| Interface | React, Ethers 6, Vite | Utilisation avec MetaMask ou les comptes de démo |

Nous avons choisi Ethereum pour le standard ERC-721, la bibliothèque OpenZeppelin et Hardhat, qui permet d'avancer le temps dans les tests. C'est indispensable pour vérifier un cooldown et un verrou.

Le sujet autorisait aussi Solana (chapitre 07 du cours). Ce choix aurait demandé un programme en Rust avec Anchor. Nous avons préféré Solidity, qui correspond aux chapitres 04 à 06, et le standard ERC-721, adapté à des billets tous différents (chapitre 08).

![Achat des billets : chaque niveau allume sa zone sur le plan de salle](captures/evenements.png)

## 2. Respect des contraintes

| Contrainte | Où dans le contrat | Tests |
|---|---|---|
| Tokens à niveaux | `Tier`, `faceValue` | « Contrainte 1 » |
| Échanges et règles de validation | `proposeSwap`, `acceptSwap`, `listTicket`, `buyListedTicket` | « Contrainte 2 » |
| Conversion entre types | `mergeTickets`, `splitTicket` | « Contrainte 2 » |
| Maximum de 4 ressources | `_requireWithinLimit` | « Contrainte 3 » |
| Cooldown de 5 minutes | `_startAction` | « Contrainte 4 » |
| Verrou de 10 minutes | `_update`, `_mintTicket`, `_requireMovable` | « Contrainte 4 » |
| Métadonnées sur IPFS | `tokenURI`, `metadataJSON` | « Contrainte 5 » |

### 2.1 Niveaux

Les niveaux valent 0,01, 0,02 et 0,04 ETH. Ce rapport constant de 2 rend les conversions neutres : fusionner ou diviser ne crée ni ne détruit de valeur.

Nous utilisons ERC-721 plutôt qu'ERC-1155, car chaque billet a son propre historique, sa date de création et son verrou. Deux billets Confort ne sont donc pas interchangeables.

### 2.2 Échanges

**Échange direct.** Un utilisateur propose de 1 à 4 billets contre 1 à 4 billets d'une autre personne. La proposition est valable 24 heures. Au moment de l'acceptation, le contrat revérifie que :

- chaque billet appartient toujours à la bonne personne ;
- aucun billet n'est verrouillé et aucun événement n'est annulé ou commencé ;
- les deux côtés ont la même valeur ;
- aucune des deux personnes n'est en cooldown ;
- chacune a au plus 4 billets après l'échange.

Si une seule condition échoue, toute la transaction est annulée.

![Une proposition d'échange reçue par Bob](captures/echange.png)

**Revente.** Le prix ne peut pas dépasser la valeur faciale. Une annonce peut être réservée à une adresse ; avec un prix nul, c'est un don.

**Conversion.** Deux billets du même événement et du même niveau en donnent un du niveau supérieur, et inversement. La conversion est refusée si la zone d'arrivée est complète, car une place physique doit exister.

**Transferts ERC-721 directs.** `transferFrom` et `approve` sont désactivés. Un transfert libre permettrait de contourner le plafond de prix. Il permettrait aussi d'envoyer des billets non sollicités à une victime pour remplir son quota. En contrepartie, les billets ne sont pas échangeables sur des places de marché comme OpenSea, ce qui est voulu.

### 2.3 Limite de possession

La limite est contrôlée à la fin de chaque opération qui ajoute des billets, et non pendant. Deux personnes qui possèdent chacune 4 billets peuvent ainsi échanger un billet contre un autre. Un billet utilisé, remboursé ou périmé est détruit et libère une place.

### 2.4 Contraintes temporelles

Le **cooldown** concerne la personne. L'achat, l'achat en revente, la fusion, la division et l'échange le vérifient puis le redémarrent. Pour un échange, il s'applique aux deux participants. Mettre en vente ou proposer un échange ne déplace aucun billet et n'est donc pas concerné. Le vendeur d'un billet n'est pas bloqué non plus, sinon l'acheteur subirait le cooldown de quelqu'un d'autre.

Le **verrou** concerne le billet. Il dure 10 minutes après chaque acquisition et interdit de le vendre, l'échanger ou le convertir. Il n'empêche pas d'entrer dans la salle ni d'être remboursé.

La date vient de `block.timestamp`. Un validateur ne peut la décaler que de quelques secondes, ce qui est négligeable pour des délais de 5 et 10 minutes.

![Billets verrouillés et cooldown après un échange](captures/billets.png)

### 2.5 IPFS et métadonnées (chapitre 03)

Pour chaque événement et chaque niveau, deux fichiers sont publiés sur IPFS : le visuel, puis un JSON qui contient le CID du visuel. Le contrat enregistre les deux CID.

Un fichier IPFS est immuable : le modifier change son CID. Or `previousOwners` et `lastTransferAt` changent à chaque transfert. Nous avons donc séparé les données :

| Champ | Source |
|---|---|
| `name`, `type`, `value`, `hash` | IPFS, et contrat |
| `previousOwners`, `createdAt`, `lastTransferAt` | Contrat, mis à jour à chaque transfert |

`metadataJSON(tokenId)` renvoie le JSON complet au format demandé par le sujet, plus `metadata`, `lockedUntil`, `venue` et `eventDate`. La valeur est en wei et les dates sont des timestamps Unix. Ainsi, personne ne peut falsifier l'historique, pas même l'organisateur.

```json
{
  "name": "Nuit du Jazz #1",
  "type": "Confort",
  "value": "20000000000000000",
  "hash": "bafkreidwk3oaigi6cv27a4q7tp6nygsto7zbsbp56lnp6itwt4xcpjle2i",
  "metadata": "bafkreidptdtmej3panlchuab4b7bmrzqytd3j3nsdsg7x7q45ncirrzp5m",
  "previousOwners": ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8"],
  "createdAt": "1798486161",
  "lastTransferAt": "1798487209",
  "lockedUntil": "1798487809",
  "venue": "Le Petit Théâtre",
  "eventDate": "1799522957"
}
```

Le projet contient son propre nœud IPFS, basé sur Helia, pour fonctionner sans compte externe. Un fichier reste accessible tant qu'au moins un nœud le conserve. Pour une mise en ligne durable, une copie chez Pinata est possible avec la variable `PINATA_JWT` ; cette option n'a pas été testée avec un vrai compte.

## 3. Argent et fin de vie des billets

- **Séquestre.** Le prix d'un billet neuf reste dans le contrat jusqu'à 12 heures après le début de l'événement. L'organisateur ne peut pas le retirer avant.
- **Annulation.** Elle est possible jusqu'à 6 heures avant l'événement. Chaque détenteur récupère alors la valeur faciale de son billet, même s'il l'a obtenu par échange ou conversion.
- **Entrée.** Le détenteur présente son billet depuis son adresse, puis l'organisateur le valide dans les 15 minutes. Une capture d'écran ne suffit donc pas. Le billet validé est détruit et ne sert qu'une fois.

![Espace de l'organisateur](captures/organisateur.png)

## 4. Sécurité (chapitre 06)

| Risque | Protection |
|---|---|
| Réentrance lors d'un paiement | `ReentrancyGuard`, et état modifié avant l'envoi |
| Vendeur qui bloque l'acheteur en refusant l'ETH | Crédit à retirer avec `withdrawCredits` |
| Même billet compté deux fois dans un échange | Le second transfert échoue et tout est annulé (testé) |
| Offre devenue fausse avant d'être acceptée | Toutes les règles sont revérifiées à l'acceptation |
| Faux événement | Rôle `ORGANIZER_ROLE` donné par l'administrateur |
| Caractères spéciaux dans un nom | Échappement du JSON dans le contrat |

L'administrateur ne peut ni déplacer un billet ni retirer l'argent d'un événement organisé par quelqu'un d'autre. Le contrat n'a pas été audité et n'est pas destiné à recevoir de vrais fonds.

## 5. Tests

Les 60 tests passent. Ils couvrent 100 % des lignes et des instructions de `FairPass.sol`, d'après `npm run coverage`. Cette mesure indique que chaque ligne est exécutée, pas que tous les cas possibles sont essayés. Nous avons donc ajouté :

- **des tests aux limites exactes** : refus une seconde avant la fin du cooldown et du verrou, acceptation à la seconde prévue ;
- **des tests d'attaque** : billet en double, usurpation d'identité, destinataire qui refuse l'ETH, transfert direct ;
- **un test d'invariants** : 150 actions pseudo-aléatoires sont tentées par trois utilisateurs. Après chacune, il vérifie que personne n'a plus de 4 billets, que chaque zone conserve sa capacité et que le séquestre est égal à la valeur des billets en circulation.

L'interface a été vérifiée dans un navigateur avec les comptes de démo, de l'achat au versement de la recette. La connexion à MetaMask n'a pas été testée automatiquement.

## 6. Coût en gas

| Opération | Gas moyen |
|---|---|
| Achat | 239 583 |
| Achat en revente | 184 260 |
| Acceptation d'un échange | 300 461 |
| Fusion | 253 123 |
| Division | 376 991 |
| Déploiement | 5 182 521 |

Ces valeurs viennent de `npx hardhat test --gas-stats`. Le contrat pèse 23 015 octets, sous la limite Ethereum de 24 576 octets. L'extension `ERC721Enumerable` augmente le coût, mais elle permet à l'interface de lister les billets sans serveur d'indexation. Pour un usage réel, un réseau de couche 2 réduirait les frais.

## 7. Limites et améliorations

1. **Plusieurs adresses par personne.** La limite de 4 billets et le cooldown portent sur une adresse. Une preuve d'unicité serait nécessaire pour les rendre infranchissables.
2. **Paiements extérieurs.** Le contrat ne voit pas un paiement en espèces.
3. **Prix en ETH.** La valeur en euros varie. Un stablecoin serait plus adapté.
4. **Lecture de tous les billets.** L'interface les parcourt un par un, ce qui convient à une démonstration. À grande échelle, il faudrait un indexeur.

## 8. Membres du groupe

- Fadwa Douidy
- Rania Chanoun
