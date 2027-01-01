import { randomDigits } from "./crypto.js";
import { cgi, decodeHtmlEntities, fail, musicu, musicuLite } from "./http.js";
import {
  albumCoverUrl,
  artistCoverUrl,
  normalizeImageUrl,
  toAlbum,
  toArtist,
  toPlaylist,
  toTrack,
} from "./models.js";
import { keepAliveSession } from "./session.js";
import type { CallArg, SearchKind, SearchResult, Suggestions } from "./types.js";

type AnyRec = Record<string, unknown>;

async function legacyWebSearch(
  query: string,
  searchType: number,
  pageNum: number,
  perPage: number,
  signal?: AbortSignal,
): Promise<{ body: AnyRec; sum: number }> {
  if (searchType === 3) {
    const res = await cgi<{ data?: { list?: unknown[]; sum?: number; totalnum?: number } }>(
      "/soso/fcgi-bin/client_music_search_songlist",
      { remoteplace: "txt.yqq.playlist", page_no: pageNum - 1, num_per_page: perPage, query },
      { signal },
    );
    const list = Array.isArray(res.data?.list) ? res.data.list : [];
    const sum =
      Number(res.data?.sum ?? res.data?.totalnum ?? 0) || (pageNum - 1) * perPage + list.length;
    return { body: { songlist: { list } }, sum };
  }
  const res = await cgi<{ data?: { song?: { list?: AnyRec[]; totalnum?: number } } }>(
    "/soso/fcgi-bin/client_search_cp",
    {
      ct: 24,
      qqmusic_ver: 1298,
      remoteplace: "txt.yqq.top",
      t: 0,
      aggr: 1,
      cr: 1,
      catZhida: 0,
      lossless: 0,
      flag_qc: 0,
      p: pageNum,
      n: perPage,
      w: query,
      g_tk: 5381,
    },
    { signal },
  );
  const songs = Array.isArray(res.data?.song?.list) ? res.data.song.list : [];
  const sum = Number(res.data?.song?.totalnum ?? 0) || songs.length;
  if (searchType === 1) {
    const seen = new Set<string>();
    const list: unknown[] = [];
    for (const s of songs) {
      const singers = Array.isArray(s.singer) ? (s.singer as AnyRec[]) : [];
      for (const a of singers) {
        const mid = String(a.mid ?? "");
        if (mid && !seen.has(mid)) {
          seen.add(mid);
          list.push(a);
        }
      }
    }
    return { body: { singer: { list } }, sum: list.length };
  }
  if (searchType === 2) {
    const seen = new Set<string>();
    const list: unknown[] = [];
    for (const s of songs) {
      const mid = String((s.album as AnyRec)?.mid ?? s.albummid ?? "");
      if (mid && !seen.has(mid)) {
        seen.add(mid);
        list.push(s.album ?? { albummid: s.albummid, albumname: s.albumname, singer: s.singer });
      }
    }
    return { body: { album: { list } }, sum: list.length };
  }
  return { body: { song: { list: songs } }, sum };
}

