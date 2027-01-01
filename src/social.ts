import { fetchProfile } from "./auth.js";
import { cgi, fail } from "./http.js";
import { readRecentLog, recent } from "./library.js";
import { normalizeImageUrl } from "./models.js";
import { keepAliveSession, readCachedProfile } from "./session.js";
import type { CallArg, EventPage, ListenTotal, Play, Ranked, User } from "./types.js";

type AnyRec = Record<string, unknown>;

export async function user({ id, signal }: CallArg<{ id: string }>): Promise<User> {
  const uid = String(id || "").trim();
  if (!uid) fail("unavailable", "缺少用户 ID");
  const session = await keepAliveSession(signal);

  if (session && uid === session.musicid) {
    const profile = await fetchProfile(session, signal).catch(() => readCachedProfile());
    if (profile) {
      let followers = 0;
      let follows = 0;
      try {
        const body = await cgi<{ data?: { creator?: { nums?: AnyRec } } }>(
          "/rsc/fcgi-bin/fcg_get_profile_homepage.fcg",
          { cid: 205360838, ct: 20, cv: 4747474, reqfrom: 1, reqtype: 0, userid: uid },
          { host: "c6.y.qq.com", session, signal },
        );
        const nums = body.data?.creator?.nums || {};
        followers = Number(nums.fansnum ?? 0);
        follows = Number(nums.follownum ?? 0);
      } catch {
        // Optional social stats.
      }
      return {
        id: profile.id,
        name: profile.name,
        imageUrl: profile.imageUrl,
        ...(followers > 0 ? { followers } : {}),
        ...(follows > 0 ? { follows } : {}),
      };
    }
  }

  try {
    const body = await cgi<{ data?: { creator?: AnyRec } }>(
      "/rsc/fcgi-bin/fcg_get_profile_homepage.fcg",
      { cid: 205360838, ct: 20, cv: 4747474, reqfrom: 1, reqtype: 0, userid: uid },
      { host: "c6.y.qq.com", session, signal },
    );
    const creator = body.data?.creator || {};
    const nums = (creator.nums && typeof creator.nums === "object" ? creator.nums : {}) as AnyRec;
    return {
      id: uid,
      name: String(creator.nick || `QQ ${uid}`),
      imageUrl: normalizeImageUrl(creator.headpic ?? creator.headurl) || undefined,
      followers: Number(nums.fansnum ?? 0) || undefined,
      follows: Number(nums.follownum ?? 0) || undefined,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { id: uid, name: `QQ ${uid}` };
  }
}

export async function plays({ limit = 50, signal }: CallArg<{ limit?: number }> = {}): Promise<
  Play[]
> {
  const max = Math.max(1, Math.min(Number(limit) || 50, 100));
  const log = readRecentLog().slice(0, max);
  if (log.length === 0) return [];
  const tracks = await recent({ signal });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const out: Play[] = [];
  for (const item of log) {
    const track = byId.get(item.id);
    if (track) out.push({ track, at: item.at });
  }
  return out;
}

export async function ranking(): Promise<Ranked[]> {
  return [];
}

export async function listenTotal(): Promise<ListenTotal> {
  return { songs: readRecentLog().length, days: 0 };
}

export async function events(): Promise<EventPage> {
  return { events: [], last: 0, more: false };
}
