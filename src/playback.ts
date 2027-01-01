import { REFERER, WEB_UA, fail, musicu, musicuSignedGet } from "./http.js";
import { keepAliveSession } from "./session.js";
import type { CallArg, QQSession, QQTrackExtra, Stream } from "./types.js";

interface QualitySpec {
  prefix: string;
  ext: "flac" | "ogg" | "mp3" | "m4a";
  type: "flac" | "ogg" | "mp3" | "m4a";
  quality: string;
  bitRate: number;
  sizeField?: keyof QQTrackExtra;
  windowsOnly?: boolean;
}

const SPEC_HIRES: QualitySpec = {
  prefix: "AI00",
  ext: "flac",
  type: "flac",
  quality: "hires",
  bitRate: 2_304_000,
  sizeField: "sizeHires",
};
const SPEC_FLAC: QualitySpec = {
  prefix: "F000",
  ext: "flac",
  type: "flac",
  quality: "lossless",
  bitRate: 1_000_000,
  sizeField: "sizeFlac",
};
const SPEC_MP3_320: QualitySpec = {
  prefix: "M800",
  ext: "mp3",
  type: "mp3",
  quality: "exhigh",
  bitRate: 320_000,
  sizeField: "size320",
};
const SPEC_OGG_320: QualitySpec = {
  prefix: "O800",
  ext: "ogg",
  type: "ogg",
  quality: "exhigh",
  bitRate: 320_000,
};
const SPEC_OGG_192: QualitySpec = {
  prefix: "O600",
  ext: "ogg",
  type: "ogg",
  quality: "higher",
  bitRate: 192_000,
  sizeField: "size192ogg",
};
const SPEC_MP3_128: QualitySpec = {
  prefix: "M500",
  ext: "mp3",
  type: "mp3",
  quality: "standard",
  bitRate: 128_000,
  sizeField: "size128",
};
const SPEC_M4A_96: QualitySpec = {
  prefix: "C400",
  ext: "m4a",
  type: "m4a",
  quality: "standard",
  bitRate: 96_000,
  windowsOnly: true,
};

export function qualityLadder(quality: string, preferOgg: boolean): QualitySpec[] {
  const q = String(quality || "exhigh").toLowerCase();
  const highPair = preferOgg ? [SPEC_OGG_320, SPEC_MP3_320] : [SPEC_MP3_320, SPEC_OGG_320];
  const higherPair = preferOgg ? [SPEC_OGG_192, SPEC_MP3_320] : [SPEC_MP3_320, SPEC_OGG_192];

  switch (q) {
    case "hires":
      return [SPEC_HIRES, SPEC_FLAC, ...highPair, SPEC_OGG_192, SPEC_MP3_128, SPEC_M4A_96];
    case "lossless":
      return [SPEC_FLAC, ...highPair, SPEC_OGG_192, SPEC_MP3_128, SPEC_M4A_96];
    case "exhigh":
    case "high":
      return [...highPair, SPEC_OGG_192, SPEC_MP3_128, SPEC_M4A_96];
    case "higher":
      return [...higherPair, SPEC_MP3_128, SPEC_M4A_96];
    case "standard":
    default:
      return [SPEC_MP3_128, SPEC_M4A_96];
  }
}

export function isEncryptedOrTrialPurl(purl: string): boolean {
  const s = String(purl || "").trim();
  if (!s) return true;
  const upper = s.toUpperCase();
  if (upper.includes("RS01") || upper.includes("RS02")) return true;
  return /\.(?:mflac|mgg|qmc\w*)(?:$|\?)/i.test(s);
}

export function inferAudioType(
  purl: string,
  fallback: "flac" | "ogg" | "mp3" | "m4a",
): "flac" | "ogg" | "mp3" | "m4a" {
  const clean = purl.split("?")[0].split("#")[0].toLowerCase();
  if (clean.endsWith(".flac")) return "flac";
  if (clean.endsWith(".ogg")) return "ogg";
  if (clean.endsWith(".mp3")) return "mp3";
  if (clean.endsWith(".m4a")) return "m4a";
  return fallback;
}

