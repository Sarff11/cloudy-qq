import { zzcSign } from "./crypto.js";
import { buildAuthComm, buildSessionCookie, keepAliveSession, readSession } from "./session.js";
import type { QQSession } from "./types.js";

export const WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
export const ANDROID_UA = "QQMusic 14090008(android 10)";
export const MUSICU_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg";
export const REFERER = "https://y.qq.com/";

export type PluginErrorCode =
  | "signIn"
  | "setup"
  | "noCopyright"
  | "unavailable"
  | "unsupported"
  | "noStream"
  | "format"
  | "refused"
  | "rateLimited";

export class PluginError extends Error {
  code: PluginErrorCode;
  qqGlobalCode?: number;
  qqCode?: number;
  qqSubcode?: number;
  httpStatus?: number;

  constructor(code: PluginErrorCode, message: string) {
    super(message);
    this.name = "PluginError";
    this.code = code;
  }
}

export function fail(code: PluginErrorCode, message: string): never {
  throw new PluginError(code, message);
}

export function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
  }
  return parts.join("&");
}

export function decodeHtmlEntities(text: string): string {
  if (!text) return "";
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: "\u00a0",
  };
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity: string) => {
    if (entity[0] !== "#") return named[entity.toLowerCase()] ?? whole;
    const code =
      entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
      return String.fromCodePoint(code);
    }
    return whole;
  });
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error("Aborted"));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

export interface MusicuOptions {
  auth?: "auto" | "required" | "none";
  signed?: boolean;
  comm?: Record<string, unknown>;
  session?: QQSession | null;
  signal?: AbortSignal;
  android?: boolean;
}

