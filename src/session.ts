import type { Account, MemberPlan, QQSession, WeChatDevice } from "./types.js";

const SECRET_SESSION_KEY = "qq.session.v1";
const PROFILE_STORAGE_KEY = "qq.profile.v1";
const STATUS_STORAGE_KEY = "qq.login_status.v1";

const REFRESH_MARGIN_SEC = 24 * 60 * 60;
const REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
const MUSICU_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const ANDROID_UA = "QQMusic 14090008(android 10)";

export interface CachedProfile {
  id: string;
  name: string;
  imageUrl?: string;
  encryptUin?: string;
  memberships?: MemberPlan[];
  updatedAt?: number;
}

let generation = 0;
let memorySecret: string | undefined;
let refreshFlight: { key: string; gen: number; promise: Promise<QQSession | null> } | null = null;
let refreshCooldown: { key: string; gen: number; until: number } | null = null;

export function currentGeneration(): number {
  return generation;
}

export function bumpGeneration(): number {
  generation++;
  refreshFlight = null;
  refreshCooldown = null;
  return generation;
}

export function cleanNumericQQ(raw: unknown): string {
  const s = String(raw ?? "")
    .trim()
    .replace(/^[oO]+/, "");
  const digits = s.replace(/\D+/g, "");
  return digits && /[1-9]/.test(digits) ? digits : "";
}

