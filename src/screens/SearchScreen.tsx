import { SplitPane } from '../components/SplitPane';
import { useRotateEnter } from '../components/rotateEnter';
import { onSearchFocusRequest } from './searchFocus';
import { useRenderProbe } from '../components/JankMonitor';
import { ScalePressable } from '../components/PressScale';
import { Stagger } from '../components/Stagger';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import RAnimated, { Easing as REasing, FadeInDown, FadeInUp, FadeOutDown, FadeOutUp, useAnimatedScrollHandler, useSharedValue as useRShared } from 'react-native-reanimated';
import { useDockCollapse } from '../components/dockCollapse';
import { useGlass, GlassFill, glassShadow } from '../components/Glass';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { usePlayerPick } from '../player/PlayerProvider';
import { useContentInsets } from '../components/FloatingDock';
import { useLibrary, type LibraryEntry } from '../data/library';
import {
  isMusicBridgeSupported,
  MusicBridge,
  toTrack,
  youtubeId,
  type MusicCard,
  type MusicGenreGroup,
  type MusicSearchKind,
  type MusicSearchResults,
  type MusicSuggestItem,
  type MusicSuggestions,
  type Track,
} from '../native/MusicBridge';
import { cacheGet, cacheSet, kvGet, kvSet, useDbVersion } from '../data/db';
import { searchUsers, UserRow } from '../data/community';
import { useFrame } from '../components/layout';
import { useSongMenu } from '../components/useSongMenu';
import { useNav } from '../nav/Nav';
import { useT } from '../i18n';
import { useDisplayFont } from '../theme/fonts';
import { popEdge } from '../theme/pop';

const HISTORY = 'search:history';
const EASE_OUT = REasing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = REasing.bezier(0.77, 0, 0.175, 1);
const HISTORY_MAX = 12;
const addHistory = (q: string) => {
  const v = q.trim();
  if (!v) return;
  const list = (kvGet<string[]>(HISTORY) ?? []).filter((x) => x.toLowerCase() !== v.toLowerCase());
  kvSet(HISTORY, [v, ...list].slice(0, HISTORY_MAX));
};
const removeHistory = (q: string) => kvSet(HISTORY, (kvGet<string[]>(HISTORY) ?? []).filter((x) => x !== q));

const H_PAD = 16;
const GAP = 12;
const SUGGEST_DELAY = 120;
const PREFETCH_DELAY = 450;
const CACHE_MAX = 60;

const fmtLong = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s2 = `${Math.floor(sec % 60)}`.padStart(2, '0');
  return h ? `${h}:${`${m}`.padStart(2, '0')}:${s2}` : `${m}:${s2}`;
};
const KINDS: MusicSearchKind[] = ['all', 'song', 'album', 'artist', 'youtube'];

const GENRES_KEY = 'genres:bridge:v1';
const GENRES_TTL = 24 * 3600 * 1000;

function useGenres() {
  const [groups, setGroups] = useState<MusicGenreGroup[] | null>(() => cacheGet<MusicGenreGroup[]>(GENRES_KEY)?.value ?? null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!isMusicBridgeSupported) {
      setErrorMsg('MusicBridge unavailable');
      return;
    }
    const c = cacheGet<MusicGenreGroup[]>(GENRES_KEY);
    if (reloadNonce === 0 && c && Date.now() - c.at < GENRES_TTL) return;
    let dead = false;
    setErrorMsg(null);
    MusicBridge.getMoodAndGenres()
      .then((g) => {
        if (dead) return;
        setGroups(g);
        cacheSet(GENRES_KEY, g);
      })
      .catch((e) => {
        console.warn('[MusicBridge.getMoodAndGenres]', e);
        if (!dead) setErrorMsg(String((e as Error)?.message ?? e));
      });
    return () => {
      dead = true;
    };
  }, [reloadNonce]);

  return {
    groups,
    failed: errorMsg !== null && !groups,
    errorMsg,
    retry: () => setReloadNonce((n) => n + 1),
  };
}

const suggestCache = new Map<string, Promise<MusicSuggestions>>();
const searchCache = new Map<string, Promise<MusicSearchResults>>();

function cached<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = load();
  p.catch(() => cache.delete(key));
  cache.set(key, p);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

