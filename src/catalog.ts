import { ensureEncryptUin } from "./auth.js";
import { cgi, decodeHtmlEntities, fail, musicu } from "./http.js";
import { toAlbum, toArtist, toPlaylist, toTrack } from "./models.js";
import { keepAliveSession } from "./session.js";
import type {
  AlbumList,
  AlbumPage,
  ArtistPage,
  CallArg,
  Page,
  Playlist,
  QQSession,
  Track,
} from "./types.js";

type AnyRec = Record<string, unknown>;

export async function album({ id, signal }: CallArg<{ id: string }>): Promise<AlbumPage> {
  const albumMid = String(id || "").trim();
  if (!albumMid) fail("unavailable", "缺少专辑 ID");
  const body = await cgi<{ data?: AnyRec }>(
    "/v8/fcg-bin/fcg_v8_album_info_cp.fcg",
    { albummid: albumMid },
    { auth: "auto", signal },
  );
  const data = body.data;
  if (!data) fail("unavailable", "未找到该专辑");
  const rawList = Array.isArray(data.list)
    ? data.list
    : Array.isArray(data.songlist)
      ? data.songlist
      : [];
  const tracks = rawList.map(toTrack).filter((t) => t.id);
  const result = toAlbum(data);
  if (!result.id) result.id = albumMid;
  if (!result.artists?.length && tracks.length) result.artists = tracks[0].artists;
  if (!result.trackCount && tracks.length) result.trackCount = tracks.length;

  const session = await keepAliveSession(signal);
  if (session) {
    try {
      const numeric = Number(session.musicid);
      const owner = Number.isSafeInteger(numeric) ? numeric : session.musicid;
      const fav = await musicu<{ m_fan?: Record<string, boolean> }>(
        "music.musicasset.AlbumFavRead",
        "IsAlbumFan",
        { uin: owner, v_albumMid: [albumMid] },
        { session, signal, android: true },
      );
      if (typeof fav.m_fan?.[albumMid] === "boolean") {
        result.saved = fav.m_fan[albumMid];
      }
    } catch {
      // Non-fatal: still show album page even if fav check fails.
    }
  }
  return { album: result, tracks };
}

export async function artist({ id, signal }: CallArg<{ id: string }>): Promise<ArtistPage> {
  const singerMid = String(id || "").trim();
  if (!singerMid) fail("unavailable", "缺少歌手 ID");
  const [detail, albumList] = await Promise.all([
    musicu<{
      singer_info?: AnyRec;
      songlist?: unknown[];
      total_song?: number;
      total_album?: number;
    }>(
      "music.web_singer_info_svr",
      "get_singer_detail_info",
      { sort: 5, singermid: singerMid, sin: 0, num: 50 },
      { auth: "auto", signal },
    ),
    musicu<{ albumList?: unknown[]; albumlist?: unknown[] }>(
      "music.musichallAlbum.AlbumListServer",
      "GetAlbumList",
      { sort: 5, singermid: singerMid, begin: 0, num: 30 },
      { auth: "none", comm: { ct: 24, cv: 0 }, signal },
    ).catch(() => ({ albumList: [] as unknown[] })),
  ]);

  const artistObj = toArtist(detail.singer_info || {});
  if (!artistObj.id) artistObj.id = singerMid;
  if (Number(detail.total_song) > 0) artistObj.trackCount = Number(detail.total_song);
  if (Number(detail.total_album) > 0) artistObj.albumCount = Number(detail.total_album);

  const rawAlbums = Array.isArray(albumList.albumList)
    ? albumList.albumList
    : Array.isArray((albumList as AnyRec).albumlist)
      ? ((albumList as AnyRec).albumlist as unknown[])
      : [];
  const tracks = Array.isArray(detail.songlist)
    ? detail.songlist.map(toTrack).filter((t) => t.id)
    : [];
  const albums = rawAlbums.map(toAlbum).filter((a) => a.id);

  // Enrich artist brief silently
  try {
    const wiki = await musicu<{ singer_list?: AnyRec[] }>(
      "music.musichallSinger.SingerInfoInter",
      "GetSingerDetail",
      {
        singer_mids: [singerMid],
        ex_singer: 1,
        wiki_singer: 1,
        group_singer: 0,
        pic: 1,
        photos: 0,
      },
      { auth: "none", comm: { ct: 24, cv: 0 }, signal },
    );
    const desc = decodeHtmlEntities(
      String((wiki.singer_list?.[0]?.ex_info as AnyRec)?.desc || "").trim(),
    );
    if (desc) artistObj.brief = desc;
  } catch {
    // Optional enrichment.
  }

  return { artist: artistObj, tracks, albums };
}

