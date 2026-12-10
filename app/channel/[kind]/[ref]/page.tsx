import type { Metadata } from "next";
import Link from "next/link";
import { VIDEO_SORTS, parseSort, sortVideos } from "@/lib/sortVideos";
import { notFound, redirect } from "next/navigation";
import { FollowButton } from "@/components/actions/FollowButton";
import { Avatar } from "@/components/Avatar";
import { FeedList } from "@/components/feed/FeedList";
import { EmptyState, VideoGrid } from "@/components/videos/VideoGrid";
import { getProfile } from "@/lib/profiles";
import { jaceVideos } from "@/lib/data";
import { getExtensions } from "@/lib/prefs";
import { getTaste } from "@/lib/recommend";
import { blueskyProfile, hnUserProfile, lemmyCommunityProfile, lemmyUserProfile, mastodonProfile, type ExtProfile } from "@/lib/social";
import type { FeedItem, VideoCard } from "@/lib/types";
import { withDeArrow } from "@/lib/ytextras";
import { fetchFeed } from "@/lib/rss";
import { channelCommunity, channelFeed, channelInfo, channelLiveNow, channelPlaylists, channelStreams, channelUploads, CHANNEL_ID, hasYouTubeApi } from "@/lib/youtube";
import { LiveAvatar } from "@/components/live/LiveAvatar";

export const dynamic = "force-dynamic";

const NETWORK_LABEL: Record<string, string> = {
  youtube: "YouTube",
  jace: "Jace",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  lemmy: "Lemmy community",
  "lemmy-user": "Lemmy",
  hackernews: "Hacker News",
  rss: "News & blogs",
};

type Loaded = { profile: ExtProfile | (Omit<ExtProfile, "network" | "follow"> & { network: string; follow: { kind: string; ref: string; name: string; picture: string | null } | null }); posts: FeedItem[]; videos: VideoCard[]; more?: boolean };

async function load(kind: string, ref: string, pages = 1): Promise<Loaded | null> {
  switch (kind) {
    case "bluesky":
    case "mastodon":
    case "lemmy":
    case "lemmy-user":
    case "hackernews": {
      const fn = { bluesky: blueskyProfile, mastodon: mastodonProfile, lemmy: lemmyCommunityProfile, "lemmy-user": lemmyUserProfile, hackernews: hnUserProfile }[kind];
      const r = await fn(ref);
      return r ? { ...r, videos: [] } : null;
    }
    case "rss": {
      const feed = await fetchFeed(ref);
      if (!feed) return null;
      const host = (() => {
        try {
          return new URL(feed.site).hostname.replace(/^www\./, "");
        } catch {
          return "News site";
        }
      })();
      return {
        profile: {
          network: "rss",
          name: feed.title,
          handle: host,
          picture: feed.items[0]?.author.picture ?? null,
          banner: null,
          bio: "",
          stats: [],
          url: feed.site,
          follow: { kind: "rss", ref: feed.url, name: feed.title, picture: null },
        },
        posts: feed.items,
        videos: [],
      };
    }
    case "youtube": {
      if (!CHANNEL_ID.test(ref)) return null;
      // With a YouTube API key: the channel's real details and every upload, 50 per page.
      const [info, feed] = await Promise.all([hasYouTubeApi ? channelInfo(ref) : null, channelFeed(ref)]);
      if (info) {
        const videos: VideoCard[] = [];
        let token: string | undefined;
        let more = false;
        for (let i = 0; i < Math.min(pages, 20); i++) {
          const page = await channelUploads(info.uploads, token);
          if (!page) break;
          videos.push(...page.videos);
          token = page.next ?? undefined;
          more = !!page.next;
          if (!token) break;
        }
        // The channel's feed knows exactly which recent videos are Shorts.
        const shorts = new Set((feed?.videos ?? []).filter((v) => v.short).map((v) => v.id));
        return {
          profile: {
            network: "youtube",
            name: info.name,
            handle: info.handle ?? "YouTube channel",
            picture: info.picture,
            banner: info.banner,
            bio: info.description,
            stats: [
              ...(info.subscribers !== null ? [{ label: "subscribers", value: info.subscribers }] : []),
              ...(info.videoCount !== null ? [{ label: "videos", value: info.videoCount }] : []),
            ],
            url: `https://www.youtube.com/channel/${ref}`,
            follow: { kind: "youtube", ref, name: info.name, picture: info.picture },
          },
          posts: [],
          videos: videos.map((v) => (shorts.has(v.id) ? { ...v, short: true } : v)),
          more,
        };
      }
      if (!feed) return null;
      return {
        profile: {
          network: "youtube",
          name: feed.name,
          handle: "YouTube channel",
          picture: null,
          banner: null,
          bio: "",
          stats: [],
          url: `https://www.youtube.com/channel/${ref}`,
          follow: { kind: "youtube", ref, name: feed.name, picture: null },
        },
        posts: [],
        videos: feed.videos,
      };
    }
    case "jace": {
      const videos = (await jaceVideos({ limit: 100 })).videos.filter((v) => v.channelId === ref);
      const name = videos[0]?.channelName ?? "Jace channel";
      return {
        profile: {
          network: "jace",
          name,
          handle: "Jace",
          picture: videos[0]?.channelPicture ?? null,
          banner: null,
          bio: "",
          stats: [],
          url: `https://jaceo.vercel.app/profile/${ref}`,
          follow: { kind: "jace", ref, name, picture: videos[0]?.channelPicture ?? null },
        },
        posts: [],
        videos,
      };
    }
    default:
      return null;
  }
}

