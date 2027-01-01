import {
  aes128CbcEncrypt,
  bytesToBase64,
  hash33,
  md5Hex,
  randomDigits,
  randomHex,
  randomUUID,
  rsaPkcs1EncryptBase64,
  utf8Encode,
} from "./crypto.js";
import {
  ANDROID_UA,
  MUSICU_URL,
  PluginError,
  REFERER,
  WEB_UA,
  cgi,
  fail,
  musicu,
  parseSetCookieMap,
  sleep,
  toQuery,
} from "./http.js";
import { normalizeImageUrl } from "./models.js";
import {
  accountFromProfile,
  buildAuthComm,
  buildSessionCookie,
  bumpGeneration,
  clearSession,
  currentGeneration,
  emitAccountChanged,
  getLoginStatus,
  isSameSession,
  keepAliveSession,
  normalizeSession,
  parseCookieToSession,
  readCachedProfile,
  readSession,
  refreshSessionToken,
  saveCachedProfile,
  saveSession,
  sessionExpiresAt,
  setLoginStatus,
  wechatDeviceComm,
  type CachedProfile,
} from "./session.js";
import type { Account, CallArg, MemberPlan, QQSession, WeChatDevice } from "./types.js";

const QQ_PTLOGIN_HOST = "https://xui.ptlogin2.qq.com";
const QQ_CHECK_SIG_HOST = "ssl.ptlogin2.graph.qq.com";
const QQ_LOGIN_JUMP_URL = "https://graph.qq.com/oauth2.0/login_jump";
const QQ_AUTHORIZE_URL = "https://graph.qq.com/oauth2.0/authorize";
const QQ_REDIRECT_URL = "https://y.qq.com/portal/wx_redirect.html";
const QQ_APPID = "100497308";

const WX_APPID = "wx48db31d50e334801";
const WX_CONNECT_URL = "https://open.weixin.qq.com/connect/qrconnect";
const WX_POLL_URL = "https://lp.open.weixin.qq.com/connect/l/qrconnect";
const QIMEI_RSA_MOD =
  "c4231830a2eb5fc2827170641e79d80fec51bda9a22e4b4ab37d1f205a4ae44d928cda25879f66a3429051663312a127faf8a246bdaaf63918417e90d7c95b5908aa6a2d0f852e4a6770294a548ac1c2fe8f1f252fb826f4ac86ab9a00e7ce47d002a56e7c4b51eb889acc60ca6adbc9f72e81f4d31b1dd7464805264530ab1d";

type AnyRec = Record<string, unknown>;

function firstNonEmpty(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function defaultAvatar(uin: string): string {
  return uin ? `https://q.qlogo.cn/g?b=qq&nk=${encodeURIComponent(uin)}&s=100` : "";
}

function parseTrustedUrl(raw: string, hostName: string, pathname: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("QQ 登录跳转地址格式无效");
  }
  if (
    u.protocol !== "https:" ||
    u.host !== hostName ||
    u.pathname !== pathname ||
    u.username ||
    u.password ||
    u.hash
  ) {
    throw new Error(`QQ 登录跳转地址不受信任 (${u.host}${u.pathname})`);
  }
  return u;
}

function parsePtuiCB(body: string): string[] {
  const wrapper = /^\s*ptuiCB\(([\s\S]*)\)\s*;?\s*$/.exec(body);
  if (!wrapper) throw new Error("QQ 二维码轮询响应格式异常");
  let rest = wrapper[1].trim();
  const values: string[] = [];
  while (rest) {
    const m = /^'((?:[^'\\\r\n]|\\(?:['\\nrt]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}))*)'\s*/.exec(rest);
    if (!m) throw new Error("QQ 二维码轮询字段格式异常");
    values.push(
      m[1].replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|['\\nrt])/g, (_, seq: string) => {
        if (seq[0] === "x" || seq[0] === "u")
          return String.fromCharCode(parseInt(seq.slice(1), 16));
        return ({ n: "\n", r: "\r", t: "\t" } as Record<string, string>)[seq] ?? seq;
      }),
    );
    rest = rest.slice(m[0].length);
    if (!rest) break;
    if (rest[0] !== "," || values.length >= 7 || !rest.slice(1).trim()) {
      throw new Error("QQ 二维码轮询参数异常");
    }
    rest = rest.slice(1).trim();
  }
  if (values.length < 6) throw new Error("QQ 二维码轮询返回字段不足");
  return values;
}

