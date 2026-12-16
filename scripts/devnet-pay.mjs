// Devnet-only proof payer. No dependencies. Never use with a mainnet key.
// Usage: node scripts/devnet-pay.mjs <payer-key.json> <proof.json>
// payer-key.json: {"address": "...", "seedHex": "<32-byte ed25519 seed hex>"}
// proof.json: {"invoice": {...}} as produced for the live invoice link.
import crypto from 'node:crypto';
import fs from 'node:fs';

const RPC = 'https://api.devnet.solana.com';
const USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROG = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSTEM = '11111111111111111111111111111111';
const AL = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58d = (s) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(AL.indexOf(c));
  const b = []; while (n > 0n) { b.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c !== '1') break; b.unshift(0); } return Buffer.from(b); };
const b58e = (bytes) => { let n = 0n; for (const b of bytes) n = n * 256n + BigInt(b);
  let o = ''; while (n > 0n) { o = AL[Number(n % 58n)] + o; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; o = '1' + o; } return o; };
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}
// ed25519 on-curve check for PDA derivation
const P = 2n ** 255n - 19n;
const D = (P - (121665n * modInv(121666n)) % P) % P; // d = -121665/121666 mod p
function modInv(a) { let [or, r] = [a % P, P], [os, s] = [1n, 0n];
  while (r) { const q = or / r; [or, r] = [r, or - q * r]; [os, s] = [s, os - q * s]; }
  return ((os % P) + P) % P; }
function onCurve(bytes) {
  const y = BigInt('0x' + Buffer.from(bytes).reverse().toString('hex')) & ((1n << 255n) - 1n);
  if (y >= P) return false;
  const y2 = (y * y) % P;
  const x2 = ((y2 - 1n + P) % P) * modInv((D * y2 + 1n) % P) % P;
  // x2 is a quadratic residue iff x2^((p-1)/2) == 1 (or x2 == 0)
  if (x2 === 0n) return true;
  let e = (P - 1n) / 2n, base = x2, res = 1n;
  while (e) { if (e & 1n) res = res * base % P; base = base * base % P; e >>= 1n; }
  return res === 1n;
}
function ata(owner, mint) {
  for (let bump = 255; bump >= 0; bump--) {
    const h = crypto.createHash('sha256').update(Buffer.concat([
      b58d(owner), b58d(TOKEN), b58d(mint), Buffer.from([bump]),
      b58d(ATA_PROG), Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return b58e(h);
  }
  throw new Error('no PDA');
}
const shortvec = (n) => { const o = []; do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; o.push(b); } while (n); return Buffer.from(o); };

const [keyFile, proofFile] = process.argv.slice(2);
if (!keyFile || !proofFile) { console.error('usage: devnet-pay.mjs <payer-key.json> <proof.json>'); process.exit(2); }
const key = JSON.parse(fs.readFileSync(keyFile));
const { invoice } = JSON.parse(fs.readFileSync(proofFile));
if (invoice.network !== 'devnet') throw new Error('devnet only');
const payer = key.address, recipient = invoice.recipient;
const payerAta = ata(payer, USDC), recipAta = ata(recipient, USDC);
const [sol, payerTok, recipInfo] = await Promise.all([
  rpc('getBalance', [payer]),
  rpc('getTokenAccountsByOwner', [payer, { mint: USDC }, { encoding: 'jsonParsed' }]),
  rpc('getAccountInfo', [recipAta, { encoding: 'base64' }]),
]);
const usdc = payerTok.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
console.log(JSON.stringify({ payer, recipient, payerAta, recipAta, solLamports: sol.value, usdcUnits: String(usdc), recipAtaExists: !!recipInfo.value }, null, 2));
const due = BigInt(Math.round(Number(invoice.amount) * 1e6));
if (sol.value < 3000000 || usdc < due) {
  console.error('UNFUNDED: need devnet SOL (faucet.solana.com / devnetfaucet.org) and devnet USDC (faucet.circle.com, Solana Devnet) sent to payer ' + payer);
  process.exit(3);
}
const { value: { blockhash } } = await rpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
// accounts: payer(signer,w), payerAta(w), recipAta(w), then readonly: mint, recipient, reference, TOKEN, SYSTEM, ATA_PROG
const keys = [payer, payerAta, recipAta, USDC, recipient, invoice.reference, TOKEN, SYSTEM, ATA_PROG];
const idx = Object.fromEntries(keys.map((k, i) => [k, i]));
const ixs = [];
if (!recipInfo.value) ixs.push({ prog: idx[ATA_PROG],
  accts: [idx[payer], idx[recipAta], idx[recipient], idx[USDC], idx[SYSTEM], idx[TOKEN]],
  data: Buffer.from([0]) }); // createAssociatedTokenAccount
const amt = Buffer.alloc(9); amt[0] = 12; amt.writeBigUInt64LE(due, 1); // transferChecked
ixs.push({ prog: idx[TOKEN],
  accts: [idx[payerAta], idx[USDC], idx[recipAta], idx[payer], idx[invoice.reference]],
  data: Buffer.concat([amt, Buffer.from([6])]) });
const msg = Buffer.concat([
  Buffer.from([1, 0, 6]), shortvec(keys.length), ...keys.map(b58d), b58d(blockhash),
  shortvec(ixs.length),
  ...ixs.flatMap((ix) => [Buffer.from([ix.prog]), shortvec(ix.accts.length), Buffer.from(ix.accts), shortvec(ix.data.length), ix.data]),
]);
const priv = crypto.createPrivateKey({ key: Buffer.concat([
  Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(key.seedHex, 'hex')]),
  format: 'der', type: 'pkcs8' });
const sig = crypto.sign(null, msg, priv);
const tx = Buffer.concat([shortvec(1), sig, msg]);
const signature = await rpc('sendTransaction', [tx.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
console.log('signature', signature);
console.log('explorer', `https://explorer.solana.com/tx/${signature}?cluster=devnet`);
for (let i = 0; i < 30; i++) {
  const st = await rpc('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]);
  const s = st.value[0];
  if (s?.confirmationStatus === 'finalized') { console.log('finalized, err =', s.err); break; }
  await new Promise((r) => setTimeout(r, 2000));
}
