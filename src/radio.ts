import { fail, musicu } from "./http.js";
import { toTrack } from "./models.js";
import { keepAliveSession } from "./session.js";
import type { CallArg, Station, Track } from "./types.js";

// Verified official QQ Music radio IDs from fcg_v8_radiolist.fcg mapped to Cloudy's
// canonical style and language roaming identifiers.
export const STYLE_RADIO_MAP: Record<string, number> = {
  sad: 136, // 伤感
  relax: 211, // 安静
  happy: 140, // 快乐
  lyrical: 550, // 情歌
  healing: 217, // 疗伤
  love: 550, // 情歌
  uplifting: 421, // 满满正能量
  classic: 127, // 经典
  sport: 269, // 运动
  sleep: 368, // 睡前
  focus: 317, // 学习
  rainy: 325, // 雨天
  gaming: 552, // 游戏
  travel: 192, // 旅行
  shower: 418, // 轻松一刻
  cafe: 141, // 咖啡馆
  dance: 195, // 舞曲
  screen: 554, // 影视原声
  rnb: 173, // R&B
  rap: 223, // Hip-Hop
  electronic: 134, // 电子
  rock: 130, // 摇滚
  folk: 346, // 民谣
  guofeng: 365, // 古风
  light: 129, // 轻音乐
  classical: 131, // 古典
  jazz: 132, // 爵士
  blues: 173, // R&B / 蓝调
  dj: 215, // DJ热碟
  anime: 144, // ACG
  country: 133, // 乡村
  musical: 554, // 影视原声
  original: 345, // 流行
};

export const LANGUAGE_RADIO_MAP: Record<string, number> = {
  chinese: 118, // 华语
  western: 120, // 英语
  cantonese: 119, // 粤语
  japanese: 149, // 日语
  kpop: 150, // 韩语
};

const TRASHED_IDS = new Set<string>();

async function fetchRadioTracks(
  radioId: number,
  num: number,
  requireAuth: boolean,
  signal?: AbortSignal,
): Promise<Track[]> {
  const session = await keepAliveSession(signal);
  if (requireAuth && !session) {
    fail("signIn", "请先登录 QQ 音乐");
  }
  const data = await musicu<{ tracks?: unknown[] }>(
    "music.radioProxy.MbTrackRadioSvr",
    "get_radio_track",
    { id: radioId, firstplay: 1, num: Math.max(1, Math.min(num, 30)) },
    { session, comm: session ? undefined : { ct: 24, cv: 0 }, signal },
  );
  const raw = Array.isArray(data.tracks) ? data.tracks : [];
  return raw.map(toTrack).filter((t) => t.id && !TRASHED_IDS.has(t.id));
}

export function stations(): Station[] {
  return [
    { id: "personal-fm", name: host.t("Personal FM"), description: "QQ 音乐个性电台" },
    { id: "radio:101", name: "随心听", description: "轻松随机播放" },
    { id: "radio:199", name: "热歌电台", description: "当下流行热歌" },
    { id: "radio:126", name: "新歌电台", description: "最新首发单曲" },
    { id: "radio:127", name: "经典老歌", description: "百听不厌的经典曲目" },
  ];
}

export async function stationNext({ id, signal }: CallArg<{ id: string }>): Promise<Track[]> {
  if (id === "personal-fm") {
    return fetchRadioTracks(99, 15, true, signal);
  }
  const m = /^radio:(\d+)$/.exec(String(id || ""));
  if (m) {
    return fetchRadioTracks(Number(m[1]), 15, false, signal);
  }
  fail("unavailable", `未知电台：${id}`);
}

export async function fm({ mode = "DEFAULT", signal }: CallArg<{ mode?: string }> = {}): Promise<
  Track[]
> {
  const normalized = String(mode || "DEFAULT").toUpperCase();
  const session = await keepAliveSession(signal);
  if (normalized === "FAMILIAR") {
    return fetchRadioTracks(session ? 101 : 127, 15, false, signal);
  }
  if (normalized === "EXPLORE") {
    return fetchRadioTracks(126, 15, false, signal);
  }
  if (session) {
    return fetchRadioTracks(99, 15, false, signal);
  }
  return fetchRadioTracks(199, 15, false, signal);
}

export async function trash({ id }: CallArg<{ id: string }>): Promise<void> {
  if (id) TRASHED_IDS.add(id);
}

export async function style({
  style: styleKey,
  language,
  limit = 15,
  signal,
}: CallArg<{ style?: string; language?: string; limit?: number }>): Promise<Track[]> {
  const s = String(styleKey || "")
    .trim()
    .toLowerCase();
  const l = String(language || "")
    .trim()
    .toLowerCase();

  let radioId: number | undefined;
  if (s && STYLE_RADIO_MAP[s]) {
    radioId = STYLE_RADIO_MAP[s];
  } else if (l && LANGUAGE_RADIO_MAP[l]) {
    radioId = LANGUAGE_RADIO_MAP[l];
  } else if (!s && !l) {
    radioId = 199;
  }

  if (!radioId) {
    fail("unsupported", `QQ 音乐电台暂未匹配该风格 (${s || l})`);
  }
  return fetchRadioTracks(radioId, Math.max(5, Math.min(Number(limit) || 15, 30)), false, signal);
}

export async function heartMode({
  song,
  start,
  signal,
}: CallArg<{ song?: string; start?: string; playlist?: string }>): Promise<Track[]> {
  const seedMid = String(start || song || "").trim();
  if (!seedMid) {
    return fm({ mode: "DEFAULT", signal });
  }
  try {
    const detail = await musicu<{ track_info?: { id?: number; songid?: number } }>(
      "music.pf_song_detail_svr",
      "get_song_detail_yqq",
      { song_type: 0, song_mid: seedMid, song_id: 0 },
      { auth: "auto", signal },
    );
    const numericId = Number(detail.track_info?.id ?? detail.track_info?.songid ?? 0);
    if (numericId > 0) {
      const sim = await musicu<{ vecSong?: unknown[] }>(
        "music.recommend.TrackRelationServer",
        "GetSimilarSongs",
        { songid: numericId },
        { auth: "none", comm: { ct: 24, cv: 0 }, signal },
      );
      const tracks = Array.isArray(sim.vecSong) ? sim.vecSong.map(toTrack).filter((t) => t.id) : [];
      if (tracks.length > 0) return tracks;
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return fm({ mode: "DEFAULT", signal });
}