export async function musicu<T = Record<string, unknown>>(
  module: string,
  method: string,
  param: Record<string, unknown>,
  options: MusicuOptions = {},
): Promise<T> {
  const authMode = options.auth ?? "auto";
  let session: QQSession | null = null;
  if (authMode !== "none") {
    session =
      options.session !== undefined ? options.session : await keepAliveSession(options.signal);
    if (authMode === "required" && !session) {
      fail("signIn", "请先登录 QQ 音乐");
    }
  }

  const comm: Record<string, unknown> = options.comm
    ? { ...options.comm }
    : session
      ? buildAuthComm(session)
      : { ct: 24, cv: 0, format: "json" };

  const payload = JSON.stringify({
    comm,
    req_0: { module, method, param },
  });

  const url = options.signed
    ? `${MUSICU_URL}?sign=${encodeURIComponent(zzcSign(payload))}`
    : MUSICU_URL;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Referer: REFERER,
    "User-Agent": options.android || session ? ANDROID_UA : WEB_UA,
  };
  if (session) {
    headers.Cookie = buildSessionCookie(session);
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: payload,
    signal: options.signal,
  });
  if (res.status === 429) fail("rateLimited", "QQ 音乐请求过于频繁，请稍后再试");
  if (!res.ok) {
    const err = new PluginError("unavailable", `QQ 音乐接口返回 HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
  }
  const body = (await res.json()) as {
    code?: number;
    req_0?: { code?: number; subcode?: number; data?: T };
  };
  if (
    !body ||
    typeof body.code !== "number" ||
    !body.req_0 ||
    typeof body.req_0.code !== "number"
  ) {
    fail("unavailable", `QQ 音乐 ${method} 返回格式异常`);
  }
  const reqCode = body.req_0.code;
  const subcode = body.req_0.subcode ?? 0;
  if (body.code !== 0 || reqCode !== 0 || subcode !== 0) {
    const err = new PluginError(
      reqCode === 1000 || body.code === 1000 ? "signIn" : "unavailable",
      `QQ 音乐 ${method} 失败 (${body.code}/${reqCode}${subcode ? `/${subcode}` : ""})`,
    );
    err.qqGlobalCode = body.code;
    err.qqCode = reqCode;
    err.qqSubcode = subcode;
    throw err;
  }
  if (body.req_0.data === undefined || body.req_0.data === null) {
    fail("unavailable", `QQ 音乐 ${method} 未返回数据`);
  }
  return body.req_0.data;
}

export function assertWriteSuccess(
  data: unknown,
  actionLabel: string,
  options: { requireRetCodeZero?: boolean } = {},
): void {
  if (!data || typeof data !== "object") {
    fail("refused", `${actionLabel}失败`);
  }
  const rec = data as Record<string, unknown>;
  const serverMsg = [rec.msg, rec.errMsg, rec.errmsg, rec.message, rec.retMsg]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .find(Boolean);
  const suffix = serverMsg ? `：${serverMsg}` : "";

  if (options.requireRetCodeZero && rec.retCode !== 0) {
    fail("refused", `${actionLabel}失败${suffix}`);
  }
  for (const key of ["retCode", "retcode", "code", "errCode", "errcode"] as const) {
    const val = rec[key];
    if (typeof val === "number" && val !== 0) {
      fail("refused", `${actionLabel}失败 (${key}=${val})${suffix}`);
    }
  }
  if (typeof rec.result === "number" && rec.result !== 0) {
    fail("refused", `${actionLabel}失败 (result=${rec.result})${suffix}`);
  }
  if (typeof rec.status === "number" && rec.status < 0) {
    fail("refused", `${actionLabel}失败 (status=${rec.status})${suffix}`);
  }
}

export async function musicuSignedGet<T = Record<string, unknown>>(
  module: string,
  method: string,
  param: Record<string, unknown>,
  options: {
    session?: QQSession | null;
    signal?: AbortSignal;
    comm?: Record<string, unknown>;
  } = {},
): Promise<{ globalCode: number; reqCode: number; data: T | null }> {
  const session = options.session !== undefined ? options.session : readSession();
  const comm: Record<string, unknown> = options.comm ?? {
    uin: session?.musicid || "0",
    format: "json",
    ct: 24,
    cv: 0,
    ...(session?.musickey ? { authst: session.musickey } : {}),
  };
  const raw = JSON.stringify({ comm, req_0: { module, method, param } });
  const url = `${MUSICU_URL}?${toQuery({
    sign: zzcSign(raw),
    format: "json",
    inCharset: "utf8",
    outCharset: "utf-8",
    data: raw,
  })}`;
  const headers: Record<string, string> = {
    Referer: REFERER,
    "User-Agent": WEB_UA,
  };
  if (session) {
    headers.Cookie = buildSessionCookie(session, true);
  }
  const res = await fetch(url, { method: "GET", headers, signal: options.signal });
  if (res.status === 429) fail("rateLimited", "QQ 音乐请求过于频繁，请稍后再试");
  if (!res.ok) {
    const err = new PluginError("unavailable", `QQ 音乐签名请求失败: HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
  }
  const body = (await res.json()) as {
    code?: number;
    req_0?: { code?: number; data?: T };
  };
  return {
    globalCode: typeof body?.code === "number" ? body.code : -1,
    reqCode: typeof body?.req_0?.code === "number" ? body.req_0.code : -1,
    data: body?.req_0?.data ?? null,
  };
}

export async function musicuLite<T = Record<string, unknown>>(
  module: string,
  method: string,
  param: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(MUSICU_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "okhttp/3.14.9",
      Cookie: "tmeLoginType=-1",
    },
    body: JSON.stringify({
      comm: {
        ct: 11,
        cv: "1003006",
        v: "1003006",
        tmeAppID: "qqmusiclight",
        nettype: "NETWORK_WIFI",
        udid: "0",
        uid: "0",
      },
      req: { module, method, param },
    }),
    signal,
  });
  if (!res.ok) fail("unavailable", `QQ 音乐 Lite 接口失败: HTTP ${res.status}`);
  const body = (await res.json()) as { code?: number; req?: { code?: number; data?: T } };
  if (body?.code !== 0 || !body.req || body.req.code !== 0 || !body.req.data) {
    fail(
      "unavailable",
      `QQ 音乐 Lite ${method} 失败 (${body?.code}/${body?.req?.code ?? "missing"})`,
    );
  }
  return body.req.data;
}

