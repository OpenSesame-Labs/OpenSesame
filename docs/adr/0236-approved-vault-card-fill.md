# ADR 0236 — User-approved browser fills from existing vault cards

- **Status:** Accepted
- **Date:** 2026-12-29
- **Amends:** [ADR 0086 §6](0086-wallet-native-interaction-layer.md#6-payment-authorization-never-payment-credentials)

## Decision

A person may use the optional browser extension to fill one compatible,
focused field from a card they already keep in their vault. This includes
the cardholder name, number, expiry month and year, combined expiry, and
security code. The person selects the record and approves the fill on an
enabled site. A suggestion alone grants no permission to release a value.

Matching returns references. The local daemon checks eligibility again
when it resolves the requested field. The extension must recheck the
active page, origin, visibility and focus before insertion. A change of
target cancels the fill. Neither the popup nor logs may display the
resolved value. Never submit the form automatically.

## Scope and consequences

The existing card type already represents these fields. This decision
adds no storage, synchronization, retention, import or collection of card
data. It gives the chosen page access to the inserted value, including
any script on that page that can read the field. People must be able to
decline each fill. A card available across websites still requires approval.

The wallet authorization service continues to reject card data, including
numbers hidden under unrelated keys. Payment requests, approval proofs,
agent calls and service APIs gain no card-fill permission. This narrow
exception makes no claim about PCI DSS scope or compliance. Any new
handling or retention needs separate review.

## Verification

Use synthetic cards to check each compatible input in Chromium, refusals
on changes of target, and the daemon's field selection. Keep the wallet
tests for refusing payment credentials in authorization details.
