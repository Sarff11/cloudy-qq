import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  base64ToBytes,
  bytesToBase64,
  decodeBase64Utf8,
  decryptQrcHex,
  hash33,
  md5Hex,
  sha1HexUpper,
  utf8Decode,
  utf8Encode,
  zzcSign,
} from "../src/crypto.ts";
import { attachLrcTranslations, parseQrcWordLines } from "../src/lyrics.ts";

test("utf8 & base64 round-trip with CJK and emoji", () => {
  const sample = "晴天 - 周杰伦 🎵 [00:12.34]故事的小黄花";
  const bytes = utf8Encode(sample);
  assert.equal(utf8Decode(bytes), sample);
  const b64 = bytesToBase64(bytes);
  assert.deepEqual(base64ToBytes(b64), bytes);
  assert.equal(decodeBase64Utf8(b64), sample);
});

test("sha1HexUpper & md5Hex match node:crypto", () => {
  const inputs = [
    "",
    "hello",
    '{"comm":{"uin":"0"},"req_0":{"module":"vkey.GetVkeyServer"}}',
    "周杰伦 晴天",
  ];
  for (const s of inputs) {
    assert.equal(sha1HexUpper(s), createHash("sha1").update(s, "utf8").digest("hex").toUpperCase());
    assert.equal(md5Hex(s), createHash("md5").update(s, "utf8").digest("hex"));
  }
});

test("zzcSign matches verified QQ Music zzc algorithm", () => {
  const payload = '{"comm":{"uin":"0","ct":24,"cv":0}}';
  const sig = zzcSign(payload);
  assert.match(sig, /^zzc[0-9a-z]+$/);
  // Deterministic check against independent reference calculation
  const h = createHash("sha1").update(payload, "utf8").digest("hex").toUpperCase();
  const p1 = [23, 14, 6, 36, 16, 7, 19].map((i) => h[i]).join("");
  const p2 = [16, 1, 32, 12, 19, 27, 8, 5].map((i) => h[i]).join("");
  const scr = [
    89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
  ];
  const raw = Buffer.from(scr.map((v, i) => v ^ parseInt(h.slice(i * 2, i * 2 + 2), 16)));
  const expected = `zzc${p1}${raw.toString("base64").replace(/[/\\+=]/g, "")}${p2}`.toLowerCase();
  assert.equal(sig, expected);
});

test("hash33 matches ptqrtoken and g_tk seeds", () => {
  // Reference classic QQ g_tk loop: hash += (hash << 5) + charCode; return hash & 0x7fffffff
  const refHash33 = (s: string, seed: number) => {
    let h = seed;
    for (let i = 0; i < s.length; i++) h += (h << 5) + s.charCodeAt(i);
    return h & 0x7fffffff;
  };
  assert.equal(hash33("test_key", 5381), refHash33("test_key", 5381));
  assert.equal(
    hash33("qrsig_sample_token_0123456789", 0),
    refHash33("qrsig_sample_token_0123456789", 0),
  );
  assert.equal(hash33("abc", 0), ((97 * 33 + 98) * 33 + 99) & 0x7fffffff);
});

test("decryptQrcHex rejects invalid hex gracefully", () => {
  assert.equal(decryptQrcHex(""), "");
  assert.throws(() => decryptQrcHex("not-hex"), /Invalid QRC ciphertext/);
});

test("parseQrcWordLines & attachLrcTranslations parse XML-wrapped QRC accurately", () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?><QrcInfos><Lyric_1 LyricType="1" LyricContent="[ti:晴天]&#10;[1000,3500]故(1000,500)事(1500,500)的(2000,500)小(2500,500)黄(3000,500)花(3500,1000)&#10;[5000,2000]从(5000,400)出(5400,600)生(6000,1000)"/></QrcInfos>`;
  const lines = parseQrcWordLines(xml);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "故事的小黄花");
  assert.equal(lines[0].start, 1000);
  assert.equal(lines[0].end, 4500);
  assert.equal(lines[0].words?.length, 6);
  assert.deepEqual(lines[0].words?.[0], { start: 1000, end: 1500, text: "故" });
  assert.deepEqual(lines[0].words?.[5], { start: 3500, end: 4500, text: "花" });

  attachLrcTranslations(
    lines,
    "[00:01.05]Little yellow flower of the story\n[00:05.10]Since the day I was born",
  );
  assert.equal(lines[0].translation, "Little yellow flower of the story");
  assert.equal(lines[1].translation, "Since the day I was born");
});
