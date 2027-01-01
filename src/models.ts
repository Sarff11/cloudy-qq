import { decodeHtmlEntities } from "./http.js";
import type { Album, Artist, ChartLine, Comment, Playlist, QQTrackExtra, Track } from "./types.js";

type AnyRec = Record<string, unknown>;

function str(val: unknown): string {
  return typeof val === "string"
    ? val.trim()
    : typeof val === "number" && Number.isFinite(val)
      ? String(val)
      : "";
}

function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeImageUrl(raw: unknown): string {
  let u = str(raw);
  if (!u) return "";
  if (u.startsWith("//")) u = `https:${u}`;
  else if (u.startsWith("http://")) u = `https://${u.slice(7)}`;
  if (!u.startsWith("https://")) return "";
  if (/^https:\/\/y\.gtimg\.cn\//i.test(u)) {
    u = u.replace(/T002R\d+x\d+M000/i, "T002R800x800M000");
    u = u.replace(/T001R\d+x\d+M000/i, "T001R500x500M000");
  }
  return u;
}

export function albumCoverUrl(mid: string, pmid = ""): string {
  const key = pmid || mid;
  return key ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${key}.jpg` : "";
}

export function artistCoverUrl(mid: string, pmid = ""): string {
  const key = pmid || mid;
  return key ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${key}.jpg` : "";
}

