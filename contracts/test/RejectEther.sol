// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {FairPass} from "../FairPass.sol";

/// @notice Contrat de test : achète un billet mais refuse de recevoir de l'ETH.
contract RejectEther {
    FairPass private immutable _fairPass;

    constructor(FairPass fairPass) {
        _fairPass = fairPass;
    }

    function buy(uint256 eventId) external payable {
        _fairPass.buyTicket{value: msg.value}(eventId, FairPass.Tier.Decouverte);
    }

    function refund(uint256 ticketId) external {
        _fairPass.refundTicket(ticketId);
    }
}
