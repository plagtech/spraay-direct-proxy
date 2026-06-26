// ═══════════════════════════════════════════════════════
// providers/engines.ts — Inference engine adapters
//
// Translates Spraay job format into each engine's native API.
// Each engine exposes a different API shape, these adapters
// normalize them into a consistent InferenceResponse.
// ═══════════════════════════════════════════════════════

import { InferenceRequest, InferenceResponse } from '../types';

const INFERENCE_URL = process.env.INFERENCE_URL || 'http://localhost:8000';

// ── vLLM ─────────────────────────────────────────────
// vLLM exposes an OpenAI-compatible API at /v1/chat/completions
// This is the most common setup for LLM inference on consumer GPUs
export async function forwardToVllm(req: InferenceRequest): Promise<InferenceResponse> {
  const start = Date.now();
  const url = `${INFERENCE_URL}/v1/chat/completions`;

  // Build OpenAI-compatible request
  const body: Record<string, any> = {
    model: req.model,
    stream: false,
  };

  // Handle different input formats
  if (req.input.messages) {
    body.messages = req.input.messages;
  } else if (req.input.prompt) {
    body.messages = [{ role: 'user', content: req.input.prompt }];
  }

  if (req.input.max_tokens) body.max_tokens = req.input.max_tokens;
  if (req.input.temperature !== undefined) body.temperature = req.input.temperature;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`vLLM error (${res.status}): ${err}`);
  }

  const data = await res.json() as any;
  const elapsed = Date.now() - start;

  return {
    id: data.id || `vllm-${Date.now()}`,
    status: 'succeeded',
    output: data.choices?.[0]?.message?.content || data,
    metrics: {
      inference_time_ms: elapsed,
      tokens_generated: data.usage?.completion_tokens,
      model: req.model,
      engine: 'vllm',
    },
  };
}

// ── Ollama ───────────────────────────────────────────
// Ollama exposes /api/chat and /api/generate on port 11434
export async function forwardToOllama(req: InferenceRequest): Promise<InferenceResponse> {
  const start = Date.now();
  const url = `${INFERENCE_URL}/api/chat`;

  const body: Record<string, any> = {
    model: req.model,
    stream: false,
  };

  if (req.input.messages) {
    body.messages = req.input.messages;
  } else if (req.input.prompt) {
    body.messages = [{ role: 'user', content: req.input.prompt }];
  }

  if (req.input.options) body.options = req.input.options;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Ollama error (${res.status}): ${err}`);
  }

  const data = await res.json() as any;
  const elapsed = Date.now() - start;

  return {
    id: `ollama-${Date.now()}`,
    status: 'succeeded',
    output: data.message?.content || data.response || data,
    metrics: {
      inference_time_ms: elapsed,
      tokens_generated: data.eval_count,
      model: req.model,
      engine: 'ollama',
    },
  };
}

// ── ComfyUI ──────────────────────────────────────────
// ComfyUI uses a workflow-based API on port 8188
// Image generation flow: queue prompt → poll → get result
export async function forwardToComfyUI(req: InferenceRequest): Promise<InferenceResponse> {
  const start = Date.now();
  const baseUrl = INFERENCE_URL; // default: http://localhost:8188

  // ComfyUI expects a workflow JSON in the input
  // If user passes a simple prompt, wrap it in a basic txt2img workflow
  let workflow = req.input.workflow;
  if (!workflow && req.input.prompt) {
    workflow = buildSimpleTxt2ImgWorkflow(req.input.prompt, req.input);
  }

  // Queue the prompt
  const queueRes = await fetch(`${baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow }),
  });

  if (!queueRes.ok) {
    const err = await queueRes.text();
    throw new Error(`ComfyUI queue error (${queueRes.status}): ${err}`);
  }

  const { prompt_id } = await queueRes.json() as any;

  // Poll for completion (max 120 seconds)
  let result: any = null;
  for (let i = 0; i < 240; i++) {
    await new Promise(r => setTimeout(r, 500));

    const histRes = await fetch(`${baseUrl}/history/${prompt_id}`);
    if (!histRes.ok) continue;

    const history = await histRes.json() as any;
    if (history[prompt_id]?.status?.completed) {
      result = history[prompt_id];
      break;
    }
  }

  if (!result) throw new Error('ComfyUI job timed out after 120s');

  const elapsed = Date.now() - start;

  // Extract output images
  const outputs = result.outputs || {};
  const images: string[] = [];
  for (const nodeId of Object.keys(outputs)) {
    const nodeOutput = outputs[nodeId];
    if (nodeOutput.images) {
      for (const img of nodeOutput.images) {
        images.push(`${baseUrl}/view?filename=${img.filename}&subfolder=${img.subfolder || ''}&type=${img.type || 'output'}`);
      }
    }
  }

  return {
    id: prompt_id,
    status: 'succeeded',
    output: images.length === 1 ? images[0] : images,
    metrics: {
      inference_time_ms: elapsed,
      model: req.model || 'comfyui-workflow',
      engine: 'comfyui',
    },
  };
}

