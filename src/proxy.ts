// ═══════════════════════════════════════════════════════
// proxy.ts — Spraay Direct Operator Proxy
//
// This is the process that runs on the operator's machine.
// It receives authenticated inference jobs from the Spraay
// gateway, routes them to the local GPU inference engine,
// and returns results. USDC settlement has already happened
// by the time this receives a request — the gateway handles
// x402 payment verification via CDP facilitator before
// forwarding the job here.
//
// 💧 Spraay Direct — Get paid in USDC. Every job. Instantly.
// ═══════════════════════════════════════════════════════

import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import { runInference, getAvailableModels } from './providers/engines';
import { loadSplitRules, addToPendingSplit, flushPendingSplits, getPendingSplitAmount } from './settlement/splits';
import { HealthStatus, InferenceRequest, JobRecord } from './types';

const app = express();
app.use(express.json({ limit: '50mb' }));

// ── State ────────────────────────────────────────────
const startTime = Date.now();
let jobsCompleted = 0;
let totalInferenceTime = 0;
const jobHistory: JobRecord[] = [];

const ENGINE = process.env.INFERENCE_ENGINE || 'vllm';
const PORT = parseInt(process.env.PROXY_PORT || '3402');
const AUTH_TOKEN = process.env.GATEWAY_AUTH_TOKEN;
const OPERATOR_WALLET = process.env.OPERATOR_WALLET;
const SPLIT_MODE = process.env.SPLIT_MODE || 'per-job'; // 'per-job' | 'threshold' | 'manual'
const SPLIT_THRESHOLD = parseFloat(process.env.SPLIT_THRESHOLD || '10');

// ── Auth Middleware ───────────────────────────────────
// Only the Spraay gateway should be able to call this proxy.
// The auth token is shared between gateway and operator during registration.
function authMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!AUTH_TOKEN) {
    // No auth configured — allow all (dev mode)
    return next();
  }

  const token = req.headers['x-spraay-auth'] || req.headers.authorization?.replace('Bearer ', '');
  if (token !== AUTH_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized — invalid auth token' });
  }
  next();
}

// ── Health Check ─────────────────────────────────────
// Gateway polls this every 30s to know if the operator is online
// and what models are available. No auth required.
app.get('/health', async (_req: Request, res: Response) => {
  let models: string[] = [];
  try {
    models = await getAvailableModels(ENGINE);
  } catch {
    models = [];
  }

  const health: HealthStatus = {
    status: models.length > 0 ? 'online' : 'offline',
    gpu: process.env.GPU_MODEL || 'unknown',
    vram: parseInt(process.env.GPU_VRAM || '0'),
    engine: ENGINE,
    models,
    uptime_seconds: Math.floor((Date.now() - startTime) / 1000),
    jobs_completed: jobsCompleted,
    avg_response_ms: jobsCompleted > 0 ? Math.round(totalInferenceTime / jobsCompleted) : 0,
    version: '1.0.0',
  };

  res.json(health);
});