function mapSearchResult(
  kind: SearchKind,
  body: AnyRec,
  total: number,
  offset: number,
  perPage: number,
): SearchResult {
  if (kind === "artists") {
    const sec = body.singer as AnyRec | unknown[] | undefined;
    const raw = Array.isArray(sec)
      ? sec
      : Array.isArray((sec as AnyRec)?.list)
        ? ((sec as AnyRec).list as unknown[])
        : [];
    const artists = raw.map(toArtist).filter((a) => a.id && a.name);
    const sum = total || offset + artists.length;
    return {
      artists,
      total: sum,
      more: artists.length > 0 && (offset + artists.length < sum || raw.length >= perPage),
    };
  }
  if (kind === "albums") {
    const sec = body.album as AnyRec | unknown[] | undefined;
    const raw = Array.isArray(sec)
      ? sec
      : Array.isArray((sec as AnyRec)?.list)
        ? ((sec as AnyRec).list as unknown[])
        : Array.isArray(body.item_album)
          ? (body.item_album as unknown[])
          : [];
    const albums = raw.map(toAlbum).filter((a) => a.id && a.name);
    const sum = total || offset + albums.length;
    return {
      albums,
      total: sum,
      more: albums.length > 0 && (offset + albums.length < sum || raw.length >= perPage),
    };
  }
  if (kind === "playlists") {
    const sec = body.songlist as AnyRec | unknown[] | undefined;
    const raw = Array.isArray(sec)
      ? sec
      : Array.isArray((sec as AnyRec)?.list)
        ? ((sec as AnyRec).list as unknown[])
        : Array.isArray(body.item_songlist)
          ? (body.item_songlist as unknown[])
          : [];
    const playlists = raw
      .map((item) => toPlaylist(item))
      .filter((p) => /^[1-9]\d*$/.test(p.id) && p.name);
    const sum = total || offset + playlists.length;
    return {
      playlists,
      total: sum,
      more: playlists.length > 0 && (offset + playlists.length < sum || raw.length >= perPage),
    };
  }
  const sec = body.song as AnyRec | unknown[] | undefined;
  const raw = Array.isArray(sec)
    ? sec
    : Array.isArray((sec as AnyRec)?.list)
      ? ((sec as AnyRec).list as unknown[])
      : Array.isArray(body.item_song)
        ? (body.item_song as unknown[])
        : [];
  const tracks = raw.map(toTrack).filter((t) => t.id && t.name);
  const sum = total || offset + tracks.length;
  return {
    tracks,
    total: sum,
    more: tracks.length > 0 && (offset + tracks.length < sum || raw.length >= perPage),
  };
}

function hasAnyItems(res: SearchResult): boolean {
  return Boolean(
    res.tracks?.length || res.artists?.length || res.albums?.length || res.playlists?.length,
  );
}

