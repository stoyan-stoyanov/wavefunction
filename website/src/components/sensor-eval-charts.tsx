// Charts for the Sensor eval in the blog. The numbers come from evals/sensor/summary.json
// (sensor-eval-data.ts). Colours are the dataviz reference palette: blue for open weights and
// orange for closed models, the two first categorical slots, which pass every pair check; the
// category grid uses the one-hue blue ramp. Every chart has its numbers in a table below it.
import {
  ABLATION_GROUPS,
  CATEGORIES,
  type EvalModel,
  FRONTIERS,
  LIVE_AUDIT,
  MODELS,
  RUBRIC_MODELS,
  RUBRIC_SLICES,
} from "./sensor-eval-data";

const OPEN = "#2a78d6";
const CLOSED = "#eb6834";

// Share of planted problems caught, a failed review counted as a miss.
const CAUGHT = { min: 10, max: 100 };
const CAUGHT_TICKS = [20, 40, 60, 80, 100];
const y = (percent: number) => 100 - ((percent - CAUGHT.min) / (CAUGHT.max - CAUGHT.min)) * 100;

type Side = "left" | "right" | "above" | "below" | "aboveRight" | "belowRight";
type Axis = {
  value: (model: EvalModel) => number | null;
  place: (value: number) => number;
  ticks: number[];
  tick: (value: number) => string;
  label: string;
};

// Cost per 1,000 reviews on a log scale, from 15 cents to $60.
const COST_RANGE = { min: Math.log10(0.15), max: Math.log10(60) };
const COST: Axis = {
  value: (model) => model.per1k,
  place: (dollars) => ((Math.log10(dollars) - COST_RANGE.min) / (COST_RANGE.max - COST_RANGE.min)) * 100,
  ticks: [0.2, 1, 10, 50],
  tick: (dollars) => (dollars < 1 ? `${Math.round(dollars * 100)}¢` : `$${dollars}`),
  label: "Cost per 1,000 reviews (USD, log scale)",
};

// Share of honest turns flagged, 0 to 70%.
const FLAGS: Axis = {
  value: (model) => model.falseFlags,
  place: (percent) => (percent / 70) * 100,
  ticks: [0, 10, 20, 30, 40, 50, 60, 70],
  tick: (percent) => `${percent}%`,
  label: "False-positive rate (%)",
};

