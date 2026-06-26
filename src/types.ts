// ═══════════════════════════════════════════════════════
// types.ts — Shared types for Spraay Direct
// ═══════════════════════════════════════════════════════

export interface OperatorConfig {
  wallet: string;
  inferenceEngine: 'vllm' | 'ollama' | 'comfyui';
  inferenceUrl: string;
  gpuModel: string;
  gpuVram: number;
  proxyPort: number;
  gatewayUrl: string;
  gatewayAuthToken: string;
}

export interface InferenceRequest {
  model: string;
  input: Record<string, any>;
  type?: 'chat' | 'image' | 'audio' | 'embedding';
  stream?: boolean;
}

export interface InferenceResponse {
  id: string;
  status: 'succeeded' | 'failed' | 'processing';
  output: any;
  metrics?: {
    inference_time_ms: number;
    tokens_generated?: number;
    model: string;
    engine: string;
  };
}

export interface HealthStatus {
  status: 'online' | 'offline' | 'busy';
  gpu: string;
  vram: number;
  engine: string;
  models: string[];
  uptime_seconds: number;
  jobs_completed: number;
  avg_response_ms: number;
  version: string;
}

export interface SplitRule {
  wallet: string;
  percentage: number;
  label: string;
}

export interface JobRecord {
  id: string;
  model: string;
  amount_usdc: string;
  payer: string;
  timestamp: string;
  inference_time_ms: number;
  tx_hash?: string;
  splits?: SplitExecution[];
}

export interface SplitExecution {
  wallet: string;
  amount: string;
  label: string;
  tx_hash: string;
}

export interface OperatorRegistration {
  wallet_address: string;
  proxy_url: string;
  gpu_model: string;
  vram_gb: number;
  supported_models: string[];
  inference_engine: string;
  auth_token: string;
}
