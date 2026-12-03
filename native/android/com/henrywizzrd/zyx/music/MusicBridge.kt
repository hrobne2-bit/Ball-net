package com.henrywizzrd.zyx.music

import com.arturo254.opentune.innertube.NewPipeUtils
import com.arturo254.opentune.innertube.YouTube
import com.arturo254.opentune.innertube.models.AlbumItem
import com.arturo254.opentune.innertube.models.Artist
import com.arturo254.opentune.innertube.models.ArtistItem
import com.arturo254.opentune.innertube.models.PlaylistItem
import com.arturo254.opentune.innertube.models.SongItem
import com.arturo254.opentune.innertube.models.WatchEndpoint.WatchEndpointMusicSupportedConfigs.WatchEndpointMusicConfig.Companion.MUSIC_VIDEO_TYPE_OMV
import com.arturo254.opentune.innertube.models.WatchEndpoint.WatchEndpointMusicSupportedConfigs.WatchEndpointMusicConfig.Companion.MUSIC_VIDEO_TYPE_UGC
import com.arturo254.opentune.innertube.models.YTItem
import com.arturo254.opentune.innertube.models.YouTubeClient
import com.arturo254.opentune.innertube.models.response.PlayerResponse
import com.arturo254.opentune.innertube.utils.completed
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.Locale

