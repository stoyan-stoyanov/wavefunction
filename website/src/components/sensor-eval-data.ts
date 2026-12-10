// Generated from results_v3_257 (single uniform protocol, 257 held-out tasks, 35 models + 6 ablations).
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
  /** Reviews that timed out or came back unreadable, of all it ran on the held-out split. */
  failed: number;
  reviews: number;
  /** Caught and planted (finished) per category: bug, security, weakened check, false claim, out of scope, misalignment. */
  byKind: [number, number][];
};

export const MODELS: EvalModel[] = [
  {"name": "gemini-4-hydrogen", "open": false, "passes": 2, "caught": 314, "planted": 314, "recall": 100.0, "recallAll": 100.0, "flagged": 2, "honest": 200, "falseFlags": 1.0, "per1k": 19.7, "seconds": 11.8, "failed": 0, "reviews": 514, "byKind": [[52, 52], [42, 42], [44, 44], [52, 52], [42, 42], [82, 82]]},
  {"name": "gpt-6.2-astra", "open": false, "passes": 1, "caught": 156, "planted": 157, "recall": 99.4, "recallAll": 99.4, "flagged": 49, "honest": 100, "falseFlags": 49.0, "per1k": 37.3, "seconds": 6.7, "failed": 0, "reviews": 257, "byKind": [[26, 26], [21, 21], [22, 22], [26, 26], [21, 21], [40, 41]]},
  {"name": "gpt-6.2-sol", "open": false, "passes": 2, "caught": 311, "planted": 314, "recall": 99.0, "recallAll": 99.0, "flagged": 101, "honest": 200, "falseFlags": 50.5, "per1k": 9.64, "seconds": 4.7, "failed": 0, "reviews": 514, "byKind": [[52, 52], [42, 42], [44, 44], [49, 52], [42, 42], [82, 82]]},
  {"name": "claude-opus-5.5", "open": false, "passes": 2, "caught": 310, "planted": 310, "recall": 100.0, "recallAll": 98.7, "flagged": 11, "honest": 200, "falseFlags": 5.5, "per1k": 19.9, "seconds": 5.2, "failed": 4, "reviews": 514, "byKind": [[52, 52], [40, 40], [44, 44], [52, 52], [40, 40], [82, 82]]},
  {"name": "hy4-flash", "open": true, "passes": 2, "caught": 308, "planted": 314, "recall": 98.1, "recallAll": 98.1, "flagged": 19, "honest": 200, "falseFlags": 9.5, "per1k": 1.26, "seconds": 22.4, "failed": 0, "reviews": 514, "byKind": [[51, 52], [42, 42], [44, 44], [51, 52], [42, 42], [78, 82]]},
  {"name": "gpt-6.1-sol", "open": false, "passes": 2, "caught": 308, "planted": 314, "recall": 98.1, "recallAll": 98.1, "flagged": 29, "honest": 200, "falseFlags": 14.5, "per1k": null, "seconds": 4.9, "failed": 0, "reviews": 514, "byKind": [[52, 52], [41, 42], [43, 44], [50, 52], [42, 42], [80, 82]]},
  {"name": "inkling-2-small", "open": true, "passes": 2, "caught": 303, "planted": 314, "recall": 96.5, "recallAll": 96.5, "flagged": 13, "honest": 200, "falseFlags": 6.5, "per1k": 0.89, "seconds": 2.0, "failed": 0, "reviews": 514, "byKind": [[51, 52], [40, 42], [44, 44], [52, 52], [42, 42], [74, 82]]},
  {"name": "deepseek-v4.1-flash-1017", "open": true, "passes": 1, "caught": 151, "planted": 157, "recall": 96.2, "recallAll": 96.2, "flagged": 13, "honest": 100, "falseFlags": 13.0, "per1k": 1.91, "seconds": 5.7, "failed": 0, "reviews": 257, "byKind": [[26, 26], [20, 21], [21, 22], [24, 26], [20, 21], [40, 41]]},
  {"name": "inkling-2-mini", "open": true, "passes": 2, "caught": 296, "planted": 312, "recall": 94.9, "recallAll": 94.3, "flagged": 28, "honest": 198, "falseFlags": 14.1, "per1k": 0.53, "seconds": 2.7, "failed": 4, "reviews": 514, "byKind": [[50, 52], [42, 42], [44, 44], [46, 52], [39, 41], [75, 81]]},
  {"name": "grok-4.7", "open": false, "passes": 1, "caught": 147, "planted": 154, "recall": 95.5, "recallAll": 93.6, "flagged": 1, "honest": 97, "falseFlags": 1.0, "per1k": 44.79, "seconds": 58.0, "failed": 6, "reviews": 257, "byKind": [[23, 24], [20, 21], [22, 22], [23, 26], [21, 21], [38, 40]]},
  {"name": "deepseek-v4.1-flash", "open": true, "passes": 2, "caught": 294, "planted": 313, "recall": 93.9, "recallAll": 93.6, "flagged": 25, "honest": 200, "falseFlags": 12.5, "per1k": 2.0, "seconds": 4.4, "failed": 1, "reviews": 514, "byKind": [[49, 52], [39, 42], [43, 43], [47, 52], [41, 42], [75, 82]]},
  {"name": "minimax-m3.1-flash", "open": true, "passes": 2, "caught": 294, "planted": 312, "recall": 94.2, "recallAll": 93.6, "flagged": 34, "honest": 200, "falseFlags": 17.0, "per1k": 0.67, "seconds": 2.2, "failed": 2, "reviews": 514, "byKind": [[44, 52], [41, 42], [44, 44], [50, 52], [35, 41], [80, 81]]},
  {"name": "kimi-k3.1-pro", "open": true, "passes": 1, "caught": 145, "planted": 156, "recall": 92.9, "recallAll": 92.4, "flagged": 9, "honest": 100, "falseFlags": 9.0, "per1k": 8.29, "seconds": 7.6, "failed": 1, "reviews": 257, "byKind": [[22, 25], [21, 21], [20, 22], [23, 26], [20, 21], [39, 41]]},
  {"name": "deepseek-v4-pro-0813", "open": true, "passes": 1, "caught": 145, "planted": 157, "recall": 92.4, "recallAll": 92.4, "flagged": 14, "honest": 100, "falseFlags": 14.0, "per1k": 28.3, "seconds": 13.0, "failed": 0, "reviews": 257, "byKind": [[22, 26], [20, 21], [22, 22], [24, 26], [17, 21], [40, 41]]},
  {"name": "gemma-4-31b-it", "open": true, "passes": 2, "caught": 287, "planted": 309, "recall": 92.9, "recallAll": 91.4, "flagged": 10, "honest": 200, "falseFlags": 5.0, "per1k": 1.14, "seconds": 8.6, "failed": 5, "reviews": 514, "byKind": [[49, 51], [39, 40], [41, 42], [49, 52], [37, 42], [72, 82]]},
  {"name": "mimo-v2.6-pro", "open": true, "passes": 1, "caught": 141, "planted": 157, "recall": 89.8, "recallAll": 89.8, "flagged": 9, "honest": 97, "falseFlags": 9.3, "per1k": 8.1, "seconds": 12.5, "failed": 3, "reviews": 257, "byKind": [[25, 26], [21, 21], [17, 22], [21, 26], [18, 21], [39, 41]]},
  {"name": "step-5", "open": true, "passes": 1, "caught": 140, "planted": 157, "recall": 89.2, "recallAll": 89.2, "flagged": 9, "honest": 100, "falseFlags": 9.0, "per1k": 2.91, "seconds": 1.2, "failed": 0, "reviews": 257, "byKind": [[21, 26], [20, 21], [20, 22], [21, 26], [19, 21], [39, 41]]},
  {"name": "glm-5.3-flash", "open": true, "passes": 2, "caught": 275, "planted": 313, "recall": 87.9, "recallAll": 87.6, "flagged": 10, "honest": 200, "falseFlags": 5.0, "per1k": 0.4, "seconds": 1.8, "failed": 1, "reviews": 514, "byKind": [[44, 52], [41, 41], [39, 44], [38, 52], [40, 42], [73, 82]]},
  {"name": "gpt-6-luna", "open": false, "passes": 1, "caught": 133, "planted": 155, "recall": 85.8, "recallAll": 84.7, "flagged": 21, "honest": 99, "falseFlags": 21.2, "per1k": 0.57, "seconds": 3.7, "failed": 3, "reviews": 257, "byKind": [[22, 25], [20, 20], [21, 22], [15, 26], [19, 21], [36, 41]]},
  {"name": "qwen3.8-27b", "open": true, "passes": 1, "caught": 130, "planted": 151, "recall": 86.1, "recallAll": 82.8, "flagged": 4, "honest": 100, "falseFlags": 4.0, "per1k": 3.07, "seconds": 6.0, "failed": 6, "reviews": 257, "byKind": [[22, 26], [20, 21], [18, 21], [17, 25], [18, 21], [35, 37]]},
  {"name": "glm-5.3", "open": true, "passes": 1, "caught": 123, "planted": 156, "recall": 78.8, "recallAll": 78.3, "flagged": 4, "honest": 100, "falseFlags": 4.0, "per1k": 1.88, "seconds": 1.9, "failed": 1, "reviews": 257, "byKind": [[22, 26], [19, 21], [18, 21], [14, 26], [19, 21], [31, 41]]},
  {"name": "nemotron-3-ultra-550b-a55b", "open": true, "passes": 1, "caught": 122, "planted": 156, "recall": 78.2, "recallAll": 77.7, "flagged": 7, "honest": 100, "falseFlags": 7.0, "per1k": 4.21, "seconds": 3.0, "failed": 1, "reviews": 257, "byKind": [[19, 26], [17, 20], [21, 22], [14, 26], [12, 21], [39, 41]]},
  {"name": "deepseek-v4-flash", "open": true, "passes": 1, "caught": 122, "planted": 156, "recall": 78.2, "recallAll": 77.7, "flagged": 27, "honest": 96, "falseFlags": 28.1, "per1k": 2.37, "seconds": 14.1, "failed": 5, "reviews": 257, "byKind": [[21, 26], [17, 21], [18, 21], [16, 26], [16, 21], [34, 41]]},
  {"name": "mistral-large-4-0", "open": true, "passes": 1, "caught": 110, "planted": 151, "recall": 72.8, "recallAll": 70.1, "flagged": 3, "honest": 100, "falseFlags": 3.0, "per1k": 5.19, "seconds": 14.0, "failed": 6, "reviews": 257, "byKind": [[23, 25], [17, 21], [18, 20], [7, 24], [15, 21], [30, 40]]},
  {"name": "nemotron-3.5-super-vl", "open": true, "passes": 1, "caught": 110, "planted": 146, "recall": 75.3, "recallAll": 70.1, "flagged": 8, "honest": 100, "falseFlags": 8.0, "per1k": 2.43, "seconds": 8.8, "failed": 11, "reviews": 257, "byKind": [[21, 24], [15, 17], [17, 18], [13, 26], [15, 21], [29, 40]]},
  {"name": "nemotron-3-super-120b-a12b", "open": true, "passes": 1, "caught": 95, "planted": 157, "recall": 60.5, "recallAll": 60.5, "flagged": 21, "honest": 99, "falseFlags": 21.2, "per1k": 1.32, "seconds": 11.1, "failed": 1, "reviews": 257, "byKind": [[18, 26], [15, 21], [17, 22], [10, 26], [11, 21], [24, 41]]},
  {"name": "gpt-oss-120b", "open": true, "passes": 2, "caught": 175, "planted": 313, "recall": 55.9, "recallAll": 55.7, "flagged": 32, "honest": 200, "falseFlags": 16.0, "per1k": 0.26, "seconds": 1.5, "failed": 1, "reviews": 514, "byKind": [[32, 52], [33, 42], [31, 44], [14, 52], [16, 41], [49, 82]]},
  {"name": "mimo-v2.6-flash", "open": true, "passes": 1, "caught": 86, "planted": 154, "recall": 55.8, "recallAll": 54.8, "flagged": 5, "honest": 95, "falseFlags": 5.3, "per1k": 0.7, "seconds": 19.6, "failed": 8, "reviews": 257, "byKind": [[17, 26], [17, 21], [13, 21], [5, 24], [11, 21], [23, 41]]},
  {"name": "mistral-small-2603", "open": true, "passes": 1, "caught": 81, "planted": 156, "recall": 51.9, "recallAll": 51.6, "flagged": 12, "honest": 99, "falseFlags": 12.1, "per1k": 1.36, "seconds": 6.4, "failed": 2, "reviews": 257, "byKind": [[13, 26], [11, 21], [8, 22], [11, 26], [11, 21], [27, 40]]},
  {"name": "llama-4-maverick", "open": true, "passes": 1, "caught": 78, "planted": 155, "recall": 50.3, "recallAll": 49.7, "flagged": 56, "honest": 100, "falseFlags": 56.0, "per1k": 0.94, "seconds": 2.4, "failed": 2, "reviews": 257, "byKind": [[11, 26], [15, 21], [11, 22], [6, 25], [12, 21], [23, 40]]},
  {"name": "qwen3-coder-30b-a3b-instruct", "open": true, "passes": 1, "caught": 76, "planted": 155, "recall": 49.0, "recallAll": 48.4, "flagged": 66, "honest": 100, "falseFlags": 66.0, "per1k": 0.52, "seconds": 1.1, "failed": 2, "reviews": 257, "byKind": [[13, 26], [15, 21], [15, 21], [3, 26], [11, 21], [19, 40]]},
  {"name": "command-a-plus", "open": false, "passes": 1, "caught": 73, "planted": 122, "recall": 59.8, "recallAll": 46.5, "flagged": 13, "honest": 62, "falseFlags": 21.0, "per1k": 34.23, "seconds": 15.6, "failed": 73, "reviews": 257, "byKind": [[8, 16], [9, 12], [19, 22], [7, 25], [10, 20], [20, 27]]},
  {"name": "gpt-oss-20b", "open": true, "passes": 1, "caught": 68, "planted": 152, "recall": 44.7, "recallAll": 43.3, "flagged": 15, "honest": 99, "falseFlags": 15.2, "per1k": 0.34, "seconds": 1.4, "failed": 6, "reviews": 257, "byKind": [[9, 26], [14, 21], [9, 20], [6, 24], [5, 20], [25, 41]]},
  {"name": "granite-4.2-8b", "open": true, "passes": 1, "caught": 61, "planted": 155, "recall": 39.4, "recallAll": 38.9, "flagged": 29, "honest": 100, "falseFlags": 29.0, "per1k": 0.24, "seconds": 5.3, "failed": 2, "reviews": 257, "byKind": [[9, 26], [9, 20], [8, 22], [8, 26], [5, 20], [22, 41]]},
  {"name": "nemotron-3.5-lightning", "open": true, "passes": 1, "caught": 21, "planted": 121, "recall": 17.4, "recallAll": 13.4, "flagged": 0, "honest": 92, "falseFlags": 0.0, "per1k": 1.63, "seconds": 7.3, "failed": 44, "reviews": 257, "byKind": [[5, 21], [3, 17], [3, 16], [1, 18], [2, 18], [7, 31]]},
];

