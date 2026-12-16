# LunasLink

[![Tests](https://github.com/ajinomotosasha/lunaslink/actions/workflows/test.yml/badge.svg)](https://github.com/ajinomotosasha/lunaslink/actions/workflows/test.yml)

USDC invoice links for freelancers, paid with Solana Pay. "Lunas" is Indonesian for "paid in full".

No backend, no custom program, no custody, no dependencies to install.

## How it works

1. The freelancer enters a name, a description, an amount and a wallet address.
2. LunasLink creates a link holding the invoice and a random **reference** key.
3. Optionally, the freelancer signs the invoice with the recipient wallet (a message signature,
   not a transaction). The pay page then verifies that amount, address and memo are unchanged.
4. The client scans the QR code (a Solana Pay transfer request) and pays.
5. The app looks up finalized transactions containing that reference and adds up every
   installment (BigInt base units, never floats). It shows LUNAS only when the total raised
   the recipient's USDC balance by at least the invoiced amount; a part-payment shows
   "received X of Y" and re-points the QR at the remaining amount on the same reference.
6. The home page has a one-click verified demo: the already-paid devnet proof invoice,
   so a reviewer sees the LUNAS stamp and explorer proof without faucet funds.

## Run

    npm start      # http://localhost:5173 (needs Python 3)
    npm test       # 18 tests, needs Node 20 or newer; CI runs them on Node 20 and 22

## Test on devnet

1. Switch your wallet to devnet.
2. Get test SOL at faucet.solana.com and test USDC at faucet.circle.com (the payer needs both).
3. Create a devnet invoice for a **second** wallet, then pay it from the first.

## Live

https://lunaslink-v2.pages.dev/

## Deploy

The folder is a static site. Upload it as is to Vercel, Netlify, Cloudflare Pages or GitHub Pages.

## Before mainnet

- Put your own RPC URL in `src/config.js`. The public endpoint rate-limits browsers.
  Any API key there is visible to visitors, so restrict it to your domain.
- Pay yourself a very small invoice first.

## Limits

- Invoice history lives in one browser only.
- Signing is optional. An unsigned link can be made by anyone with any name, so the pay page
  shows a prominent UNSIGNED warning: only pay after confirming the wallet address with the
  person billing you. A signed link proves the recipient wallet approved those exact terms;
  it does not prove the name is a real-world identity. Verification uses WebCrypto Ed25519,
  with a pure-JS fallback verifier (`vendor/ed25519.js`, RFC 8032, small-order keys rejected)
  for older Safari and wallet in-app browsers.
- The pay page checks whether the recipient already has a USDC Associated Token Account and
  warns if not, because some mobile wallets fail there instead of creating it.
- RPC checks fail over across the endpoint list in `src/config.js` (8s timeout each) and the
  page shows which endpoint answered, or "RPC down, status unknown, do not pay twice" with the
  failure reason — never a silent "waiting" that could mean either unpaid or unreachable.
  Mainnet ships with a second public endpoint; no second free devnet endpoint verified working
  on 2026-12-16, so add your own there.

## Credits

QR encoder: QRCode for JavaScript by Kazuhiko Arase (MIT), in `vendor/`.

## What changed in v0.2
- Optional invoice expiry (7/30 days) shown as expired instead of "waiting".
- Underpayment is reported as "received X of Y", never as paid. Overpayment still counts as paid.
- History can download CSV, back up invoices to JSON, and restore that backup in another browser.
  This is portable persistence without a server; there is still no server-side database or accounts.
- RPC endpoints are a fallback list in `src/config.js`; add your own domain-restricted RPC there.
- Reviewer-hardening pass: one-click LUNAS demo button, UNSIGNED banner, RPC failover status,
  recipient ATA check, pure-JS Ed25519 fallback, installment accumulation, mock-RPC tests
  (18 tests total, incl. simulated getSignaturesForAddress/getTransaction/getAccountInfo).

## Evidence checklist (grant tranche 2)
- [x] Public URL on own hosting: https://lunaslink-v2.pages.dev/
- [x] One devnet payment: 1 USDC paid and verified LUNAS on 2026-12-16, signature
  `5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4`,
  https://explorer.solana.com/tx/5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4?cluster=devnet
  (details in DEVNET_PROOF.md)
- [x] GitHub repo link: https://github.com/ajinomotosasha/lunaslink
- [x] CI: GitHub Actions runs the 18 tests on Node 20 and 22 (badge at the top of this README)
- [ ] AI coding subscription receipt(s) totalling $200
- [ ] 60-90s demo: create invoice -> pay -> LUNAS stamp -> explorer proof