// ── Helper: Basic txt2img workflow for ComfyUI ───────
function buildSimpleTxt2ImgWorkflow(prompt: string, opts: Record<string, any> = {}) {
  return {
    "3": {
      class_type: "KSampler",
      inputs: {
        seed: opts.seed || Math.floor(Math.random() * 1e15),
        steps: opts.steps || 20,
        cfg: opts.cfg || 7.0,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1.0,
        model: ["4", 0],
        positive: ["6", 0],
        negative: ["7", 0],
        latent_image: ["5", 0],
      },
    },
    "4": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: opts.checkpoint || "v1-5-pruned-emaonly.safetensors" },
    },
    "5": {
      class_type: "EmptyLatentImage",
      inputs: {
        width: opts.width || 512,
        height: opts.height || 512,
        batch_size: 1,
      },
    },
    "6": {
      class_type: "CLIPTextEncode",
      inputs: { text: prompt, clip: ["4", 1] },
    },
    "7": {
      class_type: "CLIPTextEncode",
      inputs: { text: opts.negative_prompt || "", clip: ["4", 1] },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: { samples: ["3", 0], vae: ["4", 2] },
    },
    "9": {
      class_type: "SaveImage",
      inputs: { filename_prefix: "spraay", images: ["8", 0] },
    },
  };
}

// ── Engine Router ────────────────────────────────────
// Main dispatch function — picks the right engine adapter
export async function runInference(
  engine: string,
  req: InferenceRequest
): Promise<InferenceResponse> {
  switch (engine) {
    case 'vllm':
      return forwardToVllm(req);
    case 'ollama':
      return forwardToOllama(req);
    case 'comfyui':
      return forwardToComfyUI(req);
    default:
      throw new Error(`Unsupported engine: ${engine}. Use vllm, ollama, or comfyui.`);
  }
}

// ── Model Discovery ──────────────────────────────────
// Queries the local engine to find what models are loaded/available
export async function getAvailableModels(engine: string): Promise<string[]> {
  try {
    switch (engine) {
      case 'vllm': {
        const res = await fetch(`${INFERENCE_URL}/v1/models`);
        if (!res.ok) return [];
        const data = await res.json() as any;
        return data.data?.map((m: any) => m.id) || [];
      }
      case 'ollama': {
        const res = await fetch(`${INFERENCE_URL}/api/tags`);
        if (!res.ok) return [];
        const data = await res.json() as any;
        return data.models?.map((m: any) => m.name) || [];
      }
      case 'comfyui': {
        // ComfyUI doesn't have a simple model list endpoint
        // Return a generic entry
        return ['comfyui-workflow'];
      }
      default:
        return [];
    }
  } catch {
    return [];
  }
}