export function releaseDate(value: unknown): string {
  if (typeof value === "string") {
    const s = value.trim();
    return s === "0000-00-00" ? "" : s;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  if (Number.isInteger(value) && value >= 1000 && value <= 9999) return String(value);
  const ms = Math.abs(value) < 1e11 ? value * 1000 : value;
  const d = new Date(ms + 8 * 3600 * 1000);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : "";
}

export function releaseTimestamp(dateStr: string): number {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 0;
  const ts = Date.parse(`${dateStr}T00:00:00+08:00`);
  return Number.isFinite(ts) ? ts : 0;
}

export function toArtist(raw: unknown): Artist {
  const a = (raw && typeof raw === "object" ? raw : {}) as AnyRec;
  const mid = str(a.mid ?? a.singermid ?? a.singer_mid ?? a.singerMid ?? a.singerMID);
  const pmid = str(a.pmid ?? a.singer_pmid);
  const name = decodeHtmlEntities(
    str(a.name ?? a.title ?? a.singername ?? a.singer_name ?? a.singerName),
  );
  const pic = normalizeImageUrl(a.singerPic ?? a.singer_pic ?? a.pic ?? a.headurl ?? a.avatar);
  const artist: Artist = {
    id: mid,
    name,
    imageUrl: pic || artistCoverUrl(mid, pmid) || undefined,
  };
  const trackCount = num(a.songNum ?? a.song_num ?? a.total_song);
  const albumCount = num(a.albumNum ?? a.album_num ?? a.total_album);
  if (trackCount > 0) artist.trackCount = trackCount;
  if (albumCount > 0) artist.albumCount = albumCount;
  return artist;
}

export function toAlbum(raw: unknown): Album {
  const a = (raw && typeof raw === "object" ? raw : {}) as AnyRec;
  const mid = str(a.mid ?? a.albummid ?? a.album_mid ?? a.albumMid ?? a.albumMID);
  const pmid = str(a.pmid ?? a.albumPMID ?? a.album_pmid);
  const albumId = str(a.id ?? a.albumid ?? a.album_id);
  const name = decodeHtmlEntities(
    str(a.name ?? a.title ?? a.albumname ?? a.album_name ?? a.albumName),
  );
  const pic = normalizeImageUrl(a.albumPic ?? a.album_pic ?? a.picurl ?? a.picUrl ?? a.cover);
  const rawSingers = Array.isArray(a.singer)
    ? a.singer
    : Array.isArray(a.singer_list)
      ? a.singer_list
      : Array.isArray(a.singers)
        ? a.singers
        : [];
  const artists = rawSingers.map(toArtist).filter((s) => s.name || s.id);
  if (artists.length === 0) {
    const sName = decodeHtmlEntities(str(a.singerName ?? a.singer_name ?? a.singername));
    const sMid = str(a.singerMID ?? a.singer_mid ?? a.singermid);
    if (sName) artists.push({ id: sMid, name: sName, imageUrl: artistCoverUrl(sMid) || undefined });
  }
  const rel = releaseDate(
    a.publicTime ?? a.public_time ?? a.aDate ?? a.time_public ?? a.publishDate ?? a.pubtime,
  );
  const album: Album = {
    id: mid,
    name,
    imageUrl: pic || albumCoverUrl(mid, pmid) || undefined,
    artists: artists.length ? artists : undefined,
    released: rel || undefined,
  };
  const relAt = releaseTimestamp(rel);
  if (relAt > 0) album.releasedAt = relAt;
  const count = num(a.song_count ?? a.total_song_num ?? a.total);
  if (count > 0) album.trackCount = count;
  const desc = decodeHtmlEntities(str(a.desc ?? a.description));
  if (desc) album.description = desc;
  if (albumId && /^[1-9]\d*$/.test(albumId)) {
    album.thread = `album:${albumId}`;
  }
  if (mid) album.url = `https://y.qq.com/n/ryqq/albumDetail/${mid}`;
  return album;
}

export function toTrack(raw: unknown): Track {
  const outer = (raw && typeof raw === "object" ? raw : {}) as AnyRec;
  const t = ((outer.musicData ??
    outer.songInfo ??
    outer.songinfo ??
    outer.track_info ??
    outer.track ??
    outer) ||
    {}) as AnyRec;

  const mid = str(t.mid ?? t.songmid ?? t.songMid);
  const songId = str(t.id ?? t.songid ?? t.songId);
  const name = decodeHtmlEntities(str(t.title ?? t.name ?? t.songname ?? t.songName));
  const subtitle = decodeHtmlEntities(str(t.subtitle));

  const rawSingers = Array.isArray(t.singer) ? t.singer : Array.isArray(t.singers) ? t.singers : [];
  const artists = rawSingers.map(toArtist).filter((s) => s.name || s.id);

  const albumSrc =
    t.album && typeof t.album === "object"
      ? (t.album as AnyRec)
      : {
          mid: t.albummid ?? t.album_mid ?? t.albumMid,
          pmid: t.albumPMID ?? t.album_pmid,
          name: t.albumname ?? t.album_name ?? t.albumName,
          id: t.albumid ?? t.album_id,
        };
  const album = toAlbum(albumSrc);

  const file = (t.file && typeof t.file === "object" ? t.file : {}) as AnyRec;
  const pay = (t.pay && typeof t.pay === "object" ? t.pay : {}) as AnyRec;
  const action = (t.action && typeof t.action === "object" ? t.action : {}) as AnyRec;
  const volume = (t.volume && typeof t.volume === "object" ? t.volume : {}) as AnyRec;

  const mediaMid = str(file.media_mid ?? t.strMediaMid ?? t.media_mid) || mid;
  const size128 = num(file.size_128mp3 ?? t.size128);
  const size192ogg = num(file.size_192ogg ?? file.size_ogg ?? t.sizeogg);
  const size320 = num(file.size_320mp3 ?? t.size320);
  const sizeFlac = num(file.size_flac ?? t.sizeflac);
  const sizeHires = num(
    file.size_hires ?? (Array.isArray(file.size_new) ? file.size_new[0] : undefined),
  );
  const payPlay = num(pay.pay_play ?? pay.payplay);

  const badges: string[] = [];
  if (payPlay === 1 || num(pay.pay_month) === 1) badges.push("vip");
  if (sizeHires > 0) badges.push("hires");
  else if (sizeFlac > 0) badges.push("sq");

  const sw = typeof action.switch === "number" ? action.switch : undefined;
  const sw2 = typeof action.switch2 === "number" ? action.switch2 : 0;
  const takenDown = sw !== undefined && (sw & 1) === 0 && sw2 === 0;

  const extra: QQTrackExtra = {
    ...(songId && /^[1-9]\d*$/.test(songId) ? { songId } : {}),
    ...(mediaMid ? { mediaMid } : {}),
    ...(album.id ? { albumMid: album.id } : {}),
    ...(size128 > 0 ? { size128 } : {}),
    ...(size192ogg > 0 ? { size192ogg } : {}),
    ...(size320 > 0 ? { size320 } : {}),
    ...(sizeFlac > 0 ? { sizeFlac } : {}),
    ...(sizeHires > 0 ? { sizeHires } : {}),
    ...(typeof volume.gain === "number" ? { gain: volume.gain } : {}),
    ...(typeof volume.peak === "number" ? { peak: volume.peak } : {}),
    ...(payPlay ? { payPlay } : {}),
  };

  const track: Track = {
    id: mid,
    name,
    artists,
    album,
    duration: num(t.interval) * 1000,
    url: mid ? `https://y.qq.com/n/ryqq/songDetail/${mid}` : undefined,
    extra,
  };
  if (subtitle) track.aliases = [subtitle];
  if (badges.length) track.badges = badges;
  if (takenDown) {
    track.takenDown = true;
    track.unavailable = true;
    track.downloadable = false;
  } else {
    track.downloadable = true;
  }
  const indexAlbum = num(t.index_album);
  const indexCd = num(t.index_cd);
  if (indexAlbum > 0) track.no = indexAlbum;
  if (indexCd > 0) track.disc = indexCd + 1;
  if (songId && /^[1-9]\d*$/.test(songId)) {
    track.thread = `song:${songId}`;
  }
  return track;
}

export function toPlaylist(
  raw: unknown,
  opts: { mine?: boolean; saved?: boolean; fixed?: boolean; isChart?: boolean } = {},
): Playlist {
  const p = (raw && typeof raw === "object" ? raw : {}) as AnyRec;
  const rawId = str(p.tid ?? p.dissid ?? p.topId ?? p.id);
  const id = opts.isChart && rawId && !rawId.startsWith("chart:") ? `chart:${rawId}` : rawId;
  const creator = (p.creator && typeof p.creator === "object" ? p.creator : {}) as AnyRec;
  const cover = (p.cover && typeof p.cover === "object" ? p.cover : {}) as AnyRec;
  const imageUrl = normalizeImageUrl(
    p.headPicUrl ??
      p.frontPicUrl ??
      p.musichallPicUrl ??
      p.bigpicUrl ??
      p.picUrl ??
      p.picurl ??
      p.coverUrl ??
      p.imgurl ??
      p.logo ??
      p.cover ??
      cover.default_url ??
      cover.big_url ??
      cover.medium_url ??
      cover.small_url,
  );
  const owner = decodeHtmlEntities(
    str(creator.nick ?? creator.name ?? p.nickname ?? p.nick ?? p.host_nick ?? p.creator),
  );
  const playCount = num(p.listenNum ?? p.listennum ?? p.visitnum ?? p.access_num ?? p.playCount);
  const trackCount = num(
    p.totalNum ?? p.total_song_num ?? p.songNum ?? p.songnum ?? p.song_cnt ?? p.song_count,
  );
  const playlist: Playlist = {
    id,
    name: decodeHtmlEntities(str(p.dirName ?? p.dissname ?? p.title ?? p.name)),
    imageUrl: imageUrl || undefined,
    description: decodeHtmlEntities(str(p.desc ?? p.intro ?? p.introduction)) || undefined,
    owner: owner || undefined,
    trackCount: trackCount || undefined,
  };
  if (opts.mine) playlist.mine = true;
  if (opts.saved) playlist.saved = true;
  if (opts.fixed) playlist.fixed = true;
  if (playCount > 0) playlist.playCount = playCount;
  const updates = str(p.updateTips ?? p.period);
  if (updates) playlist.updates = updates;
  if (Array.isArray(p.song)) {
    const preview: ChartLine[] = [];
    for (const s of p.song.slice(0, 3)) {
      const rec = (s && typeof s === "object" ? s : {}) as AnyRec;
      const first = decodeHtmlEntities(str(rec.title ?? rec.name));
      const second = decodeHtmlEntities(str(rec.singerName ?? rec.singer));
      if (first) preview.push({ first, second: second || undefined });
    }
    if (preview.length) playlist.preview = preview;
  }
  if (!opts.isChart && /^[1-9]\d*$/.test(id)) {
    playlist.thread = `playlist:${id}`;
    playlist.url = `https://y.qq.com/n/ryqq/playlist/${id}`;
  }
  return playlist;
}

export function toComment(raw: unknown): Comment {
  const c = (raw && typeof raw === "object" ? raw : {}) as AnyRec;
  const sub = Array.isArray(c.SubComments) ? c.SubComments : [];
  const replied = sub
    .slice(0, 2)
    .map((r) => {
      const rec = (r && typeof r === "object" ? r : {}) as AnyRec;
      return {
        author: decodeHtmlEntities(str(rec.Nick)),
        text: decodeHtmlEntities(str(rec.Content)),
      };
    })
    .filter((r) => r.text);

  const comment: Comment = {
    id: str(c.CmId ?? c.commentid ?? c.id),
    author: decodeHtmlEntities(str(c.Nick ?? c.nick ?? "QQ 音乐用户")),
    avatarUrl: normalizeImageUrl(c.Avatar ?? c.avatarurl) || undefined,
    text: decodeHtmlEntities(str(c.Content ?? c.rootcommentcontent)),
    time: num(c.PubTime ?? c.time) * 1000 || undefined,
    likes: num(c.PraiseNum ?? c.praisenum),
    liked: num(c.IsPraised ?? c.ispraise) === 1,
  };
  const authorId = str(c.EncryptUin ?? c.Uin);
  if (authorId) comment.authorId = authorId;
  const loc = str(c.Location ?? c.IpLocation);
  if (loc) comment.location = loc;
  if (replied.length) comment.replied = replied;
  return comment;
}
