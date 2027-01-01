import { decodeBase64Utf8, decryptQrcHex } from "./crypto.js";
import { cgi, decodeHtmlEntities, musicu, musicuLite } from "./http.js";
import type { CallArg, LyricLine, LyricWord, Lyrics, QQTrackExtra } from "./types.js";

function decodeMaybeEncrypted(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^(?:[0-9a-fA-F]{16})+$/.test(trimmed)) {
    try {
      return decryptQrcHex(trimmed);
    } catch {
      return "";
    }
  }
  if (/^\[/.test(trimmed) || trimmed.includes("LyricContent=")) {
    return trimmed;
  }
  try {
    return decodeBase64Utf8(trimmed);
  } catch {
    return "";
  }
}

export function parseQrcWordLines(input: string): LyricLine[] {
  if (!input) return [];
  const wrapped = /\bLyricContent="([\s\S]*?)"/.exec(input);
  const content = wrapped ? decodeHtmlEntities(wrapped[1]) : input;
  const lines: LyricLine[] = [];

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(\d+),(\d+)\]/.exec(line);
    if (!header) continue;
    const start = Number(header[1]);
    let end = start + Number(header[2]);
    const body = line.slice(header[0].length);
    const words: LyricWord[] = [];
    const wordTag = /\((\d+),(\d+)\)/g;
    let match: RegExpExecArray | null;
    let cursor = 0;
    while ((match = wordTag.exec(body)) !== null) {
      const text = body.slice(cursor, match.index);
      cursor = wordTag.lastIndex;
      if (!text) continue;
      const ws = Number(match[1]);
      const we = ws + Number(match[2]);
      words.push({ start: ws, end: we, text });
      if (we > end) end = we;
    }
    const trailing = body.slice(cursor).trim();
    const text = words
      .map((w) => w.text)
      .join("")
      .trim();
    if (text && !trailing) {
      lines.push({ start, end, text, words });
    }
  }
  return lines.sort((a, b) => a.start - b.start);
}

export function attachLrcTranslations(lines: LyricLine[], translationLrc: string): void {
  if (!translationLrc || lines.length === 0) return;
  for (const raw of translationLrc.split(/\r?\n/)) {
    const matches = [...raw.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)];
    if (matches.length === 0) continue;
    const last = matches[matches.length - 1];
    const text = raw.slice((last.index ?? 0) + last[0].length).trim();
    if (!text || text === "//") continue;
    for (const m of matches) {
      const frac = m[3] ? Number(`0.${m[3]}`) * 1000 : 0;
      const timeMs = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + frac;
      let best: LyricLine | undefined;
      let bestGap = 1500;
      for (const line of lines) {
        const gap = Math.abs(line.start - timeMs);
        if (gap < bestGap) {
          bestGap = gap;
          best = line;
        }
      }
      if (best && !best.translation) {
        best.translation = text;
      }
    }
  }
}

function qrcToLrcText(input: string): string {
  const lines = parseQrcWordLines(input);
  if (lines.length === 0) return input;
  return lines
    .map((l) => {
      const totalMs = Math.max(0, Math.round(l.start));
      const min = Math.floor(totalMs / 60_000);
      const sec = Math.floor((totalMs % 60_000) / 1000);
      const ms = totalMs % 1000;
      return `[${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(ms).padStart(3, "0")}]${l.text ?? ""}`;
    })
    .join("\n");
}

async function fetchLiteTranslation(songmid: string, signal?: AbortSignal): Promise<string> {
  try {
    const data = await musicuLite<{ trans?: string }>(
      "music.musichallSong.PlayLyricInfo",
      "GetPlayLyricInfo",
      {
        songMID: songmid,
        songName: "",
        singerName: "",
        albumName: "",
        interval: 0,
        crypt: 0,
        ct: 19,
        cv: 2111,
        lrc_t: 0,
        qrc: 0,
        qrc_t: 0,
        roma: 0,
        roma_t: 0,
        trans: 1,
        trans_t: 0,
        type: 0,
      },
      signal,
    );
    const decoded = decodeBase64Utf8(String(data.trans || ""));
    return /\[\d{1,3}:\d{2}/.test(decoded) ? decoded : "";
  } catch {
    return "";
  }
}

export async function lyrics({
  id,
  signal,
}: CallArg<{ id: string; extra?: QQTrackExtra }>): Promise<Lyrics> {
  const songmid = String(id || "").trim();
  if (!songmid) return {};

  // Primary: encrypted QRC word-by-word lyrics + translation + romaji
  try {
    const data = await musicu<{ lyric?: string; trans?: string; roma?: string }>(
      "music.musichallSong.PlayLyricInfo",
      "GetPlayLyricInfo",
      {
        songMID: songmid,
        crypt: 1,
        ct: 24,
        cv: 0,
        lver: 0,
        qrc: 1,
        trans: 1,
        roma: 1,
      },
      { auth: "auto", comm: { ct: 24, cv: 0 }, signal },
    );

    const decodedOriginal = decodeMaybeEncrypted(String(data.lyric || ""));
    const lines = parseQrcWordLines(decodedOriginal);
    let translation = decodeMaybeEncrypted(String(data.trans || ""));
    if (!translation) {
      translation = await fetchLiteTranslation(songmid, signal);
    }
    const rawRoma = decodeMaybeEncrypted(String(data.roma || ""));
    const roman = rawRoma
      ? parseQrcWordLines(rawRoma).length > 0
        ? qrcToLrcText(rawRoma)
        : rawRoma
      : "";

    if (lines.length > 0) {
      if (translation) attachLrcTranslations(lines, translation);
      return {
        lines,
        ...(translation ? { translation } : {}),
        ...(roman ? { roman } : {}),
      };
    }
    if (/\[\d{1,3}:\d{2}/.test(decodedOriginal)) {
      return {
        lrc: decodedOriginal,
        ...(translation ? { translation } : {}),
        ...(roman ? { roman } : {}),
      };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // Fallback: standard LRC CGI
  try {
    const data = await cgi<{ lyric?: string; trans?: string }>(
      "/lyric/fcgi-bin/fcg_query_lyric_new.fcg",
      { songmid, g_tk: 5381, nobase64: 0 },
      { signal },
    );
    const lrc = decodeBase64Utf8(String(data.lyric || ""));
    let translation = decodeBase64Utf8(String(data.trans || ""));
    if (!translation) {
      translation = await fetchLiteTranslation(songmid, signal);
    }
    return {
      ...(lrc ? { lrc } : {}),
      ...(translation ? { translation } : {}),
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {};
  }
}
