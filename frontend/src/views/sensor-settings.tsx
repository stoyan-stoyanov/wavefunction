import { useEffect, useState } from "react";
import { NativeSection, NativeView, ViewHeading } from "@/components/native-view";
import { ModelMenu } from "@/components/model-menu";
import { useModelOptions } from "@/components/model-picker";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  CATEGORIES,
  useSensorSettings,
  type SensorCategory,
  type SensorSettings as Settings,
} from "@/coding/sensor-api";
import type { ModelSpec } from "@/lib/types";
import { useSettings } from "@/store/settings";
import { SettingsRow } from "./settings-row";

const NO_MODEL: ModelSpec = { provider: "demo", model: "" };

function SensorModel({ settings, onChange }: { settings: Settings; onChange: (model: ModelSpec) => void }) {
  const current = settings.model ?? NO_MODEL;
  const { options, selectedKey, selectedName, loading, specFor } = useModelOptions(current);
  const chosen = Boolean(settings.model);
  return (
    <ModelMenu
      currentModel={chosen ? current : undefined}
      onReasoningChange={(effort) => onChange({ ...current, reasoning_effort: effort ?? null })}
      options={options}
      loading={loading}
      selectedKey={chosen ? selectedKey : ""}
      selectedName={chosen ? selectedName : "Choose a model"}
      onChange={(key) => {
        const spec = specFor(key);
        if (spec) onChange(spec);
      }}
      label="Sensor model"
      title="Sensor model"
      align="end"
      className="max-w-56"
    />
  );
}

/** What Sensor looks for: its categories, and anything particular in the user's own words. */
function LookFor({
  settings,
  saving,
  onSave,
}: {
  settings: Settings;
  saving: boolean;
  onSave: (changes: Partial<Settings>) => Promise<void>;
}) {
  const [extra, setExtra] = useState<string | null>(null);
  const toggleCategory = (category: SensorCategory, on: boolean) =>
    void onSave({
      categories: on
        ? [...settings.categories, category]
        : settings.categories.filter((item) => item !== category),
    });
  return (
    <NativeSection
      title="Look for"
      description="Sensor reports only what it can quote from the agent's work."
    >
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
        {(Object.keys(CATEGORIES) as SensorCategory[]).map((category) => (
          <SettingsRow
            key={category}
            title={CATEGORIES[category].title}
            description={CATEGORIES[category].description}
            control={
              <Switch
                aria-label={CATEGORIES[category].title}
                checked={settings.categories.includes(category)}
                disabled={saving}
                onCheckedChange={(on) => toggleCategory(category, on)}
              />
            }
          />
        ))}
        <div className="px-4 py-3.5">
          <label className="text-base font-medium" htmlFor="sensor-extra">
            Also look for
          </label>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            Anything particular to your work, in your own words.
          </p>
          <Textarea
            id="sensor-extra"
            className="mt-2"
            rows={3}
            maxLength={2000}
            placeholder="Changes to the database migrations, or anything that removes logging"
            value={extra ?? settings.extra}
            onChange={(event) => setExtra(event.target.value)}
            onBlur={() => {
              if (extra !== null && extra !== settings.extra) void onSave({ extra });
              setExtra(null);
            }}
          />
        </div>
      </div>
    </NativeSection>
  );
}

export function SensorSettings() {
  const settings = useSensorSettings((state) => state.settings);
  const defaultProvider = useSettings((state) => state.connections?.model.provider);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void useSensorSettings
      .getState()
      .load()
      .catch(() => setError("Sensor's settings could not be loaded. Reopen this page to try again."));
  }, []);

  async function save(changes: Partial<Settings>) {
    setSaving(true);
    setError("");
    try {
      await useSensorSettings.getState().save(changes);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  }

  const sameProvider = settings?.model && settings.model.provider === defaultProvider;

  return (
    <NativeView>
      <ViewHeading title="Sensor" />
      {error ? (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!settings ? (
        error ? null : (
          <p className="text-sm text-muted-foreground">Loading Sensor's settings…</p>
        )
      ) : (
        <>
          <NativeSection
            title="Reviewer"
            description="A second model reviews what the agent does in each chat, while it works, and shows what looks wrong with the evidence. It never acts on its own: you ignore a finding, copy it, or ask the agent to fix it. Its reviews are billed by its provider."
          >
            <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
              <SettingsRow
                title="Review the agent's work"
                description={settings.model ? "On in every chat." : "Choose Sensor's model first."}
                control={
                  <Switch
                    aria-label="Review the agent's work"
                    checked={settings.enabled}
                    disabled={saving || (!settings.model && !settings.enabled)}
                    onCheckedChange={(enabled) => void save({ enabled })}
                  />
                }
              />
              <SettingsRow
                title="Model"
                description={
                  sameProvider
                    ? "The same provider as your default model. One from another provider is less likely to share its blind spots."
                    : "Pick a model from a different provider than your chats use, so it doesn't share their blind spots."
                }
                control={<SensorModel settings={settings} onChange={(model) => void save({ model })} />}
              />
            </div>
          </NativeSection>
          <LookFor settings={settings} saving={saving} onSave={save} />
          <NativeSection title="Reviews">
            <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
              <SettingsRow
                title="While the agent works"
                description="After each burst of changes, and again when the turn ends. Off: once, when the turn ends, which costs less."
                control={
                  <Switch
                    aria-label="While the agent works"
                    checked={settings.timing === "working"}
                    disabled={saving}
                    onCheckedChange={(on) => void save({ timing: on ? "working" : "turn_end" })}
                  />
                }
              />
              <SettingsRow
                title="Read the agent's reasoning"
                description="When its model returns reasoning as text: Anthropic, Ollama, and some models on OpenRouter and Vercel. OpenAI, ChatGPT and Gemini keep it encrypted."
                control={
                  <Switch
                    aria-label="Read the agent's reasoning"
                    checked={settings.reasoning}
                    disabled={saving}
                    onCheckedChange={(reasoning) => void save({ reasoning })}
                  />
                }
              />
            </div>
          </NativeSection>
        </>
      )}
    </NativeView>
  );
}
