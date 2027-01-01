import { ensureEncryptUin } from "./auth.js";
import { fetchChartPlaylist, fetchOwnedPlaylist, fetchPublicPlaylist } from "./catalog.js";
import { assertWriteSuccess, cgi, fail, musicu } from "./http.js";
import { toAlbum, toArtist, toPlaylist, toTrack } from "./models.js";
import { keepAliveSession, readSession } from "./session.js";
import type {
  AlbumList,
  Artist,
  CallArg,
  Page,
  Playlist,
  QQSession,
  QQTrackExtra,
  Track,
} from "./types.js";

type AnyRec = Record<string, unknown>;

const RECENT_STORAGE_KEY = "qq.recent.v1";
const LISTEN_STATS_KEY = "qq.listen_stats.v1";
const MAX_RECENT = 100;
const MAX_STATS_TRACKS = 500;
const MAX_STATS_DAYS = 365;
const PLAYLIST_MUTATE_BATCH_SIZE = 100;

async function requireSession(signal?: AbortSignal): Promise<QQSession> {
  const s = await keepAliveSession(signal);
  if (!s) fail("signIn", "请先登录 QQ 音乐");
  return s;
}

function validMid(id: string): string {
  const s = String(id || "").trim();
  if (!/^[a-zA-Z0-9]{1,64}$/.test(s)) fail("unavailable", "无效的歌曲/专辑 ID");
  return s;
}

function validNumericId(value: string, label: string): number {
  const s = String(value || "").trim();
  const n = Number(s);
  if (!/^[1-9]\d*$/.test(s) || !Number.isSafeInteger(n)) fail("unavailable", `无效的${label}`);
  return n;
}

function isEditablePlaylist(p: AnyRec, session: QQSession): boolean {
  const belongs = !p.uin || String(p.uin) === session.musicid;
  const dirId = Number(p.dirId);
  return (
    belongs &&
    Number.isInteger(dirId) &&
    dirId > 0 &&
    dirId < 200 &&
    (p.dirType == null || Number(p.dirType) === 0) &&
    !Number(p.invalid || 0)
  );
}

async function fetchOwnedEntries(session: QQSession, signal?: AbortSignal): Promise<AnyRec[]> {
  const data = await musicu<{ v_playlist?: AnyRec[] }>(
    "music.musicasset.PlaylistBaseRead",
    "GetPlaylistByUin",
    { uin: session.musicid },
    { session, signal, android: true },
  );
  return Array.isArray(data.v_playlist)
    ? data.v_playlist.filter((p) => !Number(p.invalid || 0))
    : [];
}

async function fetchSavedEntries(session: QQSession, signal?: AbortSignal): Promise<Playlist[]> {
  const euin = await ensureEncryptUin(session, signal);
  const saved: Playlist[] = [];
  const seen = new Set<string>();
  for (let offset = 0; offset < 2000;) {
    const page = await musicu<{ v_list?: AnyRec[]; hasmore?: boolean | number }>(
      "music.musicasset.PlaylistFavRead",
      "CgiGetPlaylistFavInfo",
      { uin: euin, offset, size: 100 },
      { session, signal, android: true },
    );
    const items = Array.isArray(page.v_list) ? page.v_list : [];
    let added = 0;
    for (const item of items) {
      const pl = toPlaylist(item, { saved: true });
      if (pl.id && !seen.has(pl.id)) {
        seen.add(pl.id);
        saved.push(pl);
        added++;
      }
    }
    const more = page.hasmore === true || Number(page.hasmore) === 1;
    if (!more || items.length === 0 || added === 0) break;
    offset += items.length;
  }
  return saved;
}

async function resolveSongNumericId(
  mid: string,
  extra: QQTrackExtra | undefined,
  session: QQSession,
  signal?: AbortSignal,
): Promise<number> {
  if (extra?.songId && /^[1-9]\d*$/.test(extra.songId)) {
    return Number(extra.songId);
  }
  const data = await musicu<{
    track_info?: { id?: number; songid?: number; mid?: string; songmid?: string };
  }>(
    "music.pf_song_detail_svr",
    "get_song_detail_yqq",
    { song_type: 0, song_mid: mid, song_id: 0 },
    { session, signal },
  );
  const t = data.track_info;
  if (!t || (t.mid || t.songmid) !== mid) fail("unavailable", "未能获取歌曲数字 ID");
  return validNumericId(String(t.id ?? t.songid ?? ""), "歌曲 ID");
}

