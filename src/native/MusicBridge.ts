import { NativeModules, Platform } from 'react-native';

export interface MusicArtistRef {
  id?: string | null;
  name: string;
}

export interface MusicSong {
  id: string;
  title: string;
  artist: string;
  artists: MusicArtistRef[];
  album?: string;
  albumId?: string;
  duration?: number; // seconds
  thumb?: string;
  explicit?: boolean;
  shareLink?: string;
}

/** Matches zyx's Track shape used by PlayerProvider and useSongMenu without importing mock.ts */
export interface Track {
  id: string;
  title: string;
  artist: string;
  color: string;
  duration: number;
  thumb?: string;
  album?: string;
}

export type MusicCardKind = 'song' | 'video' | 'album' | 'playlist' | 'artist';
export type MusicSearchKind = 'all' | 'song' | 'album' | 'artist' | 'youtube';
export type MusicSuggestKind = 'song' | 'video' | 'artist' | 'album' | 'playlist';

export interface MusicCard {
  kind: MusicCardKind;
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  playlistId?: string;
  song?: MusicSong;
}

export interface MusicSearchResults {
  top?: MusicCard;
  songs: MusicSong[];
  videos: MusicSong[];
  albums: MusicCard[];
  artists: MusicCard[];
  playlists: MusicCard[];
  continuation?: string;
}

export interface MusicSuggestItem {
  kind: MusicSuggestKind;
  id: string;
  title: string;
  subtitle: string;
  thumb?: string;
  song?: MusicSong;
}

export interface MusicSuggestions {
  queries: string[];
  items: MusicSuggestItem[];
}

export interface MusicGenre {
  title: string;
  params: string;
  browseId: string;
  color: string;
}

export interface MusicGenreGroup {
  title: string;
  items: MusicGenre[];
}

export interface MusicStreamInfo {
  videoId: string;
  url: string;
  mimeType: string;
  bitrate: number;
  itag: number;
  client: string;
  expiresInSeconds?: number;
  durationSeconds?: number;
  title?: string;
  author?: string;
  thumbnail?: string;
}

export interface MusicAlbumPage {
  id: string;
  browseId: string;
  playlistId: string;
  title: string;
  artists: MusicArtistRef[];
  year?: number;
  thumbnail?: string;
  explicit: boolean;
  releaseType: 'ALBUM' | 'SINGLE' | 'EP' | string;
  shareLink: string;
  songs: MusicSong[];
  otherVersions: MusicCard[];
}

export interface MusicArtistSection {
  title: string;
  browseId?: string;
  params?: string;
  items: MusicCard[];
}

export interface MusicArtistPage {
  id: string;
  title: string;
  thumbnail?: string;
  channelId?: string;
  subscriberCountText?: string;
  monthlyListenerCountText?: string;
  description?: string;
  shareLink: string;
  sections: MusicArtistSection[];
}

export interface MusicPlaylistPage {
  id: string;
  title: string;
  author?: MusicArtistRef;
  songCountText?: string;
  thumbnail?: string;
  description?: string;
  isEditable: boolean;
  shareLink: string;
  songs: MusicSong[];
}

interface NativeMusicBridgeSpec {
  search(query: string): Promise<string>;
  searchFiltered(query: string, kind: string): Promise<string>;
  getSuggestions(query: string): Promise<string>;
  getMoodAndGenres(): Promise<string>;
  getStreamUrl(videoId: string): Promise<string>;
  getAlbum(id: string): Promise<string>;
  getArtist(id: string): Promise<string>;
  getPlaylist(id: string): Promise<string>;
}

const NativeBridge = NativeModules.MusicBridge as NativeMusicBridgeSpec | undefined;

export const isMusicBridgeSupported = Platform.OS === 'android' && !!NativeBridge;

function requireBridge(): NativeMusicBridgeSpec {
  if (Platform.OS !== 'android') {
    throw new Error('MusicBridge is only available on Android');
  }
  if (!NativeBridge) {
    throw new Error('Native module MusicBridge is not linked. Rebuild the Android dev client.');
  }
  return NativeBridge;
}

function parseJson<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

export function youtubeId(text: string): string | null {
  const q = text.trim();
  const m = q.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

export function toTrack(s: MusicSong): Track {
  return {
    id: s.id,
    title: s.title,
    artist: s.artist,
    color: '#2A2A2A',
    duration: s.duration ?? 0,
    thumb: s.thumb,
    album: s.album,
  };
}

export const MusicBridge = {
  async search(query: string, kind: MusicSearchKind = 'all'): Promise<MusicSearchResults> {
    const bridge = requireBridge();
    const raw =
      kind === 'all'
        ? await bridge.search(query)
        : await bridge.searchFiltered(query, kind);
    return parseJson<MusicSearchResults>(raw);
  },

  async getSuggestions(query: string): Promise<MusicSuggestions> {
    const raw = await requireBridge().getSuggestions(query);
    return parseJson<MusicSuggestions>(raw);
  },

  async getMoodAndGenres(): Promise<MusicGenreGroup[]> {
    const raw = await requireBridge().getMoodAndGenres();
    return parseJson<MusicGenreGroup[]>(raw);
  },

  async getStreamUrl(videoId: string): Promise<MusicStreamInfo> {
    const raw = await requireBridge().getStreamUrl(videoId);
    return parseJson<MusicStreamInfo>(raw);
  },

  async getAlbum(id: string): Promise<MusicAlbumPage> {
    const raw = await requireBridge().getAlbum(id);
    return parseJson<MusicAlbumPage>(raw);
  },

  async getArtist(id: string): Promise<MusicArtistPage> {
    const raw = await requireBridge().getArtist(id);
    return parseJson<MusicArtistPage>(raw);
  },

  async getPlaylist(id: string): Promise<MusicPlaylistPage> {
    const raw = await requireBridge().getPlaylist(id);
    return parseJson<MusicPlaylistPage>(raw);
  },
};

export default MusicBridge;