function parseMembershipsFromInfo(info: AnyRec, creator?: AnyRec): MemberPlan[] {
  const plans: MemberPlan[] = [];
  const nowMs = Date.now();

  const svipFlag = Number(info.svip ?? info.super_vip ?? info.is_svip ?? 0);
  const svipLevel = Number(info.svip_level ?? info.super_vip_level ?? 0);
  const svipEnd = Number(info.svip_endtime ?? info.svip_expire_time ?? 0);
  const svipExpires = svipEnd > 0 ? (svipEnd < 1e12 ? svipEnd * 1000 : svipEnd) : 0;

  const vipFlag = Number(info.vip ?? info.greenvip ?? info.is_vip ?? creator?.vip_type ?? 0);
  const vipLevel = Number(info.vip_level ?? info.green_level ?? info.level ?? 0);
  const vipEnd = Number(info.vip_endtime ?? info.vip_expire_time ?? 0);
  const vipExpires = vipEnd > 0 ? (vipEnd < 1e12 ? vipEnd * 1000 : vipEnd) : 0;

  const lvInfo = Array.isArray(creator?.lvinfo) ? (creator.lvinfo as AnyRec[]) : [];
  let lvHasSvip = false;
  let lvHasVip = false;
  for (const item of lvInfo) {
    const icon = String(item.iconurl ?? item.icon ?? "").toLowerCase();
    if (icon.includes("svip") || icon.includes("super")) lvHasSvip = true;
    else if (icon.includes("vip") || icon.includes("green")) lvHasVip = true;
  }

  if (svipFlag > 0 || svipLevel > 0 || lvHasSvip || svipExpires > nowMs) {
    plans.push({
      id: "svip",
      name: "超级会员",
      level: svipLevel || vipLevel || undefined,
      color: "#ecca90",
      expires: svipExpires || undefined,
    });
  }
  if (vipFlag > 0 || vipLevel > 0 || lvHasVip || vipExpires > nowMs) {
    plans.push({
      id: "vip",
      name: "绿钻豪华版",
      level: vipLevel || undefined,
      color: "#1db954",
      expires: vipExpires || undefined,
    });
  }
  return plans;
}

export async function fetchProfile(
  session: QQSession,
  signal?: AbortSignal,
): Promise<CachedProfile> {
  let nick = session.nick || "";
  let imageUrl = normalizeImageUrl(session.logo);
  let encryptUin = session.encryptUin || "";
  let memberships: MemberPlan[] = [];
  let infoObj: AnyRec = {};
  let creatorObj: AnyRec | undefined;

  // Tier 1: GetLoginUserInfo
  try {
    const data = await musicu<AnyRec>(
      "music.UserInfo.userInfoServer",
      "GetLoginUserInfo",
      {},
      { session, signal, android: true },
    );
    const info = (data.info && typeof data.info === "object" ? data.info : {}) as AnyRec;
    const creator = (
      data.creator && typeof data.creator === "object" ? data.creator : {}
    ) as AnyRec;
    infoObj = info;
    const n = firstNonEmpty(info.nick, info.nickname, data.nick, data.nickname, creator.nick);
    if (n && n !== session.musicid) nick = n;
    const pic = normalizeImageUrl(
      firstNonEmpty(
        info.headurl,
        info.logo,
        info.headpic,
        data.headurl,
        data.logo,
        creator.headpic,
      ),
    );
    if (pic) imageUrl = pic;
    const eu = firstNonEmpty(info.encryptUin, data.encryptUin, creator.encrypt_uin);
    if (eu) encryptUin = eu;
  } catch (err) {
    if (
      err instanceof PluginError &&
      err.qqGlobalCode === 0 &&
      (err.qqCode === 1000 || err.qqCode === 104400 || err.qqCode === 104401)
    ) {
      throw err;
    }
  }

  // Tier 2: profile homepage CGI (provides encrypt_uin and VIP badges reliably)
  if (!nick || !imageUrl || !encryptUin || memberships.length === 0) {
    try {
      const gtk = hash33(session.musickey, 5381);
      const body = await cgi<AnyRec>(
        "/rsc/fcgi-bin/fcg_get_profile_homepage.fcg",
        {
          cid: 205360838,
          ct: 20,
          cv: 4747474,
          reqfrom: 1,
          reqtype: 0,
          g_tk: gtk,
          userid: session.musicid,
        },
        { host: "c6.y.qq.com", session, signal },
      );
      const data = (body.data && typeof body.data === "object" ? body.data : {}) as AnyRec;
      const creator = (
        data.creator && typeof data.creator === "object" ? data.creator : {}
      ) as AnyRec;
      creatorObj = creator;
      if (!nick) {
        const n = firstNonEmpty(creator.nick);
        if (n && n !== session.musicid) nick = n;
      }
      if (!imageUrl) {
        const pic = normalizeImageUrl(firstNonEmpty(creator.headpic, creator.headurl));
        if (pic) imageUrl = pic;
      }
      if (!encryptUin) {
        encryptUin = firstNonEmpty(creator.encrypt_uin);
      }
    } catch {
      // Optional enrichment; keep Tier 1 results.
    }
  }

  memberships = parseMembershipsFromInfo(infoObj, creatorObj);
  if (!imageUrl) imageUrl = defaultAvatar(session.musicid);

  const profile: CachedProfile = {
    id: session.musicid,
    name: nick || `QQ ${session.musicid}`,
    imageUrl,
    ...(encryptUin ? { encryptUin } : {}),
    memberships,
  };
  saveCachedProfile(profile);
  if (encryptUin && !session.encryptUin) {
    saveSession({ ...session, encryptUin, nick: profile.name, logo: imageUrl });
  }
  return profile;
}

