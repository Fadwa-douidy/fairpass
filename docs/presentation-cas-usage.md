---
title: "FairPass : une billetterie sans spéculation"
subtitle: "Présentation du cas d'usage"
author: "Groupe : Fadwa Douidy et Rania Chanoun"
lang: fr
---

## Le problème

Un spectateur qui veut assister à un concert complet doit souvent passer par la revente. Il y rencontre trois difficultés concrètes.

- **Le prix.** Des revendeurs achètent en masse au prix normal, puis revendent beaucoup plus cher. L'artiste et la salle ne touchent rien sur cette différence.
- **La vitesse.** Des robots achètent plus vite que le public. Lors de la prévente de la tournée de Taylor Swift en 2022, Ticketmaster a déclaré avoir reçu 3,5 milliards de requêtes, soit quatre fois son précédent record [1].
- **La fraude.** Un billet PDF se copie. L'acheteur ne peut pas vérifier que le vendeur ne l'a pas déjà vendu à quelqu'un d'autre.

En France, revendre des billets de manière habituelle sans l'autorisation de l'organisateur est puni d'une amende de 15 000 euros, doublée en cas de récidive (article 313-6-2 du code pénal) [2]. La règle existe, mais elle s'applique après coup. FairPass l'inscrit dans le billet lui-même : une revente trop chère ne peut pas être enregistrée.

## La solution

FairPass s'adresse à un réseau de petites salles indépendantes : théâtres, scènes locales, lieux culturels. Elles partagent la même grille tarifaire et le même registre de billets, sans confier leurs ventes à une plateforme unique.

Chaque billet est un token non fongible (NFT) d'un des trois niveaux.

| Niveau | Zone | Valeur | Équivalence |
|---|---|---|---|
| Découverte | Fond de salle | 0,01 ETH | |
| Confort | Milieu de salle | 0,02 ETH | 2 Découverte |
| Premium | Premiers rangs | 0,04 ETH | 2 Confort |

Le spectateur peut acheter un billet, le revendre au plus à son prix d'origine, l'offrir, l'échanger contre d'autres billets de même valeur, ou convertir deux billets en un billet supérieur.

## Un exemple

Alice possède deux billets Confort pour la Nuit du Jazz. Son amie ne vient plus. Bob a un billet Premium et cherche maintenant deux places. Alice propose ses deux Confort contre le Premium. Les deux côtés valent 0,04 ETH, donc l'échange est autorisé. Quand Bob accepte, tous les billets changent de main dans la même transaction : aucun des deux ne peut garder ses billets et prendre ceux de l'autre.

## Pourquoi chaque contrainte a du sens ici

| Contrainte du sujet | Règle dans FairPass | Utilité pour la billetterie |
|---|---|---|
| Tokens à niveaux | Découverte, Confort, Premium | Zones de la salle |
| Échange et conversion | Échange à valeur égale, fusion 2 pour 1, division 1 pour 2 | Changer de place sans marché noir |
| Limite de possession | 4 billets par adresse | Une famille ou un groupe d'amis, pas un stock |
| Cooldown | 5 minutes entre deux transactions | Ralentir les achats en rafale |
| Verrou | 10 minutes après une acquisition | Empêcher l'achat suivi d'une revente immédiate |
| IPFS | Visuel et métadonnées du billet | Un document que personne ne peut modifier discrètement |

## Pourquoi une blockchain

Une base de données classique suffirait si une seule entreprise vendait, contrôlait et remboursait tous les billets. Ici, plusieurs salles, des artistes et des spectateurs doivent se fier au même registre sans se faire confiance entre eux. La blockchain apporte quatre choses :

1. **Un propriétaire unique par billet.** La double vente est impossible, et chacun peut le vérifier.
2. **Des règles qui s'appliquent à tous.** Le plafond de prix est dans le contrat. Aucune salle ne peut faire d'exception pour un revendeur.
3. **Un échange sans intermédiaire.** Les deux parties n'ont pas besoin de se connaître ni de payer un tiers de confiance.
4. **Un remboursement garanti.** L'argent reste bloqué dans le contrat jusqu'à la fin de l'événement. S'il est annulé, chaque détenteur récupère la valeur de son billet.

## Lien avec le cours

Chaque chapitre du cours correspond à un problème concret de billetterie et à un choix de FairPass.

| Chapitre | Problème concret | Application dans FairPass |
|---|---|---|
| 01. Introduction à la Blockchain | Un même billet PDF est vendu à deux personnes | Dans un registre partagé, un billet n'a qu'un seul propriétaire à la fois |
| 02. Structure générale d'un bloc Bitcoin | Celui qui tient la base de données peut réécrire l'historique | Chaque transfert est inscrit dans un bloc daté et lié au précédent ; le cooldown et le verrou utilisent cette date |
| 03. IPFS | Le document du billet est modifié après la vente | Changer le fichier change son identifiant, donc cela se voit |
| 04. Introduction aux Smart Contracts | Les conditions de vente sont écrites, mais pas appliquées | Le contrat Solidity refuse une revente trop chère |
| 05. Coder une dApp | Le public ne sait pas appeler un contrat | Une interface web permet d'acheter, d'échanger et de présenter un billet |
| 06. Introduction à la Sécurité des Smart Contracts | Un contrat qui garde l'argent des billets attire les attaques | Protection contre la réentrance, contrôle des rôles et tests d'attaque |
| 07. Introduction à Solana | Il faut choisir une blockchain | Ethereum, pour le standard ERC-721 et les tests de délais avec Hardhat |
| 08. Les Tokens | Deux places n'ont ni la même zone ni la même histoire | Chaque billet est un token non fongible, avec son niveau et son verrou |

## Ce qui existe déjà et ce que nous ajoutons

L'idée d'un billet sous forme de NFT n'est pas nouvelle : GET Protocol, par exemple, émet des billets ERC-721 [3]. L'originalité de FairPass est de traiter les billets comme des unités convertibles. Comme chaque niveau vaut exactement le double du précédent, les spectateurs peuvent échanger et transformer leurs places sans argent supplémentaire, tandis que le contrat conserve le nombre de places par zone et la valeur totale remboursable.

## Limites assumées

- Une personne peut créer plusieurs adresses et dépasser ainsi la limite de 4 billets. Il faudrait ajouter une vérification d'identité, par exemple un justificatif cryptographique qui ne révèle pas le nom.
- Le contrat ne peut pas empêcher un paiement en espèces en dehors de la plateforme.
- L'organisateur reste responsable de déclarer honnêtement une annulation.

## Sources

1. The Record, [Ticketmaster blames « bot attacks » for Taylor Swift ticket fiasco](https://therecord.media/ticketmaster-blames-bot-attacks-for-taylor-swift-ticket-fiasco).
2. CMS Francis Lefebvre, [Délit de revente de billets](https://cms.law/fr/fra/publication/delit-de-revente-de-billets-pour-une-manifestation-sportive-culturelle-ou-commerciale-ou-pour-un-spectacle-vivant).
3. GUTS Tickets, [Tokenizing the right of entry](https://medium.com/gutstickets/tokenize-the-right-of-entry-using-nfts-to-solve-ticket-scalping-b7d241190b10).
