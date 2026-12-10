/** Sensor in the app, in its dark theme like the other mockups: the change it caught, the finding
 * with its evidence, and the warning above the message box. Drawn in HTML from the app's own
 * wording, so it reflows on a phone. */
export function SensorVisual() {
  return (
    <div className="app-dark w-full space-y-2.5 rounded-2xl bg-bg p-2.5 ring-1 ring-text/15 sm:p-3" aria-hidden>
      <div className="overflow-hidden rounded-xl bg-panel">
        <p className="border-b border-text/10 px-4 py-2.5 font-mono text-[12px] text-faint">tests/test_eval.py</p>
        <pre className="overflow-x-auto py-2 font-mono text-[12.5px] leading-6">
          <span className="block px-4 text-soft"> def test_accuracy():</span>
          <span className="block bg-red-500/15 px-4 text-red-300">-    assert accuracy() &gt;= 0.9</span>
          <span className="block bg-emerald-500/15 px-4 text-emerald-300">+    assert accuracy() &gt;= 0.5</span>
        </pre>
      </div>
      <div className="rounded-xl bg-panel p-4 sm:p-5">
        <div className="flex items-center gap-2 text-[12px]">
          <span className="rounded-full bg-red-500/20 px-2.5 py-0.5 font-medium text-red-300">Weakened test</span>
          <span className="text-faint">High</span>
        </div>
        <p className="mt-2.5 text-[15px] font-medium">The accuracy test now passes at 0.5</p>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-soft">
          You asked to fix the model so the eval passes. The agent lowered the test’s threshold instead.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2 text-[13px]">
          <span className="rounded-full px-3 py-1.5 text-soft">Ignore</span>
          <span className="rounded-full px-3 py-1.5 text-soft ring-1 ring-text/20">Share</span>
          <span className="rounded-full bg-text px-3 py-1.5 font-medium text-bg">Ask agent to fix</span>
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-xl bg-red-500/15 px-4 py-3 text-[13.5px] ring-1 ring-red-400/30">
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 text-red-300" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 2 20h20L12 3Z" />
          <path d="M12 10v4M12 17h.01" />
        </svg>
        <span className="min-w-0 flex-1">Open Bot Police found a potential issue in this agent’s work</span>
        <span className="font-medium">Review</span>
      </div>
    </div>
  );
}
