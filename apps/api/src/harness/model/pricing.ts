import type { Usage } from "./types";

export interface Price {
  input: number; // USD per million tokens
  output: number;
  cachedInput?: number;
}

/**
 * Prices: OpenRouter's public model list when the base URL is OpenRouter, otherwise per-token
 * prices from .env. Unknown prices cost 0 and say so, rather than guessing.
 */
export class Pricing {
  private cache = new Map<string, Price>();
  private loaded = false;

  constructor(
    private baseUrl: string,
    private envPrice?: Price,
  ) {}

  async price(model: string): Promise<Price | null> {
    if (this.envPrice) return this.envPrice;
    if (!this.baseUrl.includes("openrouter.ai")) return null;
    if (!this.loaded) {
      this.loaded = true;
      try {
        const res = await fetch("https://openrouter.ai/api/v1/models");
        const body = (await res.json()) as {
          data: { id: string; pricing: { prompt: string; completion: string; input_cache_read?: string } }[];
        };
        for (const m of body.data)
          this.cache.set(m.id, {
            input: Number(m.pricing.prompt) * 1e6,
            output: Number(m.pricing.completion) * 1e6,
            cachedInput: m.pricing.input_cache_read ? Number(m.pricing.input_cache_read) * 1e6 : undefined,
          });
      } catch {
        // Offline: costs show as unknown (0) instead of failing the run.
      }
    }
    return this.cache.get(model) ?? null;
  }

  static cost(u: Omit<Usage, "costUsd">, p: Price | null) {
    if (!p) return 0;
    const fresh = u.inputTokens - u.cachedInputTokens;
    return (
      (fresh * p.input + u.cachedInputTokens * (p.cachedInput ?? p.input) + u.outputTokens * p.output) / 1e6
    );
  }
}
