import { cgi, decodeHtmlEntities, fail, musicu } from "./http.js";
import { toPlaylist, toTrack } from "./models.js";
import { keepAliveSession } from "./session.js";
import type {
  Browse,
  CallArg,
  HistoryDays,
  Playlist,
  QQSession,
  StyleCategory,
  StyleSongs,
  Track,
} from "./types.js";

type AnyRec = Record<string, unknown>;

const STYLE_PREF_KEY = "qq.style_pref.v1";

interface RecommendCard {
  type?: number;
  subtype?: number;
  jumptype?: number;
  id?: string | number;
  title?: string;
  cover?: string;
  time?: number;
}

async function fetchRecommendCards(
  session: QQSession,
  signal?: AbortSignal,
): Promise<RecommendCard[]> {
  const feed = await musicu<{
    retcode?: number;
    v_shelf?: Array<{ v_niche?: Array<{ v_card?: RecommendCard[] }> }>;
  }>(
    "music.recommend.RecommendFeed",
    "get_recommend_feed",
    { direction: 0, page: 1, s_num: 0, v_cache: [] },
    {
      session,
      comm: {
        ct: 20,
        cv: 13020008,
        qq: session.musicid,
        authst: session.musickey,
        tmeLoginType: session.loginType || 2,
      },
      signal,
    },
  );
  if (!Array.isArray(feed.v_shelf)) return [];
  return feed.v_shelf.flatMap((s) => s.v_niche || []).flatMap((n) => n.v_card || []);
}

export async function daily({ signal }: CallArg = {}): Promise<Track[]> {
  const session = await keepAliveSession(signal);
  if (!session) fail("signIn", "请先登录 QQ 音乐查看每日推荐");

  const cards = await fetchRecommendCards(session, signal);
  const chinaDay = (sec: number) => Math.floor((sec + 8 * 3600) / 86400);
  const today = chinaDay(Date.now() / 1000);
  const dailyCard =
    cards.find(
      (c) =>
        c.type === 500 &&
        c.subtype === 510 &&
        c.jumptype === 10014 &&
        chinaDay(Number(c.time || 0)) === today &&
        /^[1-9]\d*$/.test(String(c.id || "")),
    ) ||
    cards.find((c) => c.type === 500 && c.subtype === 510 && /^[1-9]\d*$/.test(String(c.id || "")));

  if (dailyCard) {
    const data = await musicu<{ songlist?: unknown[] }>(
      "music.srfDissInfo.DissInfo",
      "CgiGetDiss",
      { disstid: Number(dailyCard.id), dirid: 0, tag: 1, song_begin: 0, song_num: 50 },
      { session, signal, android: true },
    );
    const tracks = Array.isArray(data.songlist)
      ? data.songlist.map(toTrack).filter((t) => t.id)
      : [];
    if (tracks.length > 0) return tracks;
  }

  // Fallback to personalized radio tracks when QQ daily card has not rolled over yet
  const radio = await musicu<{ tracks?: unknown[] }>(
    "music.radioProxy.MbTrackRadioSvr",
    "get_radio_track",
    { id: 99, firstplay: 1, num: 30 },
    { session, signal },
  );
  return Array.isArray(radio.tracks) ? radio.tracks.map(toTrack).filter((t) => t.id) : [];
}

export async function dislike({ signal }: CallArg<{ id: string }>): Promise<Track | null> {
  const session = await keepAliveSession(signal);
  if (!session) return null;
  try {
    const data = await musicu<{ tracks?: unknown[] }>(
      "music.radioProxy.MbTrackRadioSvr",
      "get_radio_track",
      { id: 99, firstplay: 0, num: 1 },
      { session, signal },
    );
    const tracks = Array.isArray(data.tracks) ? data.tracks.map(toTrack).filter((t) => t.id) : [];
    return tracks[0] ?? null;
  } catch {
    return null;
  }
}

export async function historyDates(): Promise<HistoryDays> {
  return { dates: [], note: "QQ 音乐暂不提供历史日推回溯" };
}

export async function historyDaily(): Promise<Track[]> {
  return [];
}

export async function featured({ limit = 30, signal }: CallArg<{ limit?: number }> = {}): Promise<
  Playlist[]
