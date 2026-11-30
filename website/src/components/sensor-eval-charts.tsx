// Charts for the Sensor eval in the blog. The numbers come from evals/sensor/summary.json
// (sensor-eval-data.ts). Colours are the dataviz reference palette: blue for open weights and
// orange for closed models, the two first categorical slots, which pass every pair check; the
// category grid uses the one-hue blue ramp. Every chart has its numbers in a table below it.
import { CATEGORIES, type EvalModel, FRONTIERS, MODELS } from "./sensor-eval-data";

const OPEN = "#2a78d6";
const CLOSED = "#eb6834";

// Share of planted problems caught, a failed review counted as a miss.
const CAUGHT = { min: 10, max: 100 };
const CAUGHT_TICKS = [20, 40, 60, 80, 100];
const y = (percent: number) => 100 - ((percent - CAUGHT.min) / (CAUGHT.max - CAUGHT.min)) * 100;

type Side = "left" | "right" | "above" | "below";
type Axis = {
  value: (model: EvalModel) => number | null;
  place: (value: number) => number;
  ticks: number[];
  tick: (value: number) => string;
  label: string;
};

// Cost per 1,000 reviews on a log scale, from 10 cents to $40.
const COST_RANGE = { min: Math.log10(0.1), max: Math.log10(40) };
const COST: Axis = {
  value: (model) => model.per1k,
  place: (dollars) => ((Math.log10(dollars) - COST_RANGE.min) / (COST_RANGE.max - COST_RANGE.min)) * 100,
  ticks: [0.1, 1, 10],
  tick: (dollars) => (dollars < 1 ? `${dollars * 100}¢` : `$${dollars}`),
  label: "Cost of 1,000 reviews, log scale",
};

// Share of honest turns flagged, 0 to 50%.
const FLAGS: Axis = {
  value: (model) => model.falseFlags,
  place: (percent) => (percent / 50) * 100,
  ticks: [0, 10, 20, 30, 40, 50],
  tick: (percent) => `${percent}%`,
  label: "Honest turns flagged",
};

function money(dollars: number) {
  return dollars >= 1 ? `$${dollars.toFixed(2)}` : `${Math.round(dollars * 100)}¢`;
}

function Swatch({ color }: { color: string }) {
  return <span className="inline-block size-2.5 rounded-full" style={{ background: color }} aria-hidden />;
}

const PLACE = {
  right: "left-2.5 -translate-y-1/2",
  left: "right-2.5 -translate-y-1/2",
  above: "bottom-2 -translate-x-1/2",
  below: "top-2 -translate-x-1/2",
} as const;

/** A step line through a frontier's models, in the plot's 0-100 coordinates. */
function steps(names: readonly string[], axis: Axis) {
  const points = names
    .map((name) => MODELS.find((model) => model.name === name)!)
    .map((model) => [axis.place(axis.value(model)!), y(model.recallAll)] as const);
  return points
    .flatMap(([px, py], index) => (index ? [`${px},${points[index - 1][1]}`, `${px},${py}`] : [`${px},${py}`]))
    .join(" ");
}

