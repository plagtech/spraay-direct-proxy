# 💧 Spraay Direct

**Get paid in USDC for every GPU job. Instantly.**

Spraay Direct connects your GPU to the [Spraay x402 gateway](https://gateway.spraay.app), letting AI agents pay you in USDC on Base the moment a job completes. No 2-week PayPal wait. No 15-25% platform fee. No middleman.

## How It Works

```
AI Agent → pays USDC via x402 → Spraay Gateway → routes job to your GPU → you get paid instantly
```

1. You run an inference engine (vLLM, Ollama, ComfyUI) on your GPU
2. Spraay Direct proxy connects your GPU to the Spraay gateway
3. When an agent requests inference, the gateway routes the job to you
4. USDC settles to your wallet on Base in ~2 seconds via x402/CDP
5. Your GPU runs the job and returns the result

**You own the hardware. You keep the money. Every job.**

## Quick Start

```bash
# Set up your GPU
npx spraay-direct init

# Start receiving jobs
npx spraay-direct start

# Check your earnings
npx spraay-direct earnings
```

## Spraay Direct vs Vast.ai

| | Vast.ai | Spraay Direct |
|--|---------|--------------|
| Payout timing | Every 2 weeks | Every job (~2 seconds) |
| Platform fee | 15-25% | $0.01-0.03 per job |
| Payout currency | USD via PayPal/Wise | USDC on Base |
| Payout splits | ❌ | ✅ Split to N wallets per job |
| Minimum payout | Platform threshold | None |
| Tax records | PayPal 1099 | On-chain (every tx on Basescan) |
| Agent discovery | Vast.ai only | x402 Bazaar + MCP (open) |

## Supported Engines

- **vLLM** — OpenAI-compatible LLM inference (Llama, Mistral, Qwen, etc.)
- **Ollama** — Simple local model serving
- **ComfyUI** — Workflow-based image/video generation (Stable Diffusion, FLUX, etc.)

## Payout Splits

Split your earnings across multiple wallets automatically using Spraay's [batch payment contract](https://basescan.org/address/0x1646452F98E36A3c9Cfc3eDD8868221E207B5eEC) on Base.

```bash
npx spraay-direct splits
# → 70% to operating wallet
# → 20% to savings wallet  
# → 10% to partner wallet
```

Every payout goes through a single batch transaction. Partners, tax reserves, savings — all handled in one on-chain tx.

## Requirements

- A GPU running vLLM, Ollama, or ComfyUI
- A Base wallet (MetaMask, Coinbase Wallet, etc.)
- Internet access with a public endpoint (ngrok, Cloudflare Tunnel, or port forwarding)
- Node.js 18+

## Architecture

```
┌──────────────────────────────────┐
│  Spraay Gateway (Railway)        │
│  gateway.spraay.app              │
│                                  │
│  x402 middleware → CDP facilitator│
│  verifies USDC → settles to     │
│  operator wallet → forwards job  │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│  Spraay Direct Proxy             │
│  (your machine)                  │
│                                  │
│  Receives job → runs on GPU →   │
│  returns result                  │
└──────────────┬───────────────────┘
               │
               ▼
┌──────────────────────────────────┐
│  Your GPU                        │
│  vLLM / Ollama / ComfyUI        │
└──────────────────────────────────┘
```

## Contracts

- **Spraay Batch (Base):** [`0x1646452F98E36A3c9Cfc3eDD8868221E207B5eEC`](https://basescan.org/address/0x1646452F98E36A3c9Cfc3eDD8868221E207B5eEC)
- **USDC (Base):** [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)

## Links

- [Spraay Gateway](https://gateway.spraay.app)
- [Spraay Docs](https://docs.spraay.app)
- [MCP Server](https://smithery.ai/server/@plagtech/spraay-x402-mcp)
- [x402 Protocol](https://x402.org)

## License

MIT — built by [@plagtech](https://github.com/plagtech)
