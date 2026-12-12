# Android Auto

Musike's Android build exposes its native playback service as an Android Auto media source.

## Supported behavior

- Browse Favorites, Playlists, and Recently played.
- Open playlists and select individual tracks.
- Play a selected track through the existing Musike WebView player.
- Use Android Auto play, pause, next, previous, and seek controls.
- Keep the existing lock-screen, notification, headset, and Bluetooth controls.

The WebView remains responsible for resolving and playing YouTube streams. The Android service mirrors playback state and provides the Android Auto browse and control bridge.

## Testing

1. Build and install the debug or release APK on an Android phone.
2. Load the library in Musike once to seed the native snapshot used by Android Auto.
3. Connect the phone to an Android Auto head unit or Android Auto Desktop Head Unit (DHU).
4. Open the Android Auto media app list and select Musike.
5. Verify the browse categories, playlist contents, track artwork, track selection, and transport controls.
6. Force-stop Musike, reconnect Android Auto, and verify the saved browse snapshot is restored without opening the WebView first.
7. Select a track while Musike is not in the foreground to verify the app opens and starts the requested track.

## Current limitations

- Android Auto browsing uses the library snapshot last sent by the WebView; the snapshot is persisted locally and restored when the playback service starts.
- Actual stream resolution and playback still require the Musike WebView to be initialized.
- The Android Gradle build must be run with a configured JDK; TypeScript checks do not validate Java compilation or Android Auto policy compliance.
- Android Auto and Android Automotive OS are separate targets. This implementation targets Android Auto connected to a phone, not an installed Automotive OS app.