class MusicBridge(
    reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    }

    override fun getName(): String = "MusicBridge"

    override fun invalidate() {
        super.invalidate()
        scope.cancel()
    }

    @ReactMethod
    fun search(query: String, promise: Promise) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            promise.resolve(json.encodeToString(BridgeSearchResults()))
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val summary = YouTube.searchSummary(trimmed).getOrThrow()
                var topCard: BridgeCard? = null
                val songs = mutableListOf<BridgeSong>()
                val videos = mutableListOf<BridgeSong>()
                val albums = mutableListOf<BridgeCard>()
                val artists = mutableListOf<BridgeCard>()
                val playlists = mutableListOf<BridgeCard>()

                val seenSongs = HashSet<String>()
                val seenVideos = HashSet<String>()
                val seenAlbums = HashSet<String>()
                val seenArtists = HashSet<String>()
                val seenPlaylists = HashSet<String>()

                summary.summaries.forEachIndexed { idx, section ->
                    val isTopSection = idx == 0 && section.title.equals("Top results", ignoreCase = true)
                    section.items.forEachIndexed { itemIdx, item ->
                        if (isTopSection && itemIdx == 0 && topCard == null) {
                            topCard = item.toBridgeCard()
                            return@forEachIndexed
                        }
                        when (item) {
                            is SongItem -> {
                                val dto = item.toBridgeSong()
                                if (item.isVideoType()) {
                                    if (seenVideos.add(dto.id)) videos.add(dto)
                                } else {
                                    if (seenSongs.add(dto.id)) songs.add(dto)
                                }
                            }
                            is AlbumItem -> {
                                if (seenAlbums.add(item.id)) albums.add(item.toBridgeCard())
                            }
                            is ArtistItem -> {
                                if (seenArtists.add(item.id)) artists.add(item.toBridgeCard())
                            }
                            is PlaylistItem -> {
                                if (seenPlaylists.add(item.id)) playlists.add(item.toBridgeCard())
                            }
                        }
                    }
                }

                BridgeSearchResults(
                    top = topCard,
                    songs = songs,
                    videos = videos,
                    albums = albums,
                    artists = artists,
                    playlists = playlists,
                )
            }.onSuccess { result ->
                promise.resolve(json.encodeToString(result))
            }.onFailure { error ->
                promise.reject("E_SEARCH", error.message ?: "Search failed", error)
            }
        }
    }

    @ReactMethod
    fun searchFiltered(query: String, kind: String, promise: Promise) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            promise.resolve(json.encodeToString(BridgeSearchResults()))
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val normalizedKind = kind.trim().lowercase(Locale.US)
                if (normalizedKind == "all") {
                    val summary = YouTube.searchSummary(trimmed).getOrThrow()
                    var topCard: BridgeCard? = null
                    val songs = mutableListOf<BridgeSong>()
                    val videos = mutableListOf<BridgeSong>()
                    val albums = mutableListOf<BridgeCard>()
                    val artists = mutableListOf<BridgeCard>()
                    val playlists = mutableListOf<BridgeCard>()

                    summary.summaries.forEachIndexed { idx, section ->
                        val isTopSection = idx == 0 && section.title.equals("Top results", ignoreCase = true)
                        section.items.forEachIndexed { itemIdx, item ->
                            if (isTopSection && itemIdx == 0 && topCard == null) {
                                topCard = item.toBridgeCard()
                                return@forEachIndexed
                            }
                            when (item) {
                                is SongItem -> {
                                    val dto = item.toBridgeSong()
                                    if (item.isVideoType()) videos.add(dto) else songs.add(dto)
                                }
                                is AlbumItem -> albums.add(item.toBridgeCard())
                                is ArtistItem -> artists.add(item.toBridgeCard())
                                is PlaylistItem -> playlists.add(item.toBridgeCard())
                            }
                        }
                    }

                    return@runCatching BridgeSearchResults(
                        top = topCard,
                        songs = songs.distinctBy { it.id },
                        videos = videos.distinctBy { it.id },
                        albums = albums.distinctBy { it.id },
                        artists = artists.distinctBy { it.id },
                        playlists = playlists.distinctBy { it.id },
                    )
                }

                if (normalizedKind == "song") {
                    val songResult = YouTube.search(trimmed, YouTube.SearchFilter.FILTER_SONG).getOrNull()
                    val videoResult = YouTube.search(trimmed, YouTube.SearchFilter.FILTER_VIDEO).getOrNull()
                    val songs = songResult?.items.orEmpty().filterIsInstance<SongItem>().map { it.toBridgeSong() }.distinctBy { it.id }
                    val videos = videoResult?.items.orEmpty().filterIsInstance<SongItem>().map { it.toBridgeSong() }.distinctBy { it.id }
                    return@runCatching BridgeSearchResults(
                        songs = songs,
                        videos = videos,
                    )
                }

                val filter = when (normalizedKind) {
                    "video", "youtube" -> YouTube.SearchFilter.FILTER_VIDEO
                    "album" -> YouTube.SearchFilter.FILTER_ALBUM
                    "artist" -> YouTube.SearchFilter.FILTER_ARTIST
                    "playlist" -> YouTube.SearchFilter.FILTER_COMMUNITY_PLAYLIST
                    else -> YouTube.SearchFilter.FILTER_SONG
                }

                val res = YouTube.search(trimmed, filter).getOrThrow()
                val songs = mutableListOf<BridgeSong>()
                val videos = mutableListOf<BridgeSong>()
                val albums = mutableListOf<BridgeCard>()
                val artists = mutableListOf<BridgeCard>()
                val playlists = mutableListOf<BridgeCard>()

                res.items.forEach { item ->
                    when (item) {
                        is SongItem -> {
                            val dto = item.toBridgeSong()
                            if (normalizedKind == "video" || normalizedKind == "youtube" || item.isVideoType()) {
                                videos.add(dto)
                            } else {
                                songs.add(dto)
                            }
                        }
                        is AlbumItem -> albums.add(item.toBridgeCard())
                        is ArtistItem -> artists.add(item.toBridgeCard())
                        is PlaylistItem -> playlists.add(item.toBridgeCard())
                    }
                }

                BridgeSearchResults(
                    songs = songs.distinctBy { it.id },
                    videos = videos.distinctBy { it.id },
                    albums = albums.distinctBy { it.id },
                    artists = artists.distinctBy { it.id },
                    playlists = playlists.distinctBy { it.id },
                    continuation = res.continuation,
                )
            }.onSuccess { result ->
                promise.resolve(json.encodeToString(result))
            }.onFailure { error ->
                promise.reject("E_SEARCH_FILTERED", error.message ?: "Filtered search failed", error)
            }
        }
    }

    @ReactMethod
    fun getSuggestions(query: String, promise: Promise) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            promise.resolve(json.encodeToString(BridgeSuggestions()))
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val suggestions = YouTube.searchSuggestions(trimmed).getOrThrow()
                BridgeSuggestions(
                    queries = suggestions.queries,
                    items = suggestions.recommendedItems.mapNotNull { it.toBridgeSuggestItem() },
                )
            }.onSuccess { result ->
                promise.resolve(json.encodeToString(result))
            }.onFailure { error ->
                promise.reject("E_SUGGESTIONS", error.message ?: "Failed to load suggestions", error)
            }
        }
    }

    @ReactMethod
    fun getMoodAndGenres(promise: Promise) {
        scope.launch {
            runCatching {
                ensureVisitorData()
                val groups = YouTube.moodAndGenres().getOrThrow()
                groups.map { group ->
                    BridgeGenreGroup(
                        title = group.title,
                        items = group.items.map { item ->
                            BridgeGenre(
                                title = item.title,
                                params = item.endpoint.params ?: "",
                                browseId = item.endpoint.browseId,
                                color = formatStripeColor(item.stripeColor),
                            )
                        },
                    )
                }
            }.onSuccess { groups ->
                promise.resolve(json.encodeToString(groups))
            }.onFailure { error ->
                promise.reject("E_GENRES", error.message ?: "Failed to load mood and genres", error)
            }
        }
    }

    @ReactMethod
    fun getStreamUrl(videoId: String, promise: Promise) {
        val cleanId = videoId.trim()
        if (cleanId.isEmpty()) {
            promise.reject("E_INVALID_ARGS", "videoId must not be empty")
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val clients = listOf(
                    YouTubeClient.ANDROID_VR_1_61_48,
                    YouTubeClient.ANDROID_VR_1_43_32,
                    YouTubeClient.ANDROID_VR_NO_AUTH,
                    YouTubeClient.IOS_MUSIC,
                    YouTubeClient.IOS,
                    YouTubeClient.ANDROID_MUSIC,
                    YouTubeClient.MOBILE,
                    YouTubeClient.WEB_REMIX,
                )

                val errors = mutableListOf<String>()
                for (client in clients) {
                    val playerResponse = YouTube.player(
                        videoId = cleanId,
                        client = client,
                        setLogin = false,
                    ).getOrElse { err ->
                        errors.add("${client.clientName}: ${err.message}")
                        continue
                    }

                    if (playerResponse.playabilityStatus.status != "OK") {
                        errors.add("${client.clientName}: ${playerResponse.playabilityStatus.status} (${playerResponse.playabilityStatus.reason ?: "unplayable"})")
                        continue
                    }

                    val format = selectBestAudioFormat(playerResponse)
                    if (format == null) {
                        errors.add("${client.clientName}: no audio format")
                        continue
                    }

                    val streamUrl = NewPipeUtils.getStreamUrl(
                        format = format,
                        videoId = cleanId,
                        client = client,
                    ).getOrElse { err ->
                        errors.add("${client.clientName}: ${err.message}")
                        continue
                    }

                    val details = playerResponse.videoDetails
                    return@runCatching BridgeStreamInfo(
                        videoId = cleanId,
                        url = streamUrl,
                        mimeType = format.mimeType,
                        bitrate = format.averageBitrate ?: format.bitrate,
                        itag = format.itag,
                        client = client.friendlyName ?: client.clientName,
                        expiresInSeconds = playerResponse.streamingData?.expiresInSeconds,
                        durationSeconds = details?.lengthSeconds?.toIntOrNull()
                            ?: format.approxDurationMs?.toLongOrNull()?.div(1000)?.toInt(),
                        title = details?.title,
                        author = details?.author,
                        thumbnail = details?.thumbnail?.thumbnails?.lastOrNull()?.url,
                    )
                }

                throw IllegalStateException("No client could resolve stream for $cleanId: ${errors.joinToString("; ")}")
            }.onSuccess { streamInfo ->
                promise.resolve(json.encodeToString(streamInfo))
            }.onFailure { error ->
                promise.reject("E_STREAM_URL", error.message ?: "Failed to resolve stream URL", error)
            }
        }
    }

    @ReactMethod
    fun getAlbum(id: String, promise: Promise) {
        val cleanId = id.trim()
        if (cleanId.isEmpty()) {
            promise.reject("E_INVALID_ARGS", "Album id must not be empty")
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val page = YouTube.album(cleanId, withSongs = true).getOrThrow()
                BridgeAlbumPage(
                    id = page.album.id,
                    browseId = page.album.browseId,
                    playlistId = page.album.playlistId,
                    title = page.album.title,
                    artists = page.album.artists.orEmpty().map { it.toBridgeArtistRef() },
                    year = page.album.year,
                    thumbnail = page.album.thumbnail,
                    explicit = page.album.explicit,
                    releaseType = page.album.releaseType.name,
                    shareLink = page.album.shareLink,
                    songs = page.songs.map { it.toBridgeSong() },
                    otherVersions = page.otherVersions.map { it.toBridgeCard() },
                )
            }.onSuccess { album ->
                promise.resolve(json.encodeToString(album))
            }.onFailure { error ->
                promise.reject("E_ALBUM", error.message ?: "Failed to fetch album", error)
            }
        }
    }

    @ReactMethod
    fun getArtist(id: String, promise: Promise) {
        val cleanId = id.trim()
        if (cleanId.isEmpty()) {
            promise.reject("E_INVALID_ARGS", "Artist id must not be empty")
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val page = YouTube.artist(cleanId).getOrThrow()
                BridgeArtistPage(
                    id = page.artist.id,
                    title = page.artist.title,
                    thumbnail = page.artist.thumbnail,
                    channelId = page.artist.channelId,
                    subscriberCountText = page.artist.subscriberCountText,
                    monthlyListenerCountText = page.artist.monthlyListenerCountText,
                    description = page.description,
                    shareLink = page.artist.shareLink,
                    sections = page.sections.map { section ->
                        BridgeArtistSection(
                            title = section.title,
                            browseId = section.moreEndpoint?.browseId,
                            params = section.moreEndpoint?.params,
                            items = section.items.map { it.toBridgeCard() },
                        )
                    },
                )
            }.onSuccess { artist ->
                promise.resolve(json.encodeToString(artist))
            }.onFailure { error ->
                promise.reject("E_ARTIST", error.message ?: "Failed to fetch artist", error)
            }
        }
    }

    @ReactMethod
    fun getPlaylist(id: String, promise: Promise) {
        val cleanId = id.trim().removePrefix("VL")
        if (cleanId.isEmpty()) {
            promise.reject("E_INVALID_ARGS", "Playlist id must not be empty")
            return
        }
        scope.launch {
            runCatching {
                ensureVisitorData()
                val page = YouTube.playlist(cleanId).completed().getOrThrow()
                BridgePlaylistPage(
                    id = page.playlist.id,
                    title = page.playlist.title,
                    author = page.playlist.author?.toBridgeArtistRef(),
                    songCountText = page.playlist.songCountText,
                    thumbnail = page.playlist.thumbnail,
                    description = page.playlist.description,
                    isEditable = page.playlist.isEditable,
                    shareLink = page.playlist.shareLink,
                    songs = page.songs.map { it.toBridgeSong() },
                )
            }.onSuccess { playlist ->
                promise.resolve(json.encodeToString(playlist))
            }.onFailure { error ->
                promise.reject("E_PLAYLIST", error.message ?: "Failed to fetch playlist", error)
            }
        }
    }

    private suspend fun ensureVisitorData() {
        if (YouTube.visitorData.isNullOrBlank()) {
            YouTube.visitorData().getOrNull()?.let { YouTube.visitorData = it }
        }
    }

    private fun selectBestAudioFormat(playerResponse: PlayerResponse): PlayerResponse.StreamingData.Format? {
        val adaptiveAudio = playerResponse.streamingData?.adaptiveFormats.orEmpty()
            .filter { it.isAudio && !it.url.isNullOrBlank() }
        if (adaptiveAudio.isNotEmpty()) {
            return adaptiveAudio.maxWithOrNull(
                compareBy<PlayerResponse.StreamingData.Format> {
                    it.mimeType.startsWith("audio/mp4", ignoreCase = true)
                }.thenBy {
                    it.averageBitrate ?: it.bitrate
                }
            )
        }
        return playerResponse.streamingData?.formats.orEmpty()
            .filter { !it.url.isNullOrBlank() }
            .maxByOrNull { it.averageBitrate ?: it.bitrate }
    }

    private fun SongItem.isVideoType(): Boolean {
        val type = endpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType
        return type == MUSIC_VIDEO_TYPE_OMV || type == MUSIC_VIDEO_TYPE_UGC
    }

    private fun Artist.toBridgeArtistRef(): BridgeArtistRef = BridgeArtistRef(id = id, name = name)

    private fun SongItem.toBridgeSong(): BridgeSong = BridgeSong(
        id = id,
        title = title,
        artist = artists.joinToString(", ") { it.name },
        artists = artists.map { it.toBridgeArtistRef() },
        album = album?.name,
        albumId = album?.id,
        duration = duration,
        thumb = thumbnail,
        explicit = explicit,
        shareLink = shareLink,
    )

    private fun YTItem.toBridgeCard(): BridgeCard = when (this) {
        is SongItem -> {
            val dto = toBridgeSong()
            val kind = if (isVideoType()) "video" else "song"
            BridgeCard(
                kind = kind,
                id = id,
                title = title,
                subtitle = listOfNotNull(
                    artists.joinToString(", ") { it.name }.takeIf { it.isNotBlank() },
                    album?.name,
                ).joinToString(" • "),
                thumb = thumbnail,
                song = dto,
            )
        }
        is AlbumItem -> BridgeCard(
            kind = "album",
            id = browseId,
            title = title,
            subtitle = listOfNotNull(
                artists?.joinToString(", ") { it.name }?.takeIf { it.isNotBlank() },
                year?.toString(),
            ).joinToString(" • "),
            thumb = thumbnail,
            playlistId = playlistId,
        )
        is ArtistItem -> BridgeCard(
            kind = "artist",
            id = id,
            title = title,
            subtitle = monthlyListenerCountText ?: subscriberCountText ?: "",
            thumb = thumbnail,
        )
        is PlaylistItem -> BridgeCard(
            kind = "playlist",
            id = id,
            title = title,
            subtitle = listOfNotNull(
                author?.name?.takeIf { it.isNotBlank() },
                songCountText,
            ).joinToString(" • "),
            thumb = thumbnail,
        )
    }

    private fun YTItem.toBridgeSuggestItem(): BridgeSuggestItem? = when (this) {
        is SongItem -> {
            val dto = toBridgeSong()
            val kind = if (isVideoType()) "video" else "song"
            BridgeSuggestItem(
                kind = kind,
                id = id,
                title = title,
                subtitle = dto.artist,
                thumb = thumbnail,
                song = dto,
            )
        }
        is ArtistItem -> BridgeSuggestItem(
            kind = "artist",
            id = id,
            title = title,
            subtitle = monthlyListenerCountText ?: subscriberCountText ?: "",
            thumb = thumbnail,
        )
        is AlbumItem -> BridgeSuggestItem(
            kind = "album",
            id = browseId,
            title = title,
            subtitle = listOfNotNull(
                artists?.joinToString(", ") { it.name }?.takeIf { it.isNotBlank() },
                year?.toString(),
            ).joinToString(" • "),
            thumb = thumbnail,
        )
        is PlaylistItem -> BridgeSuggestItem(
            kind = "playlist",
            id = id,
            title = title,
            subtitle = author?.name ?: songCountText ?: "",
            thumb = thumbnail,
        )
    }

    private fun formatStripeColor(argb: Long): String {
        val rgb = argb and 0xFFFFFFL
        return String.format(Locale.US, "#%06x", rgb)
    }
}

