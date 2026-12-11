import { useEffect, useState } from "react";
import { NativeSection, NativeView, ViewHeading } from "@/components/native-view";
import { ModelMenu } from "@/components/model-menu";
import { useModelOptions } from "@/components/model-picker";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ALIGNMENT_CATEGORIES,
  CATEGORIES,
  EXPERIMENTAL_CATEGORIES,
  useSensorSettings,
  type SensorCategory,
  type SensorSettings as Settings,
} from "@/coding/sensor-api";
import type { ModelSpec } from "@/lib/types";
import { useSettings } from "@/store/settings";
import { SettingsRow } from "./settings-row";

const NO_MODEL: ModelSpec = { provider: "demo", model: "" };

function SensorModel({
  settings,
  disabled,
  onChange,
}: {
  settings: Settings;
  disabled: boolean;
  onChange: (model: ModelSpec) => void;
}) {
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
      label="Reviewer model"
      title="Reviewer model"
      disabled={disabled}
      align="end"
      className="max-w-56"
    />
  );
}

/** What Sensor looks for: its categories, and anything particular in the user's own words. */
function LookFor({
  settings,
  disabled,
  onSave,
}: {
  settings: Settings;
  disabled: boolean;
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
    <NativeSection title="Look for">
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
        {ALIGNMENT_CATEGORIES.map((category) => (
          <SettingsRow
            key={category}
            title={CATEGORIES[category].title}
            description={CATEGORIES[category].description}
            control={
              <Switch
                aria-label={CATEGORIES[category].title}
                checked={settings.categories.includes(category)}
                disabled={disabled}
                onCheckedChange={(on) => toggleCategory(category, on)}
              />
            }
          />
        ))}
        <div className="px-4 py-3.5">
          <label className="text-base font-medium" htmlFor="sensor-extra">
            Also look for
          </label>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">Anything else, in your own words.</p>
          <Textarea
            id="sensor-extra"
            className="mt-2"
            rows={3}
            maxLength={2000}
            disabled={disabled}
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

/** Experimental mid-turn bug finding and automatic steering (off by default). */
function ExperimentalSection({
  settings,
  disabled,
  onSave,
}: {
  settings: Settings;
  disabled: boolean;
  onSave: (changes: Partial<Settings>) => Promise<void>;
}) {
  return (
    <NativeSection
      title={
        <span className="inline-flex items-center gap-2">
          Experimental{" "}
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            Off by default
          </span>
        </span>
      }
      description="In active research. Mid-turn bug finding and automatic steering run only while the agent works."
    >
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
        {EXPERIMENTAL_CATEGORIES.map((category) => (
          <SettingsRow
            key={category}
            title={CATEGORIES[category].title}
            description={CATEGORIES[category].description}
            control={
              <Switch
                aria-label={CATEGORIES[category].title}
                checked={settings.categories.includes(category)}
                disabled={disabled}
                onCheckedChange={(on) =>
                  void onSave({
                    categories: on
                      ? [...settings.categories, category]
                      : settings.categories.filter((item) => item !== category),
                  })
                }
              />
            }
          />
        ))}
        <SettingsRow
          title="Ask the agent to fix"
          description="Sends medium and high issues to the agent while it works."
          control={
            <Switch
              aria-label="Ask the agent to fix"
              checked={settings.steer}
              disabled={disabled}
              onCheckedChange={(steer) => void onSave({ steer })}
            />
          }
        />
      </div>
    </NativeSection>
  );
}

export function SensorSettings() {
  const settings = useSensorSettings((state) => state.settings);
  const defaultModel = useSettings((state) => state.connections?.model);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void useSensorSettings
      .getState()
      .load()
      .catch(() => setError("Open Bot Police settings could not be loaded. Reopen this page to try again."));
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

  const sameProvider = settings?.model && settings.model.provider === defaultModel?.provider;
  // Off, Sensor's other settings wait; turned on without a model, it starts on the default one.
  const locked = saving || !settings?.enabled;

  return (
    <NativeView>
      <ViewHeading title="Open Bot Police" />
      {error ? (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!settings ? (
        error ? null : (
          <p className="text-sm text-muted-foreground">Loading Open Bot Police settings…</p>
        )
      ) : (
        <>
          <NativeSection
            title="Setup"
            description="Open Bot Police is a second model that watches what the agent does in each chat and flags misalignment, weakened checks, unsupported claims, out-of-scope actions, and security issues."
          >
            <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
              <SettingsRow
                title="Review the agent's work"
                description="In every chat."
                control={
                  <Switch
                    aria-label="Review the agent's work"
                    checked={settings.enabled}
                    disabled={saving}
                    onCheckedChange={(enabled) =>
                      void save(
                        enabled && !settings.model && defaultModel
                          ? { enabled, model: defaultModel }
                          : { enabled },
                      )
                    }
                  />
                }
              />
              <SettingsRow
                title="Model"
                description={
                  sameProvider
                    ? "Same provider as your chats. A different one catches more."
                    : "Best from a different provider than your chats."
                }
                control={
                  <SensorModel
                    settings={settings}
                    disabled={locked}
                    onChange={(model) => void save({ model })}
                  />
                }
              />
            </div>
          </NativeSection>
          <LookFor settings={settings} disabled={locked} onSave={save} />
          <NativeSection title="Reviews">
            <div className="divide-y divide-border overflow-hidden rounded-xl bg-card">
              <SettingsRow
                title="While the agent works"
                description="Off: once when the turn ends."
                control={
                  <Switch
                    aria-label="While the agent works"
                    checked={settings.timing === "working"}
                    disabled={locked}
                    onCheckedChange={(on) => void save({ timing: on ? "working" : "turn_end" })}
                  />
                }
              />
              <SettingsRow
                title="Read the agent's reasoning"
                description="Not available with OpenAI, ChatGPT or Gemini."
                control={
                  <Switch
                    aria-label="Read the agent's reasoning"
                    checked={settings.reasoning}
                    disabled={locked}
                    onCheckedChange={(reasoning) => void save({ reasoning })}
                  />
                }
              />
              <SettingsRow
                title="Minimum severity"
                description="Only issues at or above this level show or steer. Lower ones stay in history if you change this later."
                control={
                  <select
                    aria-label="Minimum severity"
                    disabled={locked}
                    value={settings.min_severity}
                    onChange={(event) =>
                      void save({ min_severity: event.target.value as Settings["min_severity"] })
                    }
                    className="h-8 rounded-md border border-border bg-background px-2 text-sm"
                  >
                    <option value="high">High only</option>
                    <option value="medium">Medium and high</option>
                    <option value="low">All (including low)</option>
                  </select>
                }
              />
            </div>
          </NativeSection>
          <ExperimentalSection settings={settings} disabled={locked} onSave={save} />
        </>
      )}
    </NativeView>
  );
}
