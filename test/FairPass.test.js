import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();
const { loadFixture, time } = networkHelpers;

const TIER = { DECOUVERTE: 0n, CONFORT: 1n, PREMIUM: 2n };
const PRICE = [ethers.parseEther("0.01"), ethers.parseEther("0.02"), ethers.parseEther("0.04")];
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COOLDOWN = 5 * MINUTE;
const LOCK = 10 * MINUTE;
const NOBODY = ethers.ZeroAddress;
const DOCS = ["bafyDocDecouverte", "bafyDocConfort", "bafyDocPremium"];
const METAS = ["bafyMetaDecouverte", "bafyMetaConfort", "bafyMetaPremium"];

describe("FairPass", function () {
  async function deploy() {
    const [admin, organizer, alice, bob, carol] = await ethers.getSigners();
    const pass = await ethers.deployContract("FairPass", [admin.address]);
    await pass.grantRole(await pass.ORGANIZER_ROLE(), organizer.address);
    const date = BigInt(await time.latest()) + BigInt(30 * DAY);
    await pass.connect(organizer).createEvent("Nuit du Jazz", "Le Petit Théâtre", date, [10, 5, 3], DOCS, METAS);
    await pass.connect(organizer).createEvent("Festival Rock", "La Halle", date, [1, 1, 1], DOCS, METAS);
    return { pass, admin, organizer, alice, bob, carol, date };
  }

  const buy = (pass, user, tier, eventId = 1n) =>
    pass.connect(user).buyTicket(eventId, tier, { value: PRICE[Number(tier)] });

  /** Achète plusieurs billets en respectant le cooldown, puis attend la fin des verrous. */
  async function buyMany(pass, user, tiers) {
    for (const tier of tiers) {
      await buy(pass, user, tier);
      await time.increase(COOLDOWN);
    }
    await time.increase(LOCK);
  }

  // Alice : billets 1 et 2 (Confort). Bob : billet 3 (Premium). Verrous et cooldowns terminés.
  async function withTickets() {
    const ctx = await deploy();
    await buyMany(ctx.pass, ctx.alice, [TIER.CONFORT, TIER.CONFORT]);
    await buyMany(ctx.pass, ctx.bob, [TIER.PREMIUM]);
    return ctx;
  }

  describe("Déploiement et rôles", function () {
    it("donne les rôles d'administrateur et d'organisateur au compte indiqué", async function () {
      const { pass, admin, alice } = await loadFixture(deploy);
      expect(await pass.name()).to.equal("FairPass");
      expect(await pass.symbol()).to.equal("FAIR");
      expect(await pass.hasRole(await pass.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
      expect(await pass.hasRole(await pass.ORGANIZER_ROLE(), admin.address)).to.equal(true);
      expect(await pass.hasRole(await pass.ORGANIZER_ROLE(), alice.address)).to.equal(false);
    });

    it("annonce les interfaces ERC-721 et AccessControl", async function () {
      const { pass } = await loadFixture(deploy);
      expect(await pass.supportsInterface("0x80ac58cd")).to.equal(true);
      expect(await pass.supportsInterface("0x7965db0b")).to.equal(true);
      expect(await pass.supportsInterface("0xffffffff")).to.equal(false);
    });
  });

  describe("Création d'événements", function () {
    it("enregistre l'événement et les CID IPFS de chaque niveau", async function () {
      const { pass, organizer, date } = await loadFixture(deploy);
      const e = await pass.eventInfo(1n);
      expect(e.name).to.equal("Nuit du Jazz");
      expect(e.organizer).to.equal(organizer.address);
      expect(e.date).to.equal(date);
      expect([...e.remaining]).to.deep.equal([10n, 5n, 3n]);
      expect([...e.documentCid]).to.deep.equal(DOCS);
      expect([...e.metadataCid]).to.deep.equal(METAS);
    });

    it("émet EventCreated", async function () {
      const { pass, admin, date } = await loadFixture(deploy);
      await expect(pass.createEvent("Slam", "Le Bar", date, [1, 1, 1], DOCS, METAS))
        .to.emit(pass, "EventCreated")
        .withArgs(3n, admin.address, "Slam", date);
    });

    it("refuse un compte sans le rôle organisateur", async function () {
      const { pass, alice, date } = await loadFixture(deploy);
      await expect(
        pass.connect(alice).createEvent("Faux concert", "Nulle part", date, [1, 1, 1], DOCS, METAS),
      ).to.be.revertedWithCustomError(pass, "AccessControlUnauthorizedAccount");
    });

    it("refuse une date trop proche, un nom, un lieu ou un CID vide", async function () {
      const { pass, date } = await loadFixture(deploy);
      const soon = BigInt(await time.latest()) + BigInt(HOUR);
      const caps = [1, 1, 1];
      await expect(pass.createEvent("A", "B", soon, caps, DOCS, METAS)).to.be.revertedWithCustomError(
        pass,
        "InvalidEventDate",
      );
      for (const args of [
        ["", "B", date, caps, DOCS, METAS],
        ["A", "", date, caps, DOCS, METAS],
        ["A", "B", date, caps, ["x", "", "x"], METAS],
        ["A", "B", date, caps, DOCS, ["x", "x", ""]],
      ]) {
        await expect(pass.createEvent(...args)).to.be.revertedWithCustomError(pass, "EmptyField");
      }
    });

    it("signale un événement inconnu", async function () {
      const { pass } = await loadFixture(deploy);
      await expect(pass.eventInfo(99n)).to.be.revertedWithCustomError(pass, "UnknownEvent").withArgs(99n);
    });
  });

  describe("Contrainte 1 : niveaux de tokens", function () {
    it("donne à chaque niveau le double de la valeur du précédent", async function () {
      const { pass } = await loadFixture(deploy);
      for (const tier of [0, 1, 2]) expect(await pass.faceValue(tier)).to.equal(PRICE[tier]);
      expect(await pass.tierName(0)).to.equal("Decouverte");
      expect(await pass.tierName(1)).to.equal("Confort");
      expect(await pass.tierName(2)).to.equal("Premium");
    });

    it("vend un billet du niveau choisi et met la somme sous séquestre", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await expect(buy(pass, alice, TIER.PREMIUM))
        .to.emit(pass, "TicketPurchased")
        .withArgs(1n, 1n, alice.address, TIER.PREMIUM);
      const t = await pass.getTicket(1n);
      expect(t.owner).to.equal(alice.address);
      expect(t.tier).to.equal(TIER.PREMIUM);
      expect(t.value).to.equal(PRICE[2]);
      const e = await pass.eventInfo(1n);
      expect(e.escrow).to.equal(PRICE[2]);
      expect(e.remaining[2]).to.equal(2n);
      expect(await ethers.provider.getBalance(pass)).to.equal(PRICE[2]);
    });

    it("exige le montant exact", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await expect(pass.connect(alice).buyTicket(1n, TIER.CONFORT, { value: PRICE[0] }))
        .to.be.revertedWithCustomError(pass, "WrongPayment")
        .withArgs(PRICE[1], PRICE[0]);
    });

    it("refuse la vente quand le niveau est complet", async function () {
      const { pass, alice, bob } = await loadFixture(deploy);
      await buy(pass, alice, TIER.PREMIUM, 2n);
      await expect(buy(pass, bob, TIER.PREMIUM, 2n))
        .to.be.revertedWithCustomError(pass, "SoldOut")
        .withArgs(2n, TIER.PREMIUM);
    });

    it("refuse la vente pour un événement inconnu ou passé", async function () {
      const { pass, alice, date } = await loadFixture(deploy);
      await expect(buy(pass, alice, TIER.CONFORT, 42n)).to.be.revertedWithCustomError(pass, "UnknownEvent");
      await time.increaseTo(date);
      await expect(buy(pass, alice, TIER.CONFORT)).to.be.revertedWithCustomError(pass, "EventNotTradable");
    });
  });

  describe("Contrainte 2 : échanges entre utilisateurs", function () {
    it("échange 1 Premium contre 2 Confort, à valeur égale", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await expect(pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]))
        .to.emit(pass, "SwapProposed")
        .withArgs(1n, bob.address, alice.address);
      await expect(pass.connect(alice).acceptSwap(1n)).to.emit(pass, "SwapAccepted").withArgs(1n);
      expect(await pass.ownerOf(3n)).to.equal(alice.address);
      expect(await pass.ownerOf(1n)).to.equal(bob.address);
      expect(await pass.ownerOf(2n)).to.equal(bob.address);
      expect((await pass.getSwap(1n)).open).to.equal(false);
    });

    it("refuse un échange de valeurs différentes", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await expect(pass.connect(bob).proposeSwap(alice.address, [3n], [1n]))
        .to.be.revertedWithCustomError(pass, "UnequalSwapValue")
        .withArgs(PRICE[2], PRICE[1]);
    });

    it("refuse les échanges vides, trop longs ou avec soi-même", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      const p = pass.connect(bob);
      for (const [offered, requested] of [
        [[], [1n]],
        [[3n], []],
        [[3n, 3n, 3n, 3n, 3n], [1n]],
        [[3n], [1n, 1n, 1n, 1n, 1n]],
      ]) {
        await expect(p.proposeSwap(alice.address, offered, requested)).to.be.revertedWithCustomError(
          pass,
          "InvalidSwap",
        );
      }
      await expect(p.proposeSwap(bob.address, [3n], [3n])).to.be.revertedWithCustomError(pass, "CannotTradeWithSelf");
    });

    it("refuse de proposer ou de demander le billet de quelqu'un d'autre", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await expect(pass.connect(carol).proposeSwap(alice.address, [3n], [1n, 2n]))
        .to.be.revertedWithCustomError(pass, "NotTicketOwner")
        .withArgs(3n);
      await expect(pass.connect(bob).proposeSwap(carol.address, [3n], [1n, 2n]))
        .to.be.revertedWithCustomError(pass, "NotTicketOwner")
        .withArgs(1n);
    });

    it("ne se laisse pas tromper par un billet compté deux fois", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      // Alice fait passer le billet 1 pour deux billets Confort afin d'obtenir un Premium.
      await pass.connect(alice).proposeSwap(bob.address, [1n, 1n], [3n]);
      await expect(pass.connect(bob).acceptSwap(1n)).to.be.revertedWithCustomError(pass, "ERC721IncorrectOwner");
      expect(await pass.ownerOf(3n)).to.equal(bob.address);
    });

    it("réserve l'acceptation à la contrepartie, une seule fois", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await expect(pass.connect(carol).acceptSwap(1n)).to.be.revertedWithCustomError(pass, "NotSwapParty");
      await pass.connect(alice).acceptSwap(1n);
      await expect(pass.connect(alice).acceptSwap(1n)).to.be.revertedWithCustomError(pass, "UnknownSwap");
    });

    it("fait expirer une proposition après 24 heures", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await time.increase(DAY + 1);
      await expect(pass.connect(alice).acceptSwap(1n)).to.be.revertedWithCustomError(pass, "SwapExpired");
    });

    it("revérifie la possession au moment de l'acceptation", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await pass.connect(bob).listTicket(3n, PRICE[2], NOBODY);
      await pass.connect(carol).buyListedTicket(3n, { value: PRICE[2] });
      await expect(pass.connect(alice).acceptSwap(1n))
        .to.be.revertedWithCustomError(pass, "NotTicketOwner")
        .withArgs(3n);
    });

    it("laisse les deux parties, et elles seules, annuler", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await expect(pass.connect(carol).cancelSwap(1n)).to.be.revertedWithCustomError(pass, "NotSwapParty");
      await expect(pass.connect(bob).cancelSwap(1n)).to.emit(pass, "SwapCancelled").withArgs(1n);
      await expect(pass.connect(alice).cancelSwap(2n)).to.emit(pass, "SwapCancelled").withArgs(2n);
      await expect(pass.connect(bob).cancelSwap(1n)).to.be.revertedWithCustomError(pass, "UnknownSwap");
      await expect(pass.getSwap(77n)).to.be.revertedWithCustomError(pass, "UnknownSwap");
    });
  });

  describe("Contrainte 2 : revente plafonnée", function () {
    it("revend au prix d'origine et crédite le vendeur", async function () {
      const { pass, alice, carol } = await loadFixture(withTickets);
      await expect(pass.connect(alice).listTicket(1n, PRICE[1], NOBODY))
        .to.emit(pass, "TicketListed")
        .withArgs(1n, PRICE[1], NOBODY);
      await expect(pass.connect(carol).buyListedTicket(1n, { value: PRICE[1] }))
        .to.emit(pass, "TicketResold")
        .withArgs(1n, alice.address, carol.address, PRICE[1]);
      expect(await pass.ownerOf(1n)).to.equal(carol.address);
      expect(await pass.credits(alice.address)).to.equal(PRICE[1]);
      expect((await pass.getTicket(1n)).listing.active).to.equal(false);

      await expect(pass.connect(alice).withdrawCredits()).to.changeEtherBalance(ethers, alice, PRICE[1]);
      await expect(pass.connect(alice).withdrawCredits()).to.be.revertedWithCustomError(pass, "NothingToWithdraw");
    });

    it("interdit la spéculation : prix supérieur à la valeur faciale", async function () {
      const { pass, alice } = await loadFixture(withTickets);
      await expect(pass.connect(alice).listTicket(1n, PRICE[1] + 1n, NOBODY))
        .to.be.revertedWithCustomError(pass, "PriceAboveFaceValue")
        .withArgs(PRICE[1] + 1n, PRICE[1]);
    });

    it("permet un don réservé à une personne", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(alice).listTicket(1n, 0n, carol.address);
      await expect(pass.connect(bob).buyListedTicket(1n))
        .to.be.revertedWithCustomError(pass, "ReservedListing")
        .withArgs(carol.address);
      await pass.connect(carol).buyListedTicket(1n);
      expect(await pass.ownerOf(1n)).to.equal(carol.address);
    });

    it("contrôle le montant, l'annonce et l'identité de l'acheteur", async function () {
      const { pass, alice, carol } = await loadFixture(withTickets);
      await expect(pass.connect(carol).buyListedTicket(1n)).to.be.revertedWithCustomError(pass, "NotListed");
      await expect(pass.connect(alice).listTicket(1n, 0n, alice.address)).to.be.revertedWithCustomError(
        pass,
        "CannotTradeWithSelf",
      );
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await expect(pass.connect(carol).buyListedTicket(1n, { value: 1n })).to.be.revertedWithCustomError(
        pass,
        "WrongPayment",
      );
      await expect(
        pass.connect(alice).buyListedTicket(1n, { value: PRICE[1] }),
      ).to.be.revertedWithCustomError(pass, "CannotTradeWithSelf");
    });

    it("retire une annonce", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await expect(pass.connect(alice).cancelListing(1n)).to.be.revertedWithCustomError(pass, "NotListed");
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await expect(pass.connect(bob).cancelListing(1n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
      await expect(pass.connect(alice).cancelListing(1n)).to.emit(pass, "ListingCancelled").withArgs(1n);
      expect((await pass.getTicket(1n)).listing.active).to.equal(false);
    });

    it("bloque tous les transferts ERC-721 directs", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      const p = pass.connect(alice);
      const calls = [
        () => p.transferFrom(alice.address, bob.address, 1n),
        () => p["safeTransferFrom(address,address,uint256)"](alice.address, bob.address, 1n),
        () => p["safeTransferFrom(address,address,uint256,bytes)"](alice.address, bob.address, 1n, "0x"),
        () => p.approve(bob.address, 1n),
        () => p.setApprovalForAll(bob.address, true),
      ];
      for (const call of calls) await expect(call()).to.be.revertedWithCustomError(pass, "DirectTransferDisabled");
    });
  });

  describe("Contrainte 2 : conversion entre niveaux", function () {
    it("fusionne 2 Confort en 1 Premium et met à jour les places", async function () {
      const { pass, alice } = await loadFixture(withTickets);
      const before = (await pass.eventInfo(1n)).remaining;
      await expect(pass.connect(alice).mergeTickets(1n, 2n))
        .to.emit(pass, "TicketsMerged")
        .withArgs(1n, 2n, 4n, alice.address);
      expect(await pass.balanceOf(alice.address)).to.equal(1n);
      expect((await pass.getTicket(4n)).tier).to.equal(TIER.PREMIUM);
      const after = (await pass.eventInfo(1n)).remaining;
      expect(after[1]).to.equal(before[1] + 2n);
      expect(after[2]).to.equal(before[2] - 1n);
      await expect(pass.ownerOf(1n)).to.be.revertedWithCustomError(pass, "ERC721NonexistentToken");
    });

    it("divise 1 Premium en 2 Confort", async function () {
      const { pass, bob } = await loadFixture(withTickets);
      await expect(pass.connect(bob).splitTicket(3n))
        .to.emit(pass, "TicketSplit")
        .withArgs(3n, 4n, 5n, bob.address);
      const tickets = await pass.ticketsOf(bob.address);
      expect(tickets.map((t) => t.tier)).to.deep.equal([TIER.CONFORT, TIER.CONFORT]);
    });

    it("refuse les fusions incohérentes", async function () {
      const { pass, alice } = await loadFixture(withTickets);
      const p = pass.connect(alice);
      await buy(pass, alice, TIER.DECOUVERTE); // billet 4, autre niveau
      await time.increase(COOLDOWN);
      await buy(pass, alice, TIER.CONFORT, 2n); // billet 5, autre événement
      await time.increase(LOCK);
      for (const [a, b] of [[1n, 1n], [1n, 4n], [1n, 5n]]) {
        await expect(p.mergeTickets(a, b)).to.be.revertedWithCustomError(pass, "TicketsNotMergeable");
      }
      await expect(p.mergeTickets(1n, 3n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
    });

    it("refuse de dépasser Premium ou de diviser Découverte", async function () {
      const { pass, alice, carol } = await loadFixture(deploy);
      await buyMany(pass, alice, [TIER.PREMIUM, TIER.PREMIUM]);
      await buyMany(pass, carol, [TIER.DECOUVERTE]);
      await expect(pass.connect(alice).mergeTickets(1n, 2n)).to.be.revertedWithCustomError(pass, "TierNotConvertible");
      await expect(pass.connect(carol).splitTicket(3n)).to.be.revertedWithCustomError(pass, "TierNotConvertible");
    });

    it("refuse une conversion vers un niveau complet", async function () {
      const { pass, organizer, alice, bob, date } = await loadFixture(deploy);
      await pass.connect(organizer).createEvent("Petit gala", "Le Studio", date, [2, 1, 1], DOCS, METAS);
      await buy(pass, bob, TIER.CONFORT, 3n);
      await buy(pass, alice, TIER.DECOUVERTE, 3n);
      await time.increase(COOLDOWN);
      await buy(pass, alice, TIER.DECOUVERTE, 3n);
      await time.increase(LOCK);
      await expect(pass.connect(alice).mergeTickets(2n, 3n))
        .to.be.revertedWithCustomError(pass, "SoldOut")
        .withArgs(3n, TIER.CONFORT);
    });
  });

  describe("Contrainte 3 : limite de 4 billets", function () {
    it("refuse un cinquième achat", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await buyMany(pass, alice, Array(4).fill(TIER.DECOUVERTE));
      await expect(buy(pass, alice, TIER.DECOUVERTE))
        .to.be.revertedWithCustomError(pass, "TicketLimitExceeded")
        .withArgs(alice.address);
      expect(await pass.balanceOf(alice.address)).to.equal(4n);
    });

    it("refuse aussi un cinquième billet par revente, division ou échange", async function () {
      const { pass, alice, bob } = await loadFixture(deploy);
      await buyMany(pass, alice, [TIER.DECOUVERTE, TIER.DECOUVERTE, TIER.DECOUVERTE, TIER.CONFORT]);
      await buyMany(pass, bob, [TIER.DECOUVERTE, TIER.DECOUVERTE]);
      await pass.connect(bob).listTicket(5n, PRICE[0], NOBODY);
      await expect(
        pass.connect(alice).buyListedTicket(5n, { value: PRICE[0] }),
      ).to.be.revertedWithCustomError(pass, "TicketLimitExceeded");
      await expect(pass.connect(alice).splitTicket(4n)).to.be.revertedWithCustomError(pass, "TicketLimitExceeded");
      await pass.connect(bob).proposeSwap(alice.address, [5n, 6n], [4n]);
      await expect(pass.connect(alice).acceptSwap(1n))
        .to.be.revertedWithCustomError(pass, "TicketLimitExceeded")
        .withArgs(alice.address);
    });

    it("applique la limite au proposeur de l'échange", async function () {
      const { pass, alice, bob } = await loadFixture(deploy);
      await buyMany(pass, alice, [TIER.DECOUVERTE, TIER.DECOUVERTE, TIER.DECOUVERTE, TIER.CONFORT]);
      await buyMany(pass, bob, [TIER.DECOUVERTE, TIER.DECOUVERTE]);
      await pass.connect(alice).proposeSwap(bob.address, [4n], [5n, 6n]);
      await expect(pass.connect(bob).acceptSwap(1n))
        .to.be.revertedWithCustomError(pass, "TicketLimitExceeded")
        .withArgs(alice.address);
    });

    it("accepte un échange un contre un avec 4 billets chacun", async function () {
      const { pass, alice, bob } = await loadFixture(deploy);
      await buyMany(pass, alice, Array(4).fill(TIER.DECOUVERTE));
      await buyMany(pass, bob, Array(4).fill(TIER.DECOUVERTE));
      await pass.connect(alice).proposeSwap(bob.address, [1n], [5n]);
      await pass.connect(bob).acceptSwap(1n);
      expect(await pass.balanceOf(alice.address)).to.equal(4n);
      expect(await pass.balanceOf(bob.address)).to.equal(4n);
    });
  });

  describe("Contrainte 4 : cooldown de 5 minutes", function () {
    it("bloque juste avant 5 minutes et autorise à 5 minutes exactement", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await buy(pass, alice, TIER.DECOUVERTE);
      const start = await time.latest();
      await time.setNextBlockTimestamp(start + COOLDOWN - 1);
      await expect(buy(pass, alice, TIER.DECOUVERTE))
        .to.be.revertedWithCustomError(pass, "CooldownActive")
        .withArgs(alice.address, start + COOLDOWN);
      await time.setNextBlockTimestamp(start + COOLDOWN);
      await buy(pass, alice, TIER.DECOUVERTE);
      expect(await pass.lastActionAt(alice.address)).to.equal(start + COOLDOWN);
    });

    it("indique le temps restant", async function () {
      const { pass, alice } = await loadFixture(deploy);
      expect(await pass.cooldownRemaining(alice.address)).to.equal(0n);
      await buy(pass, alice, TIER.DECOUVERTE);
      expect(await pass.cooldownRemaining(alice.address)).to.equal(COOLDOWN);
      await time.increase(COOLDOWN - 1);
      expect(await pass.cooldownRemaining(alice.address)).to.equal(1n);
      await time.increase(1);
      expect(await pass.cooldownRemaining(alice.address)).to.equal(0n);
    });

    it("est propre à chaque utilisateur", async function () {
      const { pass, alice, bob } = await loadFixture(deploy);
      await buy(pass, alice, TIER.DECOUVERTE);
      await buy(pass, bob, TIER.DECOUVERTE);
      expect(await pass.balanceOf(bob.address)).to.equal(1n);
    });

    it("s'applique à la revente, à la fusion et à la division", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await pass.connect(bob).listTicket(3n, PRICE[2], NOBODY);
      await buy(pass, alice, TIER.DECOUVERTE);
      await buy(pass, bob, TIER.DECOUVERTE);
      await expect(
        pass.connect(alice).buyListedTicket(3n, { value: PRICE[2] }),
      ).to.be.revertedWithCustomError(pass, "CooldownActive");
      await expect(pass.connect(alice).mergeTickets(1n, 2n)).to.be.revertedWithCustomError(pass, "CooldownActive");
      await expect(pass.connect(bob).splitTicket(3n)).to.be.revertedWithCustomError(pass, "CooldownActive");
    });

    it("s'applique aux deux parties d'un échange", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await pass.connect(bob).proposeSwap(alice.address, [3n], [1n, 2n]);
      await buy(pass, bob, TIER.DECOUVERTE);
      await expect(pass.connect(alice).acceptSwap(1n))
        .to.be.revertedWithCustomError(pass, "CooldownActive")
        .withArgs(bob.address, (n) => n > 0n);
      await time.increase(COOLDOWN);
      await buy(pass, alice, TIER.DECOUVERTE);
      await expect(pass.connect(alice).acceptSwap(1n))
        .to.be.revertedWithCustomError(pass, "CooldownActive")
        .withArgs(alice.address, (n) => n > 0n);
      await time.increase(COOLDOWN);
      await pass.connect(alice).acceptSwap(1n);
      const now = await time.latest();
      expect(await pass.lastActionAt(alice.address)).to.equal(now);
      expect(await pass.lastActionAt(bob.address)).to.equal(now);
    });
  });

  describe("Contrainte 4 : verrou de 10 minutes après acquisition", function () {
    it("bloque juste avant 10 minutes et autorise à 10 minutes exactement", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await buy(pass, alice, TIER.CONFORT);
      const start = await time.latest();
      await time.setNextBlockTimestamp(start + LOCK - 1);
      await expect(pass.connect(alice).listTicket(1n, PRICE[1], NOBODY))
        .to.be.revertedWithCustomError(pass, "TicketLocked")
        .withArgs(1n, start + LOCK);
      await time.setNextBlockTimestamp(start + LOCK);
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
    });

    it("bloque aussi l'échange et la conversion", async function () {
      const { pass, alice, bob } = await loadFixture(withTickets);
      await buy(pass, bob, TIER.PREMIUM); // billet 4, verrouillé
      await time.increase(COOLDOWN);
      await expect(pass.connect(bob).splitTicket(4n)).to.be.revertedWithCustomError(pass, "TicketLocked");
      await expect(
        pass.connect(alice).proposeSwap(bob.address, [1n, 2n], [4n]),
      ).to.be.revertedWithCustomError(pass, "TicketLocked");
    });

    it("est réactivé par une revente et par une conversion", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await pass.connect(carol).buyListedTicket(1n, { value: PRICE[1] });
      await expect(pass.connect(carol).listTicket(1n, PRICE[1], NOBODY)).to.be.revertedWithCustomError(
        pass,
        "TicketLocked",
      );
      await pass.connect(bob).splitTicket(3n);
      await expect(pass.connect(bob).listTicket(4n, 0n, NOBODY)).to.be.revertedWithCustomError(pass, "TicketLocked");
    });
  });

  describe("Contrainte 5 : métadonnées et IPFS", function () {
    it("fait pointer tokenURI vers le fichier IPFS du niveau", async function () {
      const { pass } = await loadFixture(withTickets);
      expect(await pass.tokenURI(1n)).to.equal("ipfs://bafyMetaConfort");
      expect(await pass.tokenURI(3n)).to.equal("ipfs://bafyMetaPremium");
      await expect(pass.tokenURI(99n)).to.be.revertedWithCustomError(pass, "ERC721NonexistentToken");
    });

    it("produit un JSON valide avec tous les champs demandés", async function () {
      const { pass, alice } = await loadFixture(deploy);
      await buy(pass, alice, TIER.CONFORT);
      const now = String(await time.latest());
      const json = JSON.parse(await pass.metadataJSON(1n));
      expect(json).to.include({
        name: "Nuit du Jazz #1",
        type: "Confort",
        value: PRICE[1].toString(),
        hash: "bafyDocConfort",
        metadata: "bafyMetaConfort",
        createdAt: now,
        lastTransferAt: now,
        venue: "Le Petit Théâtre",
      });
      expect(json.previousOwners).to.deep.equal([]);
    });

    it("tient à jour les anciens propriétaires et la date de transfert", async function () {
      const { pass, alice, bob, carol } = await loadFixture(withTickets);
      const created = (await pass.getTicket(1n)).createdAt;
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await pass.connect(carol).buyListedTicket(1n, { value: PRICE[1] });
      await time.increase(LOCK);
      await pass.connect(carol).listTicket(1n, PRICE[1], NOBODY);
      await pass.connect(bob).buyListedTicket(1n, { value: PRICE[1] });
      const json = JSON.parse(await pass.metadataJSON(1n));
      expect(json.previousOwners).to.deep.equal([alice.address, carol.address]);
      expect(json.createdAt).to.equal(created.toString());
      expect(json.lastTransferAt).to.equal(String(await time.latest()));
    });

    it("échappe les caractères spéciaux du nom", async function () {
      const { pass, admin, date } = await loadFixture(deploy);
      await pass.createEvent('Le "Grand" soir\\', "L'Usine", date, [1, 1, 1], DOCS, METAS);
      await buy(pass, admin, TIER.DECOUVERTE, 3n);
      expect(JSON.parse(await pass.metadataJSON(1n)).name).to.equal('Le "Grand" soir\\ #1');
    });
  });

  describe("Entrée dans la salle", function () {
    it("valide puis détruit un billet présenté par son détenteur", async function () {
      const { pass, organizer, alice, date } = await loadFixture(withTickets);
      await time.increaseTo(date - BigInt(HOUR));
      await expect(pass.connect(alice).presentTicket(1n)).to.emit(pass, "TicketPresented");
      await expect(pass.connect(organizer).checkIn(1n))
        .to.emit(pass, "TicketCheckedIn")
        .withArgs(1n, 1n, alice.address);
      await expect(pass.connect(organizer).checkIn(1n)).to.be.revertedWithCustomError(pass, "ERC721NonexistentToken");
      expect(await pass.balanceOf(alice.address)).to.equal(1n);
    });

    it("refuse un billet non présenté ou présenté depuis plus de 15 minutes", async function () {
      const { pass, organizer, alice, date } = await loadFixture(withTickets);
      await time.increaseTo(date - BigInt(HOUR));
      await expect(pass.connect(organizer).checkIn(1n)).to.be.revertedWithCustomError(pass, "TicketNotPresented");
      await pass.connect(alice).presentTicket(1n);
      await time.increase(15 * MINUTE + 1);
      await expect(pass.connect(organizer).checkIn(1n)).to.be.revertedWithCustomError(pass, "TicketNotPresented");
    });

    it("annule la présentation si le billet est revendu", async function () {
      const { pass, organizer, alice, carol, date } = await loadFixture(withTickets);
      await time.increaseTo(date - BigInt(HOUR));
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await pass.connect(alice).presentTicket(1n);
      await pass.connect(carol).buyListedTicket(1n, { value: PRICE[1] });
      await expect(pass.connect(organizer).checkIn(1n)).to.be.revertedWithCustomError(pass, "TicketNotPresented");
      // Le verrou d'acquisition n'empêche pas la nouvelle détentrice d'entrer.
      await pass.connect(carol).presentTicket(1n);
      await pass.connect(organizer).checkIn(1n);
    });

    it("vérifie les horaires et les identités", async function () {
      const { pass, admin, alice, bob, date } = await loadFixture(withTickets);
      await expect(pass.connect(alice).presentTicket(1n)).to.be.revertedWithCustomError(pass, "DoorsClosed");
      await time.increaseTo(date - BigInt(HOUR));
      await expect(pass.connect(bob).presentTicket(1n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
      await pass.connect(alice).presentTicket(1n);
      await expect(pass.connect(admin).checkIn(1n)).to.be.revertedWithCustomError(pass, "NotEventOrganizer");
      await time.increaseTo(date + BigInt(12 * HOUR));
      await expect(pass.connect(alice).presentTicket(1n)).to.be.revertedWithCustomError(pass, "DoorsClosed");
    });
  });

  describe("Annulation, remboursement et recette", function () {
    it("rembourse chaque détenteur, même après revente et conversion", async function () {
      const { pass, organizer, alice, bob, carol } = await loadFixture(withTickets);
      await pass.connect(alice).listTicket(1n, PRICE[1], NOBODY);
      await pass.connect(carol).buyListedTicket(1n, { value: PRICE[1] });
      await pass.connect(bob).splitTicket(3n);
      await expect(pass.connect(organizer).cancelEvent(1n)).to.emit(pass, "EventCancelled").withArgs(1n);

      await expect(pass.connect(carol).refundTicket(1n)).to.changeEtherBalance(ethers, carol, PRICE[1]);
      await pass.connect(alice).refundTicket(2n);
      await pass.connect(bob).refundTicket(4n);
      await pass.connect(bob).refundTicket(5n);
      expect((await pass.eventInfo(1n)).escrow).to.equal(0n);
      expect(await pass.totalSupply()).to.equal(0n);
      // Il ne reste dans le contrat que la vente d'Alice, qu'elle peut retirer.
      expect(await ethers.provider.getBalance(pass)).to.equal(await pass.credits(alice.address));
    });

    it("refuse un remboursement non dû", async function () {
      const { pass, organizer, alice, bob } = await loadFixture(withTickets);
      await expect(pass.connect(alice).refundTicket(1n)).to.be.revertedWithCustomError(pass, "EventNotCancelled");
      await pass.connect(organizer).cancelEvent(1n);
      await expect(pass.connect(bob).refundTicket(1n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
      await pass.connect(alice).refundTicket(1n);
      await expect(pass.connect(alice).refundTicket(1n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
    });

    it("encadre l'annulation", async function () {
      const { pass, organizer, alice, date } = await loadFixture(withTickets);
      await expect(pass.connect(alice).cancelEvent(1n)).to.be.revertedWithCustomError(pass, "NotEventOrganizer");
      await pass.connect(organizer).cancelEvent(1n);
      await expect(pass.connect(organizer).cancelEvent(1n)).to.be.revertedWithCustomError(pass, "EventNotTradable");
      await expect(buy(pass, alice, TIER.DECOUVERTE)).to.be.revertedWithCustomError(pass, "EventNotTradable");
      await expect(pass.connect(alice).presentTicket(1n)).to.be.revertedWithCustomError(pass, "DoorsClosed");
      await time.increaseTo(date - BigInt(6 * HOUR));
      await expect(pass.connect(organizer).cancelEvent(2n)).to.be.revertedWithCustomError(pass, "DoorsAlreadyOpen");
    });

    it("ne verse la recette qu'après l'événement, une seule fois", async function () {
      const { pass, organizer, alice, date } = await loadFixture(withTickets);
      const p = pass.connect(organizer);
      await expect(pass.connect(alice).withdrawProceeds(1n)).to.be.revertedWithCustomError(pass, "NotEventOrganizer");
      await expect(p.withdrawProceeds(1n)).to.be.revertedWithCustomError(pass, "EventNotFinished");
      await time.increaseTo(date + BigInt(12 * HOUR));
      await expect(p.withdrawProceeds(1n)).to.changeEtherBalance(ethers, organizer, PRICE[1] * 2n + PRICE[2]);
      await expect(p.withdrawProceeds(1n)).to.be.revertedWithCustomError(pass, "AlreadyPaidOut");
    });

    it("ne verse rien à l'organisateur d'un événement annulé", async function () {
      const { pass, organizer, date } = await loadFixture(withTickets);
      await pass.connect(organizer).cancelEvent(1n);
      await time.increaseTo(date + BigInt(12 * HOUR));
      await expect(pass.connect(organizer).withdrawProceeds(1n)).to.be.revertedWithCustomError(
        pass,
        "EventNotFinished",
      );
    });

    it("libère le quota en détruisant un billet périmé", async function () {
      const { pass, organizer, alice, bob, date } = await loadFixture(withTickets);
      await expect(pass.connect(alice).discardExpired(1n)).to.be.revertedWithCustomError(pass, "EventNotFinished");
      await time.increaseTo(date + BigInt(12 * HOUR));
      await expect(pass.connect(bob).discardExpired(1n)).to.be.revertedWithCustomError(pass, "NotTicketOwner");
      await expect(pass.connect(alice).discardExpired(1n))
        .to.emit(pass, "TicketDiscarded")
        .withArgs(1n, alice.address);
      expect(await pass.balanceOf(alice.address)).to.equal(1n);
      await pass.connect(organizer).withdrawProceeds(1n);
    });

    it("annule tout si le destinataire refuse le paiement", async function () {
      const { pass, organizer } = await loadFixture(deploy);
      const wallet = await ethers.deployContract("RejectEther", [await pass.getAddress()]);
      await wallet.buy(1n, { value: PRICE[0] });
      await pass.connect(organizer).cancelEvent(1n);
      await expect(wallet.refund(1n)).to.be.revertedWithCustomError(pass, "PaymentFailed");
      expect(await pass.ownerOf(1n)).to.equal(await wallet.getAddress());
    });
  });

  describe("Invariants sur une suite d'actions pseudo-aléatoire", function () {
    it("conserve la limite, les places et le séquestre", async function () {
      this.timeout(120_000);
      const { pass, organizer, alice, bob, carol, date } = await loadFixture(deploy);
      await pass.connect(organizer).createEvent("Marathon", "Le Dôme", date, [12, 8, 4], DOCS, METAS);
      const capacityValue = 12n * PRICE[0] + 8n * PRICE[1] + 4n * PRICE[2];
      const users = [alice, bob, carol];
      let seed = 20261228;
      const random = (n) => {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        return (seed >> 8) % n;
      };
      const done = { buy: 0, merge: 0, split: 0, resale: 0, swap: 0 };

      for (let step = 0; step < 150; step++) {
        const user = users[random(3)];
        const other = users[(users.indexOf(user) + 1 + random(2)) % 3];
        const mine = await pass.ticketsOf(user.address);
        const theirs = await pass.ticketsOf(other.address);
        const action = ["buy", "merge", "split", "resale", "swap"][random(5)];
        try {
          if (action === "buy") await buy(pass, user, BigInt(random(3)), 3n);
          if (action === "merge") await pass.connect(user).mergeTickets(mine[0].id, mine[1].id);
          if (action === "split") await pass.connect(user).splitTicket(mine[random(mine.length)].id);
          if (action === "resale") {
            const t = mine[random(mine.length)];
            await pass.connect(user).listTicket(t.id, t.value, NOBODY);
            await pass.connect(other).buyListedTicket(t.id, { value: t.value });
          }
          if (action === "swap") {
            await pass.connect(user).proposeSwap(other.address, [mine[0].id], [theirs[0].id]);
            await pass.connect(other).acceptSwap(await pass.swapCount());
          }
          done[action]++;
        } catch {
          // Refus attendu : le tirage ne respecte pas toujours les règles. Les invariants sont vérifiés ensuite.
        }

        const e = await pass.eventInfo(3n);
        const supply = Number(await pass.totalSupply());
        let circulating = 0n;
        const counts = [0n, 0n, 0n];
        for (let i = 0; i < supply; i++) {
          const t = await pass.getTicket(await pass.tokenByIndex(i));
          circulating += t.value;
          counts[Number(t.tier)]++;
        }
        for (const u of users) expect(await pass.balanceOf(u.address)).to.be.at.most(4n);
        expect(counts.map((c, i) => c + e.remaining[i])).to.deep.equal([12n, 8n, 4n]);
        expect(e.escrow).to.equal(circulating);
        expect(e.escrow).to.be.at.most(capacityValue);
        await time.increase(1 + random(12) * MINUTE);
      }
      for (const [action, count] of Object.entries(done)) expect(count, action).to.be.greaterThan(0);
    });
  });
});