> {
  const size = Math.max(1, Math.min(Number(limit) || 30, 60));
  const data = await musicu<{ List?: Array<{ Playlist?: { basic?: AnyRec } }> }>(
    "music.playlist.PlaylistSquare",
    "GetRecommendFeed",
    { From: 0, Size: size },
    { auth: "auto", signal },
  );
  const items = Array.isArray(data.List) ? data.List : [];
  return items
    .map((entry) => toPlaylist(entry.Playlist?.basic || {}))
    .filter((p) => /^[1-9]\d*$/.test(p.id) && p.name);
}

export async function recommended({ signal }: CallArg = {}): Promise<Playlist[]> {
  const session = await keepAliveSession(signal);
  if (session) {
    try {
      const cards = await fetchRecommendCards(session, signal);
      const seen = new Set<string>();
      const list = cards
        .filter((c) => {
          const id = String(c.id || "");
          if (c.type !== 500 || c.subtype !== 0 || c.jumptype !== 10014 || !/^[1-9]\d*$/.test(id)) {
            return false;
          }
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        })
        .map((c) => toPlaylist({ tid: c.id, title: c.title, cover: c.cover }));
      if (list.length > 0) return list;
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return featured({ limit: 20, signal });
}

export async function charts({ signal }: CallArg = {}): Promise<Playlist[]> {
  const data = await musicu<{ group?: Array<{ toplist?: AnyRec[] }> }>(
    "musicToplist.ToplistInfoServer",
    "GetAll",
    {},
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );
  const groups = Array.isArray(data.group) ? data.group : [];
  const out: Playlist[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const item of g.toplist || []) {
      if (Number(item.recType) !== 10005) continue;
      const pl = toPlaylist(item, { isChart: true });
      if (pl.id && !seen.has(pl.id)) {
        seen.add(pl.id);
        out.push(pl);
      }
    }
  }
  return out;
}

interface TagConfItem {
  categoryId?: number;
  categoryName?: string;
}

interface TagConfGroup {
  categoryGroupName?: string;
  items?: TagConfItem[];
}

let cachedTagGroups: TagConfGroup[] | null = null;

async function loadTagGroups(signal?: AbortSignal): Promise<TagConfGroup[]> {
  if (cachedTagGroups) return cachedTagGroups;
  const body = await cgi<{ data?: { categories?: TagConfGroup[] } }>(
    "/splcloud/fcgi-bin/fcg_get_diss_tag_conf.fcg",
    { inCharset: "utf8" },
    { auth: "none", signal },
  );
  cachedTagGroups = Array.isArray(body.data?.categories) ? body.data.categories : [];
  return cachedTagGroups;
}

export async function category({
  category: name,
  limit = 30,
  signal,
}: CallArg<{ category: string; limit?: number }>): Promise<Playlist[]> {
  const target = String(name || "").trim();
  const count = Math.max(1, Math.min(Number(limit) || 30, 60));
  let categoryId = 10000000;

  if (target && target !== "全部" && target !== "推荐") {
    const groups = await loadTagGroups(signal);
    const lower = target.toLowerCase();
    outer: for (const g of groups) {
      for (const item of g.items || []) {
        const label = decodeHtmlEntities(String(item.categoryName || "")).trim();
        if (label.toLowerCase() === lower || label.toLowerCase().includes(lower)) {
          categoryId = Number(item.categoryId) || 10000000;
          break outer;
        }
      }
    }
  }

  const body = await cgi<{ data?: { list?: AnyRec[] } }>(
    "/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg",
    { inCharset: "utf8", categoryId, sortId: 5, sin: 0, ein: count - 1 },
    { auth: "none", signal },
  );
  const raw = Array.isArray(body.data?.list) ? body.data.list : [];
  return raw.map((item) => toPlaylist(item)).filter((p) => /^[1-9]\d*$/.test(p.id));
}

export async function highQuality({
  limit = 30,
  signal,
}: CallArg<{ limit?: number }> = {}): Promise<Playlist[]> {
  return category({ category: "全部", limit, signal });
}

export async function styles({ signal }: CallArg = {}): Promise<StyleCategory[]> {
  const groups = await loadTagGroups(signal);
  return groups
    .filter((g) => g.categoryGroupName && g.categoryGroupName !== "热门" && Array.isArray(g.items))
    .map((g, idx) => ({
      id: String(idx + 1),
      name: decodeHtmlEntities(String(g.categoryGroupName)),
      tags: (g.items || [])
        .filter((it) => it.categoryId && it.categoryName)
        .map((it) => ({
          id: String(it.categoryId),
          name: decodeHtmlEntities(String(it.categoryName)),
          category: String(idx + 1),
        })),
    }));
}

export async function saveStyleTags({
  category: cat,
  tags,
}: CallArg<{ category: string; tags: string[] }>): Promise<void> {
  if (typeof host === "undefined" || !host.storage) return;
  host.storage.set(STYLE_PREF_KEY, { category: cat, tags: Array.isArray(tags) ? tags : [] });
}

export async function styleDaily({ signal }: CallArg = {}): Promise<StyleSongs> {
  const cats = await styles({ signal });
  const saved =
    typeof host !== "undefined" && host.storage
      ? (host.storage.get(STYLE_PREF_KEY) as { category?: string; tags?: string[] } | undefined)
      : undefined;
  const pickedCat = cats.find((c) => c.id === saved?.category) ||
    cats[0] || { id: "1", name: "流派", tags: [] };
  const pickedTagId = saved?.tags?.[0] || pickedCat.tags?.[0]?.id;
  const pickedTags =
    pickedCat.tags?.filter((t) =>
      saved?.tags?.length ? saved.tags.includes(t.id) : t.id === pickedTagId,
    ) || [];

  let tracks: Track[] = [];
  if (pickedTagId) {
    try {
      const body = await cgi<{ data?: { list?: AnyRec[] } }>(
        "/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg",
        {
          inCharset: "utf8",
          categoryId: Number(pickedTagId) || 10000000,
          sortId: 5,
          sin: 0,
          ein: 2,
        },
        { auth: "none", signal },
      );
      const firstId = String(body.data?.list?.[0]?.dissid || "");
      if (firstId) {
        const pl = await cgi<{ cdlist?: Array<{ songlist?: unknown[] }> }>(
          "/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg",
          { disstid: firstId, type: 1, json: 1, utf8: 1, onlysong: 0, new_format: 1 },
          { auth: "none", signal },
        );
        tracks = (pl.cdlist?.[0]?.songlist || [])
          .slice(0, 30)
          .map(toTrack)
          .filter((t) => t.id);
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return {
    picked: { id: pickedCat.id, name: pickedCat.name, tags: pickedTags },
    tracks,
  };
}

export async function home({ signal }: CallArg = {}): Promise<Browse> {
  const [feat, rank] = await Promise.all([featured({ limit: 24, signal }), charts({ signal })]);
  const sections: Browse["sections"] = [
    { title: host.t("Featured Playlists"), playlists: feat },
    { title: host.t("Charts"), playlists: rank },
  ];
  const session = await keepAliveSession(signal);
  if (session) {
    try {
      const [rec, dailySongs] = await Promise.all([
        recommended({ signal }).catch(() => [] as Playlist[]),
        daily({ signal }).catch(() => [] as Track[]),
      ]);
      if (rec.length) sections.unshift({ title: host.t("Recommended for You"), playlists: rec });
      if (dailySongs.length) {
        sections.unshift({
          title: host.t("Daily Recommendations"),
          pageTitle: host.t("Daily Recommendations"),
          tracks: dailySongs,
        });
      }
    } catch {
      // Keep public sections.
    }
  }
  return { title: host.t("QQ Music"), sections };
}

export async function browse({ page, signal }: CallArg<{ page: string }>): Promise<Browse> {
  if (page === "playlists") {
    return {
      title: host.t("Featured Playlists"),
      sections: [{ playlists: await featured({ limit: 40, signal }) }],
    };
  }
  if (page === "charts") {
    return {
      title: host.t("Charts"),
      sections: [{ playlists: await charts({ signal }) }],
    };
  }
  fail("unavailable", `未知浏览页面：${page}`);
}
