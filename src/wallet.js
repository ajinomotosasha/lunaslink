// Pay from a desktop browser wallet extension (Phantom / Solflare / Backpack)
// without pulling in web3.js: the legacy transaction is serialized by hand,
// exactly like scripts/devnet-pay.mjs, and handed to the injected provider.
// The wallet signs; LunasLink never sees a key. The invoice reference rides
// along as a readonly account so the existing on-chain verification finds
// this payment the same way it finds a QR / Solana Pay payment.
import { NETWORKS } from './config.js';
import { base58Decode, toUnits, associatedTokenAddress, validateInvoice } from './core.js';
import { endpointsFor } from './rpc.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';

const shortvec = (n) => {
  const out = [];
  do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; out.push(b); } while (n);
  return Uint8Array.from(out);
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
};

// Injected providers, deduped (Phantom also injects window.solana).
export function detectWallets(win = globalThis) {
  const found = [];
  const add = (name, provider) => {
    if (provider && (provider.signAndSendTransaction || provider.signTransaction)
      && !found.some((w) => w.provider === provider)) found.push({ name, provider });
  };
  add('Phantom', win.phantom?.solana);
  add('Solflare', win.solflare);
  add('Backpack', win.backpack);
  add('Browser wallet', win.solana);
  return found;
}

// Serialized unsigned legacy transaction:
//   1. createAssociatedTokenAccountIdempotent (recipient ATA; no-op if it
//      already exists, so a recipient who never held USDC still gets paid)
//   2. transferChecked amount micro-USDC, decimals 6, reference attached
// Account layout: payer (signer, writable), source ATA (w), dest ATA (w),
// then readonly mint, recipient, reference, token, system, ATA programs.
export function buildPaymentTransaction({ invoice, payer, sourceAta, destAta, amount, blockhash }) {
  const inv = validateInvoice(invoice);
  const mint = NETWORKS[inv.network].usdcMint;
  const units = toUnits(amount ?? inv.amount);
  const keys = [payer, sourceAta, destAta, mint, inv.recipient, inv.reference,
    TOKEN_PROGRAM, SYSTEM_PROGRAM, ATA_PROGRAM];
  const idx = Object.fromEntries(keys.map((k, i) => [k, i]));
  const amountData = new Uint8Array(10);
  amountData[0] = 12; // transferChecked
  new DataView(amountData.buffer).setBigUint64(1, units, true);
  amountData[9] = 6; // USDC decimals
  const ixs = [
    { prog: idx[ATA_PROGRAM], accts: [idx[payer], idx[destAta], idx[inv.recipient], idx[mint], idx[SYSTEM_PROGRAM], idx[TOKEN_PROGRAM]], data: Uint8Array.from([1]) },
    { prog: idx[TOKEN_PROGRAM], accts: [idx[sourceAta], idx[mint], idx[destAta], idx[payer], idx[inv.reference]], data: amountData },
  ];
  const message = concat(
    Uint8Array.from([1, 0, 6]), // 1 signer, 0 readonly signers, 6 readonly unsigned
    shortvec(keys.length), ...keys.map((k) => base58Decode(k)),
    base58Decode(blockhash),
    shortvec(ixs.length),
    ...ixs.flatMap((ix) => [Uint8Array.from([ix.prog]), shortvec(ix.accts.length),
      Uint8Array.from(ix.accts), shortvec(ix.data.length), ix.data]),
  );
  // One empty signature slot for the wallet to fill.
  return concat(shortvec(1), new Uint8Array(64), message);
}

async function rpc(invoice, method, params, fetchImpl) {
  let last;
  for (const url of endpointsFor(invoice)) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const body = await res.json();
      if (body.error) throw new Error(body.error.message);
      return body.result;
    } catch (e) { last = e; }
  }
  throw last ?? new Error('Solana RPC unreachable');
}

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));

// Connect, build, and send. Returns the transaction signature; confirmation
// is left to the pay page polling, which only stamps LUNAS after the
// finalized on-chain check passes. `amount` is the remaining amount for a
// partly-paid invoice, so installments settle exactly instead of double-paying.
export async function payWithBrowserWallet(invoice, amount, {
  provider, fetchImpl = (...args) => fetch(...args),
} = {}) {
  const inv = validateInvoice(invoice);
  if (!provider) throw new Error('No Solana browser wallet found. Install Phantom, Solflare or Backpack, or scan the QR code.');
  const { publicKey } = await provider.connect();
  const payer = publicKey.toString();
  const mint = NETWORKS[inv.network].usdcMint;
  const [sourceAta, destAta] = await Promise.all([
    associatedTokenAddress(payer, mint),
    associatedTokenAddress(inv.recipient, mint),
  ]);
  const due = toUnits(amount ?? inv.amount);
  let balance = 0n;
  try {
    const bal = await rpc(inv, 'getTokenAccountBalance', [sourceAta, { commitment: 'confirmed' }], fetchImpl);
    balance = BigInt(bal?.value?.amount ?? '0');
  } catch { /* no USDC account yet: balance stays 0 and the check below explains */ }
  if (balance < due) {
    throw new Error(`This wallet holds ${balance === 0n ? 'no' : 'too little'} ${inv.network === 'devnet' ? 'devnet ' : ''}USDC for this invoice. `
      + (inv.network === 'devnet' ? 'Get test USDC from faucet.circle.com (Solana Devnet), and make sure the wallet network is set to Devnet.' : 'Top up USDC first.'));
  }
  const { value } = await rpc(inv, 'getLatestBlockhash', [{ commitment: 'confirmed' }], fetchImpl);
  const bytes = buildPaymentTransaction({
    invoice: inv, payer, sourceAta, destAta, amount: amount ?? inv.amount, blockhash: value.blockhash,
  });
  // Injected wallets serialize the transaction themselves; a serialize()
  // shim over the exact bytes is all they need, no web3.js dependency.
  const tx = { serialize: () => bytes };
  if (provider.signAndSendTransaction) {
    const sent = await provider.signAndSendTransaction(tx);
    const signature = typeof sent === 'string' ? sent : sent?.signature;
    if (!signature) throw new Error('Wallet sent the payment but returned no signature. Watch the status below before paying again.');
    return signature;
  }
  const signed = await provider.signTransaction(tx);
  const signedBytes = signed?.serialize ? signed.serialize() : signed;
  if (!signedBytes?.length) throw new Error('Wallet returned no signed transaction.');
  return rpc(inv, 'sendTransaction',
    [toBase64(Uint8Array.from(signedBytes)), { encoding: 'base64', preflightCommitment: 'confirmed' }], fetchImpl);
}
