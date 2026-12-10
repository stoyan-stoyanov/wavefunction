import type { ReactNode } from "react";
import { Download, Star } from "@/components/chrome";
import { formatDate } from "@/lib/blog";

// The parts of a blog post that the docs don't have. Paragraphs, lists, code and notes come from
// components/docs.tsx, so a post reads like the guides.

export function PostHeader({ title, dek, date, readTime }: { title: string; dek?: string; date: string; readTime: string }) {
  return (
    <header className="border-b border-text/10 pb-8">
      <p className="text-sm text-faint">
        <a href="/blog" className="hover:text-text">
          Blog
        </a>{" "}
        · {formatDate(date)} · {readTime}
      </p>
      <h1 className="mt-4 text-balance text-[clamp(2.1rem,5vw,3.1rem)] font-semibold leading-[1.08] tracking-[-0.04em]">
        {title}
      </h1>
      {dek && <p className="mt-5 text-xl leading-relaxed text-soft">{dek}</p>}
    </header>
  );
}

/** A figure that isn't a screenshot: a diagram or a chart, with its number and caption. */
export function Diagram({ caption, children }: { caption: ReactNode; children: ReactNode }) {
  return (
    <figure className="my-12">
      <div className="rounded-[20px] border border-text/10 p-4 sm:p-7">{children}</div>
      <figcaption className="mt-3.5 text-sm leading-6 text-faint">{caption}</figcaption>
    </figure>
  );
}

/** A compact list of before-and-after measurements, aligned in one quiet table-like card. */
export function StatList({ children }: { children: ReactNode }) {
  return (
    <dl className="mt-6 max-w-[68ch] divide-y divide-text/10 rounded-xl ring-1 ring-text/10">
      {children}
    </dl>
  );
}

/** One before-and-after measurement row inside `StatList`. */
export function Stat({ label, before, after, note }: { label: string; before: string; after: string; note: string }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <dt className="text-[15px] font-medium text-text">{label}</dt>
        <dd className="mt-0.5 text-[13px] leading-5 text-faint">{note}</dd>
      </div>
      <dd className="shrink-0 whitespace-nowrap tabular-nums sm:text-right">
        <span className="text-sm text-faint">{before}</span>
        <span className="mx-2 text-faint/60" aria-hidden>
          →
        </span>
        <span className="text-[17px] font-semibold tracking-[-0.02em] text-text">{after}</span>
      </dd>
    </div>
  );
}

export function PostFooter({ className = "mt-16" }: { className?: string }) {
  return (
    <footer className={`${className} rounded-[24px] p-6 ring-1 ring-text/10 sm:p-8`}>
      <p className="text-lg font-medium tracking-[-0.01em]">Try Wavefunction: free and open source.</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Download />
        <Star place="blog" />
      </div>
    </footer>
  );
}