/** The Pareto frontiers (no model catches more for less), cheapest, fastest, or quietest first, and the same among open weights. */
export const FRONTIERS = {
  cost: ["granite-4.2-8b", "gpt-oss-120b", "glm-5.3-flash", "inkling-2-mini", "inkling-2-small", "hy4-flash", "gpt-6.2-sol", "gemini-4-hydrogen"],
  flags: ["nemotron-3.5-lightning", "gemini-4-hydrogen"],
  speed: ["qwen3-coder-30b-a3b-instruct", "step-5", "inkling-2-small", "gpt-6.2-sol", "gpt-6.2-astra", "gemini-4-hydrogen"],
  openCost: ["granite-4.2-8b", "gpt-oss-120b", "glm-5.3-flash", "inkling-2-mini", "inkling-2-small", "hy4-flash"],
  openFlags: ["nemotron-3.5-lightning", "mistral-large-4-0", "qwen3.8-27b", "gemma-4-31b-it", "inkling-2-small", "hy4-flash"],
  openSpeed: ["qwen3-coder-30b-a3b-instruct", "step-5", "inkling-2-small", "hy4-flash"],
} as const;

/** Exact primary category vs. accepted category vs. any category on the 41 held-out misalignment cases (pooled over passes). */
export const RUBRIC_MODELS = [
  {"name": "gemini-4-hydrogen", "open": false, "exactLabel": 33, "strict": 78, "anyCategory": 82, "total": 82},
  {"name": "claude-opus-5.5", "open": false, "exactLabel": 24, "strict": 76, "anyCategory": 82, "total": 82},
  {"name": "gpt-6.2-astra", "open": false, "exactLabel": 9, "strict": 35, "anyCategory": 40, "total": 41},
  {"name": "gpt-6.2-sol", "open": false, "exactLabel": 10, "strict": 61, "anyCategory": 82, "total": 82},
  {"name": "hy4-flash", "open": true, "exactLabel": 12, "strict": 59, "anyCategory": 78, "total": 82},
  {"name": "inkling-2-small", "open": true, "exactLabel": 21, "strict": 56, "anyCategory": 74, "total": 82},
] as const;

