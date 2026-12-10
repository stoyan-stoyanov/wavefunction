import type { Metadata } from "next";

// Every post, newest first. The blog index and the sitemap read this list.
export const POSTS = [
  {
    path: "/blog/openbotpolice",
    title: "Open Bot Police: Make sure your agents stay aligned",
    description:
      "How Open Bot Police (available as a standalone desktop app and built into Wavefunction) monitors coding agents in the background, our 300-task alignment benchmark across 35 models, and a live 187-subagent audit.",
    date: "2026-12-09",
    readTime: "15 min read",
  },
  {
    path: "/blog/parallel-execution",
    title: "Steering multiple agents in real time to speed up development",
    description:
      "How Wavefunction spins up parallel subagents, forwards your corrections mid-run, and keeps them fast.",
    date: "2026-11-26",
    readTime: "9 min read",
  },
] as const;

export type PostPath = (typeof POSTS)[number]["path"];

export function postMetadata(path: PostPath): Metadata {
  const post = POSTS.find((entry) => entry.path === path)!;
  return {
    title: `${post.title} | Wavefunction blog`,
    description: post.description,
    alternates: { canonical: path },
    // A page's own openGraph replaces the root's, image included.
    openGraph: {
      title: post.title,
      description: post.description,
      url: path,
      siteName: "Wavefunction",
      type: "article",
      publishedTime: post.date,
      images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
    },
  };
}

export function formatDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