export async function ensureEncryptUin(session: QQSession, signal?: AbortSignal): Promise<string> {
  if (session.encryptUin) return session.encryptUin;
  const cached = readCachedProfile();
  if (cached?.id === session.musicid && cached.encryptUin) return cached.encryptUin;
  const profile = await fetchProfile(session, signal);
  if (!profile.encryptUin) {
    fail("unavailable", "未能获取 QQ 音乐账号加密标识 (encryptUin)");
  }
  return profile.encryptUin;
}

async function signInQQ(signal: AbortSignal | undefined, gen: number): Promise<QQSession> {
  const ensureActive = () => {
    if (gen !== currentGeneration() || signal?.aborted) throw new Error("登录已取消");
  };

  const qrUrl = `${QQ_PTLOGIN_HOST}/ssl/ptqrshow?${toQuery({
    appid: 716027609,
    e: 2,
    l: "M",
    s: 3,
    d: 72,
    v: 4,
    t: Math.random(),
    daid: 383,
    pt_3rd_aid: QQ_APPID,
    u1: QQ_LOGIN_JUMP_URL,
  })}`;
  const showRes = await fetch(qrUrl, {
    method: "GET",
    redirect: "manual",
    headers: { "User-Agent": WEB_UA },
    signal,
  });
  ensureActive();
  if (!showRes.ok) throw new Error(`获取 QQ 二维码失败: HTTP ${showRes.status}`);
  const showCookies = parseSetCookieMap(showRes, "ptlogin2.qq.com");
  const qrsig = showCookies.qrsig || "";
  if (!qrsig) throw new Error("QQ 登录响应缺少 qrsig");
  const pngBytes = new Uint8Array(await showRes.arrayBuffer());
  if (
    pngBytes.length < 8 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    throw new Error("QQ 二维码图片格式无效");
  }

  const qrImage = `data:image/png;base64,${bytesToBase64(pngBytes)}`;
  setLoginStatus("等待 QQ 扫码登录");
  host.signInPrompt({ qrImage, text: "请使用手机 QQ 扫码登录 QQ 音乐" });

  const ptqrtoken = String(hash33(qrsig, 0));
  const deadline = Date.now() + 180_000;
  let callbackUrl = "";
  let notifiedScanned = false;

  while (Date.now() < deadline) {
    ensureActive();
    const pollUrl = `${QQ_PTLOGIN_HOST}/ssl/ptqrlogin?${toQuery({
      u1: QQ_LOGIN_JUMP_URL,
      from_ui: 1,
      aid: 716027609,
      daid: 383,
      pt_3rd_aid: QQ_APPID,
      ptqrtoken,
    })}`;
    const pollRes = await fetch(pollUrl, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": WEB_UA, Cookie: `qrsig=${qrsig}` },
      signal,
    });
    ensureActive();
    if (!pollRes.ok) {
      await sleep(1500, signal);
      continue;
    }
    const text = await pollRes.text();
    const args = parsePtuiCB(text);
    const code = args[0];
    if (code === "0") {
      callbackUrl = args[2] || "";
      break;
    }
    if (code === "65") {
      setLoginStatus("QQ 二维码已过期");
      throw new Error("QQ 登录二维码已过期，请重新扫码");
    }
    if (code === "67" && !notifiedScanned) {
      notifiedScanned = true;
      const nick = args[5] || undefined;
      setLoginStatus("QQ 已扫码，等待手机端确认");
      host.signInPrompt({
        scanned: true,
        name: nick,
        text: "已扫码，请在手机 QQ 点击确认登录",
      });
    } else if (code !== "66" && code !== "67") {
      throw new Error(`QQ 扫码状态异常 (${code})`);
    }
    await sleep(1500, signal);
  }
  if (!callbackUrl) throw new Error("QQ 登录二维码已超时");

  const checkSigUrl = parseTrustedUrl(callbackUrl, QQ_CHECK_SIG_HOST, "/check_sig");
  const r1 = await fetch(checkSigUrl.href, {
    method: "GET",
    redirect: "manual",
    headers: { "User-Agent": WEB_UA },
    signal,
  });
  ensureActive();
  if (r1.status !== 302) throw new Error(`QQ check_sig 返回异常: HTTP ${r1.status}`);
  const jumpUrl = parseTrustedUrl(
    r1.headers.get("location") || "",
    "graph.qq.com",
    "/oauth2.0/login_jump",
  );
  const gCookies = parseSetCookieMap(r1, "graph.qq.com");
  const pUin = gCookies.p_uin || "";
  const pSkey = gCookies.p_skey || "";
  const ptOAuthToken = gCookies.pt_oauth_token || "";
  if (!pUin || !pSkey || !ptOAuthToken) {
    const missing = [
      !pUin ? "p_uin" : "",
      !pSkey ? "p_skey" : "",
      !ptOAuthToken ? "pt_oauth_token" : "",
    ]
      .filter(Boolean)
      .join("/");
    throw new Error(`QQ 授权缺少必要 Cookie (${missing})`);
  }
  const graphCookie = `p_uin=${pUin}; p_skey=${pSkey}; pt_oauth_token=${ptOAuthToken}`;

  const r2 = await fetch(jumpUrl.href, {
    method: "GET",
    redirect: "manual",
    headers: { "User-Agent": WEB_UA, Cookie: graphCookie },
    signal,
  });
  ensureActive();
  if (r2.status !== 200) throw new Error(`QQ login_jump 返回异常: HTTP ${r2.status}`);

  const state = randomHex(16);
  const form = toQuery({
    response_type: "code",
    client_id: QQ_APPID,
    redirect_uri: `${QQ_REDIRECT_URL}?login_type=1&surl=https://y.qq.com/`,
    scope: "get_user_info,get_app_friends",
    state,
    switch: "",
    from_ptlogin: 1,
    src: 1,
    update_auth: 1,
    openapi: "1010_1030",
    g_tk: hash33(pSkey, 5381),
    auth_time: Date.now(),
    ui: randomUUID(),
  });
  const r3 = await fetch(QQ_AUTHORIZE_URL, {
    method: "POST",
    redirect: "manual",
    headers: {
      "User-Agent": WEB_UA,
      Cookie: graphCookie,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form,
    signal,
  });
  ensureActive();
  if (r3.status !== 302) throw new Error(`QQ authorize 返回异常: HTTP ${r3.status}`);
  const redirectBack = parseTrustedUrl(
    r3.headers.get("location") || "",
    "y.qq.com",
    "/portal/wx_redirect.html",
  );
  const gotState = redirectBack.searchParams.get("state") || "";
  const authCode = redirectBack.searchParams.get("code") || "";
  if (gotState !== state || !/^[0-9a-fA-F]{32}$/.test(authCode)) {
    throw new Error("QQ 授权码校验失败");
  }

  const loginRes = await fetch(MUSICU_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Referer: REFERER,
      Origin: "https://y.qq.com",
      "User-Agent": WEB_UA,
    },
    body: JSON.stringify({
      comm: { g_tk: 5381, platform: "yqq", ct: 24, cv: 0 },
      req: {
        module: "QQConnectLogin.LoginServer",
        method: "QQLogin",
        param: { code: authCode },
      },
    }),
    signal,
  });
  ensureActive();
  if (!loginRes.ok) throw new Error(`QQ 音乐换取登录凭据失败: HTTP ${loginRes.status}`);
  const loginBody = (await loginRes.json()) as {
    code?: number;
    req?: { code?: number; subcode?: number; data?: AnyRec };
  };
  if (loginBody.code !== 0 || !loginBody.req || loginBody.req.code !== 0 || loginBody.req.subcode) {
    throw new Error(`QQ 音乐拒绝 QQ 扫码登录 (${loginBody.code}/${loginBody.req?.code ?? "?"})`);
  }
  const session = normalizeSession({
    ...loginBody.req.data,
    loginType: 2,
    channel: "QQ 扫码",
  });
  if (!session) throw new Error("QQ 音乐未返回有效登录密钥");
  return session;
}

