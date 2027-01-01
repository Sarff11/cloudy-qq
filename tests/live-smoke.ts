import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { CloudyHost } from "../src/types.ts";
import { album, artist, cloudy, lyrics, playlist, search, suggest } from "../src/index.ts";

// Minimal host for live anonymous smoke test against real QQ Music public APIs
const storage = new Map<string, unknown>();
const secrets = new Map<string, string>();
(globalThis as unknown as { host: CloudyHost }).host = {
  platform: "windows",
  arch: "amd64",
  dir: process.cwd(),
  dataDir: process.cwd(),
  storage: {
    get: (k) => storage.get(k),
    set: (k, v) => storage.set(k, v),
    remove: (k) => storage.delete(k),
  },
  secrets: {
    get: (k) => secrets.get(k),
    set: (k, v) => secrets.set(k, v),
    remove: (k) => secrets.delete(k),
  },
  setting: () => "",
  language: () => "zh-CN",
  t: (s) => s,
  openURL: () => {},
  signInPrompt: () => {},
  webSignIn: async () => ({ cookie: "" }),
  crypto: {
    md5: (s) => createHash("md5").update(s, "utf8").digest("hex"),
    aesEcbEncrypt: () => "",
  },
  emit: () => {},
};

async function main() {
  console.log("1. Search tracks / artists / albums / playlists...");
  const srTracks = await search({ query: "晴天 周杰伦", kind: "tracks", limit: 5 });
  assert.ok((srTracks.tracks?.length || 0) > 0, "expected tracks");
  const topTrack = srTracks.tracks![0];
  console.log(
    `   track: ${topTrack.name} (${topTrack.id}) thread=${topTrack.thread} badges=${topTrack.badges?.join(",")}`,
  );

  const srArtists = await search({ query: "周杰伦", kind: "artists", limit: 3 });
  assert.ok((srArtists.artists?.length || 0) > 0, "expected artists");
  console.log(`   artist: ${srArtists.artists![0].name} (${srArtists.artists![0].id})`);

  const srAlbums = await search({ query: "叶惠美", kind: "albums", limit: 3 });
  assert.ok((srAlbums.albums?.length || 0) > 0, "expected albums");
  console.log(`   album: ${srAlbums.albums![0].name} (${srAlbums.albums![0].id})`);

  const srPlaylists = await search({ query: "周杰伦", kind: "playlists", limit: 3 });
  assert.ok((srPlaylists.playlists?.length || 0) > 0, "expected playlists");
  console.log(`   playlist: ${srPlaylists.playlists![0].name} (${srPlaylists.playlists![0].id})`);

  console.log("2. Suggest & discover.suggestions...");
  const sug = await suggest({ query: "周杰伦" });
  assert.ok(sug.length > 0);
  const richSug = await cloudy.discover.suggestions({ query: "周杰伦" });
  assert.ok((richSug.tracks?.length || 0) > 0);
  console.log(`   suggest=${sug.slice(0, 4).join(", ")}`);

  console.log("3. QRC word-by-word lyrics...");
  const lyr = await lyrics({ id: topTrack.id });
  assert.ok((lyr.lines?.length || 0) > 10, `expected QRC lines, got ${lyr.lines?.length}`);
  console.log(
    `   QRC lines=${lyr.lines!.length}, sample="${lyr.lines![2]?.text}" (${lyr.lines![2]?.words?.length} words)`,
  );

  console.log("4. Charts + chart detail + featured + category...");
  const ch = await cloudy.discover.charts();
  assert.ok(ch.length > 5, "expected charts");
  console.log(
    `   charts=${ch.length}, first=${ch[0].name} (${ch[0].id}) updates=${ch[0].updates} preview=${ch[0].preview?.length}`,
  );
  const chDetail = await playlist({ id: ch[0].id });
  assert.ok((chDetail.tracks?.length || 0) > 10, "expected chart tracks");

  const feat = await cloudy.discover.featured({ limit: 10 });
  assert.ok(feat.length > 0);
  const cat = await cloudy.discover.category({ category: "流行", limit: 5 });
  assert.ok(cat.length > 0);
  console.log(`   featured=${feat.length}, category(流行)=${cat.length}`);

  console.log("5. Album, artist, library.details...");
  const alb = await album({ id: srAlbums.albums![0].id });
  assert.ok((alb.tracks?.length || 0) > 0);
  const art = await artist({ id: srArtists.artists![0].id });
  assert.ok((art.tracks?.length || 0) > 0 && (art.albums?.length || 0) > 0);
  const dets = await cloudy.library.details({ ids: [topTrack.id] });
  assert.equal(dets.length, 1);
  console.log(
    `   album tracks=${alb.tracks?.length}, artist tracks=${art.tracks?.length} albums=${art.albums?.length}`,
  );

  console.log("6. Threads (comments + hot + counts)...");
  assert.ok(topTrack.thread, "track must carry thread");
  const cmt = await cloudy.threads.comments({ thread: topTrack.thread, offset: 0, limit: 10 });
  assert.ok((cmt.comments?.length || 0) > 0);
  assert.ok((cmt.hot?.length || 0) > 0, "expected hot comments");
  const cnt = await cloudy.threads.counts({ thread: topTrack.thread });
  assert.ok((cnt.comments || 0) > 0);
  console.log(
    `   comments total=${cnt.comments}, hot=${cmt.hot?.length}, page0=${cmt.comments?.length}`,
  );

  console.log("7. SongInfo (wiki, redCount, artistIntro)...");
  const w = await cloudy.songInfo.wiki({ id: topTrack.id });
  assert.ok((w.facts?.length || 0) > 0 && (w.similar?.length || 0) > 0);
  const rc = await cloudy.songInfo.redCount({ id: topTrack.id });
  assert.ok(rc.count > 0);
  const ai = await cloudy.songInfo.artistIntro({ id: srArtists.artists![0].id });
  assert.ok((ai.brief?.length || 0) > 10);
  console.log(
    `   wiki facts=${w.facts?.length} similar=${w.similar?.length}, redCount=${rc.description || rc.count}, artistIntroLen=${ai.brief?.length}`,
  );

  console.log("8. Radio style roaming & heartMode...");
  const roam = await cloudy.radio.style({ style: "rock", limit: 8 });
  assert.ok(roam.length > 0);
  const heart = await cloudy.radio.heartMode({ song: topTrack.id });
  assert.ok(heart.length > 0);
  console.log(`   radio.style(rock)=${roam.length} tracks, heartMode=${heart.length} tracks`);

  console.log("ALL LIVE SMOKE CHECKS PASSED!");
}

await main();
