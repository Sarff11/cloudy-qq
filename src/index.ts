import { account, action, importCookie, memberships, setSetting, signIn, signOut } from "./auth.js";
import { album, artist, artistAlbums, artistSongs, details, summary } from "./catalog.js";
import {
  comments,
  likeComment,
  postComment,
  threadComments,
  threadCounts,
  threadDelete,
  threadLike,
  threadPost,
} from "./comments.js";
import {
  browse,
  category,
  charts,
  daily,
  dislike,
  featured,
  highQuality,
  historyDaily,
  historyDates,
  home,
  recommended,
  saveStyleTags,
  styleDaily,
  styles,
} from "./discovery.js";
import {
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  followArtist,
  followedArtists,
  isLiked,
  like,
  liked,
  likedIds,
  played,
  playlist,
  playlists,
  recent,
  removeFromPlaylist,
  renamePlaylist,
  saveAlbum,
  savePlaylist,
  savedAlbums,
  userPlaylists,
} from "./library.js";
import { lyrics } from "./lyrics.js";
import { downloadStream, stream } from "./playback.js";
import { fm, heartMode, stationNext, stations, style, trash } from "./radio.js";
import { search, suggest, suggestions } from "./search.js";
import { listenTotal, plays, ranking, user } from "./social.js";
import { artistIntro, redCount, tags, wiki } from "./songinfo.js";

// Base mygo-music & Cloudy Source contract exports
export {
  signIn,
  signOut,
  account,
  search,
  suggest,
  playlists,
  playlist,
  album,
  artist,
  liked,
  recent,
  isLiked,
  like,
  createPlaylist,
  renamePlaylist,
  deletePlaylist,
  addToPlaylist,
  removeFromPlaylist,
  savePlaylist,
  saveAlbum,
  savedAlbums,
  followArtist,
  stations,
  stationNext,
  comments,
  likeComment,
  postComment,
  lyrics,
  played,
  stream,
  home,
  browse,
  setSetting,
  action,
};

// Cloudy api: 1 extensions namespace
export const cloudy = {
  membership: {
    importCookie,
    memberships,
  },
  discover: {
    daily,
    dislike,
    historyDates,
    historyDaily,
    styles,
    styleDaily,
    saveStyleTags,
    featured,
    recommended,
    charts,
    category,
    highQuality,
    suggestions,
  },
  radio: {
    fm,
    trash,
    heartMode,
    style,
  },
  library: {
    userPlaylists,
    summary,
    likedIds,
    details,
    artistSongs,
    artistAlbums,
    followedArtists,
  },
  threads: {
    comments: threadComments,
    post: threadPost,
    delete: threadDelete,
    like: threadLike,
    counts: threadCounts,
  },
  songInfo: {
    wiki,
    tags,
    redCount,
    artistIntro,
  },
  social: {
    user,
    ranking,
    listenTotal,
    plays,
  },
  download: {
    stream: downloadStream,
  },
};