function extractHostname(rawUrl: string): string {
  const m = /^https?:\/\/([^/:?#]+)/i.exec(rawUrl.trim());
  return m?.[1]?.toLowerCase() ?? "";
}

export function orderStreamHosts(rawSips: unknown, avoid?: string[]): string[] {
  const candidates: string[] = [];
  if (Array.isArray(rawSips)) {
    for (const s of rawSips) {
      if (typeof s !== "string") continue;
      const trimmed = s.trim();
      if (
        !/^https?:\/\/(?:[a-z0-9-]+\.)*(?:qqmusic\.qq\.com|tc\.qq\.com|qq\.com)(?::\d+)?\//i.test(
          trimmed,
        )
      ) {
        continue;
      }
      if (/^http:\/\/ws/i.test(trimmed)) continue;
      candidates.push(trimmed.startsWith("http://") ? `https://${trimmed.slice(7)}` : trimmed);
    }
  }
  if (candidates.length === 0) {
    candidates.push("https://isure.stream.qqmusic.qq.com/");
  }
  const avoided = new Set((avoid || []).map((h) => h.trim().toLowerCase()).filter(Boolean));
  const preferred: string[] = [];
  const fallback: string[] = [];
  for (const base of candidates) {
    const hostName = extractHostname(base);
    if (hostName && avoided.has(hostName)) fallback.push(base);
    else preferred.push(base);
  }
  return [...preferred, ...fallback];
}

const MAX_HEADER_PROBE_BYTES = 65536;

async function readFirstBytes(res: Response, want: number): Promise<Uint8Array> {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const out = new Uint8Array(want);
    let offset = 0;
    try {
      while (offset < want) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        const take = Math.min(want - offset, value.byteLength);
        out.set(value.subarray(0, take), offset);
        offset += take;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return out.subarray(0, offset);
  }
  const rawLength = res.headers.get("content-length");
  const contentLength = rawLength !== null ? Number(rawLength) : NaN;
  if (
    (res.status === 200 &&
      (!Number.isFinite(contentLength) || contentLength > MAX_HEADER_PROBE_BYTES)) ||
    (Number.isFinite(contentLength) && contentLength > MAX_HEADER_PROBE_BYTES)
  ) {
    return new Uint8Array(0);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.subarray(0, Math.min(want, bytes.length));
}

export async function verifyPlainHeader(
  url: string,
  expectedType: "flac" | "ogg",
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Referer: REFERER, "User-Agent": WEB_UA, Range: "bytes=0-3" },
      signal,
    });
    if (res.status !== 200 && res.status !== 206) return false;
    const bytes = await readFirstBytes(res, 4);
    if (bytes.length < 4) return false;
    if (expectedType === "flac") {
      // "fLaC"
      return bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43;
    }
    // "OggS"
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  } catch (err) {
    if (signal?.aborted) throw err;
    return false;
  }
}

interface SongStreamMeta {
  songmid: string;
  mediaMid: string;
  size128: number;
  size192ogg: number;
  size320: number;
  sizeFlac: number;
  sizeHires: number;
  gain: number;
  peak: number;
}

async function resolveSongMeta(
  id: string,
  extra: QQTrackExtra | undefined,
  session: QQSession | null,
  signal?: AbortSignal,
): Promise<SongStreamMeta> {
  const songmid = String(id || "").trim();
  if (!songmid) fail("noStream", "缺少歌曲 ID");
  if (extra?.mediaMid && (extra.size128 || extra.size320 || extra.sizeFlac || extra.size192ogg)) {
    return {
      songmid,
      mediaMid: extra.mediaMid,
      size128: extra.size128 || 0,
      size192ogg: extra.size192ogg || 0,
      size320: extra.size320 || 0,
      sizeFlac: extra.sizeFlac || 0,
      sizeHires: extra.sizeHires || 0,
      gain: extra.gain || 0,
      peak: extra.peak || 0,
    };
  }
  try {
    const detail = await musicu<{ track_info?: Record<string, unknown> }>(
      "music.pf_song_detail_svr",
      "get_song_detail_yqq",
      { song_type: 0, song_mid: songmid, song_id: extra?.songId ? Number(extra.songId) : 0 },
      { session, signal },
    );
    const t = detail.track_info || {};
    const file = (t.file && typeof t.file === "object" ? t.file : {}) as Record<string, unknown>;
    const vol = (t.volume && typeof t.volume === "object" ? t.volume : {}) as Record<
      string,
      unknown
    >;
    const mediaMid = String(
      file.media_mid || t.strMediaMid || t.media_mid || extra?.mediaMid || songmid,
    );
    return {
      songmid,
      mediaMid,
      size128: Number(file.size_128mp3) || extra?.size128 || 0,
      size192ogg: Number(file.size_192ogg) || extra?.size192ogg || 0,
      size320: Number(file.size_320mp3) || extra?.size320 || 0,
      sizeFlac: Number(file.size_flac) || extra?.sizeFlac || 0,
      sizeHires: Number(file.size_hires) || extra?.sizeHires || 0,
      gain: Number(vol.gain) || extra?.gain || 0,
      peak: Number(vol.peak) || extra?.peak || 0,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      songmid,
      mediaMid: extra?.mediaMid || songmid,
      size128: extra?.size128 || 0,
      size192ogg: extra?.size192ogg || 0,
      size320: extra?.size320 || 0,
      sizeFlac: extra?.sizeFlac || 0,
      sizeHires: extra?.sizeHires || 0,
      gain: extra?.gain || 0,
      peak: extra?.peak || 0,
    };
  }
}

interface VkeyResponse {
  midurlinfo?: Array<{ songmid?: string; purl?: string; wifiurl?: string }>;
  sip?: string[];
}

