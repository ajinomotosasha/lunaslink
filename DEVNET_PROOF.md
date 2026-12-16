# Devnet proof

Status: PAID and verified LUNAS on 2026-12-16. Test money only (devnet).

- Transaction signature: `5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4`
- Explorer: https://explorer.solana.com/tx/5X7GYJLHHudXna54f8zsWwMeSk2xudi6c5hvD65DNnHeKf2LnSdtxgZSwbFh6yGdmaR1t7GEP3SJcwMeZ3kGS7c4?cluster=devnet
- Verified by the app logic: state `paid`, received 1000000 units of 1000000 due (1 USDC), slot 533778245.

- Live app: https://lunaslink-v2.pages.dev/
- Invoice (1 devnet USDC): https://lunaslink-v2.pages.dev/#/pay/eyJ2IjoxLCJuZXR3b3JrIjoiZGV2bmV0IiwicmVjaXBpZW50IjoiQmZoMXhHNVZkZXBRVG10dkQ4NTl4S3plalFYN1Vtd0pFVWIyQWhBaTY5OEUiLCJyZWZlcmVuY2UiOiJHdkFMYzZXWmhLQWVmbmRIUXhGcFZGVjN2ZmF2N1VqN2NNbWZLdVh4aWIxWSIsImFtb3VudCI6IjEiLCJmcm9tIjoiRGV2aXJ1Y2hpIiwibWVtbyI6Ikx1bmFzTGluayBkZXZuZXQgcHJvb2YgaW52b2ljZSIsImNyZWF0ZWRBdCI6MTc5NzQ0MTc5NDk0MiwiZXhwaXJlc0F0IjoxODAwMDMzNzk0OTQyfQ
- Payer (disposable devnet wallet): EaTc31MZ9NEi6AsqBe7LCi5wqCrqWGnFeVaa8eEYZdqp
- Recipient (disposable devnet wallet): Bfh1xG5VdepQTmtvD859xKzejQX7UmwJEUb2AhAi698E
- Reference: GvALc6WZhKAefndHQxFpVFV3vfav7Uj7cMmfKuXxib1Y
- Solana Pay URL: solana:Bfh1xG5VdepQTmtvD859xKzejQX7UmwJEUb2AhAi698E?amount=1&spl-token=4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU&reference=GvALc6WZhKAefndHQxFpVFV3vfav7Uj7cMmfKuXxib1Y&label=Deviruchi&message=LunasLink%20devnet%20proof%20invoice

## Fund the payer (free, no account for Circle; Solana faucet may ask GitHub)
1. Devnet SOL: https://faucet.solana.com (select Devnet) or https://devnetfaucet.org — send to the payer address above.
2. Devnet USDC: https://faucet.circle.com — token USDC, network Solana Devnet, payer address above (20 USDC / 2h).
3. Then pay: `node scripts/devnet-pay.mjs <payer-key.json> <proof.json>` (key stays local, never commit it),
   or scan the invoice QR with a wallet app switched to Devnet.
4. Record here: transaction signature, https://explorer.solana.com/tx/<signature>?cluster=devnet , date/time, screenshot of the LUNAS stamp.

The public RPC faucet is closed (requestAirdrop returns 410, checked 2026-12-16), so web faucets are required.
Do NOT send seed phrase/private key to anyone. Never reuse these disposable wallets on mainnet.