@Serializable
data class BridgeArtistRef(
    val id: String? = null,
    val name: String,
)

@Serializable
data class BridgeSong(
    val id: String,
    val title: String,
    val artist: String,
    val artists: List<BridgeArtistRef> = emptyList(),
    val album: String? = null,
    val albumId: String? = null,
    val duration: Int? = null,
    val thumb: String? = null,
    val explicit: Boolean = false,
    val shareLink: String? = null,
)

@Serializable
data class BridgeCard(
    val kind: String,
    val id: String,
    val title: String,
    val subtitle: String = "",
    val thumb: String? = null,
    val playlistId: String? = null,
    val song: BridgeSong? = null,
)

@Serializable
data class BridgeSearchResults(
    val top: BridgeCard? = null,
    val songs: List<BridgeSong> = emptyList(),
    val videos: List<BridgeSong> = emptyList(),
    val albums: List<BridgeCard> = emptyList(),
    val artists: List<BridgeCard> = emptyList(),
    val playlists: List<BridgeCard> = emptyList(),
    val continuation: String? = null,
)

@Serializable
data class BridgeSuggestItem(
    val kind: String,
    val id: String,
    val title: String,
    val subtitle: String = "",
    val thumb: String? = null,
    val song: BridgeSong? = null,
)

@Serializable
data class BridgeSuggestions(
    val queries: List<String> = emptyList(),
    val items: List<BridgeSuggestItem> = emptyList(),
)

