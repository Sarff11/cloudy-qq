import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { parseSetCookieMap } from "../src/http.ts";
import type { CloudyHost, SignInPrompt } from "../src/types.ts";
import {
  account,
  action,
  importCookie,
  memberships,
  setSetting,
  signIn,
  signOut,
} from "../src/auth.ts";
import {
  inferAudioType,
  isEncryptedOrTrialPurl,
  orderStreamHosts,
  qualityLadder,
  stream,
  verifyPlainHeader,
} from "../src/playback.ts";
import { parseCookieToSession, readSession } from "../src/session.ts";

let storageMap: Map<string, unknown>;
let secretsMap: Map<string, string>;
let settingsMap: Map<string, string>;
let prompts: SignInPrompt[];
let emitted: Array<{ topic: string; data: unknown }>;
const originalFetch = globalThis.fetch;

function installMockHost(platform = "windows"): void {
  storageMap = new Map();
  secretsMap = new Map();
  settingsMap = new Map();
  prompts = [];
  emitted = [];

  const mockHost: CloudyHost = {
    platform,
    arch: "amd64",
    dir: "/plugin",
    dataDir: "/data",
    storage: {
      get: (k) => storageMap.get(k),
      set: (k, v) => {
        storageMap.set(k, v);
      },
      remove: (k) => {
        storageMap.delete(k);
      },
    },
    secrets: {
      get: (k) => secretsMap.get(k),
      set: (k, v) => {
        secretsMap.set(k, v);
      },
      remove: (k) => {
        secretsMap.delete(k);
      },
    },
    setting: (k) => settingsMap.get(k) || "",
    language: () => "zh-CN",
    t: (s) => s,
    openURL: () => {},
    signInPrompt: (p) => {
      prompts.push(p);
    },
    webSignIn: async () => ({
      cookie: "uin=o123456789; qqmusic_key=Q_H_L_TESTKEY123456",
    }),
    crypto: {
      md5: (s) => createHash("md5").update(s, "utf8").digest("hex"),
      aesEcbEncrypt: () => "",
    },
    emit: (topic, data) => {
      emitted.push({ topic, data });
    },
  };
  (globalThis as unknown as { host: CloudyHost }).host = mockHost;
}

beforeEach(() => {
  installMockHost("windows");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  signOut();
});

test("parseCookieToSession extracts uin, musickey, and loginType cleanly", () => {
  const s = parseCookieToSession("uin=o987654321; qqmusic_key=Q_H_L_ABC123; tmeLoginType=2");
  assert.ok(s);
  assert.equal(s.musicid, "987654321");
  assert.equal(s.musickey, "Q_H_L_ABC123");
  assert.equal(s.loginType, 2);

  const wx = parseCookieToSession("wxuin=11223344; qm_keyst=W_X_TOKEN999");
  assert.ok(wx);
  assert.equal(wx.musicid, "11223344");
  assert.equal(wx.loginType, 1);
  assert.equal(parseCookieToSession("invalid=1"), null);
});