async function resolveOwnedEditable(
  id: string,
  session: QQSession,
  signal?: AbortSignal,
): Promise<{ tid: number; dirId: number; entry: AnyRec }> {
  const tid = validNumericId(id, "歌单 ID");
  const entries = await fetchOwnedEntries(session, signal);
  const entry = entries.find((p) => String(p.tid) === String(tid));
  if (!entry || !isEditablePlaylist(entry, session)) {
    fail("refused", "仅支持编辑自己创建的普通歌单");
  }
  return { tid, dirId: Number(entry.dirId), entry };
}

export async function userPlaylists({ signal }: CallArg<{ user?: string }> = {}): Promise<{
  made: Playlist[];
  saved: Playlist[];
}> {
  const session = await keepAliveSession(signal);
  if (!session) return { made: [], saved: [] };

  const [ownedRaw, saved] = await Promise.all([
    fetchOwnedEntries(session, signal),
    fetchSavedEntries(session, signal).catch(() => [] as Playlist[]),
  ]);

  const made = ownedRaw
    .map((p) => {
      const fixed = !isEditablePlaylist(p, session);
      const pl = toPlaylist(p, { mine: true, fixed });
      if (Number(p.dirId) === 201 && !pl.name) pl.name = "我喜欢";
      return pl;
    })
    .filter((p) => p.id);

  // Place "我喜欢" (dirId 201 / fixed) first just like Cloudy expects
  made.sort((a, b) => Number(Boolean(b.fixed)) - Number(Boolean(a.fixed)));
  return { made, saved };
}

export async function playlists({ signal }: CallArg = {}): Promise<Playlist[]> {
  const { made, saved } = await userPlaylists({ signal });
  return [...made, ...saved];
}

export async function playlist({ id, signal }: CallArg<{ id: string }>): Promise<Playlist> {
  const pid = String(id || "").trim();
  if (pid.startsWith("chart:")) {
    return fetchChartPlaylist(pid.slice(6), signal);
  }
  const session = await keepAliveSession(signal);
  if (session && /^[1-9]\d*$/.test(pid)) {
    try {
      const owned = await fetchOwnedEntries(session, signal);
      const match = owned.find((p) => String(p.tid) === pid);
      if (match) {
        return await fetchOwnedPlaylist(pid, match, session, signal);
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return fetchPublicPlaylist(pid, session, signal);
}

export async function liked({
  offset = 0,
  signal,
}: CallArg<{ offset?: number }> = {}): Promise<Page> {
  const session = await requireSession(signal);
  const euin = await ensureEncryptUin(session, signal);
  const begin = Math.max(0, Number(offset) || 0);
  const data = await musicu<{
    songlist?: unknown[];
    total_song_num?: number;
    hasmore?: boolean | number;
  }>(
    "music.srfDissInfo.DissInfo",
    "CgiGetDiss",
    {
      disstid: 0,
      dirid: 201,
      tag: true,
      song_begin: begin,
      song_num: 50,
      userinfo: true,
      orderlist: true,
      enc_host_uin: euin,
    },
    { session, signal, android: true },
  );
  const tracks = Array.isArray(data.songlist) ? data.songlist.map(toTrack).filter((t) => t.id) : [];
  const total = Number(data.total_song_num) || begin + tracks.length;
  const more =
    data.hasmore === true ||
    Number(data.hasmore) === 1 ||
    (tracks.length > 0 && begin + tracks.length < total);
  return { tracks, total, more };
}

export async function likedIds({ signal }: CallArg<{ user?: string }> = {}): Promise<string[]> {
  const session = await keepAliveSession(signal);
  if (!session) return [];
  const euin = await ensureEncryptUin(session, signal);
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let offset = 0; offset < 5000;) {
    const data = await musicu<{
      songlist?: unknown[];
      hasmore?: boolean | number;
      total_song_num?: number;
    }>(
      "music.srfDissInfo.DissInfo",
      "CgiGetDiss",
      {
        disstid: 0,
        dirid: 201,
        tag: false,
        song_begin: offset,
        song_num: 200,
        userinfo: false,
        orderlist: true,
        enc_host_uin: euin,
      },
      { session, signal, android: true },
    );
    const raw = Array.isArray(data.songlist) ? data.songlist : [];
    let added = 0;
    for (const item of raw) {
      const t = toTrack(item);
      if (t.id && !seen.has(t.id)) {
        seen.add(t.id);
        ids.push(t.id);
        added++;
      }
    }
    const more = data.hasmore === true || Number(data.hasmore) === 1;
    offset += raw.length;
    if (!more || raw.length === 0 || added === 0) break;
  }
  return ids;
}

export async function isLiked({
  ids,
  signal,
}: CallArg<{ ids: string[] }>): Promise<Record<string, boolean>> {
  if (!Array.isArray(ids) || ids.length === 0) return {};
  const session = await keepAliveSession(signal);
  if (!session) return Object.fromEntries(ids.map((id) => [id, false]));

  const out: Record<string, boolean> = {};
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100).filter((id) => /^[a-zA-Z0-9]{1,64}$/.test(id));
    if (batch.length === 0) continue;
    const data = await musicu<{ m_fan?: Record<string, boolean> }>(
      "music.musicasset.SongFavRead",
      "IsSongFanByMid",
      { v_songMid: batch },
      { session, signal, android: true },
    );
    for (const id of batch) {
      out[id] = Boolean(data.m_fan?.[id]);
    }
  }
  for (const id of ids) {
    if (!(id in out)) out[id] = false;
  }
  return out;
}

