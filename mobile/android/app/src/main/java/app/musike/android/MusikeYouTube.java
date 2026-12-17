package app.musike.android;

import android.util.Log;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Resolves a YouTube track's audio URL on the phone, asking the player API as yt-dlp's IOS_PRODUCER client does.
 * Runs its network I/O on a background thread; the WebView's fetch cannot make this request.
 */
public class MusikeYouTube {

	public interface Callback {
		void onResult(String url, String mime, String title, double duration);
		void onError(String message);
	}

	private static final String TAG = "MusikeYouTube";
	private static final String ENDPOINT = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
	private static final String USER_AGENT =
		"com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
	private static final ExecutorService executor = Executors.newSingleThreadExecutor();

	public static void resolve(String videoId, String lang, String region, Callback callback) {
		executor.execute(() -> {
			try {
				JSONObject body = buildBody(videoId, lang, region);
				String response = post(body.toString());
				parse(response, callback);
			} catch (Exception e) {
				Log.w(TAG, "IOS_PRODUCER " + videoId + " threw " + e.getMessage());
				callback.onError(e.getMessage() == null ? "" : e.getMessage());
			}
		});
	}

	private static JSONObject buildBody(String videoId, String lang, String region) throws Exception {
		JSONObject client = new JSONObject()
			.put("clientName", "IOS_PRODUCER")
			.put("clientVersion", "0.147.945")
			.put("deviceMake", "Apple")
			.put("deviceModel", "iPhone16,2")
			.put("osName", "iPhone")
			.put("osVersion", "18.3.2.22D82")
			.put("userAgent", USER_AGENT)
			.put("hl", lang == null || lang.isEmpty() ? "en" : lang)
			.put("gl", region == null || region.isEmpty() ? "US" : region);
		return new JSONObject()
			.put("context", new JSONObject().put("client", client))
			.put("videoId", videoId)
			.put("contentCheckOk", true)
			.put("racyCheckOk", true);
	}

	private static String post(String body) throws Exception {
		HttpURLConnection conn = (HttpURLConnection) new URL(ENDPOINT).openConnection();
		try {
			conn.setRequestMethod("POST");
			conn.setConnectTimeout(10000);
			conn.setReadTimeout(15000);
			conn.setDoOutput(true);
			conn.setRequestProperty("Content-Type", "application/json");
			conn.setRequestProperty("User-Agent", USER_AGENT);
			conn.setRequestProperty("X-Goog-Api-Format-Version", "2");
			try (OutputStream out = conn.getOutputStream()) {
				out.write(body.getBytes(StandardCharsets.UTF_8));
			}
			int code = conn.getResponseCode();
			InputStream in = code < 400 ? conn.getInputStream() : conn.getErrorStream();
			StringBuilder sb = new StringBuilder();
			if (in != null) {
				try (InputStream stream = in) {
					byte[] buf = new byte[8192];
					int n;
					while ((n = stream.read(buf)) != -1) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
				}
			}
			if (code >= 400) throw new Exception("HTTP " + code);
			return sb.toString();
		} finally {
			conn.disconnect();
		}
	}

	private static void parse(String response, Callback callback) throws Exception {
		JSONObject root = new JSONObject(response);
		JSONObject status = root.optJSONObject("playabilityStatus");
		if (status != null) {
			String state = status.optString("status", "");
			if (!state.isEmpty() && !"OK".equals(state)) {
				Log.w(TAG, "IOS_PRODUCER playability " + state + " " + status.optString("reason", ""));
				callback.onError(status.optString("reason", state));
				return;
			}
		}
		JSONObject streaming = root.optJSONObject("streamingData");
		List<JSONObject> formats = new ArrayList<>();
		collect(streaming == null ? null : streaming.optJSONArray("adaptiveFormats"), formats);
		collect(streaming == null ? null : streaming.optJSONArray("formats"), formats);

		JSONObject best = null;
		boolean bestMp4 = false;
		int bestBitrate = 0;
		for (JSONObject f : formats) {
			String mime = f.optString("mimeType", "");
			if (!mime.startsWith("audio/") || !f.has("url")) continue;
			boolean mp4 = mime.startsWith("audio/mp4");
			int bitrate = f.optInt("bitrate", 0);
			if (best == null || (mp4 && !bestMp4) || (mp4 == bestMp4 && bitrate > bestBitrate)) {
				best = f;
				bestMp4 = mp4;
				bestBitrate = bitrate;
			}
		}
		if (best == null) {
			callback.onError("");
			return;
		}
		JSONObject details = root.optJSONObject("videoDetails");
		String title = details == null ? "" : details.optString("title", "");
		double duration = details == null ? 0 : details.optDouble("lengthSeconds", 0);
		String mime = best.optString("mimeType", "");
		callback.onResult(
			best.getString("url"),
			mime.startsWith("audio/webm") ? "audio/webm" : "audio/mp4",
			title,
			duration
		);
	}

	private static void collect(JSONArray array, List<JSONObject> out) {
		if (array == null) return;
		for (int i = 0; i < array.length(); i++) {
			JSONObject f = array.optJSONObject(i);
			if (f != null) out.add(f);
		}
	}
}
