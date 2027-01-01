export interface HostStorage {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

export interface HostSecrets {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface HostCrypto {
  md5(text: string): string;
  aesEcbEncrypt(text: string, key: string): string;
}

export interface SignInPrompt {
  qr?: string;
  qrImage?: string;
  scanned?: boolean;
  text?: string;
  avatar?: string;
  name?: string;
}

export interface WebSignInOptions {
  url: string;
  cookiesOf: string;
  until: string[];
  userAgent?: string;
}

export interface CloudyHost {
  platform: string;
  arch: string;
  dir: string;
  dataDir: string;
  storage: HostStorage;
  secrets?: HostSecrets;
  setting(key: string): string;
  language(): string;
  t(text: string): string;
  openURL(url: string): void;
  signInPrompt(prompt: SignInPrompt): void;
  webSignIn(options: WebSignInOptions): Promise<{ cookie: string }>;
  crypto: HostCrypto;
  emit?(topic: string, data?: unknown): void;
}

declare global {
  const host: CloudyHost;
}

export type CallArg<T extends object = object> = T & {
  signal?: AbortSignal;
};

export interface Artist {
  id: string;
  name: string;
  imageUrl?: string;
  following?: boolean;
  wideUrl?: string;
  alias?: string[];
  trans?: string;
  brief?: string;
  trackCount?: number;
  albumCount?: number;
  userId?: string;
}

export interface Album {
  id: string;
  name: string;
  imageUrl?: string;
  artists?: Artist[];
  released?: string;
  saved?: boolean;
  releasedAt?: number;
  trackCount?: number;
  description?: string;
  explicit?: boolean;
  thread?: string;
  url?: string;
}

export interface QQTrackExtra {
  songId?: string;
  mediaMid?: string;
  albumMid?: string;
  size128?: number;
  size192ogg?: number;
  size320?: number;
  sizeFlac?: number;
  sizeHires?: number;
  gain?: number;
  peak?: number;
  payPlay?: number;
}

export interface Track {
  id: string;
  name: string;
  artists?: Artist[];
  album: Album;
  duration: number;
  url?: string;
  unavailable?: boolean;
  takenDown?: boolean;
  availabilityUnknown?: boolean;
  no?: number;
  disc?: number;
  aliases?: string[];
  reason?: string;
  badges?: string[];
  thread?: string;
  downloadable?: boolean;
  extra?: QQTrackExtra;
}

export interface ChartLine {
  first: string;
  second?: string;
}

export interface Playlist {
  id: string;
  name: string;
  imageUrl?: string;
  description?: string;
  owner?: string;
  trackCount?: number;
  mine?: boolean;
  saved?: boolean;
  fixed?: boolean;
  tracks?: Track[];
  ownerId?: string;
  private?: boolean;
  playCount?: number;
  savedCount?: number;
  commentCount?: number;
  updates?: string;
  trackIds?: string[];
  preview?: ChartLine[];
  thread?: string;
  url?: string;
  extra?: Record<string, unknown>;
}

export interface ArtistPage {
  artist: Artist;
  tracks?: Track[];
  albums?: Album[];
}

export interface AlbumPage {
  album: Album;
  tracks?: Track[];
}

export interface Account {
  id: string;
  name: string;
  imageUrl?: string;
  page?: string;
}

export interface User {
  system?: boolean;
  id: string;
  name: string;
  imageUrl?: string;
  signature?: string;
  followers?: number;
  follows?: number;
}

export type SearchKind = "tracks" | "albums" | "artists" | "playlists" | "shows" | "users";

export interface SearchResult {
  tracks?: Track[];
  albums?: Album[];
  artists?: Artist[];
  playlists?: Playlist[];
  more?: boolean;
  total?: number;
}

export interface Page {
  tracks?: Track[];
  more?: boolean;
  total?: number;
}

export interface AlbumList {
  albums?: Album[];
  more?: boolean;
}

export interface Station {
  id: string;
  name: string;
  description?: string;
  imageUrl?: string;
}

export interface Reply {
  author: string;
  text: string;
}

export interface Comment {
  id: string;
  author: string;
  avatarUrl?: string;
  text: string;
  time?: number;
  likes?: number;
  liked?: boolean;
  authorId?: string;
  location?: string;
  replied?: Reply[];
}

export interface CommentPage {
  comments?: Comment[];
  total?: number;
  more?: boolean;
  hot?: Comment[];
}

export interface Stream {
  md5?: string;
  url: string;
  type: "mp3" | "flac" | "ogg" | "wav" | "m4a" | "aac";
  quality?: string;
  bitRate?: number;
  size?: number;
  peak?: number;
  gain?: number;
  headers?: Record<string, string>;
}

export interface LyricWord {
  start: number;
  end: number;
  text: string;
}

export interface LyricLine {
  start: number;
  end?: number;
  text?: string;
  translation?: string;
  words?: LyricWord[];
}

export interface Lyrics {
  lrc?: string;
  translation?: string;
  lines?: LyricLine[];
  roman?: string;
}

export interface MemberPlan {
  id?: string;
  name: string;
  level?: number;
  color?: string;
  expires?: number;
}

export interface HistoryDays {
  dates?: string[];
  note?: string;
}

export interface StyleTag {
  id: string;
  name: string;
  category?: string;
}

export interface StyleCategory {
  id: string;
  name: string;
  tags?: StyleTag[];
}

export interface StyleSongs {
  picked: StyleCategory;
  tracks?: Track[];
}

export interface Suggestions {
  tracks?: Track[];
  artists?: Artist[];
  albums?: Album[];
  playlists?: Playlist[];
  order?: string[];
}

export interface Counts {
  saved?: number;
  comments?: number;
  shares?: number;
}

export interface Chorus {
  start: number;
  end: number;
}

export interface RedCount {
  count: number;
  description?: string;
}

export interface IntroSection {
  title: string;
  text: string;
}

export interface ArtistIntro {
  brief?: string;
  sections?: IntroSection[];
}

export interface WikiSong {
  id: string;
  name: string;
  artist?: string;
  imageUrl?: string;
}

export interface WikiCredit {
  role: string;
  people?: { id?: string; name: string }[];
}

export interface WikiArtist {
  id: string;
  name: string;
  imageUrl?: string;
  roles?: string[];
  brief?: string;
}

export interface WikiFact {
  label: string;
  values?: string[];
}

export interface WikiPlaylist {
  id: string;
  name: string;
  imageUrl?: string;
}

export interface SongFeatures {
  genres?: string[];
  moods?: string[];
  scenes?: string[];
  languages?: string[];
  bpm?: number;
  instrumental?: boolean;
}

export interface SongWiki {
  album?: WikiSong;
  intro?: string;
  credits?: WikiCredit[];
  artists?: WikiArtist[];
  facts?: WikiFact[];
  similar?: WikiSong[];
  playlists?: WikiPlaylist[];
  features?: SongFeatures;
}

export interface Ranked {
  track: Track;
  plays?: number;
  score?: number;
}

export interface ListenTotal {
  songs: number;
  days: number;
}

export interface Play {
  track: Track;
  at: number;
  device?: string;
}

export interface EventPage {
  events?: unknown[];
  last?: number;
  more?: boolean;
}

export interface Section {
  title?: string;
  tracks?: Track[];
  albums?: Album[];
  artists?: Artist[];
  playlists?: Playlist[];
  stations?: Station[];
  pageTitle?: string;
  subtitle?: string;
}

export interface Browse {
  title?: string;
  subtitle?: string;
  imageUrl?: string;
  description?: string;
  sections?: Section[];
}

export interface WeChatDevice {
  androidId: string;
  openUdid: string;
  imei: string;
  qimei: string;
  qimei36: string;
  uid: string;
  sid: string;
}

export interface QQSession {
  musicid: string;
  musickey: string;
  loginType: 0 | 1 | 2;
  nick?: string;
  logo?: string;
  encryptUin?: string;
  openid?: string;
  unionid?: string;
  refresh_token?: string;
  refresh_key?: string;
  musickeyCreateTime?: number;
  keyExpiresIn?: number;
  device?: WeChatDevice;
  channel?: string;
}