// ── Inference Endpoint ───────────────────────────────
// This is where the magic happens. The Spraay gateway forwards
// paid jobs here after x402 USDC settlement has already completed.
// By the time this handler runs, the operator already has the USDC.
app.post('/inference', authMiddleware, async (req: Request, res: Response) => {
  const { model, input, type } = req.body as InferenceRequest & { type?: string };

  if (!model && ENGINE !== 'comfyui') {
    return res.status(400).json({ error: 'Missing required field: model' });
  }

  try {
    const result = await runInference(ENGINE, { model, input, type });

    // Track metrics
    jobsCompleted++;
    totalInferenceTime += result.metrics?.inference_time_ms || 0;

    // Record job
    const job: JobRecord = {
      id: result.id,
      model: model || 'comfyui-workflow',
      amount_usdc: req.headers['x-spraay-amount'] as string || '0.00',
      payer: req.headers['x-spraay-payer'] as string || 'unknown',
      timestamp: new Date().toISOString(),
      inference_time_ms: result.metrics?.inference_time_ms || 0,
    };
    jobHistory.push(job);

    // Keep last 1000 jobs in memory
    if (jobHistory.length > 1000) jobHistory.shift();

    // Handle payout splits if configured
    const amount = parseFloat(job.amount_usdc);
    if (amount > 0) {
      const rules = loadSplitRules();
      if (rules.length > 0) {
        if (SPLIT_MODE === 'per-job') {
          // Split immediately after each job
          try {
            const privateKey = process.env.OPERATOR_PRIVATE_KEY;
            if (privateKey) {
              const { executeSplit } = await import('./settlement/splits');
              const splits = await executeSplit(amount, rules, privateKey);
              job.splits = splits;
            }
          } catch (splitErr: any) {
            console.error(`[split] Error: ${splitErr.message}`);
            // Don't fail the inference response — payment already settled
          }
        } else if (SPLIT_MODE === 'threshold') {
          // Accumulate until threshold, then batch-split
          addToPendingSplit(amount);
          if (getPendingSplitAmount() >= SPLIT_THRESHOLD) {
            try {
              const privateKey = process.env.OPERATOR_PRIVATE_KEY;
              if (privateKey) {
                const splits = await flushPendingSplits(privateKey);
                if (splits) {
                  console.log(`[split] Flushed $${getPendingSplitAmount().toFixed(2)} across ${splits.length} wallets`);
                }
              }
            } catch (splitErr: any) {
              console.error(`[split] Threshold flush error: ${splitErr.message}`);
            }
          }
        }
        // 'manual' mode — operator triggers via CLI
      }
    }

    console.log(`[job] ✅ ${model} — ${result.metrics?.inference_time_ms}ms — $${job.amount_usdc} USDC`);
    res.json(result);

  } catch (err: any) {
    console.error(`[job] ❌ ${model} — ${err.message}`);
    res.status(500).json({
      id: `error-${Date.now()}`,
      status: 'failed',
      output: null,
      error: err.message,
    });
  }
});

// ── Earnings Dashboard ───────────────────────────────
// Local endpoint for the operator to check their earnings
app.get('/earnings', authMiddleware, async (_req: Request, res: Response) => {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()).toISOString();

  const todayJobs = jobHistory.filter(j => j.timestamp >= todayStart);
  const weekJobs = jobHistory.filter(j => j.timestamp >= weekStart);

  const todayEarnings = todayJobs.reduce((sum, j) => sum + parseFloat(j.amount_usdc || '0'), 0);
  const weekEarnings = weekJobs.reduce((sum, j) => sum + parseFloat(j.amount_usdc || '0'), 0);
  const totalEarnings = jobHistory.reduce((sum, j) => sum + parseFloat(j.amount_usdc || '0'), 0);

  const splitRules = loadSplitRules();
  const pendingSplitAmount = getPendingSplitAmount();

  res.json({
    operator_wallet: OPERATOR_WALLET,
    today: {
      earnings_usdc: todayEarnings.toFixed(6),
      jobs: todayJobs.length,
    },
    this_week: {
      earnings_usdc: weekEarnings.toFixed(6),
      jobs: weekJobs.length,
    },
    all_time: {
      earnings_usdc: totalEarnings.toFixed(6),
      jobs: jobHistory.length,
    },
    splits: {
      rules: splitRules,
      mode: SPLIT_MODE,
      pending_amount: pendingSplitAmount.toFixed(6),
    },
    recent_jobs: jobHistory.slice(-10).reverse(),
  });
});

// ── Models Endpoint ──────────────────────────────────
// Returns what models this operator's GPU can serve
app.get('/models', async (_req: Request, res: Response) => {
  const models = await getAvailableModels(ENGINE);
  res.json({
    engine: ENGINE,
    gpu: process.env.GPU_MODEL || 'unknown',
    vram_gb: parseInt(process.env.GPU_VRAM || '0'),
    models,
  });
});

// ── Start Server ─────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('  💧 Spraay Direct — Operator Proxy');
  console.log('  ──────────────────────────────────');
  console.log(`  Proxy:    http://localhost:${PORT}`);
  console.log(`  Engine:   ${ENGINE}`);
  console.log(`  GPU:      ${process.env.GPU_MODEL || 'not set'} (${process.env.GPU_VRAM || '?'}GB)`);
  console.log(`  Wallet:   ${OPERATOR_WALLET || 'not set'}`);
  console.log(`  Splits:   ${loadSplitRules().length > 0 ? `${loadSplitRules().length} rules (${SPLIT_MODE})` : 'none'}`);
  console.log(`  Gateway:  ${process.env.GATEWAY_URL || 'not set'}`);
  console.log('');
  console.log('  Waiting for jobs...');
  console.log('');
});

export default app;
