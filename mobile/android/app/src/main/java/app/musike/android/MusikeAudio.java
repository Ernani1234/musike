package app.musike.android;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Plays audio with ExoPlayer, so the music doesn't go through the WebView's media stack, which YouTube's
 * audio streams are rejected by. The web app drives it through the same API as the iOS side (MusikeAudio.swift)
 * and gets window.__musikeAudioEvent(...) back.
 */
final class MusikeAudio {

	private final Plugin plugin;
	private final Handler main = new Handler(Looper.getMainLooper());
	private ExoPlayer player;
	private boolean ended;
	private final Runnable ticker = new Runnable() {
		@Override
		public void run() {
			if (player != null) {
				emit("time", player.getCurrentPosition() / 1000.0, durationSeconds(), bufferedSeconds());
			}
			main.postDelayed(this, 500);
		}
	};

	MusikeAudio(Plugin plugin) {
		this.plugin = plugin;
	}

	void load(String url, double startAt) {
		main.post(() -> {
			release();
			if (url == null || url.isEmpty()) {
				emit("error", "No stream");
				return;
			}
			ended = false;
			DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
				.setUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36")
				.setDefaultRequestProperties(Collections.singletonMap("Range", "bytes=0-"));
			DataSource.Factory logging = () -> {
				DataSource source = http.createDataSource();
				return new DataSource() {
					@Override
					public void addTransferListener(TransferListener listener) {
						source.addTransferListener(listener);
					}

					@Override
					public long open(DataSpec spec) throws IOException {
						Log.i("MusikeAudioHttp", "open uri=" + spec.uri + " position=" + spec.position + " headers=" + spec.httpRequestHeaders);
						try {
							return source.open(spec);
						} catch (IOException e) {
							Log.e("MusikeAudioHttp", "open failed uri=" + spec.uri + " error=" + e);
							throw e;
						}
					}

					@Override
					public int read(byte[] buffer, int offset, int length) throws IOException {
						return source.read(buffer, offset, length);
					}

					@Override
					public Uri getUri() {
						return source.getUri();
					}

					@Override
					public Map<String, List<String>> getResponseHeaders() {
						return source.getResponseHeaders();
					}

					@Override
					public void close() throws IOException {
						source.close();
					}
				};
			};
			player = new ExoPlayer.Builder(plugin.getContext())
				.setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(plugin.getContext(), logging)))
				.build();
			player.addListener(new Player.Listener() {
				@Override
				public void onPlaybackStateChanged(int state) {
					if (state == Player.STATE_READY) {
						emit("ready", durationSeconds());
						if (startAt > 0) seek(startAt);
					} else if (state == Player.STATE_ENDED && !ended) {
						ended = true;
						emit("ended");
					}
				}

				@Override
				public void onPlayerError(PlaybackException error) {
					Log.e("MusikeAudio", "ExoPlayer error code=" + error.errorCode + " " + error.getErrorCodeName() + " cause=" + error.getCause());
					emit("error", error.getMessage() == null ? "Playback failed" : error.getMessage());
				}
			});
			player.setMediaItem(MediaItem.fromUri(url));
			player.prepare();
			main.removeCallbacks(ticker);
			main.post(ticker);
		});
	}

	void play() {
		main.post(() -> {
			if (player == null) return;
			player.play();
			emit("playing");
		});
	}

	void pause() {
		main.post(() -> {
			if (player != null) player.pause();
		});
	}

	void seek(double to) {
		main.post(() -> {
			if (player == null) return;
			player.seekTo(Math.max(0, Math.round(to * 1000)));
			emit("seeked", to, durationSeconds(), bufferedSeconds());
		});
	}

	void setVolume(double value) {
		main.post(() -> {
			if (player != null) player.setVolume((float) value);
		});
	}

	void setMuted(boolean muted) {
		main.post(() -> {
			if (player != null) player.setVolume(muted ? 0f : 1f);
		});
	}

	private void release() {
		main.removeCallbacks(ticker);
		if (player != null) {
			player.release();
			player = null;
		}
	}

	private double durationSeconds() {
		if (player == null) return 0;
		long ms = player.getDuration();
		return ms == androidx.media3.common.C.TIME_UNSET ? 0 : ms / 1000.0;
	}

	private double bufferedSeconds() {
		if (player == null) return 0;
		return player.getBufferedPosition() / 1000.0;
	}

	private void emit(String event) {
		send(event, new JSObject());
	}

	private void emit(String event, String message) {
		JSObject data = new JSObject();
		data.put("message", message);
		send(event, data);
	}

	private void emit(String event, double duration) {
		JSObject data = new JSObject();
		data.put("duration", duration);
		send(event, data);
	}

	private void emit(String event, double position, double duration, double buffered) {
		JSObject data = new JSObject();
		data.put("position", position);
		data.put("duration", duration);
		data.put("buffered", buffered);
		send(event, data);
	}

	private void send(String event, JSObject data) {
		String js = "window.__musikeAudioEvent && window.__musikeAudioEvent('" + event + "', " + data.toString() + ")";
		main.post(() -> plugin.getBridge().eval(js, null));
	}
}
