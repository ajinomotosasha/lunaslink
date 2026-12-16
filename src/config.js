// RPC endpoints live here and are never read from an invoice link,
// so a crafted link cannot point the app at a node that fakes a payment.
export const NETWORKS = {
  devnet: {
    label: 'Devnet (test money)',
    rpc: 'https://api.devnet.solana.com',
    // No second free devnet endpoint verified working 2026-12-16 (drpc/ankr need keys);
    // add your own here and the app fails over + reports which endpoint answered.
    rpcFallbacks: [],
    usdcMint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    explorer: (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
  },
  mainnet: {
    label: 'Mainnet (real USDC)',
    // The public endpoint rate-limits browsers. Replace with your own RPC before launch.
    rpc: 'https://api.mainnet-beta.solana.com',
    rpcFallbacks: ['https://solana-rpc.publicnode.com'],
    usdcMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    explorer: (sig) => `https://explorer.solana.com/tx/${sig}`,
  },
};
