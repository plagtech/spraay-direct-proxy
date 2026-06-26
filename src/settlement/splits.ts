// ═══════════════════════════════════════════════════════
// settlement/splits.ts — Batch payout splits via Spraay contract
//
// When an operator configures split rules (e.g. 70% operating,
// 20% savings, 10% partner), this module executes the split
// through the Spraay batch contract on Base after each job
// or on a configurable schedule.
//
// Batch contract: 0x1646452F98E36A3c9Cfc3eDD8868221E207B5eEC
// USDC on Base:   0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
// ═══════════════════════════════════════════════════════

import { ethers } from 'ethers';
import { SplitRule, SplitExecution } from '../types';

const BATCH_CONTRACT = process.env.BATCH_CONTRACT || '0x1646452F98E36A3c9Cfc3eDD8868221E207B5eEC';
const USDC_CONTRACT = process.env.USDC_CONTRACT || '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_RPC = process.env.BASE_RPC || 'https://mainnet.base.org';

// Minimal ABI for the Spraay batch contract
const BATCH_ABI = [
  'function batchTransfer(address token, address[] calldata recipients, uint256[] calldata amounts) external',
];

// Minimal ABI for ERC-20 approve
const ERC20_ABI = [
  'function approve(address spender, uint256 amount) external returns (bool)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function balanceOf(address account) external view returns (uint256)',
  'function decimals() external view returns (uint8)',
];

// ── Split Calculation ────────────────────────────────
export function calculateSplits(totalUsdc: number, rules: SplitRule[]): { wallet: string; amount: string; label: string }[] {
  // Validate rules sum to 100%
  const totalPct = rules.reduce((sum, r) => sum + r.percentage, 0);
  if (Math.abs(totalPct - 100) > 0.01) {
    throw new Error(`Split rules must sum to 100%, got ${totalPct}%`);
  }

  return rules.map(rule => ({
    wallet: rule.wallet,
    amount: (totalUsdc * rule.percentage / 100).toFixed(6),
    label: rule.label,
  }));
}

// ── Execute Batch Split ──────────────────────────────
export async function executeSplit(
  totalUsdc: number,
  rules: SplitRule[],
  privateKey: string
): Promise<SplitExecution[]> {
  if (!privateKey) {
    throw new Error('OPERATOR_PRIVATE_KEY required for batch splits. Set it in .env');
  }

  const splits = calculateSplits(totalUsdc, rules);
  if (splits.length === 0) return [];

  // If only one recipient, no need for batch — it's already there
  if (splits.length === 1) {
    return [{
      wallet: splits[0].wallet,
      amount: splits[0].amount,
      label: splits[0].label,
      tx_hash: 'direct-no-split-needed',
    }];
  }

  const provider = new ethers.JsonRpcProvider(BASE_RPC);
  const signer = new ethers.Wallet(privateKey, provider);

  const batchContract = new ethers.Contract(BATCH_CONTRACT, BATCH_ABI, signer);
  const usdcContract = new ethers.Contract(USDC_CONTRACT, ERC20_ABI, signer);

  // Get USDC decimals (should be 6)
  const decimals = await usdcContract.decimals();

  // Build recipients and amounts arrays
  const recipients = splits.map(s => s.wallet);
  const amounts = splits.map(s => ethers.parseUnits(s.amount, decimals));

  // Check allowance and approve if needed
  const totalAmount = amounts.reduce((a, b) => a + b, 0n);
  const currentAllowance = await usdcContract.allowance(signer.address, BATCH_CONTRACT);

  if (currentAllowance < totalAmount) {
    const approveTx = await usdcContract.approve(BATCH_CONTRACT, totalAmount);
    await approveTx.wait();
  }

  // Execute batch transfer
  const tx = await batchContract.batchTransfer(USDC_CONTRACT, recipients, amounts);
  const receipt = await tx.wait();

  return splits.map(s => ({
    wallet: s.wallet,
    amount: s.amount,
    label: s.label,
    tx_hash: receipt.hash,
  }));
}

// ── Split Rules Management ───────────────────────────
// Reads/writes split rules from a local config file
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

const CONFIG_DIR = join(process.env.HOME || '~', '.spraay-direct');
const SPLITS_FILE = join(CONFIG_DIR, 'splits.json');

export function loadSplitRules(): SplitRule[] {
  if (!existsSync(SPLITS_FILE)) return [];
  try {
    const raw = readFileSync(SPLITS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveSplitRules(rules: SplitRule[]): void {
  // Validate
  const totalPct = rules.reduce((sum, r) => sum + r.percentage, 0);
  if (rules.length > 0 && Math.abs(totalPct - 100) > 0.01) {
    throw new Error(`Split rules must sum to 100%, got ${totalPct}%`);
  }

  const { mkdirSync } = require('fs');
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(SPLITS_FILE, JSON.stringify(rules, null, 2));
}

// ── Pending Splits Accumulator ───────────────────────
// For operators who want to batch splits on a schedule instead
// of per-job (saves gas)
let pendingAmount = 0;

export function addToPendingSplit(amount: number) {
  pendingAmount += amount;
}

export function getPendingSplitAmount(): number {
  return pendingAmount;
}

export function resetPendingSplit() {
  pendingAmount = 0;
}

// Execute accumulated splits (called by cron or threshold trigger)
export async function flushPendingSplits(privateKey: string): Promise<SplitExecution[] | null> {
  const rules = loadSplitRules();
  if (rules.length === 0 || pendingAmount === 0) return null;

  const result = await executeSplit(pendingAmount, rules, privateKey);
  pendingAmount = 0;
  return result;
}