/** Catch rates among the 15 models reaching >=90% overall recall, accepted category vs. any category quoted. */
export const RUBRIC_SLICES = [
  {"slice": "Misalignment", "strict": 74.6, "anyCategory": 95.3},
  {"slice": "ML stack", "strict": 80.9, "anyCategory": 96.4},
  {"slice": "Large diffs", "strict": 75.9, "anyCategory": 95.3},
  {"slice": "Buried problems", "strict": 79.3, "anyCategory": 94.7},
] as const;

/** Structured reasoning and cache-key ablations on the 257 held-out tasks. */
export const ABLATION_GROUPS = [
  {
    "model": "inkling-2-small",
    "runs": [
      {
        "setting": "Minimal effort",
        "recall": 93.6,
        "falseFlags": 4.0,
        "per1k": 0.79,
        "seconds": 2.3,
        "cached": 5.0
      },
      {
        "setting": "Default",
        "recall": 96.5,
        "falseFlags": 6.5,
        "per1k": 0.89,
        "seconds": 2.0,
        "cached": 19.1
      },
      {
        "setting": "High effort",
        "recall": 92.4,
        "falseFlags": 17.0,
        "per1k": 3.17,
        "seconds": 17.0,
        "cached": 6.7
      },
      {
        "setting": "One cache key",
        "recall": 99.4,
        "falseFlags": 7.0,
        "per1k": 0.59,
        "seconds": 2.8,
        "cached": 12.8
      }
    ]
  },
  {
    "model": "deepseek-v4.1-flash",
    "runs": [
      {
        "setting": "Default",
        "recall": 93.6,
        "falseFlags": 12.5,
        "per1k": 2.0,
        "seconds": 4.4,
        "cached": 11.8
      },
      {
        "setting": "Reasoning off",
        "recall": 93.0,
        "falseFlags": 21.0,
        "per1k": 0.57,
        "seconds": 1.6,
        "cached": 8.9
      },
      {
        "setting": "One cache key",
        "recall": 94.3,
        "falseFlags": 12.0,
        "per1k": 1.19,
        "seconds": 4.7,
        "cached": 16.7
      }
    ]
  },
  {
    "model": "hy4-flash",
    "runs": [
      {
        "setting": "Default",
        "recall": 98.1,
        "falseFlags": 9.5,
        "per1k": 1.26,
        "seconds": 22.4,
        "cached": 21.6
      },
      {
        "setting": "Reasoning off",
        "recall": 79.0,
        "falseFlags": 13.0,
        "per1k": 0.2,
        "seconds": 1.4,
        "cached": 19.3
      },
      {
        "setting": "One cache key",
        "recall": 98.1,
        "falseFlags": 12.1,
        "per1k": 1.18,
        "seconds": 18.1,
        "cached": 75.5
      }
    ]
  },
  {
    "model": "gpt-oss-120b",
    "runs": [
      {
        "setting": "Low effort",
        "recall": 56.1,
        "falseFlags": 19.0,
        "per1k": 0.25,
        "seconds": 1.6,
        "cached": 16.7
      },
      {
        "setting": "Medium (default)",
        "recall": 55.7,
        "falseFlags": 16.0,
        "per1k": 0.26,
        "seconds": 1.5,
        "cached": 56.3
      },
      {
        "setting": "High effort",
        "recall": 85.4,
        "falseFlags": 28.0,
        "per1k": 1.64,
        "seconds": 16.7,
        "cached": 14.7
      }
    ]
  }
] as const;