export async function like({
  id,
  on,
  extra,
  signal,
}: CallArg<{ id: string; on: boolean; extra?: QQTrackExtra }>): Promise<void> {
  const session = await requireSession(signal);
  const mid = validMid(id);
  const songId = await resolveSongNumericId(mid, extra, session, signal);
  const data = await musicu<{ retCode?: number }>(
    "music.musicasset.PlaylistDetailWrite",
    on ? "AddSonglist" : "DelSonglist",
    { dirId: 201, v_songInfo: [{ songId, songType: 0 }] },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, on ? "喜欢歌曲" : "取消喜欢", { requireRetCodeZero: true });
}

export async function createPlaylist({
  name,
  signal,
}: CallArg<{ name: string }>): Promise<Playlist> {
  const session = await requireSession(signal);
  const trimmed = String(name || "").trim();
  if (!trimmed || [...trimmed].length > 20) {
    fail("refused", "歌单名称不能为空且不超过 20 个字符");
  }
  const data = await musicu<{ retCode?: number; result?: { tid?: number; dirId?: number } }>(
    "music.musicasset.PlaylistBaseWrite",
    "AddPlaylist",
    { dirName: trimmed },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, "创建歌单", { requireRetCodeZero: true });
  if (!data.result?.tid) {
    fail("refused", "创建歌单失败");
  }
  return {
    id: String(data.result.tid),
    name: trimmed,
    mine: true,
    trackCount: 0,
    thread: `playlist:${data.result.tid}`,
  };
}

export async function renamePlaylist({
  id,
  name,
  signal,
}: CallArg<{ id: string; name: string }>): Promise<void> {
  const session = await requireSession(signal);
  const trimmed = String(name || "").trim();
  if (!trimmed || [...trimmed].length > 20) {
    fail("refused", "歌单名称不能为空且不超过 20 个字符");
  }
  const owned = await resolveOwnedEditable(id, session, signal);
  const infoData = await musicu<{ dirinfo?: AnyRec }>(
    "music.srfDissInfo.aiDissInfo",
    "uniform_get_Dissinfo",
    { dirid: owned.dirId, optype: 3, tag: 1, userinfo: 0, pic_dpi: 300 },
    { session, signal, android: true },
  );
  const info = infoData.dirinfo || {};
  const tags = Array.isArray(info.tag)
    ? (info.tag as AnyRec[])
        .map((t) => String(t.id ?? ""))
        .filter(Boolean)
        .join(",")
    : "";
  const write = await musicu<{ retCode?: number }>(
    "music.musicasset.PlaylistBaseWrite",
    "EditPlaylist",
    {
      dirId: owned.dirId,
      mask: 95,
      dirNewName: trimmed,
      dirNewDesc: String(info.desc ?? ""),
      dirNewPicUrl: String(info.picurl ?? ""),
      dirNewPicUrl2: "",
      dirNewtaglist: tags,
      dirShow: Number(info.dir_show ?? 1),
    },
    { session, signal, android: true },
  );
  assertWriteSuccess(write, "重命名歌单", { requireRetCodeZero: true });
}

export async function deletePlaylist({ id, signal }: CallArg<{ id: string }>): Promise<void> {
  const session = await requireSession(signal);
  const owned = await resolveOwnedEditable(id, session, signal);
  const write = await musicu<{ retCode?: number }>(
    "music.musicasset.PlaylistBaseWrite",
    "DelPlaylist",
    { dirId: owned.dirId },
    { session, signal, android: true },
  );
  assertWriteSuccess(write, "删除歌单", { requireRetCodeZero: true });
}

