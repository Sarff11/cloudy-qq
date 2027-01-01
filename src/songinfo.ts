import { decodeHtmlEntities, musicu } from "./http.js";
import { normalizeImageUrl, toAlbum, toArtist, toTrack } from "./models.js";
import type {
  ArtistIntro,
  CallArg,
  Chorus,
  IntroSection,
  RedCount,
  SongWiki,
  WikiFact,
  WikiPlaylist,
  WikiSong,
} from "./types.js";

type AnyRec = Record<string, unknown>;

interface InfoField {
  title?: string;
  content?: Array<{ value?: string }>;
}

interface SongDetailResp {
  track_info?: AnyRec;
  info?: Record<string, InfoField>;
}

function extractValues(field?: InfoField): string[] {
  if (!field || !Array.isArray(field.content)) return [];
  return field.content.map((c) => decodeHtmlEntities(String(c.value || "").trim())).filter(Boolean);
}

async function fetchSongDetail(mid: string, signal?: AbortSignal): Promise<SongDetailResp> {
  return musicu<SongDetailResp>(
    "music.pf_song_detail_svr",
    "get_song_detail_yqq",
    { song_type: 0, song_mid: mid, song_id: 0 },
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );
}

export async function wiki({ id, signal }: CallArg<{ id: string }>): Promise<SongWiki> {
  const mid = String(id || "").trim();
  if (!mid) return {};

  const detail = await fetchSongDetail(mid, signal);
  const ti = detail.track_info || {};
  const info = detail.info || {};
  const songId = Number(ti.id ?? ti.songid ?? 0);

  const genres = extractValues(info.genre);
  const languages = extractValues(info.lan);
  const companies = extractValues(info.company);
  const pubTimes = extractValues(info.pub_time);
  const intro = extractValues(info.intro).join("\n");

  const facts: WikiFact[] = [];
  if (genres.length) facts.push({ label: "流派", values: genres });
  if (languages.length) facts.push({ label: "语种", values: languages });
  if (pubTimes.length) facts.push({ label: "发行时间", values: pubTimes });
  if (companies.length) facts.push({ label: "唱片公司", values: companies });

  const albumObj = ti.album && typeof ti.album === "object" ? toAlbum(ti.album) : null;
  const album: WikiSong | undefined = albumObj?.id
    ? {
        id: albumObj.id,
        name: albumObj.name,
        imageUrl: albumObj.imageUrl,
      }
    : undefined;

  const singers = Array.isArray(ti.singer) ? ti.singer.map(toArtist).filter((s) => s.id) : [];
  const artists = singers.map((s) => ({
    id: s.id,
    name: s.name,
    imageUrl: s.imageUrl,
  }));

  let similar: WikiSong[] | undefined;
  let playlists: WikiPlaylist[] | undefined;
  if (songId > 0) {
    const [simRes, plRes] = await Promise.all([
      musicu<{ vecSong?: unknown[] }>(
        "music.recommend.TrackRelationServer",
        "GetSimilarSongs",
        { songid: songId },
        { auth: "none", comm: { ct: 24, cv: 0 }, signal },
      ).catch(() => null),
      musicu<{ vecPlaylist?: AnyRec[] }>(
        "music.recommend.TrackRelationServer",
        "GetRelatedPlaylist",
        { songid: songId },
        { auth: "none", comm: { ct: 24, cv: 0 }, signal },
      ).catch(() => null),
    ]);

    if (Array.isArray(simRes?.vecSong)) {
      const items = simRes.vecSong
        .map(toTrack)
        .filter((t) => t.id && t.name)
        .slice(0, 10)
        .map((t) => ({
          id: t.id,
          name: t.name,
          artist: (t.artists || []).map((a) => a.name).join(" / ") || undefined,
          imageUrl: t.album.imageUrl,
        }));
      if (items.length) similar = items;
    }

    if (Array.isArray(plRes?.vecPlaylist)) {
      const items = plRes.vecPlaylist
        .map((p) => ({
          id: String(p.tid ?? p.dissid ?? ""),
          name: decodeHtmlEntities(String(p.title ?? p.dissname ?? "")),
          imageUrl: normalizeImageUrl(p.cover ?? p.picurl) || undefined,
        }))
        .filter((p) => p.id && p.name)
        .slice(0, 8);
      if (items.length) playlists = items;
    }
  }

  return {
    ...(album ? { album } : {}),
    ...(intro ? { intro } : {}),
    ...(artists.length ? { artists } : {}),
    ...(facts.length ? { facts } : {}),
    ...(similar ? { similar } : {}),
    ...(playlists ? { playlists } : {}),
    features: {
      ...(genres.length ? { genres } : {}),
      ...(languages.length ? { languages } : {}),
    },
  };
}

export async function tags({
  id,
  signal,
}: CallArg<{ id: string }>): Promise<{ genres: string[]; moods: string[] }> {
  const mid = String(id || "").trim();
  if (!mid) return { genres: [], moods: [] };
  try {
    const detail = await fetchSongDetail(mid, signal);
    const info = detail.info || {};
    const genres = [...extractValues(info.genre), ...extractValues(info.lan)];
    return { genres, moods: [] };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { genres: [], moods: [] };
  }
}

export async function redCount({ id, signal }: CallArg<{ id: string }>): Promise<RedCount> {
  const mid = String(id || "").trim();
  if (!mid) return { count: 0 };
  try {
    const detail = await fetchSongDetail(mid, signal);
    const songId = Number(detail.track_info?.id ?? detail.track_info?.songid ?? 0);
    if (!songId) return { count: 0 };
    const fav = await musicu<{
      m_numbers?: Record<string, number>;
      m_show?: Record<string, string>;
    }>(
      "music.musicasset.SongFavRead",
      "GetSongFansNumberById",
      { v_songId: [songId] },
      { auth: "none", comm: { ct: 24, cv: 0 }, signal },
    );
    const key = String(songId);
    const count = Number(fav.m_numbers?.[key] ?? 0);
    const description = fav.m_show?.[key] ? String(fav.m_show[key]) : undefined;
    return { count, ...(description ? { description } : {}) };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { count: 0 };
  }
}

export async function artistIntro({ id, signal }: CallArg<{ id: string }>): Promise<ArtistIntro> {
  const singerMid = String(id || "").trim();
  if (!singerMid) return {};
  try {
    const res = await musicu<{ singer_list?: Array<{ ex_info?: AnyRec; wiki_info?: AnyRec }> }>(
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
    const entry = res.singer_list?.[0];
    const ex = entry?.ex_info || {};
    const desc = decodeHtmlEntities(String(ex.desc || "").trim());
    const sections: IntroSection[] = [];
    const lines = desc
      .split(/\r?\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const brief = lines[0] || desc;
    if (lines.length > 1) {
      sections.push({ title: "演艺经历与简介", text: lines.slice(1).join("\n\n") });
    }
    return {
      ...(brief ? { brief } : {}),
      ...(sections.length ? { sections } : {}),
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {};
  }
}

export async function choruses(): Promise<Record<string, Chorus>> {
  return {};
}