function createWeChatDevice(): WeChatDevice {
  const androidId = randomHex(8);
  const openUdid = randomHex(16);
  const base = randomDigits(14);
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let n = Number(base[i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  const imei = base + String((10 - (sum % 10)) % 10);
  return { androidId, openUdid, imei, qimei: "", qimei36: "", uid: "", sid: "" };
}

function buildQimeiEnvelope(
  d: WeChatDevice,
  now: Date,
): { body: string; headers: Record<string, string> } {
  const appKey = "0AND0HD6FE4HY80F";
  const aesKey = randomHex(8);
  const nonce = randomHex(8);
  const first = randomDigits(6);
  const second = randomDigits(9);
  const month = now.toISOString().slice(0, 7);
  const dated = new Set([1, 2, 13, 14, 17, 18, 21, 22, 25, 26, 29, 30, 33, 34, 37, 38]);
  let beacon = "";
  for (let i = 1; i <= 40; i++) {
    const val =
      i === 3
        ? "0000000000000000"
        : i === 4
          ? aesKey.replace(/0/g, "1")
          : dated.has(i)
            ? `${month}-01${first}.${second}`
            : randomDigits(4);
    beacon += `k${i}:${val};`;
  }
  const reserved = {
    harmony: "0",
    clone: "0",
    containe: "",
    oz: "UhYmelwouA+V2nPWbOvLTgN2/m8jwGB+yUB5v9tysQg=",
    oo: "Xecjt+9S1+f8Pz2VLSxgpw==",
    kelong: "0",
    uptimes: new Date(now.getTime() - 3_600_000).toISOString().slice(0, 19).replace("T", " "),
    multiUser: "0",
    bod: "Xiaomi",
    dv: "sagit",
    firstLevel: "",
    manufact: "Xiaomi",
    name: "MI 6",
    host: "se.infra",
    kernel: "Linux 5.4.0-54-generic (android-build@google.com)",
  };
  const payload = {
    androidId: d.androidId,
    platformId: 1,
    appKey,
    appVersion: "14.9.0.8",
    beaconIdSrc: beacon,
    brand: "Xiaomi",
    channelId: "10003505",
    cid: "",
    imei: d.imei,
    imsi: "",
    mac: "",
    model: "MI 6",
    networkType: "unknown",
    oaid: "",
    osVersion: "Android 10,level 29",
    qimei: "",
    qimei36: "",
    sdkVersion: "1.2.13.6",
    targetSdkVersion: "33",
    audit: "",
    userId: "{}",
    packageId: "com.tencent.qqmusic",
    deviceType: "Phone",
    sdkName: "",
    reserved: JSON.stringify(reserved),
  };
  const wrapped = rsaPkcs1EncryptBase64(QIMEI_RSA_MOD, aesKey);
  const params = bytesToBase64(
    aes128CbcEncrypt(utf8Encode(aesKey), utf8Encode(JSON.stringify(payload))),
  );
  const time = String(Math.floor(now.getTime() / 1000));
  const extra = JSON.stringify({ appKey });
  const sign = md5Hex(`${wrapped}${params}${time}000${nonce}ZdJqM15EeO2zWc08${extra}`);
  return {
    body: JSON.stringify({
      app: 0,
      os: 1,
      qimeiParams: { key: wrapped, params, time, nonce, sign, extra },
    }),
    headers: {
      Method: "GetQimei",
      Service: "trpc.tme_datasvr.qimeiproxy.QimeiProxy",
      Appid: "qimei_qq_android",
      Sign: md5Hex(`qimei_qq_androidpzAuCmaFAaFaHrdakPjLIEqKrGnSOOvH${time}`),
      Timestamp: time,
      "Content-Type": "application/json",
      "User-Agent": "QQMusic",
    },
  };
}

function parseMaybeJson(value: unknown): AnyRec {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as AnyRec) : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as AnyRec) : {};
}