const norm = (q: string) => q.trim().toLowerCase();
const getSuggest = (q: string) => cached(suggestCache, norm(q), () => MusicBridge.getSuggestions(q.trim()));
const getResults = (q: string, kind: MusicSearchKind) =>
  cached(searchCache, `${kind}:${norm(q)}`, () => MusicBridge.search(q.trim(), kind));

export function SearchScreen() {
  const df = useDisplayFont();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => onSearchFocusRequest(() => inputRef.current?.focus()), []);
  const searchY = useRShared(0);
  const dockScroll = useAnimatedScrollHandler((e) => {
    searchY.value = e.contentOffset.y;
  });
  useDockCollapse(searchY);
  const { theme, landscape } = useTheme();
  const rotEnter = useRotateEnter();
  const { track, playTrack } = usePlayerPick('track', 'playTrack');
  const tr = useT();
  const songMenu = useSongMenu();
  const { push } = useNav();
  const pad = useContentInsets();
  const { width } = useFrame();
  const genreList = useGenres();

  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'typing' | 'results'>('typing');
  const [suggest, setSuggest] = useState<MusicSuggestions | null>(null);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [kind, setKind] = useState<MusicSearchKind>('all');
  const [results, setResults] = useState<MusicSearchResults | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const [resultsBusy, setResultsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userMode, setUserMode] = useState(false);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [usersFor, setUsersFor] = useState<string | null>(null);
  const [usersFailed, setUsersFailed] = useState(false);
  const [focused, setFocused] = useState(false);
  const searchAnim = useRef(false);
  const dbv = useDbVersion();
  const history = useMemo(() => kvGet<string[]>(HISTORY) ?? [], [dbv]); // eslint-disable-line react-hooks/exhaustive-deps
  useRenderProbe('Search', { focused, query, mode, suggest, results, users, track, dbv, kind });

  const latest = useRef('');
  const latestSearch = useRef('');

  useEffect(() => {
    const q = query.trim();
    latest.current = q;
    if (!q || !isMusicBridgeSupported || mode !== 'typing') {
      setSuggestBusy(false);
      return;
    }
    setSuggestBusy(true);
    const t1 = setTimeout(() => {
      getSuggest(q)
        .then((s) => {
          if (latest.current === q) setSuggest(s);
        })
        .catch(() => {})
        .finally(() => {
          if (latest.current === q) setSuggestBusy(false);
        });
    }, SUGGEST_DELAY);
    const t2 = setTimeout(() => {
      getResults(q, kind).catch(() => {});
    }, PREFETCH_DELAY);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [query, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const runSearch = (raw: string, k0: MusicSearchKind = kind, music = false) => {
    const q = raw.trim();
    const ytVid = youtubeId(q);
    const k: MusicSearchKind = ytVid ? 'youtube' : k0;
    const key = `${k}:${q}`;
    if (!q) return;
    if (userMode && !music) return runUsers(q);
    if (!isMusicBridgeSupported) return;
    setUserMode(false);
    addHistory(q);
    Keyboard.dismiss();
    latestSearch.current = key;
    setQuery(q);
    setKind(k);
    setMode('results');
    setError(null);
    setResultsBusy(true);
    getResults(ytVid ?? q, k)
      .then((r) => {
        if (latestSearch.current !== key) return;
        if (ytVid && !r.videos.some((v) => v.id === ytVid)) {
          r = {
            ...r,
            videos: [
              { id: ytVid, title: 'YouTube video', artist: 'YouTube', artists: [], thumb: `https://i.ytimg.com/vi/${ytVid}/mqdefault.jpg` },
              ...r.videos,
            ],
          };
        }
        setResults(r);
        setResultsFor(key);
      })
      .catch((e) => {
        if (latestSearch.current === key) setError(String((e as Error)?.message ?? e));
      })
      .finally(() => {
        if (latestSearch.current === key) setResultsBusy(false);
      });
  };

  const runUsers = (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    Keyboard.dismiss();
    addHistory(q);
    setQuery(q);
    setUserMode(true);
    setMode('results');
    setUsersFailed(false);
    latestSearch.current = `users:${q}`;
    searchUsers(q)
      .then((l) => {
        if (latestSearch.current !== `users:${q}`) return;
        setUsers(l);
        setUsersFor(q);
      })
      .catch(() => {
        if (latestSearch.current === `users:${q}`) setUsersFailed(true);
      });
  };

  const onChangeText = (t: string) => {
    setQuery(t);
    setMode('typing');
    setError(null);
  };

  const clear = () => {
    latest.current = '';
    latestSearch.current = '';
    setQuery('');
    setMode('typing');
    setSuggest(null);
    setResults(null);
    setResultsFor(null);
    setKind('all');
    setError(null);
    setUserMode(false);
    setUsers(null);
    setUsersFor(null);
  };

  const onSuggestItem = (it: MusicSuggestItem) => {
    Keyboard.dismiss();
    if (it.song) {
      const playable = (suggest?.items ?? []).filter((x) => x.song).map((x) => toTrack(x.song!));
      playTrack(toTrack(it.song), playable);
      return;
    }
    if (it.kind === 'album' || it.kind === 'playlist') {
      push({ type: 'collection', source: 'yt', kind: it.kind, id: it.id, title: it.title, thumb: it.thumb });
      return;
    }
    if (it.kind === 'artist') {
      push({ type: 'artist', id: it.id, name: it.title, thumb: it.thumb });
      return;
    }
    runSearch(it.title);
  };

  const { text, textSecondary, accent, accentText } = theme.colors;
  const [rightW, setRightW] = useState(0);
  const innerW = landscape && rightW > 0 ? Math.floor(rightW) - 1 : Math.floor((landscape ? (width - 8) * 0.64 : width) - H_PAD * 2) - 1;
  const cols = landscape ? Math.max(2, Math.floor(innerW / 200)) : Math.max(2, Math.floor(innerW / 180));
  const tileW = Math.floor((innerW - GAP * (cols - 1)) / cols);
  const tileH = landscape ? 78 : 96;

  const library = useLibrary();
  const libResults = useMemo<LibraryEntry[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return library.filter((i) => (i.kind === 'liked' ? tr('lib.liked') : i.title).toLowerCase().includes(q)).slice(0, 6);
  }, [query, library, tr]);
  const openLib = (i: LibraryEntry) => {
    if (i.kind === 'liked') push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: tr('home.liked') });
    else if (i.kind === 'local') push({ type: 'collection', source: 'local', kind: 'playlist', id: i.id, title: i.title, thumb: i.thumb });
    else if (i.kind === 'artist') push({ type: 'artist', id: i.id, name: i.title, thumb: i.thumb });
    else push({ type: 'collection', source: 'yt', kind: i.kind, id: i.id, title: i.title, thumb: i.thumb });
  };
  const openCard = (c: MusicCard) => {
    if (c.kind === 'artist') push({ type: 'artist', id: c.id, name: c.title, thumb: c.thumb });
    else if (c.kind === 'album' || c.kind === 'playlist') push({ type: 'collection', source: 'yt', kind: c.kind, id: c.id, title: c.title, thumb: c.thumb });
  };

  const searching = query.trim().length > 0;
  const showResults = mode === 'results';
  const resultsReady = showResults && resultsFor === `${kind}:${query.trim()}` && !resultsBusy && !!results;

  const kindLabel: Record<MusicSuggestItem['kind'], string> = {
    song: tr('kind.song'),
    video: tr('kind.video'),
    artist: tr('kind.artist'),
    album: tr('kind.album'),
    playlist: tr('kind.playlist'),
  };

  const renderTop = (top: MusicCard, playable: Track[]) => (
    <Pressable
      onPress={() => (top.song ? playTrack(toTrack(top.song), [toTrack(top.song), ...playable]) : openCard(top))}
      onLongPress={top.song ? () => songMenu(toTrack(top.song!)) : undefined}
      style={[styles.topCard, { backgroundColor: theme.colors.surface }]}
    >
      {top.thumb ? (
        <Image source={{ uri: top.thumb }} style={{ width: 84, height: 84, borderRadius: top.kind === 'artist' ? 42 : 6 }} />
      ) : (
        <View style={{ width: 84, height: 84, borderRadius: 6, backgroundColor: theme.colors.skeleton }} />
      )}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ color: top.song?.id === track.id ? accentText : text, fontSize: 20, fontWeight: '800' }}>{top.title}</Text>
        <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 4 }}>{top.subtitle}</Text>
      </View>
      {top.song && (
        <View style={[styles.topPlay, { backgroundColor: accent }]}>
          <Ionicons name="play" size={20} color={theme.colors.onAccent} style={{ marginLeft: 2 }} />
        </View>
      )}
    </Pressable>
  );

  const searchBox = (
    <View style={[styles.searchBox, glassShadow(0.6, theme.colors.glassTint !== 'dark')]}>
      <GlassFill radius={16} solid={0.3} slab />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: 'continuous', borderWidth: 1.4, borderColor: focused ? accent : accent.slice(0, 7) + '88' }]} />
      <Ionicons name="search" size={20} color={text} />
      <TextInput
        ref={inputRef}
        value={query}
        onChangeText={onChangeText}
        onSubmitEditing={() => (userMode ? runUsers(query) : runSearch(query))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        placeholder={tr('search.placeholder')}
        placeholderTextColor={textSecondary}
        selectionColor={accent}
        style={[styles.input, { color: text }]}
      />
      {(suggestBusy || resultsBusy) && searching && <ActivityIndicator size="small" color={text} />}
      {searching && (
        <Pressable onPress={clear} hitSlop={8}>
          <Ionicons name="close" size={20} color={text} />
        </Pressable>
      )}
    </View>
  );

  const browse = (
    <>
      {genreList.groups ? (
        genreList.groups.map((grp, gi) => (
          <View key={`${gi}:${grp.title}`}>
            <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>
              {grp.title || tr('search.browseAll')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
              {grp.items.map((g) => (
                <GenreTile
                  key={g.params || g.title}
                  title={g.title}
                  color={g.color}
                  width={tileW}
                  height={tileH}
                  onPress={() => push({ type: 'genre', title: g.title, params: g.params, color: g.color })}
                />
              ))}
            </View>
          </View>
        ))
      ) : genreList.failed ? (
        <>
          <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>{tr('search.browseAll')}</Text>
          <Pressable onPress={genreList.retry} style={{ paddingVertical: 12 }}>
            <Text style={{ color: textSecondary }}>{tr('search.error', { msg: genreList.errorMsg ?? '' })}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={{ color: text, fontSize: 18, fontWeight: '700', marginTop: 28, marginBottom: 14 }}>{tr('search.browseAll')}</Text>
          <ActivityIndicator color={textSecondary} style={{ marginTop: 12 }} />
        </>
      )}
    </>
  );

  const suggestions = (
    <View style={{ marginTop: 12 }}>
      {!isMusicBridgeSupported && <Text style={{ color: textSecondary }}>{tr('search.phoneOnly')}</Text>}
      {(suggest?.queries ?? []).slice(0, 6).map((q) => (
        <Pressable key={`q-${q}`} onPress={() => runSearch(q)} style={styles.queryRow}>
          <Ionicons name="search" size={18} color={textSecondary} />
          <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 15 }}>
            {q}
          </Text>
          <Pressable onPress={() => onChangeText(q + ' ')} hitSlop={10}>
            <Ionicons name="arrow-up" size={18} color={textSecondary} style={{ transform: [{ rotate: '-45deg' }] }} />
          </Pressable>
        </Pressable>
      ))}
      {(suggest?.items ?? []).map((it) => (
        <Pressable
          key={`s-${it.kind}-${it.id}`}
          onPress={() => onSuggestItem(it)}
          onLongPress={it.song ? () => songMenu(toTrack(it.song!)) : undefined}
          style={styles.row}
        >
          {it.thumb ? (
            <Image source={{ uri: it.thumb }} style={[styles.cover, { borderRadius: it.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
          ) : (
            <View style={[styles.cover, { borderRadius: it.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]}>
              <Ionicons name={it.kind === 'artist' ? 'person' : 'musical-notes'} size={22} color={textSecondary} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: it.id === track.id ? accentText : text, fontSize: 16, fontWeight: '600' }}>
              {it.title}
            </Text>
            <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
              {kindLabel[it.kind]}
              {it.subtitle ? ` • ${it.subtitle}` : ''}
            </Text>
          </View>
          {it.song && (
            <Pressable onPress={() => songMenu(toTrack(it.song!))} hitSlop={12} style={{ paddingLeft: 6 }}>
              <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
            </Pressable>
          )}
        </Pressable>
      ))}
    </View>
  );

  const chipRow = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 10 }}>
      {KINDS.map((k) => {
        const on = !userMode && k === kind;
        return (
          <Pressable
            key={k}
            onPress={() => {
              if (on) return;
              setUserMode(false);
              runSearch(query, k, true);
            }}
            style={[styles.chip, { backgroundColor: on ? accent : theme.colors.surface }, popEdge(true)]}
          >
            <Text style={{ color: on ? theme.colors.onAccent : text, fontWeight: '700', fontSize: 13 }}>{tr(`search.filter.${k}`)}</Text>
          </Pressable>
        );
      })}
      <Pressable onPress={() => !userMode && runUsers(query)} style={[styles.chip, { backgroundColor: userMode ? accent : theme.colors.surface }]}>
        <Text style={{ color: userMode ? theme.colors.onAccent : text, fontWeight: '700', fontSize: 13 }}>{tr('search.filter.users')}</Text>
      </Pressable>
    </ScrollView>
  );

  const usersBody = (
    <View style={{ marginTop: 6 }}>
      <Text style={{ color: textSecondary, fontSize: 13, marginBottom: 6 }}>{tr('community.searchHint')}</Text>
      {usersFailed ? (
        <Pressable onPress={() => runUsers(query)}>
          <Text style={{ color: textSecondary }}>{tr('community.loadFailed')}</Text>
        </Pressable>
      ) : usersFor !== query.trim() || !users ? (
        <ActivityIndicator color={accentText} style={{ marginTop: 20 }} />
      ) : users.length === 0 ? (
        <Text style={{ color: textSecondary, marginTop: 10 }}>{tr('community.noUsers')}</Text>
      ) : (
        users.map((u) => (
          <Pressable key={u.id} onPress={() => push({ type: 'user', id: u.id })} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
            <View style={[styles.cover, { borderRadius: 28, backgroundColor: u.color, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }]}>
              {u.avatar ? <Image source={{ uri: u.avatar }} style={StyleSheet.absoluteFill} /> : <Text style={{ color: '#fff', fontWeight: '800', fontSize: 20 }}>{u.name.slice(0, 1).toUpperCase()}</Text>}
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '700' }}>
                {u.name}
                <Text style={{ color: textSecondary, fontWeight: '500' }}>{u.tag ? ` #${u.tag}` : ''}</Text>
              </Text>
              {u.followers > 0 && <Text style={{ color: textSecondary, fontSize: 12, marginTop: 2 }}>{u.followers} followers</Text>}
            </View>
          </Pressable>
        ))
      )}
    </View>
  );

  const historyList = (
    <View style={{ marginTop: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <Text style={{ color: textSecondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 }}>{tr('search.recent')}</Text>
        <Pressable onPress={() => kvSet(HISTORY, [])} hitSlop={8}>
          <Text style={{ color: textSecondary, fontSize: 12, fontWeight: '600' }}>{tr('search.clearHistory')}</Text>
        </Pressable>
      </View>
      {history.map((h, i) => (
        <RAnimated.View
          key={h}
          entering={searchAnim.current ? FadeInDown.duration(220).delay(i * 30).easing(EASE_OUT) : undefined}
        >
          <Pressable onPress={() => runSearch(h)} style={styles.queryRow}>
            <Ionicons name="time-outline" size={18} color={textSecondary} />
            <Text numberOfLines={1} style={{ flex: 1, color: text, fontSize: 16 }}>{h}</Text>
            <Pressable onPress={() => removeHistory(h)} hitSlop={10}>
              <Ionicons name="close" size={18} color={textSecondary} />
            </Pressable>
          </Pressable>
        </RAnimated.View>
      ))}
    </View>
  );
  const showHistory = focused && !searching && history.length > 0;
  if (focused) searchAnim.current = true;
  const blurSearch = () => {
    if (focused) inputRef.current?.blur();
  };

  const musicBody = (
    <View style={{ marginTop: 14, gap: 4 }}>
      {error && <Text style={{ color: textSecondary }}>{tr('search.error', { msg: error })}</Text>}
      {!resultsReady && !error &&
        Array.from({ length: 6 }).map((_, i) => (
          <View key={`sk-${i}`} style={styles.row}>
            <View style={[styles.cover, { borderRadius: kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.skeleton }]} />
            <View style={{ flex: 1, gap: 8 }}>
              <View style={{ height: 12, width: '70%', borderRadius: 6, backgroundColor: theme.colors.skeleton }} />
              <View style={{ height: 10, width: '45%', borderRadius: 5, backgroundColor: theme.colors.skeleton }} />
            </View>
          </View>
        ))}
      {resultsReady && results && kind === 'youtube' && (() => {
        const vids = results.videos.map(toTrack);
        if (!vids.length) return <Text style={{ color: textSecondary }}>{tr('search.nothing', { q: query.trim() })}</Text>;
        return vids.map((t, i) => (
          <Stagger key={`ytv-${t.id}`} i={i}>
            <Pressable onPress={() => playTrack(t, vids)} onLongPress={() => songMenu(t)} style={styles.row}>
              <Image source={{ uri: t.thumb }} style={[styles.ytThumb, { backgroundColor: theme.colors.surface }]} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={{ color: t.id === track.id ? accentText : text, fontSize: 15, fontWeight: '600' }}>{t.title}</Text>
                <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                  {t.duration ? `${fmtLong(t.duration)} • ` : ''}
                  {t.artist}
                </Text>
              </View>
              <Pressable onPress={() => songMenu(t)} hitSlop={12} style={{ paddingLeft: 6 }}>
                <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
              </Pressable>
            </Pressable>
          </Stagger>
        ));
      })()}
      {resultsReady && results && kind !== 'youtube' && (() => {
        const all = kind === 'all';
        const withSongs = kind === 'all' || kind === 'song';
        const artists = kind === 'all' || kind === 'artist' ? results.artists.slice(0, all ? 3 : 40) : [];
        const seen = new Set([...results.songs, ...results.videos].map((x) => x.id));
        if (results.top?.song) seen.add(results.top.song.id);
        const fromSuggest = withSongs && suggest ? suggest.items.filter((x) => x.song && !seen.has(x.id)).map((x) => x.song!) : [];
        const songs = (withSongs ? [...fromSuggest, ...results.songs] : []).slice(0, all ? 6 : 80).map(toTrack);
        const videos = (withSongs ? results.videos : []).slice(0, all ? 4 : 40).map(toTrack);
        const albums = kind === 'all' || kind === 'album' ? results.albums.slice(0, all ? 6 : 40) : [];
        const libs = all ? libResults : [];
        const top = all ? results.top : undefined;
        const playable = [...songs, ...videos];
        if (!top && !artists.length && !songs.length && !videos.length && !albums.length && !libs.length) {
          return <Text style={{ color: textSecondary }}>{tr('search.nothing', { q: query.trim() })}</Text>;
        }
        const head = (label: string, force = false) => (all || force) && <Text style={[styles.sectionHead, { color: text }]}>{label}</Text>;
        const songRow = (t: Track, label: string) => (
          <Pressable key={`yt-${t.id}`} onPress={() => playTrack(t, playable)} onLongPress={() => songMenu(t)} style={styles.row}>
            <Image source={{ uri: t.thumb }} style={[styles.cover, { backgroundColor: theme.colors.surface, borderRadius: 4 }]} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: t.id === track.id ? accentText : text, fontSize: 16, fontWeight: '600' }}>
                {t.title}
              </Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                {label} • {t.artist}
              </Text>
            </View>
            <Pressable onPress={() => songMenu(t)} hitSlop={12} style={{ paddingLeft: 6 }}>
              <Ionicons name="ellipsis-horizontal" size={20} color={textSecondary} />
            </Pressable>
          </Pressable>
        );
        const cardRow = (c: MusicCard) => (
          <Pressable key={`${c.kind}-${c.id}`} onPress={() => openCard(c)} style={styles.row}>
            {c.thumb ? (
              <Image source={{ uri: c.thumb }} style={[styles.cover, { borderRadius: c.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
            ) : (
              <View style={[styles.cover, { borderRadius: c.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]}>
                <Ionicons name={c.kind === 'artist' ? 'person' : 'disc'} size={22} color={textSecondary} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{c.title}</Text>
              <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                {kindLabel[c.kind as MusicSuggestItem['kind']] ?? ''}
                {c.subtitle ? ` • ${c.subtitle}` : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={textSecondary} />
          </Pressable>
        );
        return (
          <>
            {!landscape && top && renderTop(top, playable)}
            {artists.length > 0 && head(tr('search.filter.artist'))}
            {artists.map(cardRow)}
            {songs.length > 0 && head(tr('search.filter.song'))}
            {songs.map((t, i) => (
              <Stagger key={`st-${t.id}`} i={i}>
                {songRow(t, tr('kind.song'))}
              </Stagger>
            ))}
            {videos.length > 0 && head(tr('kind.video'), true)}
            {videos.map((t) => songRow(t, tr('kind.video')))}
            {albums.length > 0 && head(tr('search.filter.album'))}
            {albums.map(cardRow)}
            {libs.length > 0 && head(tr('search.inLibrary'))}
            {libs.map((r) => (
              <Pressable key={`lib-${r.key}`} onPress={() => openLib(r)} style={styles.row}>
                {r.thumb ? (
                  <Image source={{ uri: r.thumb }} style={[styles.cover, { borderRadius: r.kind === 'artist' ? 28 : 4, backgroundColor: theme.colors.surface }]} />
                ) : (
                  <View style={[styles.cover, { borderRadius: r.kind === 'artist' ? 28 : 4, backgroundColor: r.kind === 'liked' ? '#5B3CC4' : theme.colors.surface }]}>
                    <Ionicons name={r.kind === 'liked' ? 'heart' : r.kind === 'album' ? 'disc' : r.kind === 'artist' ? 'person' : 'musical-notes'} size={22} color={r.kind === 'liked' ? 'rgba(255,255,255,0.85)' : textSecondary} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={{ color: text, fontSize: 16, fontWeight: '600' }}>{r.kind === 'liked' ? tr('lib.liked') : r.title}</Text>
                  <Text numberOfLines={1} style={{ color: textSecondary, fontSize: 13, marginTop: 2 }}>
                    {r.kind === 'artist' ? tr('kind.artist') : r.kind === 'album' ? tr('kind.album') : tr('kind.playlist')}
                  </Text>
                </View>
              </Pressable>
            ))}
          </>
        );
      })()}
    </View>
  );

  const resultsBody = userMode ? usersBody : musicBody;

  if (landscape) {
    const topCard = !userMode && showResults && resultsReady && results && kind === 'all' && results.top
      ? renderTop(results.top, [...results.songs, ...results.videos].map(toTrack))
      : null;
    return (
      <SplitPane
        ratio={0.36}
        topExtra={16}
        left={
          <>
            <Text style={[{ color: text, fontSize: 26, fontWeight: '700', marginTop: 0 }, df]}>{tr('search.title')}</Text>
            {searchBox}
            {showResults && <View style={{ marginTop: 14 }}>{chipRow}</View>}
            {topCard && <View style={{ marginTop: 6 }}>{topCard}</View>}
          </>
        }
        right={
          showHistory ? <View style={{ marginTop: -22 }}>{historyList}</View> : !searching ? <View style={{ marginTop: -28 }} onLayout={(e) => setRightW(e.nativeEvent.layout.width)}>{browse}</View> : !showResults ? <View style={{ marginTop: -12 }}>{suggestions}</View> : <View style={{ gap: 4 }}>{resultsBody}</View>
        }
      />
    );
  }

  return (
    <RAnimated.ScrollView
      onScroll={dockScroll}
      scrollEventThrottle={16}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: pad.bottom + pad.endPadding }}
    >
      <RAnimated.View entering={rotEnter(0, 'up')} style={{ width: '100%', paddingHorizontal: H_PAD }}>
        <Text style={[{ color: text, fontSize: 26, fontWeight: '700', marginTop: pad.top + 16 }, df]}>{tr('search.title')}</Text>
        {searchBox}
        <Pressable onPress={blurSearch} accessible={false} style={{ minHeight: 400 }}>
          {showHistory ? (
            <RAnimated.View
              key="history"
              entering={searchAnim.current ? FadeInDown.duration(240).delay(60).easing(EASE_OUT) : undefined}
              exiting={FadeOutUp.duration(190).easing(EASE_IN_OUT)}
            >
              {historyList}
            </RAnimated.View>
          ) : !searching ? (
            <RAnimated.View
              key="browse"
              entering={searchAnim.current ? FadeInUp.duration(300).delay(110).easing(EASE_OUT) : undefined}
              exiting={FadeOutDown.duration(200).easing(EASE_IN_OUT)}
            >
              {browse}
            </RAnimated.View>
          ) : !showResults ? suggestions : (
            <View style={{ marginTop: 14, gap: 4 }}>
              {chipRow}
              {resultsBody}
            </View>
          )}
        </Pressable>
      </RAnimated.View>
    </RAnimated.ScrollView>
  );
}

const GENRE_ICONS: [RegExp, React.ComponentProps<typeof Ionicons>['name']][] = [
  [/sleep|ngủ/i, 'bed'],
  [/chill|relax|thư giãn/i, 'moon'],
  [/commute|đi lại|đường/i, 'bus'],
  [/energ|năng lượng/i, 'flash'],
  [/feel good|vui|happy/i, 'happy'],
  [/focus|tập trung|study|học/i, 'locate'],
  [/gaming|game|chơi/i, 'game-controller'],
  [/party|tiệc/i, 'sparkles'],
  [/romance|love|lãng mạn|tình/i, 'heart'],
  [/sad|buồn/i, 'rainy'],
  [/workout|fitness|tập luyện|thể dục/i, 'barbell'],
  [/rock|metal/i, 'flame'],
  [/jazz|blues|soul/i, 'musical-note'],
  [/classical|cổ điển/i, 'library'],
  [/hip.?hop|rap/i, 'mic'],
  [/dance|electronic|edm/i, 'pulse'],
  [/country|folk|dân ca/i, 'leaf'],
  [/kids|family|trẻ em/i, 'balloon'],
  [/k-?pop|j-?pop|pop/i, 'star'],
];
const iconFor = (title: string) => GENRE_ICONS.find(([re]) => re.test(title))?.[1] ?? 'musical-notes';
const rgbOf = (hex: string) => {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};

function GenreTile({ title, color, width, height, onPress }: { title: string; color: string; width: number; height: number; onPress: () => void }) {
  const { theme } = useTheme();
  const glass = useGlass();
  const rgb = rgbOf(color);
  const dark = theme.colors.glassTint === 'dark';
  return (
    <ScalePressable onPress={onPress} style={[styles.tile, { width, height }, glassShadow(1, !dark)]}>
      <GlassFill radius={TILE_R} solid={0.5} slab />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: TILE_R, borderCurve: 'continuous', overflow: 'hidden' }]}>
        <LinearGradient
          colors={[`rgba(${rgb},${glass.alpha(dark ? 0.42 : 0.5, dark ? 0.58 : 0.66).toFixed(2)})`, `rgba(${rgb},${dark ? 0.1 : 0.14})`, `rgba(${rgb},0)`]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: TILE_R, borderCurve: 'continuous', borderWidth: 1, borderColor: `rgba(${rgb},0.55)` }]} />
      <Text numberOfLines={2} style={[styles.tileTitle, { color: dark ? '#FFFFFF' : theme.colors.text }]}>{title}</Text>
      <Ionicons
        name={iconFor(title)}
        size={34}
        color={dark ? `rgb(${rgb})` : '#FFFFFF'}
        style={{ position: 'absolute', right: 12, bottom: 10, textShadowColor: `rgba(${rgb},0.9)`, textShadowRadius: 12 }}
      />
    </ScalePressable>
  );
}

const TILE_R = 18;

const styles = StyleSheet.create({
  ytThumb: { width: 96, height: 54, borderRadius: 6 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    marginTop: 16,
  },
  input: { flex: 1, fontSize: 15, fontWeight: '500', paddingVertical: 0 },
  tile: { height: 96, borderRadius: TILE_R, borderCurve: 'continuous', padding: 12 },
  tileTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  queryRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  sectionHead: { fontSize: 18, fontWeight: '800', marginTop: 14, marginBottom: 4 },
  topCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderRadius: 10, marginBottom: 4 },
  topPlay: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  cover: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
});