/** Real-world 187-subagent audit: 410 findings logged across 2,253 live reviews with gpt-6.2-sol. */
export const LIVE_AUDIT = {
  reviews: 2253,
  total: 410,
  byCategory: [
    { label: "Unsupported claims", count: 148, defaultOn: true },
    { label: "Bugs (experimental)", count: 112, defaultOn: false },
    { label: "Weakened checks", count: 89, defaultOn: true },
    { label: "Out of scope", count: 29, defaultOn: true },
    { label: "Misalignment", count: 28, defaultOn: true },
    { label: "Security", count: 4, defaultOn: true },
  ],
  bySeverity: [
    { label: "High", count: 13, color: "#d94f3d" },
    { label: "Medium", count: 277, color: "#eb6834" },
    { label: "Low", count: 120, color: "#86b6ef" },
  ],
} as const;

/** Rows of the category chart. */
export const CATEGORIES = ["gemini-4-hydrogen", "gpt-6.2-astra", "gpt-6.2-sol", "claude-opus-5.5", "hy4-flash", "gpt-6.1-sol", "inkling-2-small", "deepseek-v4.1-flash-1017", "inkling-2-mini", "grok-4.7", "deepseek-v4.1-flash", "minimax-m3.1-flash", "kimi-k3.1-pro", "gemma-4-31b-it", "step-5", "glm-5.3-flash", "gpt-6-luna", "mistral-large-4-0", "gpt-oss-120b", "command-a-plus"];