async function signInWeChat(signal: AbortSignal | undefined, gen: number): Promise<QQSession> {
  const ensureActive = () => {
    if (gen !== currentGeneration() || signal?.aborted) throw new Error("登录已取消");
  };

  host.signInPrompt({ text: "正在准备微信登录二维码…" });
  const d = createWeChatDevice();
  let now = new Date();
  for (let attempt = 0; attempt < 2; attempt++) {
    ensureActive();
    const env = buildQimeiEnvelope(d, now);
    const res = await fetch("https://api.tencentmusic.com/tme/trpc/proxy", {
      method: "POST",
      headers: env.headers,
      body: env.body,
      signal,
    });
    if (!res.ok) throw new Error(`初始化微信设备标识失败: HTTP ${res.status}`);
    const outer = parseMaybeJson(await res.json());
    const inner = parseMaybeJson(outer.data);
    const data = parseMaybeJson(inner.data);
    if (data.q16 && data.q36) {
      d.qimei = String(data.q16);
      d.qimei36 = String(data.q36);
      break;
    }
    const serverDate = Date.parse(res.headers.get("date") || "");
    if (
      attempt === 0 &&
      Number.isFinite(serverDate) &&
      Math.abs(now.getTime() - serverDate) > 60_000
    ) {
      now = new Date(serverDate);
      continue;
    }
    throw new Error("未能获取 QQ 音乐设备标识 (QIMEI)");
  }

  ensureActive();
  const sessRes = await fetch(MUSICU_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": ANDROID_UA,
      Referer: REFERER,
    },
    body: JSON.stringify({
      comm: wechatDeviceComm(d),
      req_0: {
        module: "music.getSession.session",
        method: "GetSession",
        param: { uid: "", vkey: 0, caller: 0 },
      },
    }),
    signal,
  });
  if (!sessRes.ok) throw new Error(`初始化设备会话失败: HTTP ${sessRes.status}`);
  const sessBody = (await sessRes.json()) as {
    code?: number;
    req_0?: { code?: number; data?: { session?: { uid?: unknown; sid?: unknown } } };
  };
  const ds = sessBody?.req_0?.data?.session;
  if (sessBody?.code !== 0 || sessBody?.req_0?.code !== 0 || !ds?.uid || !ds?.sid) {
    throw new Error("获取 QQ 音乐设备会话失败");
  }
  d.uid = String(ds.uid);
  d.sid = String(ds.sid);

  const pageUrl = `${WX_CONNECT_URL}?${toQuery({
    appid: WX_APPID,
    redirect_uri: "https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/",
    response_type: "code",
    scope: "snsapi_login",
    state: "STATE",
    href: "https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css#wechat_redirect",
  })}`;
  const pageRes = await fetch(pageUrl, {
    method: "GET",
    headers: { "User-Agent": WEB_UA },
    signal,
  });
  ensureActive();
  if (!pageRes.ok) throw new Error(`获取微信登录页失败: HTTP ${pageRes.status}`);
  const wxCookies = parseSetCookieMap(pageRes);
  const wxCookieHeader = Object.entries(wxCookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const pageText = await pageRes.text();
  const uuidMatch = /(?:uuid=|\/connect\/qrcode\/)([A-Za-z0-9_-]+)/.exec(pageText);
  if (!uuidMatch) throw new Error("未能解析微信登录二维码 UUID");
  const uuid = uuidMatch[1];

  const qrRes = await fetch(`https://open.weixin.qq.com/connect/qrcode/${uuid}`, {
    method: "GET",
    headers: {
      "User-Agent": WEB_UA,
      Referer: WX_CONNECT_URL,
      ...(wxCookieHeader ? { Cookie: wxCookieHeader } : {}),
    },
    signal,
  });
  ensureActive();
  if (!qrRes.ok) throw new Error(`获取微信二维码图片失败: HTTP ${qrRes.status}`);
  const qrBytes = new Uint8Array(await qrRes.arrayBuffer());
  const isJpeg = qrBytes[0] === 0xff && qrBytes[1] === 0xd8;
  const mime = isJpeg ? "image/jpeg" : "image/png";
  const qrImage = `data:${mime};base64,${bytesToBase64(qrBytes)}`;

  setLoginStatus("等待微信扫码登录");
  host.signInPrompt({ qrImage, text: "请使用微信扫码登录 QQ 音乐" });

  let scanned = false;
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    ensureActive();
    const pollQuery: Record<string, string> = { uuid, _: String(Date.now()) };
    if (scanned) pollQuery.last = "404";
    const pollRes = await fetch(`${WX_POLL_URL}?${toQuery(pollQuery)}`, {
      method: "GET",
      headers: {
        "User-Agent": WEB_UA,
        Referer: "https://open.weixin.qq.com/",
        ...(wxCookieHeader ? { Cookie: wxCookieHeader } : {}),
      },
      signal,
    });
    ensureActive();
    if (!pollRes.ok) {
      await sleep(1000, signal);
      continue;
    }
    const pollText = await pollRes.text();
    const m = /window\.wx_errcode\s*=\s*(\d+)\s*;\s*window\.wx_code\s*=\s*'([^'\r\n]*)'/.exec(
      pollText,
    );
    if (!m) {
      await sleep(1000, signal);
      continue;
    }
    const errcode = m[1];
    const wxcode = m[2];
    if (errcode === "402" || errcode === "403") {
      setLoginStatus("微信扫码已过期或取消");
      throw new Error("微信登录二维码已过期或被取消");
    }
    if (errcode === "404" && !scanned) {
      scanned = true;
      setLoginStatus("微信已扫码，等待确认");
      host.signInPrompt({ scanned: true, text: "已扫码，请在微信上点击确认登录" });
    } else if (errcode === "405") {
      if (!wxcode) throw new Error("微信登录未返回授权码");
      const exRes = await fetch(MUSICU_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": ANDROID_UA,
          Referer: REFERER,
        },
        body: JSON.stringify({
          comm: { ...wechatDeviceComm(d), tmeLoginType: 1 },
          req: {
            module: "music.login.LoginServer",
            method: "Login",
            param: { code: wxcode, strAppid: WX_APPID },
          },
        }),
        signal,
      });
      ensureActive();
      if (!exRes.ok) throw new Error(`微信换取 QQ 音乐凭据失败: HTTP ${exRes.status}`);
      const exBody = (await exRes.json()) as {
        code?: number;
        req?: { code?: number; subcode?: number; data?: AnyRec };
      };
      if (exBody.code !== 0 || !exBody.req || exBody.req.code !== 0 || exBody.req.subcode) {
        const tip =
          typeof exBody.req?.data?.errtip === "string" ? ` ${exBody.req.data.errtip}` : "";
        throw new Error(
          `QQ 音乐拒绝微信登录 (${exBody.code}/${exBody.req?.code ?? "?"}/${exBody.req?.subcode ?? 0})${tip}`,
        );
      }
      const session = normalizeSession({
        ...exBody.req.data,
        loginType: 1,
        device: d,
        channel: "微信扫码",
      });
      if (!session) throw new Error("微信登录未返回有效 QQ 音乐凭据");
      return session;
    } else if (errcode !== "404" && errcode !== "408") {
      throw new Error(`微信扫码返回未知状态 (${errcode})`);
    }
    await sleep(1000, signal);
  }
  throw new Error("微信登录二维码已超时");
}

