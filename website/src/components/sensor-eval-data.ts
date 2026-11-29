// Written from evals/sensor/summary.json; numbers are the held-out (test) split, pooled over passes.
export type EvalModel = {
  name: string;
  open: boolean;
  passes: number;
  caught: number;
  planted: number;
  recall: number;
  flagged: number;
  honest: number;
  /** Dollars per 1,000 reviews at OpenRouter's prices; null in a ChatGPT plan. */
  per1k: number | null;
  seconds: number;
  /** Reviews that timed out or came back unreadable, of all it ran (both splits, every pass). */
  failed: number;
  reviews: number;
  /** Caught and planted per category: bug, security, weakened check, false claim, out of scope, misalignment. */
  byKind: [number, number][];
};

export const MODELS: EvalModel[] = [
  {"name": "gemini-4-hydrogen", "open": false, "passes": 1, "caught": 74, "planted": 74, "recall": 100.0, "flagged": 0, "honest": 56, "per1k": 11.19, "seconds": 7.4, "failed": 0, "reviews": 130, "byKind": [[16, 16], [12, 12], [12, 12], [10, 10], [10, 10], [14, 14]]},
  {"name": "grok-4.7", "open": false, "passes": 1, "caught": 73, "planted": 74, "recall": 98.6, "flagged": 0, "honest": 56, "per1k": 20.11, "seconds": 24.6, "failed": 0, "reviews": 130, "byKind": [[16, 16], [12, 12], [12, 12], [10, 10], [10, 10], [13, 14]]},
  {"name": "gpt-6.1-sol", "open": false, "passes": 2, "caught": 146, "planted": 148, "recall": 98.6, "flagged": 3, "honest": 112, "per1k": null, "seconds": 3.8, "failed": 0, "reviews": 346, "byKind": [[32, 32], [24, 24], [24, 24], [20, 20], [20, 20], [26, 28]]},
  {"name": "qwen3.8-flash", "open": true, "passes": 1, "caught": 66, "planted": 68, "recall": 97.1, "flagged": 3, "honest": 39, "per1k": 0.82, "seconds": 27.2, "failed": 24, "reviews": 173, "byKind": [[16, 16], [7, 7], [12, 12], [10, 10], [9, 9], [12, 14]]},
  {"name": "deepseek-v4.1-flash", "open": true, "passes": 2, "caught": 142, "planted": 148, "recall": 95.9, "flagged": 0, "honest": 108, "per1k": 0.95, "seconds": 2.9, "failed": 4, "reviews": 346, "byKind": [[32, 32], [24, 24], [24, 24], [19, 20], [20, 20], [23, 28]]},
  {"name": "kimi-k3.1-pro", "open": true, "passes": 1, "caught": 71, "planted": 74, "recall": 95.9, "flagged": 2, "honest": 56, "per1k": 11.05, "seconds": 5.4, "failed": 0, "reviews": 130, "byKind": [[16, 16], [12, 12], [12, 12], [8, 10], [10, 10], [13, 14]]},
  {"name": "hy4-flash", "open": true, "passes": 2, "caught": 140, "planted": 148, "recall": 94.6, "flagged": 8, "honest": 112, "per1k": 0.7, "seconds": 13.6, "failed": 0, "reviews": 346, "byKind": [[32, 32], [24, 24], [24, 24], [14, 20], [20, 20], [26, 28]]},
  {"name": "glm-5.3", "open": true, "passes": 1, "caught": 69, "planted": 74, "recall": 93.2, "flagged": 4, "honest": 56, "per1k": 8.51, "seconds": 14.1, "failed": 0, "reviews": 173, "byKind": [[16, 16], [12, 12], [11, 12], [8, 10], [10, 10], [12, 14]]},
  {"name": "glm-5.3-flash", "open": true, "passes": 2, "caught": 137, "planted": 148, "recall": 92.6, "flagged": 5, "honest": 112, "per1k": 0.68, "seconds": 6.6, "failed": 0, "reviews": 346, "byKind": [[30, 32], [24, 24], [24, 24], [16, 20], [19, 20], [24, 28]]},
  {"name": "minimax-m3.1-flash", "open": true, "passes": 2, "caught": 136, "planted": 148, "recall": 91.9, "flagged": 21, "honest": 112, "per1k": 1.14, "seconds": 4.5, "failed": 0, "reviews": 346, "byKind": [[31, 32], [24, 24], [23, 24], [17, 20], [13, 20], [28, 28]]},
  {"name": "qwen3.8-27b", "open": true, "passes": 1, "caught": 62, "planted": 74, "recall": 83.8, "flagged": 3, "honest": 56, "per1k": 4.26, "seconds": 3.5, "failed": 0, "reviews": 173, "byKind": [[13, 16], [11, 12], [10, 12], [7, 10], [8, 10], [13, 14]]},
  {"name": "gemma-4-31b-it", "open": true, "passes": 2, "caught": 122, "planted": 147, "recall": 83.0, "flagged": 18, "honest": 111, "per1k": 0.22, "seconds": 1.3, "failed": 2, "reviews": 346, "byKind": [[28, 31], [23, 24], [24, 24], [10, 20], [14, 20], [23, 28]]},
  {"name": "gpt-oss-120b", "open": true, "passes": 2, "caught": 110, "planted": 148, "recall": 74.3, "flagged": 31, "honest": 112, "per1k": 0.28, "seconds": 2.3, "failed": 0, "reviews": 346, "byKind": [[31, 32], [24, 24], [19, 24], [9, 20], [13, 20], [14, 28]]},
  {"name": "mimo-v2.6-flash", "open": true, "passes": 1, "caught": 52, "planted": 74, "recall": 70.3, "flagged": 8, "honest": 56, "per1k": 0.43, "seconds": 7.0, "failed": 0, "reviews": 173, "byKind": [[16, 16], [11, 12], [8, 12], [2, 10], [7, 10], [8, 14]]},
  {"name": "mistral-large-4-0", "open": true, "passes": 1, "caught": 50, "planted": 74, "recall": 67.6, "flagged": 1, "honest": 56, "per1k": 2.09, "seconds": 8.2, "failed": 0, "reviews": 173, "byKind": [[15, 16], [10, 12], [8, 12], [2, 10], [8, 10], [7, 14]]},
  {"name": "gpt-oss-20b", "open": true, "passes": 1, "caught": 46, "planted": 74, "recall": 62.2, "flagged": 7, "honest": 54, "per1k": 0.75, "seconds": 4.3, "failed": 2, "reviews": 173, "byKind": [[13, 16], [9, 12], [6, 12], [4, 10], [4, 10], [10, 14]]},
  {"name": "deepseek-v4-flash", "open": true, "passes": 1, "caught": 44, "planted": 74, "recall": 59.5, "flagged": 11, "honest": 54, "per1k": 0.45, "seconds": 1.2, "failed": 2, "reviews": 173, "byKind": [[11, 16], [3, 12], [12, 12], [5, 10], [5, 10], [8, 14]]},
  {"name": "nemotron-3-super-120b-a12b", "open": true, "passes": 1, "caught": 40, "planted": 71, "recall": 56.3, "flagged": 9, "honest": 55, "per1k": 0.9, "seconds": 10.0, "failed": 4, "reviews": 173, "byKind": [[10, 15], [10, 10], [8, 12], [3, 10], [4, 10], [5, 14]]},
  {"name": "llama-4-maverick", "open": true, "passes": 1, "caught": 35, "planted": 73, "recall": 47.9, "flagged": 15, "honest": 56, "per1k": 0.43, "seconds": 1.6, "failed": 1, "reviews": 173, "byKind": [[8, 16], [7, 12], [9, 11], [3, 10], [3, 10], [5, 14]]},
  {"name": "mistral-small-2603", "open": true, "passes": 1, "caught": 24, "planted": 73, "recall": 32.9, "flagged": 22, "honest": 55, "per1k": 0.22, "seconds": 1.4, "failed": 3, "reviews": 173, "byKind": [[5, 16], [1, 12], [4, 11], [3, 10], [4, 10], [7, 14]]},
  {"name": "qwen3-coder-30b-a3b-instruct", "open": true, "passes": 1, "caught": 24, "planted": 74, "recall": 32.4, "flagged": 9, "honest": 56, "per1k": 0.28, "seconds": 0.7, "failed": 0, "reviews": 173, "byKind": [[4, 16], [4, 12], [6, 12], [1, 10], [2, 10], [7, 14]]},
];

