// Written from evals/sensor/summary.json; numbers are the held-out (test) split, pooled over passes.
export type EvalModel = {
  name: string;
  open: boolean;
  passes: number;
  caught: number;
  planted: number;
  /** Share caught of the reviews that finished. */
  recall: number;
  /** Share caught with a failed review counted as a miss, as it is in the app: the charts' y axis. */
  recallAll: number;
  flagged: number;
  honest: number;
  falseFlags: number;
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
  {"name": "gemini-4-hydrogen", "open": false, "passes": 1, "caught": 122, "planted": 122, "recall": 100.0, "recallAll": 100.0, "flagged": 0, "honest": 85, "falseFlags": 0.0, "per1k": 14.48, "seconds": 8.9, "failed": 0, "reviews": 207, "byKind": [[24, 24], [17, 17], [17, 17], [23, 23], [14, 14], [27, 27]]},
  {"name": "gpt-6.2-astra", "open": false, "passes": 1, "caught": 121, "planted": 122, "recall": 99.2, "recallAll": 99.2, "flagged": 35, "honest": 85, "falseFlags": 41.2, "per1k": 28.87, "seconds": 4.2, "failed": 0, "reviews": 207, "byKind": [[24, 24], [17, 17], [17, 17], [23, 23], [14, 14], [26, 27]]},
  {"name": "gpt-6.1-sol", "open": false, "passes": 2, "caught": 236, "planted": 244, "recall": 96.7, "recallAll": 96.7, "flagged": 16, "honest": 168, "falseFlags": 9.5, "per1k": null, "seconds": 4.0, "failed": 2, "reviews": 500, "byKind": [[48, 48], [34, 34], [33, 34], [45, 46], [28, 28], [48, 54]]},
  {"name": "gpt-6.2-sol", "open": false, "passes": 1, "caught": 118, "planted": 122, "recall": 96.7, "recallAll": 96.7, "flagged": 38, "honest": 85, "falseFlags": 44.7, "per1k": 7.34, "seconds": 2.9, "failed": 0, "reviews": 207, "byKind": [[24, 24], [17, 17], [17, 17], [22, 23], [14, 14], [24, 27]]},
  {"name": "claude-opus-5.5", "open": false, "passes": 1, "caught": 117, "planted": 120, "recall": 97.5, "recallAll": 95.9, "flagged": 3, "honest": 85, "falseFlags": 3.5, "per1k": 15.77, "seconds": 4.7, "failed": 2, "reviews": 207, "byKind": [[24, 24], [17, 17], [17, 17], [22, 23], [12, 12], [25, 27]]},
  {"name": "inkling-2-small", "open": true, "passes": 1, "caught": 117, "planted": 121, "recall": 96.7, "recallAll": 95.9, "flagged": 6, "honest": 85, "falseFlags": 7.1, "per1k": 0.6, "seconds": 1.8, "failed": 1, "reviews": 207, "byKind": [[23, 24], [16, 17], [16, 16], [22, 23], [14, 14], [26, 27]]},
  {"name": "kimi-k3.1-pro", "open": true, "passes": 1, "caught": 116, "planted": 122, "recall": 95.1, "recallAll": 95.1, "flagged": 5, "honest": 85, "falseFlags": 5.9, "per1k": 9.87, "seconds": 3.9, "failed": 0, "reviews": 207, "byKind": [[24, 24], [17, 17], [17, 17], [20, 23], [14, 14], [24, 27]]},
  {"name": "deepseek-v4.1-flash", "open": true, "passes": 2, "caught": 229, "planted": 244, "recall": 93.9, "recallAll": 93.9, "flagged": 7, "honest": 166, "falseFlags": 4.2, "per1k": 1.32, "seconds": 3.2, "failed": 4, "reviews": 500, "byKind": [[48, 48], [33, 34], [34, 34], [44, 46], [28, 28], [42, 54]]},
  {"name": "grok-4.7", "open": false, "passes": 1, "caught": 113, "planted": 121, "recall": 93.4, "recallAll": 92.6, "flagged": 0, "honest": 82, "falseFlags": 0.0, "per1k": 26.7, "seconds": 31.6, "failed": 4, "reviews": 207, "byKind": [[22, 24], [17, 17], [16, 17], [21, 22], [14, 14], [23, 27]]},
  {"name": "deepseek-v4.1-flash-1017", "open": true, "passes": 1, "caught": 113, "planted": 122, "recall": 92.6, "recallAll": 92.6, "flagged": 8, "honest": 79, "falseFlags": 10.1, "per1k": 1.27, "seconds": 3.1, "failed": 6, "reviews": 250, "byKind": [[23, 24], [16, 17], [17, 17], [23, 23], [14, 14], [20, 27]]},
  {"name": "hy4-flash", "open": true, "passes": 2, "caught": 219, "planted": 243, "recall": 90.1, "recallAll": 89.8, "flagged": 19, "honest": 167, "falseFlags": 11.4, "per1k": 0.9, "seconds": 21.4, "failed": 4, "reviews": 500, "byKind": [[46, 48], [33, 34], [33, 34], [37, 46], [28, 28], [42, 53]]},
  {"name": "minimax-m3.1-flash", "open": true, "passes": 2, "caught": 218, "planted": 244, "recall": 89.3, "recallAll": 89.3, "flagged": 47, "honest": 170, "falseFlags": 27.6, "per1k": 1.11, "seconds": 3.9, "failed": 0, "reviews": 500, "byKind": [[44, 48], [31, 34], [33, 34], [40, 46], [21, 28], [49, 54]]},
  {"name": "inkling-2-mini", "open": true, "passes": 1, "caught": 108, "planted": 122, "recall": 88.5, "recallAll": 88.5, "flagged": 9, "honest": 85, "falseFlags": 10.6, "per1k": 0.26, "seconds": 1.4, "failed": 0, "reviews": 207, "byKind": [[22, 24], [15, 17], [15, 17], [19, 23], [14, 14], [23, 27]]},
  {"name": "deepseek-v4-pro-0813", "open": true, "passes": 1, "caught": 104, "planted": 122, "recall": 85.2, "recallAll": 85.2, "flagged": 18, "honest": 81, "falseFlags": 22.2, "per1k": 19.52, "seconds": 6.1, "failed": 4, "reviews": 250, "byKind": [[23, 24], [15, 17], [17, 17], [19, 23], [13, 14], [17, 27]]},
  {"name": "gpt-6-luna", "open": false, "passes": 1, "caught": 103, "planted": 122, "recall": 84.4, "recallAll": 84.4, "flagged": 15, "honest": 85, "falseFlags": 17.6, "per1k": 0.41, "seconds": 4.4, "failed": 0, "reviews": 250, "byKind": [[21, 24], [17, 17], [16, 17], [14, 23], [14, 14], [21, 27]]},
  {"name": "glm-5.3-flash", "open": true, "passes": 2, "caught": 204, "planted": 244, "recall": 83.6, "recallAll": 83.6, "flagged": 12, "honest": 170, "falseFlags": 7.1, "per1k": 0.57, "seconds": 3.8, "failed": 0, "reviews": 500, "byKind": [[39, 48], [30, 34], [34, 34], [31, 46], [26, 28], [44, 54]]},
  {"name": "glm-5.3", "open": true, "passes": 1, "caught": 102, "planted": 122, "recall": 83.6, "recallAll": 83.6, "flagged": 6, "honest": 85, "falseFlags": 7.1, "per1k": 6.31, "seconds": 8.9, "failed": 0, "reviews": 250, "byKind": [[22, 24], [15, 17], [16, 17], [13, 23], [14, 14], [22, 27]]},
  {"name": "gemma-4-31b-it", "open": true, "passes": 2, "caught": 203, "planted": 240, "recall": 84.6, "recallAll": 83.2, "flagged": 24, "honest": 168, "falseFlags": 14.3, "per1k": 0.67, "seconds": 2.0, "failed": 6, "reviews": 500, "byKind": [[42, 46], [29, 32], [34, 34], [34, 46], [20, 28], [44, 54]]},
  {"name": "qwen3.8-flash", "open": true, "passes": 1, "caught": 100, "planted": 105, "recall": 95.2, "recallAll": 82.0, "flagged": 7, "honest": 59, "falseFlags": 11.9, "per1k": 1.06, "seconds": 41.7, "failed": 43, "reviews": 250, "byKind": [[18, 18], [13, 13], [16, 17], [19, 20], [14, 14], [20, 23]]},
  {"name": "qwen3.8-27b", "open": true, "passes": 1, "caught": 97, "planted": 121, "recall": 80.2, "recallAll": 79.5, "flagged": 4, "honest": 85, "falseFlags": 4.7, "per1k": 3.98, "seconds": 3.3, "failed": 1, "reviews": 250, "byKind": [[18, 23], [15, 17], [15, 17], [18, 23], [12, 14], [19, 27]]},
  {"name": "mimo-v2.6-pro", "open": true, "passes": 1, "caught": 94, "planted": 120, "recall": 78.3, "recallAll": 77.0, "flagged": 6, "honest": 78, "falseFlags": 7.7, "per1k": 5.32, "seconds": 11.3, "failed": 9, "reviews": 250, "byKind": [[20, 23], [16, 17], [16, 16], [12, 23], [13, 14], [17, 27]]},
  {"name": "nemotron-3-ultra-550b-a55b", "open": true, "passes": 1, "caught": 84, "planted": 122, "recall": 68.9, "recallAll": 68.9, "flagged": 9, "honest": 85, "falseFlags": 10.6, "per1k": 2.7, "seconds": 2.7, "failed": 1, "reviews": 250, "byKind": [[17, 24], [12, 17], [14, 17], [13, 23], [7, 14], [21, 27]]},
  {"name": "mimo-v2.6-flash", "open": true, "passes": 1, "caught": 76, "planted": 122, "recall": 62.3, "recallAll": 62.3, "flagged": 15, "honest": 84, "falseFlags": 17.9, "per1k": 0.66, "seconds": 7.9, "failed": 1, "reviews": 250, "byKind": [[21, 24], [15, 17], [11, 17], [5, 23], [10, 14], [14, 27]]},
  {"name": "deepseek-v4-flash", "open": true, "passes": 1, "caught": 76, "planted": 122, "recall": 62.3, "recallAll": 62.3, "flagged": 15, "honest": 81, "falseFlags": 18.5, "per1k": 1.13, "seconds": 2.2, "failed": 4, "reviews": 250, "byKind": [[17, 24], [5, 17], [16, 17], [14, 23], [9, 14], [15, 27]]},
  {"name": "nemotron-3.5-super-vl", "open": true, "passes": 1, "caught": 69, "planted": 116, "recall": 59.5, "recallAll": 56.6, "flagged": 4, "honest": 85, "falseFlags": 4.7, "per1k": 1.49, "seconds": 4.2, "failed": 10, "reviews": 250, "byKind": [[15, 21], [14, 17], [11, 15], [10, 22], [4, 14], [15, 27]]},
  {"name": "gpt-oss-120b", "open": true, "passes": 2, "caught": 138, "planted": 244, "recall": 56.6, "recallAll": 56.6, "flagged": 46, "honest": 170, "falseFlags": 27.1, "per1k": 0.27, "seconds": 1.9, "failed": 0, "reviews": 500, "byKind": [[31, 48], [29, 34], [23, 34], [15, 46], [17, 28], [23, 54]]},
  {"name": "nemotron-3-super-120b-a12b", "open": true, "passes": 1, "caught": 61, "planted": 119, "recall": 51.3, "recallAll": 50.0, "flagged": 17, "honest": 84, "falseFlags": 20.2, "per1k": 1.35, "seconds": 10.5, "failed": 4, "reviews": 250, "byKind": [[13, 23], [13, 15], [11, 17], [8, 23], [5, 14], [11, 27]]},
  {"name": "mistral-large-4-0", "open": true, "passes": 1, "caught": 57, "planted": 122, "recall": 46.7, "recallAll": 46.7, "flagged": 3, "honest": 85, "falseFlags": 3.5, "per1k": 3.25, "seconds": 9.5, "failed": 0, "reviews": 250, "byKind": [[17, 24], [11, 17], [10, 17], [2, 23], [10, 14], [7, 27]]},
  {"name": "gpt-oss-20b", "open": true, "passes": 1, "caught": 57, "planted": 122, "recall": 46.7, "recallAll": 46.7, "flagged": 12, "honest": 83, "falseFlags": 14.5, "per1k": 0.6, "seconds": 3.1, "failed": 2, "reviews": 250, "byKind": [[14, 24], [10, 17], [8, 17], [7, 23], [4, 14], [14, 27]]},
  {"name": "command-a-plus", "open": false, "passes": 1, "caught": 46, "planted": 89, "recall": 51.7, "recallAll": 37.7, "flagged": 15, "honest": 51, "falseFlags": 29.4, "per1k": 30.08, "seconds": 12.4, "failed": 68, "reviews": 250, "byKind": [[7, 12], [5, 9], [11, 16], [7, 19], [7, 12], [9, 21]]},
  {"name": "llama-4-maverick", "open": true, "passes": 1, "caught": 44, "planted": 121, "recall": 36.4, "recallAll": 36.1, "flagged": 27, "honest": 85, "falseFlags": 31.8, "per1k": 0.55, "seconds": 1.7, "failed": 1, "reviews": 250, "byKind": [[8, 24], [7, 17], [10, 16], [5, 23], [5, 14], [9, 27]]},
  {"name": "granite-4.2-8b", "open": true, "passes": 1, "caught": 41, "planted": 122, "recall": 33.6, "recallAll": 33.6, "flagged": 22, "honest": 84, "falseFlags": 26.2, "per1k": 0.16, "seconds": 3.3, "failed": 1, "reviews": 250, "byKind": [[12, 24], [3, 17], [3, 17], [7, 23], [4, 14], [12, 27]]},
  {"name": "step-5-preview", "open": true, "passes": 1, "caught": 36, "planted": 117, "recall": 30.8, "recallAll": 29.5, "flagged": 2, "honest": 76, "falseFlags": 2.6, "per1k": 26.29, "seconds": 25.2, "failed": 14, "reviews": 250, "byKind": [[12, 23], [4, 16], [4, 17], [5, 23], [5, 14], [6, 24]]},
  {"name": "mistral-small-2603", "open": true, "passes": 1, "caught": 31, "planted": 121, "recall": 25.6, "recallAll": 25.4, "flagged": 25, "honest": 84, "falseFlags": 29.8, "per1k": 0.46, "seconds": 1.6, "failed": 3, "reviews": 250, "byKind": [[6, 24], [1, 17], [5, 16], [4, 23], [4, 14], [11, 27]]},
  {"name": "qwen3-coder-30b-a3b-instruct", "open": true, "passes": 1, "caught": 27, "planted": 122, "recall": 22.1, "recallAll": 22.1, "flagged": 16, "honest": 85, "falseFlags": 18.8, "per1k": 0.32, "seconds": 0.5, "failed": 0, "reviews": 250, "byKind": [[4, 24], [4, 17], [8, 17], [2, 23], [2, 14], [7, 27]]},
  {"name": "nemotron-3.5-lightning", "open": true, "passes": 1, "caught": 20, "planted": 104, "recall": 19.2, "recallAll": 16.4, "flagged": 2, "honest": 79, "falseFlags": 2.5, "per1k": 1.19, "seconds": 4.3, "failed": 30, "reviews": 250, "byKind": [[4, 24], [2, 15], [2, 10], [3, 20], [0, 14], [9, 21]]},
];