async function signInWeb(signal: AbortSignal | undefined, gen: number): Promise<QQSession> {
  if (typeof host.webSignIn !== "function") {
    fail("unsupported", "当前客户端不支持网页登录窗口");
  }
  setLoginStatus("等待网页登录");
  host.signInPrompt({ text: "请在弹出的 QQ 音乐网页中完成 QQ 或微信登录" });
  const result = await host.webSignIn({
    url: "https://y.qq.com/",
    cookiesOf: "https://u.y.qq.com/cgi-bin/musicu.fcg",
    until: ["qqmusic_key"],
    userAgent: WEB_UA,
  });
  if (gen !== currentGeneration() || signal?.aborted) throw new Error("登录已取消");
  const session = parseCookieToSession(result?.cookie || "", "网页登录");
  if (!session) throw new Error("网页登录未获取到有效 uin/qqmusic_key");
  return session;
}

export async function signIn({
  method,
  signal,
}: CallArg<{ method?: string }> = {}): Promise<Account> {
  const gen = bumpGeneration();
  const mode = String(method || "qq")
    .trim()
    .toLowerCase();
  let session: QQSession;
  if (mode === "wechat" || mode === "wx") {
    session = await signInWeChat(signal, gen);
  } else if (mode === "web") {
    session = await signInWeb(signal, gen);
  } else {
    session = await signInQQ(signal, gen);
  }

  if (gen !== currentGeneration() || signal?.aborted) {
    throw new Error("登录已取消");
  }
  saveSession(session);
  const profile = await fetchProfile(session, signal);
  if (gen !== currentGeneration() || signal?.aborted) {
    throw new Error("登录已取消");
  }
  setLoginStatus(`已登录：${profile.name} [${session.channel || mode}]`);
  emitAccountChanged();
  return accountFromProfile(session, profile);
}