async function mutatePlaylistTracks(
  id: string,
  trackIds: string[],
  extras: Record<string, QQTrackExtra> | undefined,
  add: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const session = await requireSession(signal);
  if (!Array.isArray(trackIds) || trackIds.length === 0) return;
  const cleaned = trackIds.map((mid) => validMid(mid));
  const owned = await resolveOwnedEditable(id, session, signal);
  const totalBatches = Math.ceil(cleaned.length / PLAYLIST_MUTATE_BATCH_SIZE);
  const actionBase = add ? "添加歌曲到歌单" : "从歌单移除歌曲";

  for (let i = 0; i < cleaned.length; i += PLAYLIST_MUTATE_BATCH_SIZE) {
    const batchIndex = Math.floor(i / PLAYLIST_MUTATE_BATCH_SIZE) + 1;
    const batch = cleaned.slice(i, i + PLAYLIST_MUTATE_BATCH_SIZE);
    const numericIds = await Promise.all(
      batch.map((mid) => resolveSongNumericId(mid, extras?.[mid], session, signal)),
    );
    const write = await musicu<{ retCode?: number }>(
      "music.musicasset.PlaylistDetailWrite",
      add ? "AddSonglist" : "DelSonglist",
      {
        dirId: owned.dirId,
        v_songInfo: numericIds.map((songId) => ({ songId, songType: 0 })),
      },
      { session, signal, android: true },
    );
    const label =
      totalBatches > 1 ? `第 ${batchIndex}/${totalBatches} 批${actionBase}` : actionBase;
    assertWriteSuccess(write, label, { requireRetCodeZero: true });
  }
}

export async function addToPlaylist({
  id,
  trackIds,
  extras,
  signal,
}: CallArg<{
  id: string;
  trackIds: string[];
  extras?: Record<string, QQTrackExtra>;
}>): Promise<void> {
  await mutatePlaylistTracks(id, trackIds, extras, true, signal);
}

export async function removeFromPlaylist({
  id,
  trackIds,
  extras,
  signal,
}: CallArg<{
  id: string;
  trackIds: string[];
  extras?: Record<string, QQTrackExtra>;
}>): Promise<void> {
  await mutatePlaylistTracks(id, trackIds, extras, false, signal);
}

export async function savePlaylist({
  id,
  on,
  signal,
}: CallArg<{ id: string; on: boolean }>): Promise<void> {
  const session = await requireSession(signal);
  const tid = validNumericId(id, "歌单 ID");
  const data = await musicu<{ retCode?: number; result?: number }>(
    "music.musicasset.PlaylistFavWrite",
    on ? "FavPlaylist" : "CancelFavPlaylist",
    { v_tid: [tid] },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, on ? "收藏歌单" : "取消收藏歌单");
}

export async function savedAlbums({
  offset = 0,
  signal,
}: CallArg<{ offset?: number }> = {}): Promise<AlbumList> {
  const session = await requireSession(signal);
  const sin = Math.max(0, Number(offset) || 0);
  const body = await cgi<{ data?: { totalalbum?: number; albumlist?: unknown[] } }>(
    "/fav/fcgi-bin/fcg_get_profile_order_asset.fcg",
    { ct: 20, cid: 205360956, userid: session.musicid, reqtype: 2, sin, ein: sin + 19 },
    { session, signal },
  );
  const total = Number(body.data?.totalalbum ?? 0);
  const list = Array.isArray(body.data?.albumlist) ? body.data.albumlist : [];
  const albums = list.map((a) => ({ ...toAlbum(a), saved: true })).filter((a) => a.id);
  return { albums, more: albums.length > 0 && sin + albums.length < total };
}

export async function saveAlbum({
  id,
  on,
  signal,
}: CallArg<{ id: string; on: boolean }>): Promise<void> {
  const session = await requireSession(signal);
  const albumMid = validMid(id);
  const data = await musicu<{ result?: number; v_failedAlbumMid?: string[] }>(
    "music.musicasset.AlbumFavWrite",
    on ? "FavAlbum" : "CancelFavAlbum",
    { uin: session.musicid, v_albumMid: [albumMid] },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, on ? "收藏专辑" : "取消收藏专辑");
  if (
    data.result !== 0 ||
    (Array.isArray(data.v_failedAlbumMid) && data.v_failedAlbumMid.length > 0)
  ) {
    fail("refused", on ? "收藏专辑失败" : "取消收藏专辑失败");
  }
}

export async function followArtist({
  id,
  on,
  signal,
}: CallArg<{ id: string; on: boolean }>): Promise<void> {
  const session = await requireSession(signal);
  const singerMid = validMid(id);
  const data = await musicu<{
    retCode?: number;
    retcode?: number;
    result?: number;
    code?: number;
    msg?: string;
  }>(
    "music.userFollow.FollowServer",
    on ? "FollowSinger" : "UnFollowSinger",
    { singerMid, singer_mid: singerMid },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, on ? "关注歌手" : "取消关注歌手");
}

