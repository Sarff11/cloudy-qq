import { assertWriteSuccess, fail, musicu } from "./http.js";
import { toComment } from "./models.js";
import { keepAliveSession } from "./session.js";
import type { CallArg, Comment, CommentPage, Counts } from "./types.js";

interface CommentCursor {
  bizType: number;
  bizId: string;
  sequence: string;
  page: number;
  total: number;
  version: string;
  seen: Set<string>;
}

const threadCursors = new Map<string, Map<number, CommentCursor>>();

function parseThread(thread: string): { bizType: number; bizId: string } {
  const s = String(thread || "").trim();
  const m = /^(song|album|playlist):([1-9]\d*)$/.exec(s);
  if (m) {
    const bizType = m[1] === "song" ? 1 : m[1] === "album" ? 2 : 3;
    return { bizType, bizId: m[2] };
  }
  if (/^[1-9]\d*$/.test(s)) {
    return { bizType: 1, bizId: s };
  }
  fail("unavailable", `无效的评论主题标识：${thread}`);
}

async function resolveSongBizId(trackId: string, signal?: AbortSignal): Promise<string> {
  const mid = String(trackId || "").trim();
  if (/^[1-9]\d*$/.test(mid)) return mid;
  const detail = await musicu<{ track_info?: { id?: number; songid?: number } }>(
    "music.pf_song_detail_svr",
    "get_song_detail_yqq",
    { song_type: 0, song_mid: mid, song_id: 0 },
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );
  const numId = String(detail.track_info?.id ?? detail.track_info?.songid ?? "");
  if (!/^[1-9]\d*$/.test(numId)) fail("unavailable", "未能获取歌曲评论 ID");
  return numId;
}

interface CommentSection {
  Comments?: unknown[];
  HasMore?: boolean | number;
  Total?: number;
}

interface CommentReadResponse {
  CommentList?: CommentSection;
  CommentList2?: CommentSection;
  TotalCmNum?: number;
  TotalVer?: string | number;
  ShareCnt?: number;
}

export async function threadComments({
  thread,
  offset = 0,
  limit = 25,
  signal,
}: CallArg<{ thread: string; offset?: number; limit?: number }>): Promise<CommentPage> {
  const { bizType, bizId } = parseThread(thread);
  const cacheKey = `${bizType}:${bizId}`;
  const pageSize = Math.max(5, Math.min(Number(limit) || 25, 50));
  const off = Math.max(0, Number(offset) || 0);

  let cursor: CommentCursor | undefined =
    off > 0 ? threadCursors.get(cacheKey)?.get(off) : undefined;
  if (!cursor) {
    cursor = {
      bizType,
      bizId,
      sequence: "",
      page: off > 0 ? Math.floor(off / pageSize) : 0,
      total: 0,
      version: "0",
      seen: new Set<string>(),
    };
  }

  // Note: QQ's CommentRead rejects account cookies on some channels; use auth: "none"
  const data = await musicu<CommentReadResponse>(
    "music.globalComment.CommentRead",
    "GetNewCommentList",
    {
      BizType: bizType,
      BizId: bizId,
      PageSize: pageSize,
      PageNum: cursor.page,
      LastCommentSeqNo: cursor.sequence,
      PicEnable: 1,
      FromCommentId: "",
      WithHot: off === 0 ? 1 : 0,
      LastTotal: cursor.total,
      LastTotalVer: cursor.version,
    },
    { auth: "none", comm: { ct: 24, cv: 0 }, signal },
  );

  const section = data.CommentList || {};
  const rawList = Array.isArray(section.Comments) ? section.Comments : [];
  const seen = new Set(cursor.seen);
  const comments: Comment[] = [];
  for (const item of rawList) {
    const c = toComment(item);
    if (c.id && !seen.has(c.id)) {
      seen.add(c.id);
      comments.push(c);
    }
  }

  let hot: Comment[] | undefined;
  if (off === 0) {
    const rawHot = Array.isArray(data.CommentList2?.Comments) ? data.CommentList2.Comments : [];
    const parsedHot = rawHot.map(toComment).filter((c) => c.id && c.text);
    if (parsedHot.length > 0) {
      hot = parsedHot;
    } else {
      try {
        const hotRes = await musicu<{ CommentList?: CommentSection }>(
          "music.globalComment.CommentRead",
          "GetHotCommentList",
          {
            BizType: bizType,
            BizId: bizId,
            LastCommentSeqNo: "",
            PageSize: 15,
            PageNum: 0,
            HotType: 1,
            WithAirborne: 1,
            PicEnable: 1,
          },
          { auth: "none", comm: { ct: 24, cv: 0 }, signal },
        );
        const hList = Array.isArray(hotRes.CommentList?.Comments)
          ? hotRes.CommentList.Comments.map(toComment).filter((c) => c.id && c.text)
          : [];
        if (hList.length > 0) hot = hList;
      } catch {
        // Optional hot comments.
      }
    }
  }

  const lastEntry = rawList[rawList.length - 1] as { SeqNo?: unknown } | undefined;
  const nextSeq = lastEntry?.SeqNo != null ? String(lastEntry.SeqNo) : "";
  const total = Number(section.Total ?? data.TotalCmNum ?? 0);
  const more =
    Boolean(nextSeq) &&
    nextSeq !== cursor.sequence &&
    (section.HasMore === true || Number(section.HasMore) === 1);

  if (off === 0) {
    threadCursors.set(cacheKey, new Map());
  }
  if (more) {
    const map = threadCursors.get(cacheKey) ?? new Map<number, CommentCursor>();
    threadCursors.set(cacheKey, map);
    map.set(off + comments.length, {
      bizType,
      bizId,
      sequence: nextSeq,
      page: cursor.page + 1,
      total,
      version: String(data.TotalVer ?? "0"),
      seen,
    });
  }

  return {
    comments,
    total,
    more,
    ...(hot ? { hot } : {}),
  };
}

