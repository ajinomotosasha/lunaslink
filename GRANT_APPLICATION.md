# Agentic Engineering Grant — LunasLink application (synced 2026-12-16)

> Before submitting: confirm the listing is open again (it showed
> "Applications Paused" on 2026-12-16) and re-host the demo video if its
> current link has expired. Nothing here claims a receipt, a mainnet
> payment, or external users that do not exist yet.

## Evidence (already shipped, verifiable now)

- **Live product (own hosting):** https://lunaslink-v2.pages.dev/
  Includes a one-click verified LUNAS demo invoice (devnet, already paid),
  so a reviewer sees the paid state without needing faucet funds.
- **Public repo (MIT):** https://github.com/ajinomotosasha/lunaslink
- **Demo video (62 seconds, narrated):** create invoice -> pay 1 devnet
  USDC -> LUNAS stamp -> Solana Explorer proof.
  https://muse.ai/files/1467040979834508/1028732009696583/h1kujwfw5sd9t3vg5npu9myt/lunaslink-demo.mp4
  (temporary hosting; re-host before submitting if expired)
- **Devnet payment proof (LUNAS):** a 1 USDC devnet invoice was paid on
  2026-12-16 and verified paid by the app's own on-chain logic
  (received 1,000,000 of 1,000,000 micro-USDC, slot 533778245).
  - Signature: `5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4`
  - Explorer: https://explorer.solana.com/tx/5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4?cluster=devnet
  - Details: DEVNET_PROOF.md in this repo.
- **Tests / CI:** 26 automated tests, all passing, run by GitHub Actions
  on Node 20 and 22 (badge at the top of README.md). Coverage includes
  adversarial cases: fake-mint spoofing, failed transactions carrying the
  reference, reference-spam prefix, multi-transaction partial-payment
  accumulation, cross-cluster signature replay, and BigInt precision
  boundaries (0.000001 and 999999.999999 USDC).
- **Honest limit:** this is one self-paid **devnet** proof. No mainnet
  payment and no external users yet — that is exactly what the grant
  month is for.

## Tranche position (one line)

Applying for tranche 1 now; the product is already live with devnet
proof, CI and a demo, so tranche 2 is mostly done — only the $200
AI-subscription receipt(s) remain, and I will provide the real
receipt(s) totalling $200 before claiming tranche 2.

---

## Copy-paste application

**Project title:** LunasLink

**One line:** USDC invoice links for freelancers that verify their own
payment on Solana.

**Problem:** Freelancers paid in crypto send a bare wallet address in
chat, then check by hand whether the right amount arrived and which job
it was for. Amounts, tokens and jobs get mixed up, and neither side has
a clean paid/unpaid record.

**Solution:** One link per invoice. The freelancer enters a name,
description, amount and wallet address; LunasLink creates a link + QR
(a Solana Pay transfer request). The client pays, and the invoice marks
itself **LUNAS** ("paid in full") only after verifying finalized
transactions on-chain: official USDC mint for that cluster, correct
recipient owner, integer micro-USDC amounts (BigInt, never float).
Partial payments accumulate across transactions on the same reference
and the QR re-points at the exact remainder; underpayment is reported
as "received X of Y", never as paid.

**Settlement safety (exchange-grade, no false LUNAS):**
- Every finalized signature carrying the invoice reference is scanned
  (paginated), so reference-spam cannot bury the real payment; failed
  or non-finalized transactions contribute zero.
- A payment counts only if the recipient's balance of the official
  USDC mint rose, filtered by mint AND owner, in BigInt micro-USDC.
- Optional wallet-signed invoices use a canonical message binding
  cluster, mint, reference, amount in micro-USDC and expiry, so a
  devnet signature cannot replay on mainnet; unsigned links show a
  high-contrast UNVERIFIED warning. Browsers without Ed25519 WebCrypto
  fall back to a pure-JS RFC 8032 verifier in `vendor/`, with SHA-256
  checksums pinned and verified by the test suite.
- The recipient's USDC Associated Token Account is checked at invoice
  creation and on the pay page.
- RPC endpoints fail over with a 3.5s timeout, exponential backoff with
  jitter and a 60s circuit breaker after 429/503; the pay page shows
  which endpoint answered and the slot, and says "status unknown"
  instead of "unpaid" when RPC is down.
- Invoice text from the URL is rendered with `textContent`/DOM nodes
  only, never `innerHTML`.

**Solana integration:** Solana Pay transfer requests, a unique
reference key per invoice, USDC (SPL), and JSON-RPC verification of
token-balance changes in finalized transactions. Non-custodial, no
custom program, no backend, no accounts, no dependencies to install.

**Current state:** Working product, already shipped ahead of the grant
timeline. Live: https://lunaslink-v2.pages.dev/ — Repo:
https://github.com/ajinomotosasha/lunaslink — 62s demo and devnet proof
links above. 26/26 automated tests passing in CI on Node 20 and 22.
Not yet used on mainnet or by external users; stated honestly.

**What the $200 is for:** One month of AI coding subscription(s)
totalling $200, used to build, test, review and debug the mainnet
launch below. Receipt(s) totalling $200 will be provided for tranche
2; no receipt is attached to this application because the subscription
month starts with the grant.

**Scope / timeline (3 weeks from tranche 1):**
- Week 1: done ahead of schedule — live product on own hosting, public
  repo, devnet payment proof, signed invoices, settlement hardening,
  26-test CI suite, 62s demo.
- Week 2: dedicated domain-restricted RPC, mainnet launch, small real
  payments, fix anything mainnet exposes.
- Week 3: five freelancer testers, downloadable receipts / CSV proof
  export polish, fixes from tester feedback, tranche 2 submission with
  receipt(s).

**Out of scope:** fiat off-ramp, other chains, escrow, custom program,
custody.

**AI tools:** AI coding tools for features, adversarial tests, code
review and debugging, with every claim verified against the live app,
the repo and on-chain data before it is stated.

**Deliverables:** live URL, GitHub repo, demo video, and AI
subscription receipt(s) totalling $200 for tranche 2.
