# Agentic Engineering Grant: draft

Check that the listing is open again before submitting. Edit anything that is not true by then.

**Project title:** LunasLink

**One line:** USDC invoice links for freelancers that verify their own payment on Solana.

**Problem:** Freelancers paid in crypto send a wallet address in chat, then check by hand whether
the right amount arrived and which job it was for.

**Solution:** One link per invoice. The client pays with Solana Pay, and the invoice marks itself
paid after checking the finalized transaction on-chain.

**Solana integration:** Solana Pay transfer requests, a unique reference key per invoice, USDC (SPL),
and JSON-RPC verification of token balance changes. Non-custodial, no custom program.

**Current state:** Working product, 12 automated tests passing. Live on own hosting: https://lunaslink-v2.pages.dev/ — a devnet payment proof invoice is created (DEVNET_PROOF.md) and is the next milestone. Not yet tested with a real wallet; stated honestly.

**Scope for this grant (3 weeks):**
- Week 1: devnet payment proof with explorer link (live on Cloudflare Pages already).
- Week 2: dedicated RPC, mainnet launch, small real payments.
- Week 3: downloadable receipt, CSV export, fixes from 5 freelancer testers.

**Out of scope:** fiat off-ramp, other chains, escrow, custom program.

**AI tools:** AI coding tools for features, tests, code review and debugging.

**Deliverables:** live URL, GitHub repo, AI subscription receipt(s) totalling $200.