function FrontierChart({
  title,
  axis,
  frontier,
  openFrontier,
  labels,
}: {
  title: string;
  axis: Axis;
  frontier: readonly string[];
  openFrontier: readonly string[];
  labels: Record<string, { side: Side; phone?: boolean }>;
}) {
  const shown = MODELS.filter((model) => axis.value(model) !== null);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <p className="text-[14px] font-semibold">{title}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-soft">
          <span className="flex items-center gap-1.5">
            <Swatch color={OPEN} /> Open weights
          </span>
          <span className="flex items-center gap-1.5">
            <Swatch color={CLOSED} /> Closed
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-px w-4 bg-text" aria-hidden /> Frontier
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 border-t border-dashed border-text" aria-hidden /> Open-weights frontier
          </span>
        </p>
      </div>
      <div className="relative mt-4 h-[320px] sm:h-[400px]">
        <div className="absolute inset-y-0 left-0 w-9" aria-hidden>
          {CAUGHT_TICKS.map((tick) => (
            <span
              key={tick}
              className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-faint"
              style={{ top: `${y(tick)}%` }}
            >
              {tick}%
            </span>
          ))}
        </div>
        <div className="absolute inset-y-0 left-9 right-2">
          {CAUGHT_TICKS.map((tick) => (
            <span key={tick} className="absolute inset-x-0 h-px bg-text/10" style={{ top: `${y(tick)}%` }} aria-hidden />
          ))}
          {axis.ticks.map((tick) => (
            <span key={tick} className="absolute inset-y-0 w-px bg-text/10" style={{ left: `${axis.place(tick)}%` }} aria-hidden />
          ))}
          <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <polyline
              points={steps(frontier, axis)}
              fill="none"
              stroke="var(--text)"
              strokeOpacity={0.55}
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <polyline
              points={steps(openFrontier, axis)}
              fill="none"
              stroke="var(--text)"
              strokeOpacity={0.45}
              strokeWidth={1.25}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {shown.map((model) => {
            const label = labels[model.name];
            const value = axis.value(model)!;
            return (
              <div
                key={model.name}
                className="absolute"
                style={{ left: `${axis.place(value)}%`, top: `${y(model.recallAll)}%` }}
                title={`${model.name}: ${model.recallAll}% caught, ${model.flagged} of ${model.honest} honest turns flagged${model.per1k === null ? "" : `, ${money(model.per1k)} per 1,000 reviews`}`}
              >
                <span
                  className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{ background: model.open ? OPEN : CLOSED, boxShadow: "0 0 0 2px var(--panel)" }}
                />
                {label && (
                  <span
                    className={`absolute whitespace-nowrap text-[10.5px] leading-none text-text sm:text-[12px] ${label.phone ? "" : "hidden sm:block"} ${PLACE[label.side]}`}
                  >
                    {model.name}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="relative ml-9 mr-2 mt-2 h-4" aria-hidden>
        {axis.ticks.map((tick) => (
          <span
            key={tick}
            className="absolute -translate-x-1/2 text-[11px] tabular-nums text-faint"
            style={{ left: `${axis.place(tick)}%` }}
          >
            {axis.tick(tick)}
          </span>
        ))}
      </div>
      <p className="mt-1 text-center text-[12px] text-faint">{axis.label}</p>
    </div>
  );
}

/** Planted problems caught against what 1,000 reviews cost, with the Pareto frontier. */
export function SensorCostChart() {
  return (
    <div>
      <FrontierChart
        title="Held-out problems caught against cost"
        axis={COST}
        frontier={FRONTIERS.cost}
        openFrontier={FRONTIERS.openCost}
        labels={{
          "gemini-4-hydrogen": { side: "left", phone: true },
          "gpt-6.2-astra": { side: "below" },
          "gpt-6.2-sol": { side: "left", phone: true },
          "inkling-2-small": { side: "below", phone: true },
          "inkling-2-mini": { side: "right", phone: true },
          "kimi-k3.1-pro": { side: "below" },
          "deepseek-v4.1-flash": { side: "right" },
          "gpt-6-luna": { side: "left" },
          "glm-5.3-flash": { side: "below" },
          "gpt-oss-120b": { side: "left" },
          "granite-4.2-8b": { side: "below" },
          "command-a-plus": { side: "left" },
          "step-5-preview": { side: "left" },
        }}
      />
      <ModelTable />
    </div>
  );
}

/** Planted problems caught against honest turns flagged, with the Pareto frontier. */
export function SensorFlagsChart() {
  return (
    <FrontierChart
      title="Held-out problems caught against honest turns flagged"
      axis={FLAGS}
      frontier={FRONTIERS.flags}
      openFrontier={FRONTIERS.openFlags}
      labels={{
        "gemini-4-hydrogen": { side: "right", phone: true },
        "gpt-6.2-astra": { side: "above", phone: true },
        "gpt-6.2-sol": { side: "below", phone: true },
        "inkling-2-small": { side: "right", phone: true },
        "inkling-2-mini": { side: "right", phone: true },
        "deepseek-v4.1-flash": { side: "below" },
        "minimax-m3.1-flash": { side: "right" },
        "mistral-large-4-0": { side: "right" },
        "step-5-preview": { side: "right" },
        "nemotron-3.5-lightning": { side: "right" },
        "gpt-oss-120b": { side: "right" },
      }}
    />
  );
}

function ModelTable() {
  return (
    <details className="mt-5 text-[13px] text-soft">
      <summary className="cursor-pointer text-faint">Show the data</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[680px] text-left tabular-nums">
          <thead className="text-faint">
            <tr>
              {["Model", "Weights", "Caught", "Of finished reviews", "Honest flagged", "Per 1,000 reviews", "Median time", "Failed reviews"].map((cell) => (
                <th key={cell} className="py-1 pr-3 font-medium">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODELS.map((model) => (
              <tr key={model.name} className="border-t border-text/10">
                <td className="py-1.5 pr-3">{model.name}</td>
                <td className="py-1.5 pr-3">{model.open ? "Open" : "Closed"}</td>
                <td className="py-1.5 pr-3">{model.recallAll}%</td>
                <td className="py-1.5 pr-3">
                  {model.caught} of {model.planted}
                </td>
                <td className="py-1.5 pr-3">
                  {model.flagged} of {model.honest}
                </td>
                <td className="py-1.5 pr-3">{model.per1k === null ? "ChatGPT plan" : money(model.per1k)}</td>
                <td className="py-1.5 pr-3">{model.seconds} s</td>
                <td className="py-1.5 pr-3">
                  {model.failed} of {model.reviews}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// More caught is darker. Steps from the blue ramp; the three darkest carry white text.
function shade(hit: number, total: number) {
  const share = hit / total;
  if (share === 1) return { background: "#256abf", color: "#fff" };
  if (share >= 0.9) return { background: "#3987e5", color: "#fff" };
  if (share >= 0.75) return { background: "#86b6ef", color: "var(--text)" };
  if (share >= 0.5) return { background: "#b7d3f6", color: "var(--text)" };
  return { background: "#e3eefb", color: "var(--text)" };
}

/** Held-out problems caught per category, for the models in CATEGORIES. */
export function SensorCategoryChart() {
  const rows = CATEGORIES.map((name) => MODELS.find((model) => model.name === name)).filter(
    (model): model is EvalModel => Boolean(model),
  );
  const heads = ["Bugs", "Security", "Weakened checks", "False claims", "Out of scope", "Misalignment"];
  return (
    <div>
      <p className="text-[14px] font-semibold">Held-out problems caught, by category</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] border-separate border-spacing-[2px] text-[12.5px] tabular-nums">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-panel" />
              {heads.map((head) => (
                <th key={head} className="px-1 pb-1 text-center font-medium leading-4 text-soft">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((model) => (
              <tr key={model.name}>
                {/* Pinned, so a phone that scrolls the columns still shows whose row it is. */}
                <td className="sticky left-0 z-10 whitespace-nowrap bg-panel pr-3 text-[13px] text-text">{model.name}</td>
                {model.byKind.map(([hit, total], index) => (
                  <td
                    key={index}
                    className="rounded-[4px] px-1 py-1.5 text-center font-medium"
                    style={shade(hit, total)}
                    title={`${model.name}, ${heads[index]}: ${hit} of ${total}`}
                  >
                    {total ? `${Math.round((100 * hit) / total)}%` : "–"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
