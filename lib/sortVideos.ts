import type { VideoCard } from "./types";

/** How a channel's Videos and Shorts can be ordered, like YouTube: Latest (the default), Popular, Oldest. */
export const VIDEO_SORTS = [
  { id: "latest", label: "Latest" },
  { id: "popular", label: "Popular" },
  { id: "oldest", label: "Oldest" },
] as const;
export type VideoSort = (typeof VIDEO_SORTS)[number]["id"];

export function parseSort(v: unknown): VideoSort {
  return v === "popular" || v === "oldest" ? v : "latest";
}

export function sortVideos<T extends Pick<VideoCard, "publishedAt" | "views">>(list: T[], sort: VideoSort): T[] {
  const when = (v: T) => (v.publishedAt ? Date.parse(v.publishedAt) || 0 : 0);
  const out = [...list];
  if (sort === "popular") out.sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || when(b) - when(a));
  else if (sort === "oldest") out.sort((a, b) => when(a) - when(b));
  else out.sort((a, b) => when(b) - when(a));
  return out;
}