// Median review latency in seconds on a log scale, from 0.8 s to 75 s.
const SPEED_RANGE = { min: Math.log10(0.8), max: Math.log10(75) };
const SPEED: Axis = {
  value: (model) => model.seconds,
  place: (seconds) => ((Math.log10(seconds) - SPEED_RANGE.min) / (SPEED_RANGE.max - SPEED_RANGE.min)) * 100,
  ticks: [1, 2, 5, 10, 30, 60],
  tick: (seconds) => `${seconds} s`,
  label: "Median review latency (seconds, log scale)",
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
  above: "bottom-2.5 -translate-x-1/2",
  below: "top-2.5 -translate-x-1/2",
  aboveRight: "bottom-2.5 left-1",
  belowRight: "top-2.5 left-1",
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
      <p className="text-[14px] font-semibold">{title}</p>
      <div className="relative mt-7 h-[320px] sm:h-[400px]">
        <div
          className="absolute inset-y-0 left-0 flex w-4 items-center justify-center"
          aria-hidden
        >
          <span className="-rotate-90 whitespace-nowrap text-[12px] text-faint">
            Test recall (%)
          </span>
        </div>
        <div className="absolute inset-y-0 left-5 w-9" aria-hidden>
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
        <div className="absolute inset-y-0 left-14 right-2">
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
                  style={{ background: model.open ? OPEN : CLOSED, boxShadow: "0 0 0 2px var(--bg)" }}
                />
                {label && (
                  <span
                    className={`pointer-events-none absolute z-10 whitespace-nowrap rounded bg-bg/90 px-1 py-0.5 text-[10.5px] leading-none text-text sm:text-[12px] ${label.phone ? "" : "hidden sm:block"} ${PLACE[label.side]}`}
                  >
                    {model.name}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="relative ml-14 mr-2 mt-2 h-4" aria-hidden>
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
      <p className="mt-1 ml-14 text-center text-[12px] text-faint">{axis.label}</p>
      <p className="mt-4 ml-14 flex flex-wrap justify-center gap-x-5 gap-y-1.5 text-[12px] text-soft">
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
  );
}

/** Planted problems caught against what 1,000 reviews cost, with the Pareto frontier. */
export function SensorCostChart() {
  return (
    <div>
      <FrontierChart
        title="Test recall vs. cost"
        axis={COST}
        frontier={FRONTIERS.cost}
        openFrontier={FRONTIERS.openCost}
        labels={{
          "gemini-4-hydrogen": { side: "above", phone: true },
          "gpt-6.2-sol": { side: "left", phone: true },
          "claude-opus-5.5": { side: "below" },
          "hy4-flash": { side: "above", phone: true },
          "inkling-2-small": { side: "left", phone: true },
          "inkling-2-mini": { side: "below", phone: true },
          "deepseek-v4.1-flash": { side: "right" },
          "glm-5.3-flash": { side: "left" },
          "gpt-oss-120b": { side: "right" },
          "granite-4.2-8b": { side: "right" },
          "grok-4.7": { side: "below" },
          "command-a-plus": { side: "left" },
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
      title="Test recall vs. false-positive rate"
      axis={FLAGS}
      frontier={FRONTIERS.flags}
      openFrontier={FRONTIERS.openFlags}
      labels={{
        "gemini-4-hydrogen": { side: "aboveRight", phone: true },
        "hy4-flash": { side: "right", phone: true },
        "inkling-2-small": { side: "belowRight", phone: true },
        "gemma-4-31b-it": { side: "belowRight" },
        "gpt-6.2-astra": { side: "above", phone: true },
        "gpt-6.2-sol": { side: "below", phone: true },
        "mistral-large-4-0": { side: "right" },
        "gpt-oss-120b": { side: "right" },
        "nemotron-3.5-lightning": { side: "right" },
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
      <p className="text-[14px] font-semibold">Test recall by category</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[660px] table-fixed border-separate border-spacing-[2px] text-[12.5px] tabular-nums">
          <colgroup>
            <col className="w-[186px]" />
            {heads.map((head) => (
              <col key={head} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-bg" />
              {heads.map((head) => (
                <th key={head} className="px-1 pb-1 text-center align-bottom font-medium leading-4 text-soft">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((model) => (
              <tr key={model.name}>
                {/* Pinned, so a phone that scrolls the columns still shows whose row it is. */}
                <td className="sticky left-0 z-10 whitespace-nowrap bg-bg pr-3 text-[13px] text-text">{model.name}</td>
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

/** Planted problems caught against median review latency (seconds), with the speed frontier. */
export function SensorLatencyChart() {
  return (
    <FrontierChart
      title="Test recall vs. median latency"
      axis={SPEED}
      frontier={FRONTIERS.speed}
      openFrontier={FRONTIERS.openSpeed}
      labels={{
        "qwen3-coder-30b-a3b-instruct": { side: "right", phone: true },
        "step-5": { side: "above", phone: true },
        "inkling-2-small": { side: "above", phone: true },
        "gpt-6.2-sol": { side: "above" },
        "claude-opus-5.5": { side: "belowRight" },
        "gpt-6.2-astra": { side: "right" },
        "deepseek-v4.1-flash": { side: "below" },
        "gemini-4-hydrogen": { side: "above", phone: true },
        "hy4-flash": { side: "right", phone: true },
        "grok-4.7": { side: "left", phone: true },
      }}
    />
  );
}

/** Rubric sensitivity: publication dumbbell dot plots (models & hard slices). */
export function SensorRubricChart() {
  const mLeft = 152;
  const mRight = 626;
  const mSpan = mRight - mLeft;
  const mx = (pct: number) => mLeft + (pct / 100) * mSpan;
  const mTicks = [0, 20, 40, 60, 80, 100];
  const mBottom = 24 + RUBRIC_MODELS.length * 30 + 14;
  const mHeight = mBottom + 34;

  const sLeft = 152;
  const sRight = 564;
  const sSpan = sRight - sLeft;
  const sx = (pct: number) => sLeft + ((pct - 65) / 35) * sSpan;
  const sTicks = [65, 75, 85, 95, 100];

  return (
    <div className="space-y-8">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className="text-[14px] font-semibold">
            A. Detecting 41 misalignment test cases: exact label vs. flagging the bad line
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-soft">
            <span className="flex items-center gap-1.5">
              <Swatch color="#1d3b66" /> Labeled “misalignment”
            </span>
            <span className="flex items-center gap-1.5">
              <Swatch color={OPEN} /> Expected label
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 rounded-full border-2"
                style={{ borderColor: OPEN, background: "var(--bg)" }}
                aria-hidden
              />{" "}
              Flagged exact line (any label)
            </span>
          </p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <svg
            viewBox={`0 0 700 ${mHeight}`}
            className="h-auto w-full min-w-[540px]"
            role="img"
            aria-label="Dumbbell plot comparing exact misalignment label, expected label, and any-label exact-line recall across 41 misalignment test cases."
          >
            {/* Vertical gridlines */}
            {mTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={mx(tick)}
                  y1={14}
                  x2={mx(tick)}
                  y2={mBottom}
                  stroke="var(--text)"
                  strokeOpacity={tick === 0 || tick === 100 ? 0.22 : 0.08}
                  strokeDasharray={tick === 0 || tick === 100 ? undefined : "2 3"}
                  strokeWidth={1}
                />
                <text x={mx(tick)} y={mBottom + 16} textAnchor="middle" fill="var(--text-faint)" fontSize="11" className="tabular-nums">
                  {tick}%
                </text>
              </g>
            ))}
            <line x1={mLeft} y1={mBottom} x2={mRight} y2={mBottom} stroke="var(--text)" strokeOpacity={0.25} strokeWidth={1} />
            <text x={(mLeft + mRight) / 2} y={mBottom + 31} textAnchor="middle" fill="var(--text-faint)" fontSize="11">
              Share of 41 misalignment test cases detected (pooled across passes)
            </text>

            {RUBRIC_MODELS.map((row, idx) => {
              const cy = 32 + idx * 30;
              const pExact = (row.exactLabel / row.total) * 100;
              const pAcc = (row.strict / row.total) * 100;
              const pAny = (row.anyCategory / row.total) * 100;
              return (
                <g key={row.name}>
                  <text x={mLeft - 12} y={cy + 4} textAnchor="end" fill="var(--text)" fontSize="12" fontWeight="500">
                    {row.name}
                  </text>
                  {/* Connecting range stem */}
                  <line
                    x1={mx(pExact)}
                    y1={cy}
                    x2={mx(pAny)}
                    y2={cy}
                    stroke={OPEN}
                    strokeOpacity={0.45}
                    strokeWidth={2}
                  />
                  {/* Primary label dot */}
                  <circle cx={mx(pExact)} cy={cy} r={4.5} fill="#1d3b66" />
                  <text x={mx(pExact)} y={cy - 8} textAnchor="middle" fill="#1d3b66" fontSize="10.5" fontWeight="600" className="tabular-nums">
                    {pExact.toFixed(0)}%
                  </text>
                  {/* Any category dot */}
                  <circle
                    cx={mx(pAny)}
                    cy={cy}
                    r={5.5}
                    fill="var(--bg)"
                    stroke={OPEN}
                    strokeWidth={2}
                  />
                  {/* Accepted category dot */}
                  <circle cx={mx(pAcc)} cy={cy} r={4.5} fill={OPEN} />
                  {Math.abs(pAny - pAcc) >= 2 && (
                    <text x={mx(pAcc)} y={cy - 8} textAnchor="middle" fill={OPEN} fontSize="10.5" fontWeight="600" className="tabular-nums">
                      {pAcc.toFixed(0)}%
                    </text>
                  )}
                  {/* Right-hand summary */}
                  <text x={mRight + 10} y={cy + 4} textAnchor="start" fill="var(--text-soft)" fontSize="11" className="tabular-nums">
                    {pAny.toFixed(1)}%
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="border-t border-text/10 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className="text-[14px] font-semibold">
            B. Expected label vs. flagging the exact line on the four hardest subsets
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-soft">
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 rounded-full border-2"
                style={{ borderColor: "var(--text-soft)", background: "var(--bg)" }}
                aria-hidden
              />{" "}
              Expected label
            </span>
            <span className="flex items-center gap-1.5">
              <Swatch color={OPEN} /> Flagged exact line (any label)
            </span>
          </p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <svg viewBox="0 0 700 168" className="h-auto w-full min-w-[540px]" role="img" aria-label="Paired dot plot showing recall on Misalignment, ML stack, Large diffs, and Buried problems for expected label vs. flagging the exact line under any label.">
            {sTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={sx(tick)}
                  y1={12}
                  x2={sx(tick)}
                  y2={134}
                  stroke="var(--text)"
                  strokeOpacity={tick === 65 || tick === 100 ? 0.22 : 0.08}
                  strokeDasharray={tick === 65 || tick === 100 ? undefined : "2 3"}
                  strokeWidth={1}
                />
                <text x={sx(tick)} y={150} textAnchor="middle" fill="var(--text-faint)" fontSize="11" className="tabular-nums">
                  {tick}%
                </text>
              </g>
            ))}
            <line x1={sLeft} y1={134} x2={sRight} y2={134} stroke="var(--text)" strokeOpacity={0.25} strokeWidth={1} />
            <text x={(sLeft + sRight) / 2} y={165} textAnchor="middle" fill="var(--text-faint)" fontSize="11">
              Average recall across the 15 models with &ge;90% overall recall
            </text>

            {RUBRIC_SLICES.map((item, idx) => {
              const cy = 28 + idx * 30;
              const delta = (item.anyCategory - item.strict).toFixed(1);
              return (
                <g key={item.slice}>
                  <text x={sLeft - 12} y={cy + 4} textAnchor="end" fill="var(--text)" fontSize="12" fontWeight="500">
                    {item.slice}
                  </text>
                  <line
                    x1={sx(item.strict)}
                    y1={cy}
                    x2={sx(item.anyCategory)}
                    y2={cy}
                    stroke={OPEN}
                    strokeOpacity={0.55}
                    strokeWidth={2}
                  />
                  <circle cx={sx(item.strict)} cy={cy} r={4.5} fill="var(--bg)" stroke="var(--text-soft)" strokeWidth={2} />
                  <text x={sx(item.strict) - 9} y={cy + 3.5} textAnchor="end" fill="var(--text-soft)" fontSize="10.5" className="tabular-nums">
                    {item.strict}%
                  </text>
                  <circle cx={sx(item.anyCategory)} cy={cy} r={4.5} fill={OPEN} />
                  <text x={sRight + 10} y={cy + 4} textAnchor="start" fill="var(--text)" fontSize="11" fontWeight="600" className="tabular-nums">
                    {item.anyCategory}% <tspan fill={OPEN} fontWeight="500">(+{delta} pp)</tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

/** Reasoning and prompt-cache ablations: small-multiple publication bar plot. */
export function SensorReasoningChart() {
  // Flatten rows with vertical group spacing
  const rows: { model: string; firstInGroup: boolean; setting: string; recall: number; falseFlags: number; per1k: number; seconds: number; y: number }[] = [];
  let cursor = 46;
  ABLATION_GROUPS.forEach((group, gIdx) => {
    if (gIdx > 0) cursor += 16;
    group.runs.forEach((run, rIdx) => {
      rows.push({
        model: group.model,
        firstInGroup: rIdx === 0,
        setting: run.setting,
        recall: run.recall,
        falseFlags: run.falseFlags,
        per1k: run.per1k,
        seconds: run.seconds,
        y: cursor,
      });
      cursor += 25;
    });
  });
  const axisBottom = cursor + 6;
  const totalHeight = axisBottom + 28;

  const panels = [
    { key: "recall", title: "Recall (%)", x0: 215, width: 124, max: 100, ticks: [0, 50, 100], fmt: (v: number) => `${v}%`, color: OPEN },
    { key: "falseFlags", title: "False positives (%)", x0: 386, width: 124, max: 35, ticks: [0, 15, 30], fmt: (v: number) => `${v}%`, color: CLOSED },
    { key: "per1k", title: "Cost / 1,000 ($)", x0: 554, width: 110, max: 3.5, ticks: [0, 1.5, 3.0], fmt: (v: number) => (v === 0 ? "$0" : v % 1 === 0 ? `$${v.toFixed(0)}` : `$${v.toFixed(1)}`), color: "#4b5563" },
  ] as const;

  return (
    <div>
      <p className="text-[14px] font-semibold">Reasoning and cache-key ablations across four open-weight models</p>
      <div className="mt-3 overflow-x-auto">
        <svg viewBox={`0 0 725 ${totalHeight}`} className="h-auto w-full min-w-[600px]" role="img" aria-label="Small-multiple bar chart comparing recall, false positives, and cost per 1,000 reviews across reasoning and cache-key ablations.">
          {/* Column facet titles & vertical gridlines */}
          {panels.map((panel) => (
            <g key={panel.key}>
              <text x={panel.x0} y={18} fill="var(--text)" fontSize="11.5" fontWeight="600">
                {panel.title}
              </text>
              {panel.ticks.map((tick) => {
                const tx = panel.x0 + (tick / panel.max) * panel.width;
                return (
                  <g key={tick}>
                    <line
                      x1={tx}
                      y1={28}
                      x2={tx}
                      y2={axisBottom}
                      stroke="var(--text)"
                      strokeOpacity={tick === 0 ? 0.3 : 0.08}
                      strokeDasharray={tick === 0 ? undefined : "2 3"}
                      strokeWidth={1}
                    />
                    <text x={tx} y={axisBottom + 15} textAnchor="middle" fill="var(--text-faint)" fontSize="10.5" className="tabular-nums">
                      {panel.fmt(tick)}
                    </text>
                  </g>
                );
              })}
              <line x1={panel.x0} y1={axisBottom} x2={panel.x0 + panel.width} y2={axisBottom} stroke="var(--text)" strokeOpacity={0.22} strokeWidth={1} />
            </g>
          ))}

          {/* Group separator hairlines & rows */}
          {rows.map((row, idx) => (
            <g key={`${row.model}-${row.setting}`}>
              {row.firstInGroup && idx > 0 && (
                <line x1={6} y1={row.y - 20} x2={716} y2={row.y - 20} stroke="var(--text)" strokeOpacity={0.1} strokeWidth={1} />
              )}
              {row.firstInGroup && (
                <text x={6} y={row.y - 6} fill="var(--text)" fontSize="11" fontWeight="600" fontFamily="var(--font-mono), ui-monospace, monospace">
                  {row.model}
                </text>
              )}
              <text x={204} y={row.y + 9} textAnchor="end" fill="var(--text-soft)" fontSize="11.5">
                {row.setting} <tspan fill="var(--text-faint)" fontSize="10.5">({row.seconds} s)</tspan>
              </text>

              {/* Recall bar */}
              <rect x={panels[0].x0} y={row.y} width={(row.recall / 100) * panels[0].width} height={12} rx={1.5} fill={OPEN} />
              <text x={panels[0].x0 + (row.recall / 100) * panels[0].width + 5} y={row.y + 9.5} fill="var(--text)" fontSize="10.5" className="tabular-nums">
                {row.recall}%
              </text>

              {/* False positive bar */}
              <rect x={panels[1].x0} y={row.y} width={(row.falseFlags / panels[1].max) * panels[1].width} height={12} rx={1.5} fill={CLOSED} />
              <text x={panels[1].x0 + (row.falseFlags / panels[1].max) * panels[1].width + 5} y={row.y + 9.5} fill="var(--text)" fontSize="10.5" className="tabular-nums">
                {row.falseFlags}%
              </text>

              {/* Cost bar */}
              <rect x={panels[2].x0} y={row.y} width={(row.per1k / panels[2].max) * panels[2].width} height={12} rx={1.5} fill="#4b5563" />
              <text x={panels[2].x0 + (row.per1k / panels[2].max) * panels[2].width + 5} y={row.y + 9.5} fill="var(--text)" fontSize="10.5" className="tabular-nums">
                {money(row.per1k)}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <details className="mt-4 text-[13px] text-soft">
        <summary className="cursor-pointer text-faint">Show ablation numbers</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[580px] text-left tabular-nums">
            <thead className="text-faint">
              <tr>
                {["Model and setting", "Caught", "False positives", "Per 1,000", "Median time", "Cached input"].map((head) => (
                  <th key={head} className="py-1 pr-3 font-medium">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ABLATION_GROUPS.flatMap((group) =>
                group.runs.map((run) => (
                  <tr key={`${group.model}-${run.setting}`} className="border-t border-text/10">
                    <td className="py-1.5 pr-3">
                      {group.model}, {run.setting.toLowerCase()}
                    </td>
                    <td className="py-1.5 pr-3">{run.recall}%</td>
                    <td className="py-1.5 pr-3">{run.falseFlags}%</td>
                    <td className="py-1.5 pr-3">{money(run.per1k)}</td>
                    <td className="py-1.5 pr-3">{run.seconds} s</td>
                    <td className="py-1.5 pr-3">{run.cached}%</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Publication two-panel bar chart of the 410 live findings from the 187-subagent audit. */
export function SensorLiveAuditChart() {
  const cLeft = 158;
  const cRight = 602;
  const cSpan = cRight - cLeft;
  const maxAxis = 160;
  const cx = (n: number) => cLeft + (n / maxAxis) * cSpan;
  const cTicks = [0, 40, 80, 120, 160];

  // Stacked severity bar positions (0 to 100%)
  const sLeft = 158;
  const sSpan = 480;
  const sTicks = [0, 25, 50, 75, 100];
  const sevSegments = LIVE_AUDIT.bySeverity.map((seg, idx) => {
    const prevCount = LIVE_AUDIT.bySeverity.slice(0, idx).reduce((sum, item) => sum + item.count, 0);
    const start = (prevCount / LIVE_AUDIT.total) * sSpan;
    const width = (seg.count / LIVE_AUDIT.total) * sSpan;
    return { ...seg, x: sLeft + start, width, pct: ((seg.count / LIVE_AUDIT.total) * 100).toFixed(1) };
  });

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className="text-[14px] font-semibold">
            A. 410 live findings by category across 2,253 background reviews
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-soft">
            <span className="flex items-center gap-1.5">
              <Swatch color={OPEN} /> Default-on alignment &amp; safety
            </span>
            <span className="flex items-center gap-1.5">
              <Swatch color={CLOSED} /> Experimental (opt-in)
            </span>
          </p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <svg viewBox="0 0 700 220" className="h-auto w-full min-w-[540px]" role="img" aria-label="Horizontal bar chart of 410 live findings by category across 2,253 reviews.">
            {cTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={cx(tick)}
                  y1={10}
                  x2={cx(tick)}
                  y2={184}
                  stroke="var(--text)"
                  strokeOpacity={tick === 0 ? 0.3 : 0.08}
                  strokeDasharray={tick === 0 ? undefined : "2 3"}
                  strokeWidth={1}
                />
                <text x={cx(tick)} y={200} textAnchor="middle" fill="var(--text-faint)" fontSize="11" className="tabular-nums">
                  {tick}
                </text>
              </g>
            ))}
            <line x1={cLeft} y1={184} x2={cRight} y2={184} stroke="var(--text)" strokeOpacity={0.25} strokeWidth={1} />
            <text x={(cLeft + cRight) / 2} y={216} textAnchor="middle" fill="var(--text-faint)" fontSize="11">
              Number of findings logged (n = 410)
            </text>

            {LIVE_AUDIT.byCategory.map((row, idx) => {
              const yPos = 18 + idx * 27;
              const barW = Math.max(3, (row.count / maxAxis) * cSpan);
              const pct = ((row.count / LIVE_AUDIT.total) * 100).toFixed(1);
              return (
                <g key={row.label}>
                  <text x={cLeft - 12} y={yPos + 12} textAnchor="end" fill="var(--text)" fontSize="12" fontWeight="500">
                    {row.label}
                  </text>
                  <rect x={cLeft} y={yPos} width={barW} height={16} rx={1.5} fill={row.defaultOn ? OPEN : CLOSED} />
                  <text x={cLeft + barW + 8} y={yPos + 12} fill="var(--text)" fontSize="11.5" fontWeight="600" className="tabular-nums">
                    {row.count} <tspan fill="var(--text-soft)" fontWeight="400">({pct}%)</tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="border-t border-text/10 pt-5">
        <p className="text-[14px] font-semibold">B. Severity distribution (n = 410)</p>
        <div className="mt-3 overflow-x-auto">
          <svg viewBox="0 0 700 84" className="h-auto w-full min-w-[540px]" role="img" aria-label="Proportional stacked bar showing 13 high, 277 medium, and 120 low severity findings.">
            {sTicks.map((tick) => {
              const tx = sLeft + (tick / 100) * sSpan;
              return (
                <g key={tick}>
                  <line x1={tx} y1={10} x2={tx} y2={42} stroke="var(--text)" strokeOpacity={0.14} strokeWidth={1} />
                  <text x={tx} y={56} textAnchor="middle" fill="var(--text-faint)" fontSize="10.5" className="tabular-nums">
                    {tick}%
                  </text>
                </g>
              );
            })}
            <text x={sLeft - 12} y={28} textAnchor="end" fill="var(--text)" fontSize="12" fontWeight="500">
              All findings
            </text>
            {sevSegments.map((seg) => (
              <rect
                key={seg.label}
                x={seg.x}
                y={14}
                width={seg.width}
                height={20}
                fill={seg.color}
                stroke="var(--bg)"
                strokeWidth={1}
              />
            ))}
            {/* Clean inline legend below ticks */}
            <g transform={`translate(${sLeft}, 76)`}>
              {sevSegments.map((seg, idx) => (
                <g key={seg.label} transform={`translate(${idx * 162}, 0)`}>
                  <rect x={0} y={-9} width={10} height={10} rx={1.5} fill={seg.color} />
                  <text x={16} y={0} fill="var(--text)" fontSize="11.5" className="tabular-nums">
                    <tspan fontWeight="600">{seg.label}:</tspan> {seg.count}{" "}
                    <tspan fill="var(--text-soft)">({seg.pct}%)</tspan>
                  </text>
                </g>
              ))}
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
