package app.musike.android;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The app's side of PlaybackService (web/src/native/media.ts): the player reports the track and its progress
 * through update(), and the buttons pressed outside the app come back as "action" events.
 */
@CapacitorPlugin(name = "MusikePlayback")
public class MusikePlaybackPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        PlaybackService.listener = (action, position, mediaId) -> {
            Log.i("MusikePlayback", "Sending action=" + action + " id=" + mediaId + " to WebView");
            JSObject event = new JSObject();
            event.put("action", action);
            if (position >= 0) event.put("position", position);
            if (mediaId != null) event.put("id", mediaId);
            notifyListeners("action", event);
        };
        String pendingTrackId = PlaybackService.takePendingTrackId();
        if (pendingTrackId != null) {
            Log.i("MusikePlayback", "Sending pending playTrack id=" + pendingTrackId + " to WebView");
            JSObject event = new JSObject();
            event.put("action", "playTrack");
            event.put("id", pendingTrackId);
            // Retain this one-shot action until the WebView registers its listener after cold start.
            main.post(() -> notifyListeners("action", event, true));
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        String title = call.getString("title");
        String artist = call.getString("artist");
        String album = call.getString("album");
        String artwork = call.getString("artwork");
        Boolean playing = call.getBoolean("playing");
        Boolean shuffle = call.getBoolean("shuffle");
        Double position = call.getDouble("position");
        Double duration = call.getDouble("duration");
        main.post(() -> {
            PlaybackService.NowPlaying state = PlaybackService.state;
            long now = SystemClock.elapsedRealtime();
            if (position != null) {
                state.positionMs = Math.max(0, Math.round(position * 1000));
            } else {
                state.positionMs = state.currentPositionMs();
            }
            state.positionAt = now;
            if (title != null) state.title = title;
            if (artist != null) state.artist = artist;
            if (album != null) state.album = album;
            if (artwork != null) state.artwork = artwork;
            if (playing != null) state.playing = playing;
            if (shuffle != null) state.shuffle = shuffle;
            if (duration != null) state.durationMs = Math.max(0, Math.round(duration * 1000));
            else if (title != null) state.durationMs = 0; // a new track, not loaded yet
            PlaybackService.refresh(getContext());
        });
        call.resolve();
    }

    @PluginMethod
    public void updateLibrary(PluginCall call) {
        String library = call.getString("library");
        Log.i("MusikePlayback", "Native library update received length=" + (library == null ? 0 : library.length()));
        if (library != null) PlaybackService.updateLibrary(getContext(), library);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        PlaybackService.listener = null;
        PlaybackService.shutdown(getContext());
    }
}