export function parseCookieField(cookie: string, name: string): string {
  const parts = String(cookie || "").split(/[;\r\n]/);
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key.toLowerCase() === name.toLowerCase()) {
      return part
        .slice(idx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

export function parseCookieToSession(cookieText: string, channel = "Cookie"): QQSession | null {
  const raw = String(cookieText || "")
    .trim()
    .replace(/^cookie\s*:\s*/i, "");
  if (!raw) return null;
  const rawUin =
    parseCookieField(raw, "uin") ||
    parseCookieField(raw, "qqmusic_uin") ||
    parseCookieField(raw, "p_uin") ||
    parseCookieField(raw, "wxuin");
  const musicid = cleanNumericQQ(rawUin);
  const musickey = parseCookieField(raw, "qqmusic_key") || parseCookieField(raw, "qm_keyst");
  if (!musicid || !musickey || /[;\s]/.test(musickey)) return null;
  const rawType = Number(parseCookieField(raw, "tmeLoginType"));
  const loginType: 0 | 1 | 2 =
    rawType === 1 ? 1 : rawType === 2 ? 2 : musickey.startsWith("W_X") ? 1 : 2;
  const encryptUin =
    parseCookieField(raw, "euin") || parseCookieField(raw, "encryptUin") || undefined;
  return {
    musicid,
    musickey,
    loginType,
    encryptUin,
    channel,
  };
}

export function normalizeSession(value: unknown): QQSession | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  const musicid = cleanNumericQQ(obj.musicid ?? obj.str_musicid ?? obj.uin);
  const musickey = typeof obj.musickey === "string" ? obj.musickey.trim() : "";
  if (!musicid || !musickey || /[;\s]/.test(musickey)) return null;
  const rawType = Number(obj.loginType);
  const loginType: 0 | 1 | 2 = rawType === 1 ? 1 : rawType === 2 ? 2 : 0;
  const out: QQSession = { musicid, musickey, loginType };
  for (const field of [
    "nick",
    "logo",
    "encryptUin",
    "openid",
    "unionid",
    "refresh_token",
    "refresh_key",
    "channel",
  ] as const) {
    if (typeof obj[field] === "string" && obj[field]) {
      out[field] = obj[field] as string;
    }
  }
  for (const field of ["musickeyCreateTime", "keyExpiresIn"] as const) {
    const num = Number(obj[field]);
    if (Number.isSafeInteger(num) && num > 0) out[field] = num;
  }
  if (obj.device && typeof obj.device === "object") {
    out.device = obj.device as WeChatDevice;
  }
  return out;
}

export function readSession(): QQSession | null {
  let raw: string | undefined;
  try {
    if (typeof host !== "undefined" && host.secrets) {
      raw = host.secrets.get(SECRET_SESSION_KEY);
    } else {
      raw = memorySecret;
    }
  } catch {
    raw = memorySecret;
  }
  if (!raw) return null;
  try {
    return normalizeSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveSession(session: QQSession): void {
  const serialized = JSON.stringify(session);
  memorySecret = serialized;
  if (typeof host !== "undefined" && host.secrets) {
    host.secrets.set(SECRET_SESSION_KEY, serialized);
  }
}

export function clearSession(): void {
  memorySecret = undefined;
  if (typeof host !== "undefined" && host.secrets) {
    try {
      host.secrets.remove(SECRET_SESSION_KEY);
    } catch {
      // Ignore missing key on logout.
    }
  }
  if (typeof host !== "undefined" && host.storage) {
    try {
      host.storage.remove(PROFILE_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors.
    }
  }
}

export function readCachedProfile(): CachedProfile | null {
  if (typeof host === "undefined" || !host.storage) return null;
  const val = host.storage.get(PROFILE_STORAGE_KEY);
  if (!val || typeof val !== "object") return null;
  const obj = val as CachedProfile;
  return obj.id ? obj : null;
}

export function saveCachedProfile(profile: CachedProfile): void {
  if (typeof host === "undefined" || !host.storage) return;
  host.storage.set(PROFILE_STORAGE_KEY, { ...profile, updatedAt: Date.now() });
}

export function setLoginStatus(status: string): void {
  if (typeof host === "undefined" || !host.storage) return;
  try {
    host.storage.set(STATUS_STORAGE_KEY, status);
  } catch {
    // Non-critical diagnostic status.
  }
}

export function getLoginStatus(): string {
  if (typeof host === "undefined" || !host.storage) return "";
  const v = host.storage.get(STATUS_STORAGE_KEY);
  return typeof v === "string" ? v : "";
}

export function emitAccountChanged(): void {
  if (typeof host !== "undefined" && typeof host.emit === "function") {
    try {
      host.emit("accountChanged", null);
    } catch {
      // Ignore emit failures.
    }
  }
}

export function wechatDeviceComm(d: WeChatDevice): Record<string, unknown> {
  return {
    ct: 11,
    cv: 14090008,
    v: 14090008,
    chid: "10003505",
    tmeAppID: "qqmusic",
    QIMEI: d.qimei,
    QIMEI36: d.qimei36,
    OpenUDID: d.openUdid,
    udid: d.openUdid,
    OpenUDID2: d.openUdid,
    aid: d.androidId,
    os_ver: "10",
    phonetype: "MI 6",
    devicelevel: "29",
    newdevicelevel: "29",
    rom: "xiaomi/iarim/sagit:10/eomam.200122.001/2001221:user/release-keys",
    ...(d.uid ? { uid: d.uid, sid: d.sid } : {}),
  };
}

export function buildSessionCookie(session: QQSession, prefixO = false): string {
  const uinVal = prefixO ? `o${session.musicid}` : session.musicid;
  const parts = [
    `uin=${uinVal}`,
    `qqmusic_uin=${uinVal}`,
    `qm_keyst=${session.musickey}`,
    `qqmusic_key=${session.musickey}`,
  ];
  if (session.loginType === 1 || session.loginType === 2) {
    parts.push(`tmeLoginType=${session.loginType}`);
  }
  return parts.join("; ");
}

export function buildAuthComm(session: QQSession): Record<string, unknown> {
  const base = session.device
    ? wechatDeviceComm(session.device)
    : {
        ct: 11,
        cv: 14090008,
        v: 14090008,
        chid: "10003505",
        tmeAppID: "qqmusic",
      };
  return {
    ...base,
    qq: session.musicid,
    uin: session.musicid,
    authst: session.musickey,
    ...(session.loginType ? { tmeLoginType: session.loginType } : {}),
  };
}

export function sessionExpiresAt(session: QQSession | null): number {
  if (!session?.musickeyCreateTime || !session?.keyExpiresIn) return 0;
  return session.musickeyCreateTime + session.keyExpiresIn;
}

function sessionFingerprint(s: QQSession): string {
  return `${s.musicid}:${s.loginType}:${s.musickey}`;
}

export async function refreshSessionToken(
  previous: QQSession,
  signal?: AbortSignal,
): Promise<QQSession> {
  if (!previous.refresh_token && !previous.refresh_key) {
    throw new Error("当前会话不含刷新令牌");
  }
  if (previous.loginType === 1 && !previous.device) {
    throw new Error("微信会话缺少设备凭据");
  }
  const comm = buildAuthComm(previous);
  const param = {
    openid: previous.openid || "",
    refresh_token: previous.refresh_token || "",
    str_musicid: previous.musicid,
    musickey: previous.musickey,
    unionid: previous.unionid || "",
    refresh_key: previous.refresh_key || "",
    loginMode: 2,
  };
  const res = await fetch(MUSICU_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": ANDROID_UA,
      Referer: "https://y.qq.com/",
      Cookie: buildSessionCookie(previous),
    },
    body: JSON.stringify({
      comm,
      req: { module: "music.login.LoginServer", method: "Login", param },
    }),
    signal,
  });
  if (!res.ok) throw new Error(`QQ 音乐刷新会话失败: HTTP ${res.status}`);
  const body = (await res.json()) as {
    code?: number;
    req?: { code?: number; subcode?: number; data?: Record<string, unknown> };
  };
  if (body.code !== 0 || !body.req || body.req.code !== 0 || body.req.subcode) {
    const err = new Error(
      `QQ 音乐拒绝刷新会话 (${body.code}/${body.req?.code ?? "missing"})`,
    ) as Error & {
      qqGlobalCode?: number;
      qqCode?: number;
    };
    err.qqGlobalCode = body.code;
    err.qqCode = body.req?.code;
    throw err;
  }
  const next = normalizeSession({
    ...body.req.data,
    loginType: body.req.data?.loginType ?? previous.loginType,
    device: previous.device,
    channel: previous.channel,
  });
  if (!next || next.musicid !== previous.musicid) {
    throw new Error("QQ 音乐刷新会话返回账号不一致");
  }
  for (const field of [
    "openid",
    "refresh_token",
    "unionid",
    "refresh_key",
    "nick",
    "logo",
    "encryptUin",
  ] as const) {
    if (!next[field] && previous[field]) {
      next[field] = previous[field];
    }
  }
  return next;
}

export async function keepAliveSession(signal?: AbortSignal): Promise<QQSession | null> {
  const session = readSession();
  if (!session) return null;
  const gen = generation;
  const expiresAt = sessionExpiresAt(session);
  if (
    !expiresAt ||
    Date.now() / 1000 < expiresAt - REFRESH_MARGIN_SEC ||
    (!session.refresh_token && !session.refresh_key) ||
    (session.loginType === 1 && !session.device)
  ) {
    return session;
  }
  const fp = sessionFingerprint(session);
  if (
    refreshCooldown &&
    refreshCooldown.gen === gen &&
    refreshCooldown.key === fp &&
    Date.now() < refreshCooldown.until
  ) {
    return session;
  }
  if (refreshFlight && refreshFlight.gen === gen && refreshFlight.key === fp) {
    return refreshFlight.promise;
  }
  const promise = refreshSessionToken(session, signal)
    .then((next) => {
      const latest = readSession();
      if (gen !== generation || !latest || sessionFingerprint(latest) !== fp) {
        return latest;
      }
      saveSession(next);
      refreshCooldown = null;
      return next;
    })
    .catch((err) => {
      if (signal?.aborted) throw err;
      refreshCooldown = { key: fp, gen, until: Date.now() + REFRESH_COOLDOWN_MS };
      return session;
    })
    .finally(() => {
      if (refreshFlight?.promise === promise) refreshFlight = null;
    });
  refreshFlight = { key: fp, gen, promise };
  return promise;
}

export function isSameSession(a: QQSession | null, b: QQSession | null): boolean {
  return Boolean(a && b && sessionFingerprint(a) === sessionFingerprint(b));
}

export function accountFromProfile(session: QQSession, profile?: CachedProfile | null): Account {
  const id = session.musicid;
  const name = profile?.name || session.nick || `QQ ${id}`;
  const imageUrl =
    profile?.imageUrl ||
    session.logo ||
    `https://q.qlogo.cn/g?b=qq&nk=${encodeURIComponent(id)}&s=100`;
  return { id, name, imageUrl };
}