async function requestVkey(
  songmid: string,
  filename: string,
  guid: string,
  session: QQSession | null,
  signal?: AbortSignal,
): Promise<{ expired: boolean; purl: string; sip: string[] }> {
  // Primary: zzc-signed CgiGetVkey GET (best compatibility for VIP FLAC / 320k / OGG)
  const signed = await musicuSignedGet<VkeyResponse>(
    "vkey.GetVkeyServer",
    "CgiGetVkey",
    {
      guid,
      songmid: [songmid],
      songtype: [0],
      uin: session?.musicid || "0",
      loginflag: 1,
      platform: "20",
      filename: [filename],
    },
    { session, signal },
  );
  if (signed.globalCode === 1000 || signed.reqCode === 1000) {
    return { expired: true, purl: "", sip: [] };
  }
  const entry = signed.data?.midurlinfo?.find(
    (item) => (!item.songmid || item.songmid === songmid) && (item.purl || item.wifiurl),
  );
  const purl = String(entry?.purl || entry?.wifiurl || "").trim();
  if (purl && !isEncryptedOrTrialPurl(purl)) {
    return { expired: false, purl, sip: signed.data?.sip || [] };
  }

  // Secondary (authenticated): Android UrlGetVkey RPC
  if (session) {
    try {
      const alt = await musicu<VkeyResponse>(
        "music.vkey.GetVkey",
        "UrlGetVkey",
        {
          filename: [filename],
          guid,
          songmid: [songmid],
          songtype: [0],
          uin: session.musicid,
          ctx: 0,
        },
        { session, signal, android: true },
      );
      const altEntry = alt.midurlinfo?.find(
        (item) => (!item.songmid || item.songmid === songmid) && (item.wifiurl || item.purl),
      );
      const altPurl = String(altEntry?.wifiurl || altEntry?.purl || "").trim();
      if (altPurl && !isEncryptedOrTrialPurl(altPurl)) {
        return { expired: false, purl: altPurl, sip: alt.sip || [] };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return { expired: false, purl: "", sip: signed.data?.sip || [] };
}

export async function stream({
  id,
  quality = "exhigh",
  extra,
  avoid,
  signal,
}: CallArg<{
  id: string;
  quality?: string;
  extra?: QQTrackExtra;
  avoid?: string[];
}>): Promise<Stream> {
  const session = await keepAliveSession(signal);
  const meta = await resolveSongMeta(id, extra, session, signal);
  const preferOgg = typeof host !== "undefined" && host.setting?.("preferOgg") === "true";
  const isNonWindows =
    typeof host !== "undefined" && Boolean(host.platform && host.platform !== "windows");
  const specs = qualityLadder(quality, preferOgg);
  const guid = String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000);

  let authExpired = false;
  for (const spec of specs) {
    if (spec.windowsOnly && isNonWindows) continue;
    // Skip tiers known to have zero file size when metadata has complete size info
    if (spec.sizeField && meta.size128 > 0) {
      const knownSize = meta[spec.sizeField as keyof SongStreamMeta];
      if (typeof knownSize === "number" && knownSize === 0 && spec.prefix !== "M500") {
        continue;
      }
    }
    const filename = `${spec.prefix}${meta.songmid}${meta.mediaMid}.${spec.ext}`;
    let vkey: { expired: boolean; purl: string; sip: string[] };
    try {
      vkey = await requestVkey(meta.songmid, filename, guid, session, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      continue;
    }
    if (vkey.expired) {
      authExpired = true;
      break;
    }
    if (!vkey.purl) continue;
    const actualType = inferAudioType(vkey.purl, spec.type);
    if (actualType === "m4a" && isNonWindows) continue;

    const hosts = orderStreamHosts(vkey.sip, avoid);
    for (const base of hosts) {
      const fullUrl = new URL(vkey.purl.replace(/^\/+/, ""), base.endsWith("/") ? base : `${base}/`)
        .href;
      if (actualType === "flac" || actualType === "ogg") {
        const plain = await verifyPlainHeader(fullUrl, actualType, signal);
        if (!plain) continue;
      }
      const size =
        spec.sizeField && typeof meta[spec.sizeField as keyof SongStreamMeta] === "number"
          ? Number(meta[spec.sizeField as keyof SongStreamMeta])
          : 0;
      const outQuality =
        actualType === "flac"
          ? spec.quality
          : actualType === "ogg"
            ? spec.quality
            : spec.prefix === "M800"
              ? "exhigh"
              : "standard";
      return {
        url: fullUrl,
        type: actualType,
        quality: outQuality,
        bitRate: spec.bitRate,
        size: size || undefined,
        gain: meta.gain || undefined,
        peak: meta.peak || undefined,
        headers: {
          Referer: REFERER,
          "User-Agent": WEB_UA,
        },
      };
    }
  }

  if (authExpired) {
    fail("signIn", "QQ 音乐登录凭据已失效（code 1000），请重新扫码登录");
  }
  if (!session) {
    fail("signIn", "此曲目需要登录 QQ 音乐后播放");
  }
  fail("noCopyright", "QQ 音乐未返回可播放的明文音频流（可能需要绿钻 VIP 或受版权限制）");
}

export async function downloadStream(
  args: CallArg<{ id: string; quality?: string; extra?: QQTrackExtra }>,
): Promise<Stream> {
  return stream(args);
}