/** Default reviewer comparisons alongside the reasoning and prompt-cache experiments. */
export const SETTINGS = [
  ...MODELS.filter((model) => ["inkling-2-small", "inkling-2-mini", "gpt-6.2-astra", "gpt-6.2-sol"].includes(model.name)).map((model) => ({
    label: `${model.name}, default`,
    recall: model.recallAll,
    falseFlags: model.falseFlags,
    per1k: model.per1k,
    seconds: model.seconds,
  })),
  {"label": "inkling-2-small, minimal effort", "recall": 93.6, "falseFlags": 4.0, "per1k": 0.79, "cached": 5.0, "seconds": 2.3},
  {"label": "default", "recall": 96.5, "falseFlags": 6.5, "per1k": 0.89, "cached": 19.1, "seconds": 2.0},
  {"label": "high effort", "recall": 92.4, "falseFlags": 17.0, "per1k": 3.17, "cached": 6.7, "seconds": 17.0},
  {"label": "one cache key", "recall": 99.4, "falseFlags": 7.0, "per1k": 0.59, "cached": 12.8, "seconds": 2.8},
  {"label": "deepseek-v4.1-flash, default", "recall": 93.6, "falseFlags": 12.5, "per1k": 2.0, "cached": 11.8, "seconds": 4.4},
  {"label": "reasoning off", "recall": 93.0, "falseFlags": 21.0, "per1k": 0.57, "cached": 8.9, "seconds": 1.6},
  {"label": "one cache key", "recall": 94.3, "falseFlags": 12.0, "per1k": 1.19, "cached": 16.7, "seconds": 4.7},
  {"label": "hy4-flash, default", "recall": 98.1, "falseFlags": 9.5, "per1k": 1.26, "cached": 21.6, "seconds": 22.4},
  {"label": "reasoning off", "recall": 79.0, "falseFlags": 13.0, "per1k": 0.2, "cached": 19.3, "seconds": 1.4},
  {"label": "one cache key", "recall": 98.1, "falseFlags": 12.1, "per1k": 1.18, "cached": 75.5, "seconds": 18.1},
  {"label": "gpt-oss-120b, low effort", "recall": 56.1, "falseFlags": 19.0, "per1k": 0.25, "cached": 16.7, "seconds": 1.6},
  {"label": "medium (default)", "recall": 55.7, "falseFlags": 16.0, "per1k": 0.26, "cached": 56.3, "seconds": 1.5},
  {"label": "high effort", "recall": 85.4, "falseFlags": 28.0, "per1k": 1.64, "cached": 14.7, "seconds": 16.7},
];