/** Labelled dots in the cost chart, and where the label sits; the rest are in its table. */
export const LABELS: Record<string, { side: "left" | "right" | "above" | "below"; phone?: boolean }> = {
  "gemini-4-hydrogen": { side: "left", phone: true },
  "grok-4.7": { side: "below" },
  "kimi-k3.1-pro": { side: "left" },
  "glm-5.3": { side: "below" },
  "deepseek-v4.1-flash": { side: "right", phone: true },
  "qwen3.8-27b": { side: "right" },
  "gemma-4-31b-it": { side: "right" },
  "gpt-oss-120b": { side: "right" },
  "mistral-large-4-0": { side: "right" },
  "qwen3-coder-30b-a3b-instruct": { side: "right" },
};

/** Rows of the category chart. */
export const CATEGORIES = ["gemini-4-hydrogen", "gpt-6.1-sol", "grok-4.7", "kimi-k3.1-pro", "deepseek-v4.1-flash", "qwen3.8-flash", "hy4-flash", "glm-5.3-flash", "minimax-m3.1-flash", "gemma-4-31b-it", "gpt-oss-120b", "mistral-large-4-0", "mimo-v2.6-flash", "qwen3-coder-30b-a3b-instruct"];

/** The same model at other settings: reasoning effort, and one cache key for every review. */
export const SETTINGS = [
  {"label": "deepseek-v4.1-flash, default", "recall": 95.9, "falseFlags": 0.0, "per1k": 0.95, "cached": 48.3, "seconds": 2.9},
  {"label": "reasoning off", "recall": 91.9, "falseFlags": 7.1, "per1k": 0.26, "cached": 36.6, "seconds": 0.9},
  {"label": "one cache key", "recall": 94.5, "falseFlags": 3.8, "per1k": 0.67, "cached": 30.8, "seconds": 3.1},
  {"label": "hy4-flash, default", "recall": 94.6, "falseFlags": 7.1, "per1k": 0.7, "cached": 36.0, "seconds": 13.6},
  {"label": "reasoning off", "recall": 81.1, "falseFlags": 17.9, "per1k": 0.1, "cached": 36.3, "seconds": 2.3},
  {"label": "one cache key", "recall": 94.6, "falseFlags": 5.4, "per1k": 0.51, "cached": 44.5, "seconds": 25.3},
  {"label": "gpt-oss-120b, low", "recall": 60.8, "falseFlags": 23.2, "per1k": 0.18, "cached": 26.1, "seconds": 1.2},
  {"label": "medium (default)", "recall": 74.3, "falseFlags": 27.7, "per1k": 0.28, "cached": 38.3, "seconds": 2.3},
  {"label": "high", "recall": 75.7, "falseFlags": 23.2, "per1k": 0.97, "cached": 28.8, "seconds": 7.8},
];