@Serializable
data class BridgeGenre(
    val title: String,
    val params: String,
    val browseId: String,
    val color: String,
)

@Serializable
data class BridgeGenreGroup(
    val title: String,
    val items: List<BridgeGenre>,
)

@Serializable
data class BridgeStreamInfo(
    val videoId: String,
    val url: String,
    val mimeType: String,
    val bitrate: Int,
    val itag: Int,
    val client: String,
    val expiresInSeconds: Int? = null,
    val durationSeconds: Int? = null,
    val title: String? = null,
    val author: String? = null,
    val thumbnail: String? = null,
)

@Serializable
data class BridgeAlbumPage(
    val id: String,
    val browseId: String,
    val playlistId: String,
    val title: String,
    val artists: List<BridgeArtistRef> = emptyList(),
    val year: Int? = null,
    val thumbnail: String? = null,
    val explicit: Boolean = false,
    val releaseType: String,
    val shareLink: String,
    val songs: List<BridgeSong> = emptyList(),
    val otherVersions: List<BridgeCard> = emptyList(),
)

@Serializable
data class BridgeArtistSection(
    val title: String,
    val browseId: String? = null,
    val params: String? = null,
    val items: List<BridgeCard> = emptyList(),
)

@Serializable
data class BridgeArtistPage(
    val id: String,
    val title: String,
    val thumbnail: String? = null,
    val channelId: String? = null,
    val subscriberCountText: String? = null,
    val monthlyListenerCountText: String? = null,
    val description: String? = null,
    val shareLink: String,
    val sections: List<BridgeArtistSection> = emptyList(),
)

@Serializable
data class BridgePlaylistPage(
    val id: String,
    val title: String,
    val author: BridgeArtistRef? = null,
    val songCountText: String? = null,
    val thumbnail: String? = null,
    val description: String? = null,
    val isEditable: Boolean = false,
    val shareLink: String,
    val songs: List<BridgeSong> = emptyList(),
)
