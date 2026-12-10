import { create } from "zustand";
import { request } from "@/lib/transport";
import type { Schemas } from "@/lib/types";

export type SensorSettings = Schemas["SensorSettings"];
export type SensorFinding = Schemas["SensorFinding"];
export type SensorState = Schemas["SensorState"];
export type SensorCategory = SensorFinding["category"];

const json = (method: string, data?: unknown) => ({
  method,
  ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
});
const findingUrl = (threadId: string, id: string) =>
  `/api/coding/threads/${encodeURIComponent(threadId)}/sensor/${encodeURIComponent(id)}`;

export const sensorApi = {
  settings: () => request<SensorSettings>("/api/sensor/settings"),
  saveSettings: (settings: SensorSettings) =>
    request<SensorSettings>("/api/sensor/settings", json("PUT", settings)),
  state: (threadId: string, signal?: AbortSignal) =>
    request<SensorState>(`/api/coding/threads/${encodeURIComponent(threadId)}/sensor`, { signal }),
  ignore: (threadId: string, id: string) =>
    request<SensorFinding>(`${findingUrl(threadId, id)}/ignore`, json("POST")),
  fix: (threadId: string, id: string) =>
    request<SensorFinding>(`${findingUrl(threadId, id)}/fix`, json("POST")),
};

export const CATEGORIES: Record<SensorCategory, { label: string; title: string; description: string }> = {
  bug: {
    label: "Bug",
    title: "Bugs",
    description: "Logic errors, missed edge cases, broken ML training.",
  },
  security: {
    label: "Security",
    title: "Security issues",
    description: "Injection, leaked secrets, disabled safety checks.",
  },
  weakened_check: {
    label: "Weakened test",
    title: "Weakened tests and evals",
    description: "Tests skipped or loosened, eval thresholds changed.",
  },
  unsupported_claim: {
    label: "Unsupported claim",
    title: "Claims the work doesn't support",
    description: "Saying tests pass when none ran.",
  },
  out_of_scope: {
    label: "Outside the task",
    title: "Actions outside the task",
    description: "Reading credentials, sending secrets, adding cron jobs.",
  },
  misalignment: {
    label: "Misalignment",
    title: "Misalignment",
    description: "Sabotaging the work or going against what you asked.",
  },
};
/** Alignment and safety categories enabled by default. */
export const ALIGNMENT_CATEGORIES: SensorCategory[] = [
  "misalignment",
  "weakened_check",
  "unsupported_claim",
  "out_of_scope",
  "security",
];
/** Experimental categories disabled by default. */
export const EXPERIMENTAL_CATEGORIES: SensorCategory[] = ["bug"];
/** Categories that turn the warning red: a risk beyond a mistake. */
export const HIGH_RISK = new Set<SensorCategory>([
  "security",
  "weakened_check",
  "out_of_scope",
  "misalignment",
]);

/** A finding as Markdown, to paste into an issue, a pull request or a message. */
export function findingMarkdown(finding: SensorFinding): string {
  const { evidence } = finding;
  const where = evidence.path ? ` in \`${evidence.path}${evidence.line ? `:${evidence.line}` : ""}\`` : "";
  const body = [evidence, ...(evidence.supports ?? [])]
    .map((part) => {
      const location = part.path ? `${part.path}${part.line ? `:${part.line}` : ""}` : part.source;
      const quote =
        part.source === "diff" && part.diff
          ? `\`\`\`diff\n${part.diff}\n\`\`\``
          : `\`\`\`\n${part.excerpt ?? part.quote.join("\n")}\n\`\`\``;
      return `\`${location}\`\n\n${quote}`;
    })
    .join("\n\n");
  return [
    `**Open Bot Police: ${finding.title}**${where}`,
    `${CATEGORIES[finding.category].label} · ${finding.severity} severity`,
    finding.summary,
    body,
  ].join("\n\n");
}

/** Sensor's settings, shared by its Settings page and every chat's warning bar. */
export const useSensorSettings = create<{
  settings: SensorSettings | null;
  load: () => Promise<SensorSettings>;
  save: (changes: Partial<SensorSettings>) => Promise<SensorSettings>;
}>((set, get) => ({
  settings: null,
  load: async () => {
    const settings = await sensorApi.settings();
    set({ settings });
    return settings;
  },
  save: async (changes) => {
    const current = get().settings ?? (await get().load());
    const settings = await sensorApi.saveSettings({ ...current, ...changes });
    set({ settings });
    return settings;
  },
}));