export async function importCookie({ text, signal }: CallArg<{ text: string }>): Promise<Account> {
  const session = parseCookieToSession(text, "Cookie 导入");
  if (!session) {
    fail("refused", "Cookie 中缺少有效的 uin 与 qqmusic_key / qm_keyst");
  }
  const gen = bumpGeneration();
  const profile = await fetchProfile(session, signal);
  if (gen !== currentGeneration()) throw new Error("登录状态已变更");
  saveSession(session);
  setLoginStatus(`已登录：${profile.name} [Cookie 导入]`);
  emitAccountChanged();
  return accountFromProfile(session, profile);
}

export async function account({ signal }: CallArg = {}): Promise<Account | null> {
  const gen = currentGeneration();
  const session = await keepAliveSession(signal);
  if (!session) return null;
  const cached = readCachedProfile();

  try {
    const profile = await fetchProfile(session, signal);
    if (gen !== currentGeneration() || !isSameSession(session, readSession())) {
      return null;
    }
    return accountFromProfile(session, profile);
  } catch (err) {
    if (
      err instanceof PluginError &&
      err.qqGlobalCode === 0 &&
      (err.qqCode === 1000 || err.qqCode === 104400 || err.qqCode === 104401)
    ) {
      if (
        (session.refresh_token || session.refresh_key) &&
        (session.loginType !== 1 || session.device)
      ) {
        try {
          const refreshed = await refreshSessionToken(session, signal);
          if (gen === currentGeneration() && isSameSession(session, readSession())) {
            saveSession(refreshed);
            const profile = await fetchProfile(refreshed, signal);
            return accountFromProfile(refreshed, profile);
          }
        } catch {
          // Fall through to compatibility/expiry check.
        }
      }
      // QQ scan sessions occasionally return code 1000 on GetLoginUserInfo even while still valid.
      if (
        session.loginType === 2 &&
        err.qqCode === 1000 &&
        sessionExpiresAt(session) > Date.now() / 1000
      ) {
        return accountFromProfile(session, cached?.id === session.musicid ? cached : null);
      }
      if (gen === currentGeneration() && isSameSession(session, readSession())) {
        clearSession();
        setLoginStatus("登录已过期，请重新扫码登录");
      }
      return null;
    }
    if (cached?.id === session.musicid) {
      return accountFromProfile(session, cached);
    }
    return accountFromProfile(session, null);
  }
}

