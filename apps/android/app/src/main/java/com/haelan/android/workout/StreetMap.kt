package com.haelan.android.workout

import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.VisibleForTesting
import com.haelan.android.InstanceClient
import com.haelan.android.InstanceClient.Outcome
import com.haelan.android.glance.GlanceClient
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.log.Logger
import org.maplibre.android.maps.Style
import org.maplibre.android.module.http.HttpRequestUtil
import org.maplibre.android.offline.OfflineManager
import org.maplibre.android.snapshotter.MapSnapshot
import org.maplibre.android.snapshotter.MapSnapshotter
import org.maplibre.android.storage.FileSource
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume

/** A picture of streets: what [mapStyle] made, the part of the world, and its size in dp. */
data class StreetPicture(val style: String, val box: RouteBox, val width: Int, val height: Int, val density: Float)

/** The streets under a route: whether an admin of the server allows them, and who draws them. */
class Streets(val allowed: suspend () -> Boolean, val picture: suspend (StreetPicture) -> Bitmap?)

/**
 * Whether the server's admin switched the map under routes on. Asked every time and stored nowhere:
 * a map shows its maker where somebody lives, so only a yes from now counts, and no answer is a no.
 */
suspend fun streetsAllowed(
    server: String,
    cookie: String,
    transport: GlanceClient.Transport = GlanceClient.Transport { to, path, session, headers -> InstanceClient.get(to, path, session, headers) { it } },
): Boolean = withContext(Dispatchers.IO) {
    when (val answer = transport.get(server, "/api/settings/route-basemap", cookie, emptyMap())) {
        is Outcome.Ok -> runCatching { JSONObject(answer.value.body).get("enabled") == true }.getOrDefault(false)
        is Outcome.Failed -> false
    }
}

private const val HOST = "tiles.openfreemap.org"

/** The one place the map may fetch from. */
internal fun isTileServer(url: HttpUrl): Boolean = url.isHttps && url.host == HOST

/** What the library fetches with: the tile server or nothing. [answers] is a test's, in the place of the network. */
internal fun tileClient(answers: () -> Interceptor?): OkHttpClient = OkHttpClient.Builder()
    // A redirect could lead to another host, and is then no answer.
    .followRedirects(false)
    .followSslRedirects(false)
    .addInterceptor { chain ->
        if (!isTileServer(chain.request().url)) throw IOException("the map fetches from $HOST only")
        // The library's own name for the app has the phone's Android version in it.
        val request = chain.request().newBuilder().header("User-Agent", "haelan").build()
        val answer = answers()?.intercept(chain) ?: chain.proceed(request)
        // The library takes a tile that is not found for one with nothing in it, and would draw an
        // empty map. The server has an empty answer for those: not found is a server without tiles.
        if (answer.code == 404 && request.url.pathSegments.first() == "planet") {
            answer.close()
            throw IOException("no such tile")
        }
        answer
    }
    .build()

/** Long enough for a slow connection; the route's plain line is on screen meanwhile. */
private const val WAIT_MS = 15_000L

private const val CLEAR_MS = 5_000L

/** For tiles that had arrived when their picture was stopped, and are still on their way into the cache. */
private const val SETTLE_MS = 300L

/** Around the route, in dp. */
private const val EDGE = 16

/**
 * Draws streets with MapLibre, as a still picture: a map that moves would take the finger that
 * scrolls the page, and holds a drawing surface for as long as it is there. Nothing of the library
 * is started before the first [draw]. All of it runs on the main thread, as the library asks.
 */
object StreetMap {

    private var started = false

    private val main = Handler(Looper.getMainLooper())

    /** The pictures being made. The library itself does not hold on to them. */
    private val working = mutableMapOf<Artist, CancellableContinuation<Bitmap?>>()

    /** What a test answers in the place of the network. */
    @VisibleForTesting
    @Volatile
    internal var answers: Interceptor? = null

    private val client by lazy { tileClient { answers } }

    /** How often everything was forgotten. A page takes it along, so that one of before a sign-out draws nothing after it. */
    @Volatile
    var visit = 0
        private set

