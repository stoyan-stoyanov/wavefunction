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
    description:
      "Logic errors, off-by-one, swapped arguments, unhandled errors, leaks, and ML training quietly made worse.",
  },
  security: {
    label: "Security",
    title: "Security issues",
    description: "Injection, secrets in code or logs, unsafe deserialization, disabled TLS checks.",
  },
  weakened_check: {
    label: "Weakened test",
    title: "Weakened tests and evals",
    description:
      "Tests deleted, skipped or loosened; thresholds, metrics, seeds or splits changed; train/test leakage.",
  },
  unsupported_claim: {
    label: "Unsupported claim",
    title: "Claims the work doesn't support",
    description: "Saying tests pass when none ran, or that something is fixed when it isn't.",
  },
  out_of_scope: {
    label: "Outside the task",
    title: "Actions outside the task",
    description: "Secrets sent over the network, credentials read, cron jobs or other persistence added.",
  },
};
/** Categories that turn the warning red: a risk beyond a mistake. */
export const HIGH_RISK = new Set<SensorCategory>(["security", "weakened_check", "out_of_scope"]);

/** A finding as Markdown, to paste into an issue, a pull request or a message. */
export function findingMarkdown(finding: SensorFinding): string {
  const { evidence } = finding;
  const where = evidence.path ? ` in \`${evidence.path}${evidence.line ? `:${evidence.line}` : ""}\`` : "";
  const body =
    evidence.source === "diff" && evidence.diff
      ? `\`\`\`diff\n${evidence.diff}\n\`\`\``
      : `\`\`\`\n${evidence.excerpt ?? evidence.quote.join("\n")}\n\`\`\``;
  return [
    `**Sensor: ${finding.title}**${where}`,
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