export async function followedArtists({ signal }: CallArg = {}): Promise<Artist[]> {
  const session = await keepAliveSession(signal);
  if (!session) return [];
  try {
    const body = await cgi<{ data?: { list?: unknown[] } }>(
      "/rsc/fcgi-bin/fcg_order_singer_getlist.fcg",
      { pagenum: 1, numperpage: 100, utf8: 1, uin: session.musicid },
      { host: "c.y.qq.com", session, signal },
    );
    const raw = Array.isArray(body.data?.list) ? body.data.list : [];
    return raw.map((a) => ({ ...toArtist(a), following: true })).filter((a) => a.id);
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

export interface StoredRecentItem {
  id: string;
  at: number;
  extra?: QQTrackExtra;
}

export function readRecentLog(): StoredRecentItem[] {
  if (typeof host === "undefined" || !host.storage) return [];
  const raw = host.storage.get(RECENT_STORAGE_KEY);
  return Array.isArray(raw) ? (raw as StoredRecentItem[]) : [];
}

export interface StoredListenStats {
  counts: Record<string, { count: number; lastAt: number }>;
  days: string[];
}

function statsBucketKey(userId?: string): string {
  const uid = String(userId || readSession()?.musicid || "anon").trim();
  return uid || "anon";
}

function localDayString(tsMs: number): string {
  const d = new Date(tsMs + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

export function readListenStats(userId?: string): StoredListenStats {
  if (typeof host === "undefined" || !host.storage) return { counts: {}, days: [] };
  const raw = host.storage.get(LISTEN_STATS_KEY);
  if (!raw || typeof raw !== "object") return { counts: {}, days: [] };
  const bucket = (raw as Record<string, unknown>)[statsBucketKey(userId)];
  if (!bucket || typeof bucket !== "object") return { counts: {}, days: [] };
  const b = bucket as Partial<StoredListenStats>;
  return {
    counts: b.counts && typeof b.counts === "object" ? { ...b.counts } : {},
    days: Array.isArray(b.days) ? b.days.filter((d): d is string => typeof d === "string") : [],
  };
}

function recordListenStat(id: string, at: number): void {
  if (typeof host === "undefined" || !host.storage) return;
  const key = statsBucketKey();
  const raw = host.storage.get(LISTEN_STATS_KEY);
  const all: Record<string, StoredListenStats> =
    raw && typeof raw === "object" ? { ...(raw as Record<string, StoredListenStats>) } : {};
  const stats = readListenStats(key);
  const prev = stats.counts[id];
  stats.counts[id] = { count: (prev?.count || 0) + 1, lastAt: at };
  const entries = Object.entries(stats.counts);
  if (entries.length > MAX_STATS_TRACKS) {
    entries.sort((a, b) => b[1].count - a[1].count || b[1].lastAt - a[1].lastAt);
    stats.counts = Object.fromEntries(entries.slice(0, MAX_STATS_TRACKS));
  }
  const day = localDayString(at);
  if (!stats.days.includes(day)) {
    stats.days = [day, ...stats.days].slice(0, MAX_STATS_DAYS);
  }
  all[key] = stats;
  host.storage.set(LISTEN_STATS_KEY, all);
}

export async function played({
  id,
  extra,
}: CallArg<{ id: string; extra?: QQTrackExtra }>): Promise<void> {
  if (!id || typeof host === "undefined" || !host.storage) return;
  const now = Date.now();
  const list = readRecentLog().filter((item) => item.id !== id);
  list.unshift({ id, at: now, ...(extra ? { extra } : {}) });
  host.storage.set(RECENT_STORAGE_KEY, list.slice(0, MAX_RECENT));
  recordListenStat(id, now);
}

export async function recent({ signal }: CallArg = {}): Promise<Track[]> {
  const log = readRecentLog();
  if (log.length === 0) return [];
  const mids = log.slice(0, 50).map((item) => item.id);
  try {
    const data = await musicu<{ tracks?: unknown[] }>(
      "music.trackInfo.UniformRuleCtrl",
      "CgiGetTrackInfo",
      { mids, types: mids.map(() => 0) },
      { auth: "auto", signal },
    );
    const map = new Map<string, Track>();
    for (const raw of data.tracks || []) {
      const t = toTrack(raw);
      if (t.id) map.set(t.id, t);
    }
    return mids.map((mid) => map.get(mid)).filter((t): t is Track => Boolean(t));
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}
