// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title FairPass - billetterie anti-spéculation pour un réseau de salles indépendantes
/// @notice Chaque billet est un NFT d'un niveau donné (Découverte, Confort, Premium).
///         Le contrat plafonne la revente au prix d'origine, limite chaque adresse à
///         4 billets, et ralentit les robots avec un cooldown et un verrou.
/// @dev Invariants :
///      1. balanceOf(adresse) <= MAX_TICKETS
///      2. billets en circulation + places restantes = capacité, par événement et par niveau
///         (tant qu'aucun billet n'est utilisé, remboursé ou détruit)
///      3. le séquestre d'un événement couvre toujours la valeur de ses billets en circulation
contract FairPass is ERC721Enumerable, AccessControl, ReentrancyGuard {
    using Strings for uint256;
    using Strings for address;

    // --------------------------------------------------------------------- Types

    enum Tier {
        Decouverte,
        Confort,
        Premium
    }

    struct EventInfo {
        string name;
        string venue;
        address organizer;
        uint64 date;
        bool cancelled;
        bool paidOut;
        uint256 escrow;
        uint32[3] remaining; // places encore disponibles, par niveau
        string[3] documentCid; // visuel du billet sur IPFS, par niveau
        string[3] metadataCid; // JSON de métadonnées sur IPFS, par niveau
    }

    struct Ticket {
        uint256 eventId;
        Tier tier;
        uint64 createdAt;
        uint64 lastTransferAt;
        uint64 lockedUntil;
        uint64 presentedUntil;
    }

    struct TicketView {
        uint256 id;
        address owner;
        uint256 eventId;
        Tier tier;
        uint256 value;
        uint64 createdAt;
        uint64 lastTransferAt;
        uint64 lockedUntil;
        uint64 presentedUntil;
        address[] previousOwners;
        Listing listing;
    }

    struct Listing {
        bool active;
        uint256 price;
        address reservedFor; // address(0) : ouvert à tous
    }

    struct Swap {
        address proposer;
        address counterparty;
        uint64 expiresAt;
        bool open;
        uint256[] offered;
        uint256[] requested;
    }

    // --------------------------------------------------------------- Règles métier

    bytes32 public constant ORGANIZER_ROLE = keccak256("ORGANIZER_ROLE");

    uint256 public constant MAX_TICKETS = 4;
    uint256 public constant COOLDOWN = 5 minutes;
    uint256 public constant ACQUISITION_LOCK = 10 minutes;
    uint256 public constant SWAP_VALIDITY = 1 days;
    uint256 public constant PRESENTATION_VALIDITY = 15 minutes;
    uint256 public constant DOORS_BEFORE = 6 hours;
    uint256 public constant EVENT_DURATION = 12 hours;

    // ------------------------------------------------------------------- Stockage

    uint256 public eventCount;
    uint256 public swapCount;
    uint256 private _nextTicketId = 1;

    mapping(uint256 eventId => EventInfo) private _events;
    mapping(uint256 ticketId => Ticket) private _tickets;
    mapping(uint256 ticketId => address[]) private _previousOwners;
    mapping(uint256 ticketId => Listing) private _listings;
    mapping(uint256 swapId => Swap) private _swaps;

    /// @notice Date de la dernière transaction soumise au cooldown, par utilisateur.
    mapping(address user => uint256) public lastActionAt;
    /// @notice Sommes à retirer (ventes entre particuliers).
    mapping(address user => uint256) public credits;

    // ----------------------------------------------------------------- Événements

    event EventCreated(uint256 indexed eventId, address indexed organizer, string name, uint64 date);
    event EventCancelled(uint256 indexed eventId);
    event EventPaidOut(uint256 indexed eventId, uint256 amount);
    event TicketPurchased(uint256 indexed ticketId, uint256 indexed eventId, address indexed buyer, Tier tier);
    event TicketListed(uint256 indexed ticketId, uint256 price, address reservedFor);
    event ListingCancelled(uint256 indexed ticketId);
    event TicketResold(uint256 indexed ticketId, address indexed seller, address indexed buyer, uint256 price);
    event SwapProposed(uint256 indexed swapId, address indexed proposer, address indexed counterparty);
    event SwapAccepted(uint256 indexed swapId);
    event SwapCancelled(uint256 indexed swapId);
    event TicketsMerged(uint256 burnedA, uint256 burnedB, uint256 indexed newTicketId, address indexed owner);
    event TicketSplit(uint256 indexed burned, uint256 newTicketA, uint256 newTicketB, address indexed owner);
    event TicketPresented(uint256 indexed ticketId, uint64 until);
    event TicketCheckedIn(uint256 indexed ticketId, uint256 indexed eventId, address indexed holder);
    event TicketRefunded(uint256 indexed ticketId, address indexed holder, uint256 amount);
    event TicketDiscarded(uint256 indexed ticketId, address indexed holder);
    event CreditsWithdrawn(address indexed user, uint256 amount);

    // -------------------------------------------------------------------- Erreurs

    error UnknownEvent(uint256 eventId);
    error UnknownSwap(uint256 swapId);
    error InvalidEventDate();
    error EmptyField();
    error NotEventOrganizer();
    error EventNotTradable(uint256 eventId);
    error EventNotCancelled(uint256 eventId);
    error EventNotFinished(uint256 eventId);
    error AlreadyPaidOut(uint256 eventId);
    error DoorsAlreadyOpen();
    error DoorsClosed();
    error SoldOut(uint256 eventId, Tier tier);
    error WrongPayment(uint256 expected, uint256 received);
    error TicketLimitExceeded(address user);
    error CooldownActive(address user, uint256 availableAt);
    error TicketLocked(uint256 ticketId, uint256 lockedUntil);
    error NotTicketOwner(uint256 ticketId);
    error PriceAboveFaceValue(uint256 price, uint256 faceValue);
    error NotListed(uint256 ticketId);
    error ReservedListing(address reservedFor);
    error CannotTradeWithSelf();
    error InvalidSwap();
    error UnequalSwapValue(uint256 offered, uint256 requested);
    error SwapExpired(uint256 swapId);
    error NotSwapParty();
    error TicketsNotMergeable();
    error TierNotConvertible(Tier tier);
    error TicketNotPresented(uint256 ticketId);
    error NothingToWithdraw();
    error PaymentFailed();
    error DirectTransferDisabled();

    constructor(address admin) ERC721("FairPass", "FAIR") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ORGANIZER_ROLE, admin);
    }

    // ------------------------------------------------------ Gestion des événements

    /// @notice Crée un événement. Les visuels et les métadonnées sont déjà sur IPFS.
    function createEvent(
        string calldata name_,
        string calldata venue,
        uint64 date,
        uint32[3] calldata capacity,
        string[3] calldata documentCid,
        string[3] calldata metadataCid
    ) external onlyRole(ORGANIZER_ROLE) returns (uint256 eventId) {
        if (date <= block.timestamp + DOORS_BEFORE) revert InvalidEventDate();
        if (bytes(name_).length == 0 || bytes(venue).length == 0) revert EmptyField();

        eventId = ++eventCount;
        EventInfo storage e = _events[eventId];
        e.name = name_;
        e.venue = venue;
        e.organizer = msg.sender;
        e.date = date;
        for (uint256 i = 0; i < 3; ++i) {
            if (bytes(documentCid[i]).length == 0 || bytes(metadataCid[i]).length == 0) revert EmptyField();
            e.remaining[i] = capacity[i];
            e.documentCid[i] = documentCid[i];
            e.metadataCid[i] = metadataCid[i];
        }
        emit EventCreated(eventId, msg.sender, name_, date);
    }

    /// @notice Annule un événement avant l'ouverture des portes. Les détenteurs peuvent se faire rembourser.
    function cancelEvent(uint256 eventId) external {
        EventInfo storage e = _organizedEvent(eventId);
        if (e.cancelled) revert EventNotTradable(eventId);
        if (block.timestamp >= e.date - DOORS_BEFORE) revert DoorsAlreadyOpen();
        e.cancelled = true;
        emit EventCancelled(eventId);
    }

    /// @notice Verse la recette à l'organisateur une fois l'événement terminé.
    function withdrawProceeds(uint256 eventId) external nonReentrant {
        EventInfo storage e = _organizedEvent(eventId);
        if (e.cancelled || block.timestamp < e.date + EVENT_DURATION) revert EventNotFinished(eventId);
        if (e.paidOut) revert AlreadyPaidOut(eventId);
        e.paidOut = true;
        uint256 amount = e.escrow;
        e.escrow = 0;
        emit EventPaidOut(eventId, amount);
        _pay(msg.sender, amount);
    }

    // -------------------------------------------------------------- Vente primaire

    /// @notice Achète un billet neuf à sa valeur faciale.
    function buyTicket(uint256 eventId, Tier tier) external payable nonReentrant returns (uint256 ticketId) {
        _requireTradable(eventId);
        _startAction(msg.sender);
        uint256 price = faceValue(tier);
        if (msg.value != price) revert WrongPayment(price, msg.value);

        _events[eventId].escrow += price;
        ticketId = _mintTicket(msg.sender, eventId, tier);
        _requireWithinLimit(msg.sender);
        emit TicketPurchased(ticketId, eventId, msg.sender, tier);
    }

    // -------------------------------------------------- Revente plafonnée et don

    /// @notice Met un billet en vente, au plus à sa valeur faciale.
    /// @param reservedFor Acheteur désigné, ou address(0). Un prix nul avec un acheteur désigné est un don.
    function listTicket(uint256 ticketId, uint256 price, address reservedFor) external {
        _requireMovable(ticketId, msg.sender);
        uint256 maximum = faceValue(_tickets[ticketId].tier);
        if (price > maximum) revert PriceAboveFaceValue(price, maximum);
        if (reservedFor == msg.sender) revert CannotTradeWithSelf();
        _listings[ticketId] = Listing(true, price, reservedFor);
        emit TicketListed(ticketId, price, reservedFor);
    }

    function cancelListing(uint256 ticketId) external {
        if (!_listings[ticketId].active) revert NotListed(ticketId);
        if (_ownerOf(ticketId) != msg.sender) revert NotTicketOwner(ticketId);
        delete _listings[ticketId];
        emit ListingCancelled(ticketId);
    }

    /// @notice Achète un billet mis en vente par un autre utilisateur.
    /// @dev Le vendeur est crédité ; il retire ses fonds avec withdrawCredits (modèle "pull").
    function buyListedTicket(uint256 ticketId) external payable nonReentrant {
        Listing memory listing = _listings[ticketId];
        if (!listing.active) revert NotListed(ticketId);
        if (listing.reservedFor != address(0) && listing.reservedFor != msg.sender) {
            revert ReservedListing(listing.reservedFor);
        }
        address seller = ownerOf(ticketId);
        if (seller == msg.sender) revert CannotTradeWithSelf();
        if (msg.value != listing.price) revert WrongPayment(listing.price, msg.value);
        _requireMovable(ticketId, seller);
        _startAction(msg.sender);

        credits[seller] += msg.value;
        _transfer(seller, msg.sender, ticketId);
        _requireWithinLimit(msg.sender);
        emit TicketResold(ticketId, seller, msg.sender, msg.value);
    }

    function withdrawCredits() external nonReentrant {
        uint256 amount = credits[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        credits[msg.sender] = 0;
        emit CreditsWithdrawn(msg.sender, amount);
        _pay(msg.sender, amount);
    }

    // --------------------------------------------------- Échange entre utilisateurs

    /// @notice Propose un échange à valeur égale, par exemple 1 Premium contre 2 Confort.
    function proposeSwap(
        address counterparty,
        uint256[] calldata offered,
        uint256[] calldata requested
    ) external returns (uint256 swapId) {
        if (counterparty == msg.sender) revert CannotTradeWithSelf();
        _checkSwap(msg.sender, counterparty, offered, requested);

        swapId = ++swapCount;
        Swap storage s = _swaps[swapId];
        s.proposer = msg.sender;
        s.counterparty = counterparty;
        s.expiresAt = uint64(block.timestamp + SWAP_VALIDITY);
        s.open = true;
        s.offered = offered;
        s.requested = requested;
        emit SwapProposed(swapId, msg.sender, counterparty);
    }

    /// @notice Accepte l'échange. Toutes les règles sont revérifiées pour les deux parties.
    function acceptSwap(uint256 swapId) external nonReentrant {
        Swap storage s = _openSwap(swapId);
        if (msg.sender != s.counterparty) revert NotSwapParty();
        if (block.timestamp > s.expiresAt) revert SwapExpired(swapId);
        address proposer = s.proposer;
        uint256[] memory offered = s.offered;
        uint256[] memory requested = s.requested;
        _checkSwap(proposer, msg.sender, offered, requested);
        _startAction(proposer);
        _startAction(msg.sender);

        s.open = false;
        // Un identifiant en double échoue ici : le billet n'appartient déjà plus à l'expéditeur.
        for (uint256 i = 0; i < offered.length; ++i) _transfer(proposer, msg.sender, offered[i]);
        for (uint256 i = 0; i < requested.length; ++i) _transfer(msg.sender, proposer, requested[i]);
        _requireWithinLimit(proposer);
        _requireWithinLimit(msg.sender);
        emit SwapAccepted(swapId);
    }

    /// @notice Annule (proposeur) ou refuse (contrepartie) un échange.
    function cancelSwap(uint256 swapId) external {
        Swap storage s = _openSwap(swapId);
        if (msg.sender != s.proposer && msg.sender != s.counterparty) revert NotSwapParty();
        s.open = false;
        emit SwapCancelled(swapId);
    }

    // ------------------------------------------------- Conversion entre niveaux

    /// @notice Fusionne 2 billets d'un même niveau en 1 billet du niveau supérieur.
    function mergeTickets(uint256 ticketA, uint256 ticketB) external nonReentrant returns (uint256 newTicketId) {
        _requireMovable(ticketA, msg.sender);
        _requireMovable(ticketB, msg.sender);
        Ticket memory a = _tickets[ticketA];
        Ticket memory b = _tickets[ticketB];
        if (ticketA == ticketB || a.eventId != b.eventId || a.tier != b.tier) revert TicketsNotMergeable();
        if (a.tier == Tier.Premium) revert TierNotConvertible(a.tier);
        _startAction(msg.sender);

        _burn(ticketA);
        _burn(ticketB);
        _events[a.eventId].remaining[uint256(a.tier)] += 2;
        newTicketId = _mintTicket(msg.sender, a.eventId, Tier(uint8(a.tier) + 1));
        emit TicketsMerged(ticketA, ticketB, newTicketId, msg.sender);
    }

    /// @notice Divise 1 billet en 2 billets du niveau inférieur.
    function splitTicket(uint256 ticketId) external nonReentrant returns (uint256 first, uint256 second) {
        _requireMovable(ticketId, msg.sender);
        Ticket memory t = _tickets[ticketId];
        if (t.tier == Tier.Decouverte) revert TierNotConvertible(t.tier);
        _startAction(msg.sender);

        _burn(ticketId);
        _events[t.eventId].remaining[uint256(t.tier)] += 1;
        Tier lower = Tier(uint8(t.tier) - 1);
        first = _mintTicket(msg.sender, t.eventId, lower);
        second = _mintTicket(msg.sender, t.eventId, lower);
        _requireWithinLimit(msg.sender);
        emit TicketSplit(ticketId, first, second, msg.sender);
    }

    // ------------------------------------------------------- Entrée et fin de vie

    /// @notice Le détenteur présente son billet à l'entrée : il prouve ainsi qu'il contrôle l'adresse.
    /// @dev Autorisé même si le billet est verrouillé : le verrou vise la revente, pas l'accès à la salle.
    function presentTicket(uint256 ticketId) external {
        if (_ownerOf(ticketId) != msg.sender) revert NotTicketOwner(ticketId);
        _requireDoorsOpen(_tickets[ticketId].eventId);
        uint64 until = uint64(block.timestamp + PRESENTATION_VALIDITY);
        _tickets[ticketId].presentedUntil = until;
        emit TicketPresented(ticketId, until);
    }

    /// @notice L'organisateur valide l'entrée. Le billet est détruit et ne peut plus servir.
    function checkIn(uint256 ticketId) external {
        address holder = ownerOf(ticketId);
        Ticket memory t = _tickets[ticketId];
        _organizedEvent(t.eventId);
        _requireDoorsOpen(t.eventId);
        if (block.timestamp > t.presentedUntil) revert TicketNotPresented(ticketId);
        _burn(ticketId);
        emit TicketCheckedIn(ticketId, t.eventId, holder);
    }

    /// @notice Rembourse la valeur faciale d'un billet dont l'événement est annulé.
    function refundTicket(uint256 ticketId) external nonReentrant {
        if (_ownerOf(ticketId) != msg.sender) revert NotTicketOwner(ticketId);
        Ticket memory t = _tickets[ticketId];
        EventInfo storage e = _events[t.eventId];
        if (!e.cancelled) revert EventNotCancelled(t.eventId);
        uint256 amount = faceValue(t.tier);
        e.escrow -= amount;
        _burn(ticketId);
        emit TicketRefunded(ticketId, msg.sender, amount);
        _pay(msg.sender, amount);
    }

    /// @notice Détruit un billet périmé pour libérer une place dans le quota du détenteur.
    function discardExpired(uint256 ticketId) external {
        if (_ownerOf(ticketId) != msg.sender) revert NotTicketOwner(ticketId);
        uint256 eventId = _tickets[ticketId].eventId;
        EventInfo storage e = _events[eventId];
        if (e.cancelled || block.timestamp < e.date + EVENT_DURATION) revert EventNotFinished(eventId);
        _burn(ticketId);
        emit TicketDiscarded(ticketId, msg.sender);
    }

    // ------------------------------------------------------------------- Lecture

    /// @notice Valeur faciale. Chaque niveau vaut le double du précédent, ce qui rend les conversions neutres.
    function faceValue(Tier tier) public pure returns (uint256) {
        return 0.01 ether << uint256(tier);
    }

    /// @notice Secondes à attendre avant la prochaine transaction de l'utilisateur, ou 0.
    function cooldownRemaining(address user) external view returns (uint256) {
        uint256 last = lastActionAt[user];
        if (last == 0 || block.timestamp >= last + COOLDOWN) return 0;
        return last + COOLDOWN - block.timestamp;
    }

    function tierName(Tier tier) public pure returns (string memory) {
        if (tier == Tier.Decouverte) return "Decouverte";
        if (tier == Tier.Confort) return "Confort";
        return "Premium";
    }

    function eventInfo(uint256 eventId) external view returns (EventInfo memory) {
        return _existingEvent(eventId);
    }

    function getSwap(uint256 swapId) external view returns (Swap memory) {
        if (_swaps[swapId].proposer == address(0)) revert UnknownSwap(swapId);
        return _swaps[swapId];
    }

    function getTicket(uint256 ticketId) public view returns (TicketView memory) {
        address owner = ownerOf(ticketId);
        Ticket memory t = _tickets[ticketId];
        return
            TicketView({
                id: ticketId,
                owner: owner,
                eventId: t.eventId,
                tier: t.tier,
                value: faceValue(t.tier),
                createdAt: t.createdAt,
                lastTransferAt: t.lastTransferAt,
                lockedUntil: t.lockedUntil,
                presentedUntil: t.presentedUntil,
                previousOwners: _previousOwners[ticketId],
                listing: _listings[ticketId]
            });
    }

    function ticketsOf(address user) external view returns (TicketView[] memory list) {
        list = new TicketView[](balanceOf(user));
        for (uint256 i = 0; i < list.length; ++i) list[i] = getTicket(tokenOfOwnerByIndex(user, i));
    }

    /// @notice Métadonnées statiques, stockées sur IPFS.
    function tokenURI(uint256 ticketId) public view override returns (string memory) {
        _requireOwned(ticketId);
        Ticket memory t = _tickets[ticketId];
        return string.concat("ipfs://", _events[t.eventId].metadataCid[uint256(t.tier)]);
    }

    /// @notice Métadonnées complètes et à jour, au format JSON demandé.
    /// @dev Un fichier IPFS est immuable. L'historique et les dates, qui changent à chaque transfert,
    ///      viennent donc de la blockchain ; "hash" et "metadata" pointent vers IPFS.
    function metadataJSON(uint256 ticketId) external view returns (string memory) {
        TicketView memory t = getTicket(ticketId);
        EventInfo storage e = _events[t.eventId];
        string memory owners = "";
        for (uint256 i = 0; i < t.previousOwners.length; ++i) {
            owners = string.concat(owners, i == 0 ? '"' : ',"', t.previousOwners[i].toChecksumHexString(), '"');
        }
        string memory fixedPart = string.concat(
            '{"name":"',
            Strings.escapeJSON(e.name),
            " #",
            ticketId.toString(),
            '","type":"',
            tierName(t.tier),
            '","value":"',
            t.value.toString(),
            '","hash":"',
            Strings.escapeJSON(e.documentCid[uint256(t.tier)]),
            '","metadata":"',
            Strings.escapeJSON(e.metadataCid[uint256(t.tier)])
        );
        return
            string.concat(
                fixedPart,
                '","previousOwners":[',
                owners,
                '],"createdAt":"',
                uint256(t.createdAt).toString(),
                '","lastTransferAt":"',
                uint256(t.lastTransferAt).toString(),
                '","lockedUntil":"',
                uint256(t.lockedUntil).toString(),
                '","venue":"',
                Strings.escapeJSON(e.venue),
                '","eventDate":"',
                uint256(e.date).toString(),
                '"}'
            );
    }

    // ------------------------------------------------- Transferts ERC-721 directs

    /// @dev Un transfert libre contournerait le plafond de prix, le cooldown et la limite, et permettrait
    ///      d'envoyer des billets non sollicités pour bloquer le quota d'une victime.
    function transferFrom(address, address, uint256) public pure override(ERC721, IERC721) {
        revert DirectTransferDisabled();
    }

    function safeTransferFrom(address, address, uint256, bytes memory) public pure override(ERC721, IERC721) {
        revert DirectTransferDisabled();
    }

    function approve(address, uint256) public pure override(ERC721, IERC721) {
        revert DirectTransferDisabled();
    }

    function setApprovalForAll(address, bool) public pure override(ERC721, IERC721) {
        revert DirectTransferDisabled();
    }

    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC721Enumerable, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    // ------------------------------------------------------------------- Interne

    /// @dev Point de passage unique de toute création, transfert ou destruction de billet.
    function _update(address to, uint256 ticketId, address auth) internal override returns (address from) {
        from = super._update(to, ticketId, auth);
        delete _listings[ticketId];
        if (to == address(0)) {
            delete _tickets[ticketId];
            delete _previousOwners[ticketId];
        } else if (from != address(0)) {
            Ticket storage t = _tickets[ticketId];
            t.lastTransferAt = uint64(block.timestamp);
            t.lockedUntil = uint64(block.timestamp + ACQUISITION_LOCK);
            t.presentedUntil = 0;
            _previousOwners[ticketId].push(from);
        }
    }

    function _mintTicket(address to, uint256 eventId, Tier tier) private returns (uint256 ticketId) {
        uint32[3] storage remaining = _events[eventId].remaining;
        if (remaining[uint256(tier)] == 0) revert SoldOut(eventId, tier);
        remaining[uint256(tier)] -= 1;
        ticketId = _nextTicketId++;
        uint64 nowTs = uint64(block.timestamp);
        _tickets[ticketId] = Ticket(eventId, tier, nowTs, nowTs, uint64(nowTs + ACQUISITION_LOCK), 0);
        _mint(to, ticketId);
    }

    /// @dev Vérifie puis redémarre le cooldown de l'utilisateur.
    function _startAction(address user) private {
        uint256 last = lastActionAt[user];
        if (last != 0 && block.timestamp < last + COOLDOWN) revert CooldownActive(user, last + COOLDOWN);
        lastActionAt[user] = block.timestamp;
    }

    function _requireWithinLimit(address user) private view {
        if (balanceOf(user) > MAX_TICKETS) revert TicketLimitExceeded(user);
    }

    function _requireMovable(uint256 ticketId, address owner) private view {
        if (_ownerOf(ticketId) != owner) revert NotTicketOwner(ticketId);
        Ticket storage t = _tickets[ticketId];
        if (block.timestamp < t.lockedUntil) revert TicketLocked(ticketId, t.lockedUntil);
        _requireTradable(t.eventId);
    }

    function _requireTradable(uint256 eventId) private view {
        EventInfo storage e = _existingEvent(eventId);
        if (e.cancelled || block.timestamp >= e.date) revert EventNotTradable(eventId);
    }

    function _requireDoorsOpen(uint256 eventId) private view {
        EventInfo storage e = _events[eventId];
        if (e.cancelled || block.timestamp < e.date - DOORS_BEFORE || block.timestamp >= e.date + EVENT_DURATION) {
            revert DoorsClosed();
        }
    }

    function _checkSwap(
        address proposer,
        address counterparty,
        uint256[] memory offered,
        uint256[] memory requested
    ) private view {
        if (
            offered.length == 0 ||
            requested.length == 0 ||
            offered.length > MAX_TICKETS ||
            requested.length > MAX_TICKETS
        ) revert InvalidSwap();
        uint256 offeredValue = _movableValue(offered, proposer);
        uint256 requestedValue = _movableValue(requested, counterparty);
        if (offeredValue != requestedValue) revert UnequalSwapValue(offeredValue, requestedValue);
    }

    function _movableValue(uint256[] memory ids, address owner) private view returns (uint256 total) {
        for (uint256 i = 0; i < ids.length; ++i) {
            _requireMovable(ids[i], owner);
            total += faceValue(_tickets[ids[i]].tier);
        }
    }

    function _existingEvent(uint256 eventId) private view returns (EventInfo storage e) {
        e = _events[eventId];
        if (e.organizer == address(0)) revert UnknownEvent(eventId);
    }

    function _organizedEvent(uint256 eventId) private view returns (EventInfo storage e) {
        e = _existingEvent(eventId);
        if (e.organizer != msg.sender) revert NotEventOrganizer();
    }

    function _openSwap(uint256 swapId) private view returns (Swap storage s) {
        s = _swaps[swapId];
        if (!s.open) revert UnknownSwap(swapId);
    }

    function _pay(address to, uint256 amount) private {
        (bool ok, ) = payable(to).call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }
}