test("importCookie stores session strictly in host.secrets (not storage) and parses VIP memberships", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("musicu.fcg")) {
      return new Response(
        JSON.stringify({
          code: 0,
          req_0: {
            code: 0,
            data: {
              info: {
                nick: "测试绿钻用户",
                headurl: "https://q.qlogo.cn/g?b=qq&nk=123456&s=100",
                vip: 1,
                vip_level: 8,
                vip_endtime: 1893456000,
                svip: 1,
                svip_level: 3,
              },
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("fcg_get_profile_homepage.fcg")) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            creator: {
              nick: "测试绿钻用户",
              encrypt_uin: "oK6kowS57i6s",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const acc = await importCookie({ text: "uin=o123456; qqmusic_key=Q_H_L_SECRET_TOKEN" });
  assert.equal(acc.id, "123456");
  assert.equal(acc.name, "测试绿钻用户");
  assert.ok(secretsMap.has("qq.session.v1"), "session must live in host.secrets");
  assert.ok(
    !JSON.stringify([...storageMap.entries()]).includes("Q_H_L_SECRET_TOKEN"),
    "musickey must never leak into host.storage",
  );

  const plans = await memberships();
  assert.equal(plans.length, 2);
  assert.equal(plans[0].id, "svip");
  assert.equal(plans[1].id, "vip");
  assert.equal(plans[1].level, 8);

  const diag = await action({ key: "checkStatus" });
  assert.match(diag, /测试绿钻用户/);
  assert.match(diag, /超级会员/);
  assert.match(diag, /绿钻豪华版/);

  const current = await account();
  assert.equal(current?.id, "123456");

  // Setting empty cookie signs out cleanly
  await setSetting({ key: "cookie", value: "" });
  assert.equal(readSession(), null);
  assert.ok(emitted.some((e) => e.topic === "accountChanged"));
});

test("web signIn uses host.webSignIn and emits accountChanged", async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        code: 0,
        req_0: { code: 0, data: { info: { nick: "网页登录用户", encryptUin: "enc123" } } },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  const acc = await signIn({ method: "web" });
  assert.equal(acc.id, "123456789");
  assert.equal(acc.name, "网页登录用户");
  assert.ok(prompts.length >= 1);
  assert.ok(emitted.some((e) => e.topic === "accountChanged"));
});

test("playback helpers reject encrypted/trial purls and honor avoid hosts", () => {
  assert.equal(isEncryptedOrTrialPurl("RS0100123.mp3"), true);
  assert.equal(isEncryptedOrTrialPurl("RS0200123.mp3"), true);
  assert.equal(isEncryptedOrTrialPurl("F000123.mflac?vkey=1"), true);
  assert.equal(isEncryptedOrTrialPurl("O600123.mgg?vkey=1"), true);
  assert.equal(isEncryptedOrTrialPurl("F000123.flac?vkey=1"), false);
  assert.equal(inferAudioType("F000123.flac?vkey=abc", "mp3"), "flac");
  assert.equal(inferAudioType("O600123.ogg?vkey=abc", "mp3"), "ogg");

  const ordered = orderStreamHosts(
    ["http://dl.stream.qqmusic.qq.com/", "https://isure.stream.qqmusic.qq.com/"],
    ["dl.stream.qqmusic.qq.com"],
  );
  assert.equal(ordered[0], "https://isure.stream.qqmusic.qq.com/");
  assert.equal(ordered[1], "https://dl.stream.qqmusic.qq.com/");

  const oggFirst = qualityLadder("higher", true);
  assert.equal(oggFirst[0].prefix, "O600");
  const mp3First = qualityLadder("exhigh", false);
  assert.equal(mp3First[0].prefix, "M800");
});

test("stream verifies fLaC header and falls back to 320k MP3 when FLAC returns encrypted bytes", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("musicu.fcg") && url.includes("sign=zzc")) {
      const parsed = new URL(url);
      const dataParam = JSON.parse(parsed.searchParams.get("data") || "{}") as {
        req_0?: { param?: { filename?: string[] } };
      };
      const filename = dataParam.req_0?.param?.filename?.[0] || "";
      return new Response(
        JSON.stringify({
          code: 0,
          req_0: {
            code: 0,
            data: {
              sip: ["https://isure.stream.qqmusic.qq.com/"],
              midurlinfo: [{ songmid: "0039MnYb0qxYhV", purl: `${filename}?vkey=TEST` }],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes(".flac")) {
      // Simulate non-fLaC (encrypted) bytes -> must be rejected!
      return new Response(new Uint8Array([0x00, 0x11, 0x22, 0x33]), { status: 206 });
    }
    if (url.includes(".ogg")) {
      return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x00]), { status: 206 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const s = await stream({
    id: "0039MnYb0qxYhV",
    quality: "lossless",
    extra: {
      songId: "97773",
      mediaMid: "003Qui1q2u1Zho",
      size128: 4_000_000,
      size320: 10_000_000,
      sizeFlac: 55_000_000,
      gain: -7.6,
      peak: 0.94,
    },
  });
  assert.equal(s.type, "mp3");
  assert.equal(s.quality, "exhigh");
  assert.match(s.url, /M8000039MnYb0qxYhV003Qui1q2u1Zho\.mp3/);
  assert.equal(s.gain, -7.6);
  assert.equal(s.peak, 0.94);
});

test("parseSetCookieMap preserves graph.qq.com cookies when qq.com clears them in the same response", () => {
  const headers = new Headers();
  headers.append("Set-Cookie", "p_uin=o123456; PATH=/; DOMAIN=graph.qq.com;");
  headers.append("Set-Cookie", "p_skey=TEST_PSKEY_XYZ; PATH=/; DOMAIN=graph.qq.com;");
  headers.append("Set-Cookie", "pt_oauth_token=TEST_OAUTH_TOK; PATH=/; DOMAIN=graph.qq.com;");
  headers.append(
    "Set-Cookie",
    "p_uin=; EXPIRES=Fri, 02-Jan-1970 00:00:00 GMT; PATH=/; DOMAIN=qq.com;",
  );
  headers.append("Set-Cookie", "p_skey=; MAX-AGE=0; PATH=/; DOMAIN=qq.com;");
  headers.append("Set-Cookie", "pt_oauth_token=; PATH=/; DOMAIN=qq.com;");
  const res = new Response(null, { status: 302, headers });
  const map = parseSetCookieMap(res, "graph.qq.com");
  assert.equal(map.p_uin, "o123456");
  assert.equal(map.p_skey, "TEST_PSKEY_XYZ");
  assert.equal(map.pt_oauth_token, "TEST_OAUTH_TOK");
});

test("verifyPlainHeader stops after first 4 bytes when CDN ignores Range and refuses unbounded non-streaming bodies", async () => {
  let chunksPulled = 0;
  let canceled = false;
  globalThis.fetch = (async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        if (chunksPulled === 1) {
          controller.enqueue(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00]));
        } else if (chunksPulled < 100) {
          controller.enqueue(new Uint8Array(65536));
        } else {
          controller.close();
        }
      },
      cancel() {
        canceled = true;
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "Content-Length": "6553600" },
    });
  }) as typeof fetch;

  const ok = await verifyPlainHeader("https://isure.stream.qqmusic.qq.com/F000TEST.flac", "flac");
  assert.equal(ok, true);
  assert.ok(
    chunksPulled <= 2,
    `expected stream to stop immediately, pulled ${chunksPulled} chunks`,
  );
  assert.equal(canceled, true, "must cancel stream immediately");

  // Non-streaming runtime fallback: huge Content-Length on 200 OK must NOT call arrayBuffer().
  let arrayBufferCalled = false;
  globalThis.fetch = (async () =>
    ({
      status: 200,
      body: null,
      headers: new Headers({ "Content-Length": "45000000" }),
      arrayBuffer: async () => {
        arrayBufferCalled = true;
        throw new Error("should never buffer a 45 MB response");
      },
    }) as unknown as Response) as typeof fetch;

  const rejected = await verifyPlainHeader(
    "https://isure.stream.qqmusic.qq.com/F000HUGE.flac",
    "flac",
  );
  assert.equal(rejected, false);
  assert.equal(arrayBufferCalled, false);
});
