# LunasLink

[![Tests](https://github.com/ajinomotosasha/lunaslink/actions/workflows/test.yml/badge.svg)](https://github.com/ajinomotosasha/lunaslink/actions/workflows/test.yml)

USDC invoice links for freelancers, paid with Solana Pay. "Lunas" is Indonesian for "paid in full".

No backend, no custom program, no custody, no dependencies to install.

## How it works

1. The freelancer enters a name, a description, an amount and a wallet address.
2. LunasLink creates a link holding the invoice and a random **reference** key.
3. Optionally, the freelancer signs the invoice with the recipient wallet (a message signature,
   not a transaction). The pay page then verifies that amount, address and memo are unchanged.
4. The client scans the QR code (a Solana Pay transfer request), opens the Solana Pay link, or
   clicks **Pay with Browser Wallet** on desktop (Phantom / Solflare / Backpack extension; the
   transaction is built locally with no web3.js dependency and signed inside the wallet).
5. The app looks up finalized transactions containing that reference. It shows LUNAS only if one
   succeeded and raised the recipient's USDC balance by at least the invoiced amount.

## Run

    npm start      # http://localhost:5173 (needs Python 3)
    npm test       # 30 tests, needs Node 20 or newer; CI runs them on Node 20 and 22

## Test on devnet

1. Switch your wallet to devnet.
2. Get test SOL at faucet.solana.com and test USDC at faucet.circle.com (the payer needs both).
3. Create a devnet invoice for a **second** wallet, then pay it from the first.

## Live

https://lunaslink-v2.pages.dev/

## Demo

62-second narrated demo (devnet, test money only): create invoice -> pay -> LUNAS stamp -> explorer proof.

https://muse.ai/files/1467040979834508/1028732009696583/h1kujwfw5sd9t3vg5npu9myt/lunaslink-demo.mp4

## Deploy

The folder is a static site. Upload it as is to Vercel, Netlify, Cloudflare Pages or GitHub Pages.

## Before mainnet

- Put your own RPC URL in `src/config.js`. The public endpoint rate-limits browsers.
  Any API key there is visible to visitors, so restrict it to your domain.
- Pay yourself a very small invoice first.

## Limits

- Partial payments add up across transactions on the same reference (BigInt micro-USDC);
  the pay page re-points the QR at the exact remaining amount.
- Invoice history lives in one browser only.
- Signing is optional. An unsigned link can be made by anyone with any name, so a payer should
  check the wallet address with the person billing them; unsigned links show a high-contrast
  UNVERIFIED warning. A signed link proves the recipient wallet approved those exact terms
  (canonical message binds cluster, mint, reference, amount in micro-USDC and expiry, so a
  devnet signature cannot replay on mainnet); it does not prove the name is a real-world
  identity. Browsers without Ed25519 WebCrypto fall back to a pure-JS verifier.

## Settlement safety

- Every finalized signature carrying the reference is scanned (paginated), so reference-spam
  cannot bury the real payment; failed and non-finalized transactions contribute zero.
- A payment counts only if the recipient's balance of the official USDC mint for that cluster
  rose, filtered by mint AND owner, in integer micro-USDC (BigInt, never float).
- RPC endpoints fail over with a 3.5s timeout, exponential backoff with jitter, and a 60s
  circuit breaker after 429/503; the pay page shows which endpoint answered and the slot.
- Invoice text from the URL is rendered with `textContent`/DOM nodes only, never `innerHTML`.
- The recipient's USDC Associated Token Account is checked at creation and on the pay page.

## Credits

QR encoder: QRCode for JavaScript by Kazuhiko Arase (MIT), bundled from qrcode-terminal 0.12.0,
in `vendor/`. Ed25519 verifier: in-repo pure-JS RFC 8032 implementation, `vendor/ed25519.js`.
SHA-256 checksums for every vendored file are pinned in `vendor/SHA256SUMS` and verified by
`npm test`.

## What changed in v0.2
- Optional invoice expiry (7/30 days) shown as expired instead of "waiting".
- Underpayment is reported as "received X of Y", never as paid. Overpayment still counts as paid.
- History can download CSV, back up invoices to JSON, and restore that backup in another browser.
  This is portable persistence without a server; there is still no server-side database or accounts.
- RPC endpoints are a fallback list in `src/config.js`; add your own domain-restricted RPC there.

## Evidence checklist (grant tranche 2)
- [x] Public URL on own hosting: https://lunaslink-v2.pages.dev/
- [x] One devnet payment: 1 USDC paid and verified LUNAS on 2026-12-16, signature
  `5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4`,
  https://explorer.solana.com/tx/5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4?cluster=devnet
  (details in DEVNET_PROOF.md)
- [x] GitHub repo link: https://github.com/ajinomotosasha/lunaslink
- [x] CI: GitHub Actions runs the tests on Node 20 and 22 (badge at the top of this README)
- [ ] AI coding subscription receipt(s) totalling $200
- [x] 60-90s demo (62s): create invoice -> pay -> LUNAS stamp -> explorer proof: https://muse.ai/files/1467040979834508/1028732009696583/h1kujwfw5sd9t3vg5npu9myt/lunaslink-demo.mp4