export async function threadCounts({
  thread,
  signal,
}: CallArg<{ thread: string }>): Promise<Counts> {
  const { bizType, bizId } = parseThread(thread);
  try {
    const data = await musicu<{ response_list?: Array<{ count?: number }> }>(
      "music.globalComment.CommentRead",
      "GetCommentCount",
      { request_list: [{ biz_type: bizType, biz_id: bizId }] },
      { auth: "none", comm: { ct: 24, cv: 0 }, signal },
    );
    const count = Number(data.response_list?.[0]?.count ?? 0);
    return { comments: count };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {};
  }
}

export async function threadLike({
  thread,
  id,
  on,
  signal,
}: CallArg<{ thread: string; id: string; on: boolean }>): Promise<void> {
  const session = await keepAliveSession(signal);
  if (!session) fail("signIn", "请先登录 QQ 音乐");
  const { bizType, bizId } = parseThread(thread);
  const data = await musicu<{
    retCode?: number;
    retcode?: number;
    result?: number;
    code?: number;
    msg?: string;
  }>(
    "music.globalComment.CommentWrite",
    "DoLikeComment",
    {
      BizType: bizType,
      BizId: bizId,
      CmId: id,
      LikeType: on ? 1 : 2,
    },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, on ? "点赞评论" : "取消点赞评论");
}

export async function threadPost({
  thread,
  text,
  signal,
}: CallArg<{ thread: string; text: string }>): Promise<Comment> {
  const session = await keepAliveSession(signal);
  if (!session) fail("signIn", "请先登录 QQ 音乐");
  const content = String(text || "").trim();
  if (!content) fail("refused", "评论内容不能为空");
  const { bizType, bizId } = parseThread(thread);
  const data = await musicu<{
    CmId?: string;
    retCode?: number;
    retcode?: number;
    result?: number;
    code?: number;
    msg?: string;
  }>(
    "music.globalComment.CommentWrite",
    "DoAddComment",
    {
      BizType: bizType,
      BizId: bizId,
      Content: content,
      ReplyCmId: "",
      ReplySubCmId: "",
    },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, "发布评论");
  return {
    id: String(data.CmId || `local-${Date.now()}`),
    author: session.nick || `QQ ${session.musicid}`,
    avatarUrl: session.logo,
    text: content,
    time: Date.now(),
    likes: 0,
    liked: false,
  };
}

export async function threadDelete({
  thread,
  id,
  signal,
}: CallArg<{ thread: string; id: string }>): Promise<void> {
  const session = await keepAliveSession(signal);
  if (!session) fail("signIn", "请先登录 QQ 音乐");
  const { bizType, bizId } = parseThread(thread);
  const data = await musicu<{
    retCode?: number;
    retcode?: number;
    result?: number;
    code?: number;
    msg?: string;
  }>(
    "music.globalComment.CommentWrite",
    "DoDelComment",
    {
      BizType: bizType,
      BizId: bizId,
      CmId: id,
    },
    { session, signal, android: true },
  );
  assertWriteSuccess(data, "删除评论");
}

// Base mygo-music comment exports
export async function comments({
  trackId,
  offset = 0,
  signal,
}: CallArg<{ trackId: string; offset?: number }>): Promise<CommentPage> {
  const bizId = await resolveSongBizId(trackId, signal);
  return threadComments({ thread: `song:${bizId}`, offset, limit: 25, signal });
}

export async function likeComment({
  trackId,
  commentId,
  on,
  signal,
}: CallArg<{ trackId: string; commentId: string; on: boolean }>): Promise<void> {
  const bizId = await resolveSongBizId(trackId, signal);
  await threadLike({ thread: `song:${bizId}`, id: commentId, on, signal });
}

export async function postComment({
  trackId,
  text,
  signal,
}: CallArg<{ trackId: string; text: string }>): Promise<Comment> {
  const bizId = await resolveSongBizId(trackId, signal);
  return threadPost({ thread: `song:${bizId}`, text, signal });
}