export async function artistSongs({
  id,
  limit = 50,
  offset = 0,
  signal,
}: CallArg<{ id: string; limit?: number; offset?: number }>): Promise<Page> {
  const singerMid = String(id || "").trim();
  if (!singerMid) fail("unavailable", "缺少歌手 ID");
  const num = Math.max(1, Math.min(Number(limit) || 50, 100));
  const begin = Math.max(0, Number(offset) || 0);
  const data = await musicu<{ songlist?: unknown[]; total_song?: number }>(
    "music.web_singer_info_svr",
    "get_singer_detail_info",
    { sort: 5, singermid: singerMid, sin: begin, num },
    { auth: "auto", signal },
  );
  const tracks = Array.isArray(data.songlist) ? data.songlist.map(toTrack).filter((t) => t.id) : [];
  const total = Number(data.total_song) || begin + tracks.length;
  return { tracks, total, more: tracks.length > 0 && begin + tracks.length < total };
}

export async function artistAlbums({
  id,
  limit = 30,
  offset = 0,
  signal,
}: CallArg<{ id: string; limit?: number; offset?: number }>): Promise<AlbumList> {
  const singerMid = String(id || "").trim();
  if (!singerMid) fail("unavailable", "缺少歌手 ID");
  const num = Math.max(1, Math.min(Number(limit) || 30, 80));
  const begin = Math.max(0, Number(offset) || 0);
  const data = await musicu<{ albumList?: unknown[]; albumlist?: unknown[]; total?: number }>(
    "music.musichallAlbum.AlbumListServer",
    "GetAlbumList",
    { sort: 5, singermid: singerMid, begin, num },
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );
  const raw = Array.isArray(data.albumList)
    ? data.albumList
    : Array.isArray(data.albumlist)
      ? data.albumlist
      : [];
  const albums = raw.map(toAlbum).filter((a) => a.id);
  const total = Number(data.total) || 0;
  return {
    albums,
    more: albums.length > 0 && (total > 0 ? begin + albums.length < total : albums.length >= num),
  };
}

export async function fetchChartPlaylist(
  topidStr: string,
  signal?: AbortSignal,
): Promise<Playlist> {
  if (!/^[1-9]\d*$/.test(topidStr)) fail("unavailable", "无效的排行榜 ID");
  const data = await musicu<{ data?: AnyRec; songInfoList?: unknown[] }>(
    "musicToplist.ToplistInfoServer",
    "GetDetail",
    { topid: Number(topidStr), offset: 0, num: 100, period: "" },
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );
  const info = data.data || {};
  const tracks = Array.isArray(data.songInfoList)
    ? data.songInfoList.map(toTrack).filter((t) => t.id)
    : [];
  if (tracks.length === 0) fail("unavailable", "排行榜暂无歌曲数据");
  const pl = toPlaylist({ ...info, topId: topidStr }, { isChart: true });
  pl.tracks = tracks;
  pl.trackCount = Number(info.totalNum) || tracks.length;
  return pl;
}