export async function cgi<T = Record<string, unknown>>(
  path: string,
  params: Record<string, string | number | boolean | undefined>,
  options: {
    host?: "c.y.qq.com" | "c6.y.qq.com";
    auth?: "auto" | "required" | "none";
    session?: QQSession | null;
    signal?: AbortSignal;
    raw?: boolean;
  } = {},
): Promise<T> {
  const authMode = options.auth ?? "auto";
  let session: QQSession | null = null;
  if (authMode !== "none") {
    session =
      options.session !== undefined ? options.session : await keepAliveSession(options.signal);
    if (authMode === "required" && !session) {
      fail("signIn", "请先登录 QQ 音乐");
    }
  }
  const hostName = options.host ?? "c.y.qq.com";
  const query = toQuery({ format: "json", outCharset: "utf-8", ...params });
  const headers: Record<string, string> = {
    Referer: REFERER,
    "User-Agent": WEB_UA,
  };
  if (session) {
    headers.Cookie = buildSessionCookie(session);
  }
  const res = await fetch(`https://${hostName}${path}?${query}`, {
    method: "GET",
    headers,
    signal: options.signal,
  });
  if (res.status === 429) fail("rateLimited", "QQ 音乐请求过于频繁，请稍后再试");
  if (!res.ok) fail("unavailable", `QQ 音乐 CGI HTTP ${res.status}`);
  const body = (await res.json()) as Record<string, unknown>;
  if (!options.raw) {
    const code = body?.code;
    const subcode = body?.subcode;
    if (
      (code !== 0 && code !== "0") ||
      (subcode !== undefined && subcode !== null && subcode !== 0 && subcode !== "0")
    ) {
      const err = new PluginError(
        "unavailable",
        `QQ 音乐 CGI 错误 (${String(code)}/${String(subcode ?? 0)})`,
      );
      err.qqGlobalCode = Number(code);
      err.qqCode = Number(subcode ?? 0);
      throw err;
    }
  }
  return body as T;
}

export function getSetCookieHeaders(res: Response): string[] {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === "function") {
    const list = h.getSetCookie();
    if (Array.isArray(list) && list.length > 0) return list;
  }
  const combined = res.headers.get("set-cookie");
  if (!combined) return [];
  return combined.split(/,(?=\s*[^\s;,=]+=)/);
}

export function parseSetCookieMap(res: Response, expectedDomain?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const explicit: Record<string, boolean> = {};
  const want = expectedDomain ? expectedDomain.replace(/^\./, "").toLowerCase() : "";

  for (const header of getSetCookieHeaders(res)) {
    const parts = header.split(";");
    const first = parts[0] ?? "";
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    let domain = "";
    let expired = false;
    for (const attr of parts.slice(1)) {
      const [k, ...rest] = attr.trim().split("=");
      const keyLower = k.toLowerCase();
      const v = rest.join("=").trim();
      if (keyLower === "domain") {
        domain = v.replace(/^\./, "").toLowerCase();
      } else if (keyLower === "max-age") {
        const n = Number(v);
        if (Number.isFinite(n) && n <= 0) expired = true;
      } else if (keyLower === "expires") {
        const ts = Date.parse(v);
        if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
      }
    }
    if (want && domain && domain !== want && !want.endsWith(`.${domain}`)) {
      continue;
    }
    const validValue = val.length > 0 && /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/.test(val);
    if (want && domain === want) {
      explicit[name] = true;
      if (expired || !validValue) {
        delete out[name];
      } else {
        out[name] = val;
      }
    } else if (!explicit[name]) {
      if (!expired && validValue) {
        out[name] = val;
      }
    }
  }
  return out;
}