export async function search({
  query,
  kind = "tracks",
  limit = 20,
  offset = 0,
  signal,
}: CallArg<{
  query: string;
  kind?: SearchKind;
  limit?: number;
  offset?: number;
}>): Promise<SearchResult> {
  const q = String(query || "").trim();
  const normalizedKind: SearchKind =
    kind === "artists" || kind === "albums" || kind === "playlists" || kind === "tracks"
      ? kind
      : kind === "shows" || kind === "users"
        ? fail("unsupported", `QQ 音乐暂不支持搜索 ${kind}`)
        : "tracks";

  if (!q) return { [normalizedKind]: [], total: 0, more: false };
  const perPage = Math.max(1, Math.min(Number(limit) || 20, 50));
  const off = Math.max(0, Number(offset) || 0);
  const pageNum = Math.floor(off / perPage) + 1;
  const searchType =
    normalizedKind === "artists"
      ? 1
      : normalizedKind === "albums"
        ? 2
        : normalizedKind === "playlists"
          ? 3
          : 0;

  const session = await keepAliveSession(signal);

  async function tryDesktop(): Promise<SearchResult | null> {
    const data = await musicu<{ body?: AnyRec; meta?: { sum?: number } }>(
      "music.search.SearchCgiService",
      "DoSearchForQQMusicDesktop",
      {
        search_type: searchType,
        query: q,
        page_num: pageNum,
        num_per_page: perPage,
        grp: 1,
      },
      {
        session,
        signal,
        comm: session
          ? {
              ct: 11,
              cv: 14090008,
              v: 14090008,
              qq: session.musicid,
              authst: session.musickey,
              tmeLoginType: session.loginType,
            }
          : { ct: 19, cv: 1859, uin: "0" },
      },
    );
    if (!data?.body) return null;
    return mapSearchResult(normalizedKind, data.body, Number(data.meta?.sum || 0), off, perPage);
  }

  async function tryLite(): Promise<SearchResult | null> {
    const liteType = normalizedKind === "tracks" ? 7 : searchType;
    const liteNum = Math.min(perPage, 30);
    const litePage = Math.floor(off / liteNum) + 1;
    const data = await musicuLite<{ body?: AnyRec; meta?: { sum?: number } }>(
      "music.search.SearchCgiService",
      "DoSearchForQQMusicLite",
      {
        search_id: randomDigits(17),
        remoteplace: "search.android.keyboard",
        query: q,
        search_type: liteType,
        num_per_page: liteNum,
        page_num: litePage,
        highlight: 0,
        nqc_flag: 0,
        page_id: 1,
        grp: 1,
      },
      signal,
    );
    if (!data?.body) return null;
    return mapSearchResult(normalizedKind, data.body, Number(data.meta?.sum || 0), off, liteNum);
  }

  const attempts =
    session || normalizedKind === "playlists" ? [tryDesktop, tryLite] : [tryLite, tryDesktop];

  for (const fn of attempts) {
    try {
      const res = await fn();
      if (res && hasAnyItems(res)) return res;
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  try {
    const web = await legacyWebSearch(q, searchType, pageNum, perPage, signal);
    return mapSearchResult(normalizedKind, web.body, web.sum, off, perPage);
  } catch (err) {
    if (signal?.aborted) throw err;
    return { [normalizedKind]: [], total: 0, more: false };
  }
}

interface SmartboxItem {
  id?: string;
  docid?: string;
  mid?: string;
  name?: string;
  singer?: string;
  pic?: string;
}

interface SmartboxGroup {
  order?: number;
  itemlist?: SmartboxItem[];
}

interface SmartboxData {
  song?: SmartboxGroup;
  singer?: SmartboxGroup;
  album?: SmartboxGroup;
}

async function fetchSmartbox(query: string, signal?: AbortSignal): Promise<SmartboxData> {
  const res = await cgi<{ data?: SmartboxData }>(
    "/splcloud/fcgi-bin/smartbox_new.fcg",
    { key: query, inCharset: "utf-8", platform: "yqq", needNewCode: 0 },
    { auth: "none", signal },
  );
  return res.data || {};
}

export async function suggest({ query, signal }: CallArg<{ query: string }>): Promise<string[]> {
  const q = String(query || "").trim();
  if (!q) return [];
  const data = await fetchSmartbox(q, signal);
  const groups = [data.song, data.singer, data.album]
    .filter((g): g is SmartboxGroup => Boolean(g))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const item of g.itemlist || []) {
      const name = decodeHtmlEntities(String(item.name || "").trim());
      if (name && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
  }
  return out;
}

export async function suggestions({
  query,
  signal,
}: CallArg<{ query: string }>): Promise<Suggestions> {
  const q = String(query || "").trim();
  if (!q) return {};
  const data = await fetchSmartbox(q, signal);
  const orderEntries: Array<{ kind: string; order: number }> = [];
  if (data.song?.itemlist?.length)
    orderEntries.push({ kind: "tracks", order: data.song.order ?? 0 });
  if (data.singer?.itemlist?.length)
    orderEntries.push({ kind: "artists", order: data.singer.order ?? 1 });
  if (data.album?.itemlist?.length)
    orderEntries.push({ kind: "albums", order: data.album.order ?? 2 });
  orderEntries.sort((a, b) => a.order - b.order);

  const tracks = (data.song?.itemlist || [])
    .filter((i) => i.mid && i.name)
    .map((i) => ({
      id: String(i.mid),
      name: decodeHtmlEntities(String(i.name)),
      artists: i.singer ? [{ id: "", name: decodeHtmlEntities(String(i.singer)) }] : [],
      album: { id: "", name: "" },
      duration: 0,
      extra: i.id ? { songId: String(i.id) } : undefined,
    }));

  const artists = (data.singer?.itemlist || [])
    .filter((i) => i.mid && i.name)
    .map((i) => ({
      id: String(i.mid),
      name: decodeHtmlEntities(String(i.name)),
      imageUrl: normalizeImageUrl(i.pic) || artistCoverUrl(String(i.mid)) || undefined,
    }));

  const albums = (data.album?.itemlist || [])
    .filter((i) => i.mid && i.name)
    .map((i) => ({
      id: String(i.mid),
      name: decodeHtmlEntities(String(i.name)),
      imageUrl: normalizeImageUrl(i.pic) || albumCoverUrl(String(i.mid)) || undefined,
      artists: i.singer ? [{ id: "", name: decodeHtmlEntities(String(i.singer)) }] : [],
    }));

  return {
    ...(tracks.length ? { tracks } : {}),
    ...(artists.length ? { artists } : {}),
    ...(albums.length ? { albums } : {}),
    order: orderEntries.map((e) => e.kind),
  };
}