export async function fetchPublicPlaylist(
  disstid: string,
  session: QQSession | null,
  signal?: AbortSignal,
): Promise<Playlist> {
  if (!/^[1-9]\d*$/.test(disstid)) fail("unavailable", "无效的歌单 ID");
  // Tier 1: legacy full playlist CGI (returns all tracks in one call)
  try {
    const body = await cgi<{ cdlist?: AnyRec[] }>(
      "/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg",
      { disstid, type: 1, json: 1, utf8: 1, onlysong: 0, new_format: 1 },
      { session, signal },
    );
    const info = body.cdlist?.[0];
    if (info && Array.isArray(info.songlist)) {
      const tracks = info.songlist.map(toTrack).filter((t) => t.id);
      const total = Number(info.total_song_num || info.songnum || 0);
      if (tracks.length > 0 || total === 0) {
        const pl = toPlaylist({ ...info, tid: disstid });
        pl.tracks = tracks;
        pl.trackCount = total || tracks.length;
        return pl;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // Tier 2: paginated aiDissInfo RPC
  const tracks: Track[] = [];
  const seenPages = new Set<string>();
  let dirinfo: AnyRec | null = null;
  let total = 0;

  for (let offset = 0; offset < 5000;) {
    const data = await musicu<{
      code?: number;
      subcode?: number;
      dirinfo?: AnyRec;
      songlist?: unknown[];
      total_song_num?: number;
      hasmore?: boolean | number;
    }>(
      "music.srfDissInfo.aiDissInfo",
      "uniform_get_Dissinfo",
      { disstid: Number(disstid), song_begin: offset, song_num: 100, tag: 1, userinfo: 1 },
      { session, comm: session ? undefined : { ct: 24, cv: 0 }, signal },
    );
    if (data.dirinfo && !dirinfo) dirinfo = data.dirinfo;
    const raw = Array.isArray(data.songlist) ? data.songlist : [];
    const page = raw.map(toTrack).filter((t) => t.id);
    const fp = page.map((t) => t.id).join(",");
    if (page.length > 0 && seenPages.has(fp)) break;
    if (fp) seenPages.add(fp);
    tracks.push(...page);
    total = Number(data.total_song_num ?? dirinfo?.songnum ?? tracks.length);
    const more = data.hasmore === true || Number(data.hasmore) === 1;
    offset += raw.length;
    if (!more || raw.length === 0 || (total > 0 && tracks.length >= total)) break;
  }

  if (!dirinfo && tracks.length === 0) {
    fail("unavailable", "未找到该歌单");
  }
  const pl = toPlaylist({ ...(dirinfo || {}), tid: disstid });
  pl.tracks = tracks;
  pl.trackCount = total || tracks.length;
  return pl;
}

export async function fetchOwnedPlaylist(
  disstid: string,
  entry: AnyRec,
  session: QQSession,
  signal?: AbortSignal,
): Promise<Playlist> {
  const euin = await ensureEncryptUin(session, signal);
  const pid = Number(disstid);
  const tracks: Track[] = [];
  const seen = new Set<string>();
  let firstInfo: AnyRec | null = null;
  let total = 0;

  for (let offset = 0; offset < 5000;) {
    const data = await musicu<{
      code?: number;
      subcode?: number;
      dirinfo?: AnyRec;
      songlist?: unknown[];
      total_song_num?: number;
      hasmore?: boolean | number;
    }>(
      "music.srfDissInfo.DissInfo",
      "CgiGetDiss",
      {
        disstid: pid,
        dirid: 0,
        tag: true,
        song_begin: offset,
        song_num: 100,
        userinfo: true,
        orderlist: true,
        enc_host_uin: euin,
      },
      { session, signal, android: true },
    );
    if (!firstInfo && data.dirinfo) firstInfo = data.dirinfo;
    const raw = Array.isArray(data.songlist) ? data.songlist : [];
    const page = raw.map(toTrack).filter((t) => t.id);
    if (page.length > 0 && seen.has(page[0].id)) break;
    if (page.length > 0) seen.add(page[0].id);
    tracks.push(...page);
    total = Number(data.total_song_num ?? entry.songNum ?? tracks.length);
    offset += raw.length;
    const more = data.hasmore === true || Number(data.hasmore) === 1;
    if (!more || raw.length === 0 || (total > 0 && offset >= total)) break;
  }

  const dirId = Number(entry.dirId ?? 0);
  const fixed = !(dirId > 0 && dirId < 200);
  const pl = toPlaylist(
    { ...entry, ...(firstInfo || {}), tid: disstid, total_song_num: total },
    { mine: true, fixed },
  );
  pl.tracks = tracks;
  pl.trackCount = total || tracks.length;
  return pl;
}

export async function summary({ id, signal }: CallArg<{ id: string }>): Promise<Playlist> {
  const pid = String(id || "").trim();
  if (pid.startsWith("chart:")) {
    const full = await fetchChartPlaylist(pid.slice(6), signal);
    return { ...full, tracks: undefined };
  }
  if (!/^[1-9]\d*$/.test(pid)) fail("unavailable", "无效的歌单 ID");
  const session = await keepAliveSession(signal);
  try {
    const data = await musicu<{ dirinfo?: AnyRec; total_song_num?: number }>(
      "music.srfDissInfo.aiDissInfo",
      "uniform_get_Dissinfo",
      { disstid: Number(pid), song_begin: 0, song_num: 1, tag: 1, userinfo: 1 },
      { session, comm: session ? undefined : { ct: 24, cv: 0 }, signal },
    );
    if (data.dirinfo) {
      return toPlaylist({ ...data.dirinfo, tid: pid, total_song_num: data.total_song_num });
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  const full = await fetchPublicPlaylist(pid, session, signal);
  return { ...full, tracks: undefined };
}

export async function details({ ids, signal }: CallArg<{ ids: string[] }>): Promise<Track[]> {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const clean = ids.map((x) => String(x || "").trim()).filter(Boolean);
  if (clean.length === 0) return [];

  const byMid = new Map<string, Track>();
  for (let i = 0; i < clean.length; i += 100) {
    const batch = clean.slice(i, i + 100);
    try {
      const data = await musicu<{ tracks?: unknown[] }>(
        "music.trackInfo.UniformRuleCtrl",
        "CgiGetTrackInfo",
        { mids: batch, types: batch.map(() => 0) },
        { auth: "auto", signal },
      );
      for (const raw of data.tracks || []) {
        const t = toTrack(raw);
        if (t.id) byMid.set(t.id, t);
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  return clean.map((mid) => byMid.get(mid)).filter((t): t is Track => Boolean(t));
}