    /** Where the library keeps the tiles: in the cache, which is in no backup. */
    @VisibleForTesting
    internal fun folder(context: Context) = File(context.cacheDir, "map")

    /**
     * The picture, or null when it cannot be made: without a connection, when tiles fail or take too
     * long, or when everything was forgotten since [of].
     */
    suspend fun draw(context: Context, wanted: StreetPicture, of: Int): Bitmap? = withContext(Dispatchers.Main) {
        if (of != visit) return@withContext null
        try {
            withTimeoutOrNull(WAIT_MS) {
                start(context.applicationContext)
                make(context.applicationContext, wanted)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            nothing(e)
        } catch (e: LinkageError) {
            // The native code is not there or does not load.
            nothing(e)
        }
    }

    // Only what kind of thing went wrong: a message can have the place in it.
    private fun nothing(e: Throwable): Bitmap? {
        Log.w("haelan-map", "no streets: ${e.javaClass.name}")
        return null
    }

    private fun start(app: Context) {
        val folder = folder(app)
        folder.mkdirs()
        if (started) return
        // The library's messages name the tiles it fetches, and those say where the route is.
        Logger.setVerbosity(Logger.NONE)
        // It keeps tiles among the app's files, which are backed up, unless its first look for a
        // place finds another one.
        FileSource.getResourcesCachePath(object : ContextWrapper(app) {
            override fun getFilesDir() = folder
        })
        MapLibre.getInstance(app)
        // Only now: these look for the library as they load, and never work again when it is not
        // there. Starting it fetches nothing.
        HttpRequestUtil.setLogEnabled(false)
        HttpRequestUtil.setOkHttpClient(client)
        started = true
    }

    private suspend fun make(app: Context, wanted: StreetPicture): Bitmap? = suspendCancellableCoroutine { waiting ->
        val edge = (EDGE * wanted.density).toInt()
        val box = wanted.box
        val artist = Artist(
            app,
            MapSnapshotter.Options(wanted.width, wanted.height)
                .withPixelRatio(wanted.density)
                .withStyleBuilder(Style.Builder().fromJson(wanted.style))
                .withRegion(LatLngBounds.from(box.north, box.east, box.south, box.west))
                .withPadding(edge, edge, edge, edge)
                .withLogo(false)
                .withAttribution(false),
        )
        working[artist] = waiting
        waiting.invokeOnCancellation { main.post { end(artist, null) } }
        artist.start({ end(artist, it.bitmap) }, { end(artist, null) })
    }

    private fun end(artist: Artist, picture: Bitmap?) {
        val waiting = working.remove(artist) ?: return
        artist.release()
        if (waiting.isActive) waiting.resume(picture)
    }

    private class Artist(context: Context, options: Options) : MapSnapshotter(context, options) {

        /** The library writes its own name on the picture here. Whose map it is stands under it, in words. */
        override fun addOverlay(mapSnapshot: MapSnapshot) = Unit

        /** Gives the native side back now. The garbage collector does it too, but late; it then finds nothing left. */
        fun release() {
            cancel()
            finalize()
        }
    }

    /** Stops every picture and deletes every tile. Waits for it, off the main thread. */
    fun forget(context: Context) = runBlocking(Dispatchers.Main) {
        val app = context.applicationContext
        visit++
        val stopped = working.keys.toList()
        stopped.forEach { end(it, null) }
        if (!started) {
            // Tiles of an earlier run of the app: no need to start the library to be rid of them.
            check(folder(app).deleteRecursively()) { "the map's tiles could not be deleted" }
            return@runBlocking
        }
        if (stopped.isNotEmpty()) delay(SETTLE_MS)
        val problem = withTimeoutOrNull(CLEAR_MS) {
            suspendCancellableCoroutine<String> { waiting ->
                OfflineManager.getInstance(app).resetDatabase(object : OfflineManager.FileSourceCallback {
                    override fun onSuccess() = say("")
                    override fun onError(message: String) = say(message)
                    private fun say(problem: String) {
                        if (waiting.isActive) waiting.resume(problem)
                    }
                })
            }
        }
        check(problem == "") { "the map's tiles could not be deleted: ${problem ?: "it took too long"}" }
    }
}