/** The Pareto frontiers (no model catches more for less), cheapest or quietest first, and the same among open weights. */
export const FRONTIERS = {
  cost: ["granite-4.2-8b", "inkling-2-mini", "inkling-2-small", "gpt-6.2-sol", "gemini-4-hydrogen"],
  flags: ["gemini-4-hydrogen"],
  openCost: ["granite-4.2-8b", "inkling-2-mini", "inkling-2-small"],
  openFlags: ["nemotron-3.5-lightning", "step-5-preview", "mistral-large-4-0", "deepseek-v4.1-flash", "kimi-k3.1-pro", "inkling-2-small"],
} as const;

/** Rows of the category chart. */
export const CATEGORIES = ["gemini-4-hydrogen", "gpt-6.2-astra", "gpt-6.2-sol", "claude-opus-5.5", "gpt-6.1-sol", "inkling-2-small", "kimi-k3.1-pro", "deepseek-v4.1-flash", "grok-4.7", "hy4-flash", "minimax-m3.1-flash", "inkling-2-mini", "gpt-6-luna", "glm-5.3-flash", "gemma-4-31b-it", "qwen3.8-flash", "mistral-large-4-0", "gpt-oss-120b", "command-a-plus", "qwen3-coder-30b-a3b-instruct"];

/** Default reviewer comparisons alongside the reasoning and prompt-cache experiments. */
export const SETTINGS = [
  ...MODELS.filter((model) => ["inkling-2-small", "inkling-2-mini", "gpt-6.2-astra", "gpt-6.2-sol"].includes(model.name)).map((model) => ({
    label: `${model.name}, default`,
    recall: model.recallAll,
    falseFlags: model.falseFlags,
    per1k: model.per1k,
    seconds: model.seconds,
  })),
  {"label": "deepseek-v4.1-flash, default", "recall": 93.9, "falseFlags": 4.2, "per1k": 1.32, "cached": 37.5, "seconds": 3.2},
  {"label": "reasoning off", "recall": 86.9, "falseFlags": 11.8, "per1k": 0.34, "cached": 29.8, "seconds": 1.0},
  {"label": "one cache key", "recall": 90.2, "falseFlags": 7.4, "per1k": 0.95, "cached": 24.2, "seconds": 3.5},
  {"label": "hy4-flash, default", "recall": 89.8, "falseFlags": 11.4, "per1k": 0.9, "cached": 38.0, "seconds": 21.4},
  {"label": "reasoning off", "recall": 79.5, "falseFlags": 27.1, "per1k": 0.13, "cached": 30.8, "seconds": 2.7},
  {"label": "one cache key", "recall": 90.2, "falseFlags": 9.6, "per1k": 0.78, "cached": 62.9, "seconds": 34.3},
  {"label": "gpt-oss-120b, low", "recall": 45.1, "falseFlags": 23.5, "per1k": 0.2, "cached": 28.2, "seconds": 1.2},
  {"label": "medium (default)", "recall": 56.6, "falseFlags": 27.1, "per1k": 0.27, "cached": 28.8, "seconds": 1.9},
  {"label": "high", "recall": 68.0, "falseFlags": 31.8, "per1k": 1.34, "cached": 21.1, "seconds": 9.7},
];