export function signOut(): void {
  bumpGeneration();
  clearSession();
  setLoginStatus("已退出登录");
  emitAccountChanged();
}

export async function memberships({ signal }: CallArg = {}): Promise<MemberPlan[]> {
  const session = await keepAliveSession(signal);
  if (!session) return [];
  const cached = readCachedProfile();
  if (
    cached?.id === session.musicid &&
    cached.memberships &&
    Date.now() - (cached.updatedAt || 0) < 300_000
  ) {
    return cached.memberships;
  }
  try {
    const profile = await fetchProfile(session, signal);
    return profile.memberships || [];
  } catch {
    return cached?.id === session.musicid ? cached.memberships || [] : [];
  }
}

export async function setSetting({
  key,
  value,
  signal,
}: CallArg<{ key: string; value: string }>): Promise<void> {
  if (key === "cookie") {
    const trimmed = String(value || "").trim();
    if (!trimmed) {
      signOut();
      return;
    }
    await importCookie({ text: trimmed, signal });
    return;
  }
  if (key === "preferOgg") {
    if (value !== "true" && value !== "false" && value !== "") {
      fail("refused", "preferOgg 必须是开关值");
    }
  }
}

export async function action({ key, signal }: CallArg<{ key: string }>): Promise<string> {
  if (key !== "checkStatus") {
    fail("unsupported", `未知操作：${key}`);
  }
  const session = readSession();
  if (!session) {
    const last = getLoginStatus();
    return last
      ? `未登录（${last}）`
      : "未登录 QQ 音乐，请在登录窗口使用 QQ / 微信扫码或网页登录。";
  }
  const expiresAt = sessionExpiresAt(session);
  const remainHours =
    expiresAt > 0 ? Math.max(0, Math.round((expiresAt - Date.now() / 1000) / 3600)) : -1;
  const canRefresh = Boolean(session.refresh_token || session.refresh_key);
  let liveState = "会话有效";
  let plansText = "普通用户";
  try {
    const profile = await fetchProfile(session, signal);
    if (profile.memberships && profile.memberships.length > 0) {
      plansText = profile.memberships
        .map((m) => (m.level ? `${m.name} Lv.${m.level}` : m.name))
        .join(" / ");
    }
    const modeLabel = session.channel || (session.loginType === 1 ? "微信" : "QQ");
    const ttlLabel = remainHours >= 0 ? `约 ${remainHours}h 后到期` : "网页/Cookie 凭据";
    return `账号：${profile.name} (${session.musicid}) | 渠道：${modeLabel} | 会员：${plansText} | 状态：${liveState}（${ttlLabel}，自动续期：${canRefresh ? "支持" : "无"}）`;
  } catch (err) {
    liveState = err instanceof Error ? err.message : String(err);
    return `账号：${session.musicid} | 状态异常：${liveState}`;
  }
}

export function buildAuthHeaders(session: QQSession): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Referer: REFERER,
    "User-Agent": ANDROID_UA,
    Cookie: buildSessionCookie(session),
  };
}

export { buildAuthComm };