export async function generateMetadata({ params }: PageProps<"/channel/[kind]/[ref]">): Promise<Metadata> {
  const { kind, ref } = await params;
  const r = await load(kind, decodeURIComponent(ref)).catch(() => null);
  return { title: r?.profile.name ?? "Profile" };
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** Anyone's profile, from any network, inside Jace Media. */
export default async function ChannelPage({ params, searchParams }: PageProps<"/channel/[kind]/[ref]">) {
  const { kind, ref: rawRef } = await params;
  const ref = decodeURIComponent(rawRef);
  // Jace people with a Jace Media profile have a full profile page.
  if (kind === "jace") {
    const p = await getProfile(ref).catch(() => null);
    if (p) redirect(`/u/${encodeURIComponent(p.handle)}`);
  }
  const sp = await searchParams;
  const pages = Math.max(1, Math.min(20, Number(sp.pages) || 1));
  const [data, taste, ext] = await Promise.all([load(kind, ref, pages), getTaste(), getExtensions()]);
  if (!data) notFound();
  const { profile } = data;
  const yt = kind === "youtube" && CHANNEL_ID.test(ref);
  const TABS = ["videos", "shorts", "live", "playlists", "posts"] as const;
  const tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as (typeof TABS)[number]) : "videos";
  const hasShorts = (data.videos.some((v) => v.short) || tab === "shorts") && !ext.hideShorts;
  const sort = parseSort(sp.sort);
  const videos = sortVideos(await withDeArrow(data.videos.filter((v) => (tab === "shorts" ? v.short : !v.short))), sort);
  // YouTube's extra tabs load only when opened (Live is checked every 5 minutes).
  const [liveNow, streams, playlists, community] = await Promise.all([
    yt && hasYouTubeApi ? channelLiveNow(ref) : null,
    yt && tab === "live" ? channelStreams(ref) : null,
    yt && tab === "playlists" ? channelPlaylists(ref) : null,
    yt && tab === "posts" ? channelCommunity(ref) : null,
  ]);
  const followed = !!profile.follow && taste.following.has(`${profile.follow.kind}:${profile.follow.ref.toLowerCase()}`);
  const chip = (on: boolean) => `rounded-lg px-3 py-1.5 text-sm font-medium ${on ? "bg-foreground text-background" : "bg-foreground/[.07] hover:bg-foreground/[.12]"}`;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <section className="overflow-hidden rounded-2xl border border-line bg-panel">
        {profile.banner ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={profile.banner} alt="" referrerPolicy="no-referrer" className="h-36 w-full object-cover sm:h-44" />
        ) : (
          <div className="h-24 bg-gradient-to-r from-accent/35 via-accent/10 to-panel" />
        )}
        <div className="-mt-10 flex flex-col gap-3 px-5 pb-5">
          <div className="flex items-end justify-between gap-3">
            <span className="rounded-full border-4 border-panel bg-panel">
              {liveNow ? (
                <LiveAvatar name={profile.name} src={profile.picture} size={88} href={`/watch/youtube/${liveNow.id}`} />
              ) : (
                <Avatar name={profile.name} src={profile.picture} size={88} />
              )}
            </span>
            {profile.follow && (
              <FollowButton target={profile.follow as never} initial={followed} label={kind === "youtube" || kind === "jace" ? "Subscribe" : "Follow"} />
            )}
          </div>
          <div>
            <h1 className="text-2xl font-semibold">{profile.name}</h1>
            <p className="text-sm text-muted">
              {profile.handle} · {NETWORK_LABEL[kind]}
            </p>
          </div>
          {profile.bio && <p className="max-w-2xl whitespace-pre-wrap text-[15px] leading-relaxed">{profile.bio.slice(0, 600)}</p>}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
            {!ext.hideCounts &&
              profile.stats.map((s) => (
                <span key={s.label}>
                  <b className="font-semibold text-foreground">{compact.format(s.value)}</b> {s.label}
                </span>
              ))}
            <a href={profile.url} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">
              {kind === "rss" ? "Visit site" : `Open on ${NETWORK_LABEL[kind].replace(" community", "")}`} ↗
            </a>
          </p>
        </div>
      </section>

      {liveNow && (
        <Link
          href={`/watch/youtube/${liveNow.id}`}
          className="flex items-center gap-4 rounded-2xl border border-danger/40 bg-danger/[.07] p-3 transition-colors hover:bg-danger/[.12]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {liveNow.thumbnail && <img src={liveNow.thumbnail} alt="" className="aspect-video w-40 shrink-0 rounded-lg object-cover" />}
          <span className="min-w-0">
            <span className="mb-1 inline-block rounded-md bg-danger px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">● Live now</span>
            <span className="block truncate font-semibold">{liveNow.title}</span>
            <span className="block text-sm text-muted">Watch the stream</span>
          </span>
        </Link>
      )}

      {(data.videos.length > 0 || yt) && (
        <section className="flex flex-col gap-4">
          {(hasShorts || yt) && (
            <nav className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" aria-label="Channel">
              <Link href="?tab=videos" className={chip(tab === "videos")}>
                Videos
              </Link>
              {hasShorts && (
                <Link href="?tab=shorts" className={chip(tab === "shorts")}>
                  Shorts
                </Link>
              )}
              {yt && hasYouTubeApi && (
                <Link href="?tab=live" className={chip(tab === "live")}>
                  {liveNow ? "🔴 Live" : "Live"}
                </Link>
              )}
              {yt && hasYouTubeApi && (
                <Link href="?tab=playlists" className={chip(tab === "playlists")}>
                  Playlists
                </Link>
              )}
              {yt && (
                <Link href="?tab=posts" className={chip(tab === "posts")}>
                  Posts
                </Link>
              )}
            </nav>
          )}

          {(tab === "videos" || tab === "shorts") && videos.length > 1 && (
            // Like YouTube: Latest first, or Popular, or Oldest.
            <nav className="flex gap-2" aria-label="Order">
              {VIDEO_SORTS.map((o) => (
                <Link
                  key={o.id}
                  href={`?tab=${tab}&sort=${o.id}${pages > 1 ? `&pages=${pages}` : ""}`}
                  scroll={false}
                  aria-current={sort === o.id ? "true" : undefined}
                  className={`rounded-lg px-3 py-1 text-sm font-medium ${sort === o.id ? "bg-foreground text-background" : "bg-foreground/[.07] hover:bg-foreground/[.12]"}`}
                >
                  {o.label}
                </Link>
              ))}
            </nav>
          )}
          {(tab === "videos" || tab === "shorts") &&
            (videos.length ? <VideoGrid videos={videos} /> : <EmptyState title="Nothing here yet" />)}
          {(tab === "videos" || tab === "shorts") && data.more && (
            <div className="flex justify-center">
              <Link
                href={`?tab=${tab}&sort=${sort}&pages=${pages + 1}`}
                scroll={false}
                className="rounded-full border border-line px-5 py-2 text-sm font-medium hover:bg-foreground/[.05]"
              >
                Show more
              </Link>
            </div>
          )}

          {tab === "live" && streams && (
            <div className="flex flex-col gap-8">
              {streams.live.length > 0 && (
                <div className="flex flex-col gap-3">
                  <h2 className="font-semibold">Live now</h2>
                  <VideoGrid videos={await withDeArrow(streams.live)} />
                </div>
              )}
              {streams.upcoming.length > 0 && (
                <div className="flex flex-col gap-3">
                  <h2 className="font-semibold">Coming up</h2>
                  <VideoGrid videos={await withDeArrow(streams.upcoming)} />
                </div>
              )}
              <div className="flex flex-col gap-3">
                <h2 className="font-semibold">Past streams</h2>
                {streams.past.length ? <VideoGrid videos={await withDeArrow(streams.past)} /> : <EmptyState title="No past streams" />}
              </div>
            </div>
          )}

          {tab === "playlists" &&
            (playlists?.length ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {playlists.map((pl) => (
                  <Link key={pl.id} href={`/playlist/youtube/${pl.id}`} className="group flex flex-col gap-2">
                    <div className="relative aspect-video overflow-hidden rounded-xl bg-panel">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {pl.thumbnail && <img src={pl.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]" />}
                      <span className="absolute inset-y-0 right-0 flex w-2/5 flex-col items-center justify-center gap-1 bg-black/70 text-sm font-semibold text-white">
                        <span aria-hidden="true">☰</span>
                        {pl.count ?? ""} videos
                      </span>
                    </div>
                    <p className="line-clamp-2 font-medium leading-snug">{pl.title}</p>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState title="No playlists" />
            ))}

          {tab === "posts" &&
            (community?.length ? (
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
                {community.map((c) => (
                  <article key={c.id} className="rounded-2xl border border-line bg-panel p-4">
                    <header className="flex items-center gap-3">
                      <Avatar name={profile.name} src={profile.picture} size={36} />
                      <div>
                        <p className="font-semibold">{profile.name}</p>
                        <p className="text-xs text-muted">{c.publishedText}</p>
                      </div>
                    </header>
                    {c.text && <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed">{c.text}</p>}
                    {c.images.length > 0 && (
                      <div className={`mt-3 grid gap-1.5 overflow-hidden rounded-xl ${c.images.length > 1 ? "grid-cols-2" : ""}`}>
                        {c.images.slice(0, 4).map((src) => (
                          // Pictures come through Jace Media, so YouTube doesn't see you.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={src} src={src} alt="" loading="lazy" className="max-h-[520px] w-full rounded-xl object-cover" />
                        ))}
                      </div>
                    )}
                    {c.videoId && (
                      <Link href={`/watch/youtube/${c.videoId}`} className="mt-3 block overflow-hidden rounded-xl">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/yt-thumb/${c.videoId}`} alt="" className="aspect-video w-full object-cover" />
                      </Link>
                    )}
                    {c.poll && (
                      <ul className="mt-3 flex flex-col gap-1.5">
                        {c.poll.map((o) => (
                          <li key={o} className="rounded-xl border border-line px-3 py-2 text-sm">
                            {o}
                          </li>
                        ))}
                      </ul>
                    )}
                    {c.likes && <p className="mt-3 text-sm text-muted">♡ {c.likes}</p>}
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState title="No posts" />
            ))}
        </section>
      )}
      {data.posts.length > 0 && (
        <div className="mx-auto w-full max-w-2xl">
          <FeedList items={data.posts} />
        </div>
      )}
      {data.posts.length === 0 && data.videos.length === 0 && <EmptyState title="No posts yet" />}
    </div>
  );
}
