import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { cloudy, search, suggest, stations } from "../src/index.ts";
import { LANGUAGE_RADIO_MAP, STYLE_RADIO_MAP } from "../src/radio.ts";
import type { CloudyHost } from "../src/types.ts";

const originalFetch = globalThis.fetch;

beforeEach(() => {
  const storage = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const mockHost: CloudyHost = {
    platform: "windows",
    arch: "amd64",
    dir: "/plugin",
    dataDir: "/data",
    storage: {
      get: (k) => storage.get(k),
      set: (k, v) => {
        storage.set(k, v);
      },
      remove: (k) => {
        storage.delete(k);
      },
    },
    secrets: {
      get: (k) => secrets.get(k),
      set: (k, v) => {
        secrets.set(k, v);
      },
      remove: (k) => {
        secrets.delete(k);
      },
    },
    setting: () => "",
    language: () => "zh-CN",
    t: (s) => s,
    openURL: () => {},
    signInPrompt: () => {},
    webSignIn: async () => ({ cookie: "" }),
    crypto: { md5: () => "", aesEcbEncrypt: () => "" },
    emit: () => {},
  };
  (globalThis as unknown as { host: CloudyHost }).host = mockHost;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("all declared cloudy.extensions groups and methods are exported", () => {
  assert.equal(typeof cloudy.membership.memberships, "function");
  assert.equal(typeof cloudy.membership.importCookie, "function");
  assert.equal(typeof cloudy.discover.daily, "function");
  assert.equal(typeof cloudy.discover.charts, "function");
  assert.equal(typeof cloudy.discover.featured, "function");
  assert.equal(typeof cloudy.discover.category, "function");
  assert.equal(typeof cloudy.discover.suggestions, "function");
  assert.equal(typeof cloudy.radio.fm, "function");
  assert.equal(typeof cloudy.radio.style, "function");
  assert.equal(typeof cloudy.radio.heartMode, "function");
  assert.equal(typeof cloudy.library.userPlaylists, "function");
  assert.equal(typeof cloudy.library.details, "function");
  assert.equal(typeof cloudy.library.likedIds, "function");
  assert.equal(typeof cloudy.library.artistSongs, "function");
  assert.equal(typeof cloudy.library.artistAlbums, "function");
  assert.equal(typeof cloudy.library.followedArtists, "function");
  assert.equal(typeof cloudy.threads.comments, "function");
  assert.equal(typeof cloudy.threads.counts, "function");
  assert.equal(typeof cloudy.threads.like, "function");
  assert.equal(typeof cloudy.threads.post, "function");
  assert.equal(typeof cloudy.threads.delete, "function");
  assert.equal(typeof cloudy.songInfo.wiki, "function");
  assert.equal(typeof cloudy.songInfo.tags, "function");
  assert.equal(typeof cloudy.songInfo.redCount, "function");
  assert.equal(typeof cloudy.songInfo.artistIntro, "function");
  assert.equal(typeof cloudy.social.user, "function");
  assert.equal(typeof cloudy.social.plays, "function");
  assert.equal(typeof cloudy.download.stream, "function");
});

test("radio style map covers core Cloudy styles and languages", () => {
  for (const s of [
    "sad",
    "relax",
    "happy",
    "healing",
    "sport",
    "sleep",
    "focus",
    "rainy",
    "cafe",
    "rock",
    "folk",
    "guofeng",
    "electronic",
    "jazz",
    "classical",
    "anime",
  ]) {
    assert.ok(STYLE_RADIO_MAP[s] > 0, `missing style mapping for ${s}`);
  }
  for (const l of ["chinese", "western", "cantonese", "japanese", "kpop"]) {
    assert.ok(LANGUAGE_RADIO_MAP[l] > 0, `missing language mapping for ${l}`);
  }
  assert.ok(stations().length >= 4);
});

test("threads.comments maps CommentList2 hot comments and normal comments", async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        code: 0,
        req_0: {
          code: 0,
          data: {
            TotalVer: "123",
            CommentList: {
              Total: 4200,
              HasMore: 1,
              Comments: [
                {
                  CmId: "c1",
                  Nick: "听众A",
                  Avatar: "https://pic6.y.qq.com/avatar/1",
                  Content: "很好听 &amp; 经典",
                  PubTime: 1700000000,
                  PraiseNum: 12,
                  SeqNo: "seq-1",
                },
              ],
            },
            CommentList2: {
              Comments: [
                {
                  CmId: "h1",
                  Nick: "热评用户",
                  Content: "永远的青春",
                  PubTime: 1690000000,
                  PraiseNum: 22975,
                },
              ],
            },
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  const page = await cloudy.threads.comments({ thread: "song:97773", offset: 0, limit: 20 });
  assert.equal(page.total, 4200);
  assert.equal(page.more, true);
  assert.equal(page.comments?.length, 1);
  assert.equal(page.comments?.[0].text, "很好听 & 经典");
  assert.equal(page.hot?.length, 1);
  assert.equal(page.hot?.[0].likes, 22975);
});

test("search falls back cleanly to DoSearchForQQMusicLite and smartbox suggest maps all groups", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("smartbox_new.fcg")) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            song: {
              order: 0,
              itemlist: [{ id: "97773", mid: "0039MnYb0qxYhV", name: "晴天", singer: "周杰伦" }],
            },
            singer: { order: 1, itemlist: [{ mid: "0025NhlN2yWrP4", name: "周杰伦" }] },
            album: {
              order: 2,
              itemlist: [{ mid: "000MkMni19ClKG", name: "叶惠美", singer: "周杰伦" }],
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        code: 0,
        req: {
          code: 0,
          data: {
            meta: { sum: 100 },
            body: {
              item_song: [
                {
                  id: 97773,
                  mid: "0039MnYb0qxYhV",
                  name: "晴天",
                  interval: 269,
                  singer: [{ mid: "0025NhlN2yWrP4", name: "周杰伦" }],
                  album: { mid: "000MkMni19ClKG", name: "叶惠美" },
                  file: { media_mid: "003Qui1q2u1Zho", size_128mp3: 4317292, size_flac: 55397039 },
                  pay: { pay_play: 1 },
                  action: { switch: 16897793 },
                },
              ],
            },
          },
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const sr = await search({ query: "晴天", kind: "tracks" });
  assert.equal(sr.tracks?.length, 1);
  assert.equal(sr.tracks?.[0].id, "0039MnYb0qxYhV");
  assert.equal(sr.tracks?.[0].thread, "song:97773");
  assert.ok(sr.tracks?.[0].badges?.includes("vip"));
  assert.ok(sr.tracks?.[0].badges?.includes("sq"));

  const words = await suggest({ query: "周杰伦" });
  assert.deepEqual(words, ["晴天", "周杰伦", "叶惠美"]);

  const rich = await cloudy.discover.suggestions({ query: "周杰伦" });
  assert.equal(rich.tracks?.[0].id, "0039MnYb0qxYhV");
  assert.equal(rich.artists?.[0].id, "0025NhlN2yWrP4");
  assert.equal(rich.albums?.[0].id, "000MkMni19ClKG");
});
