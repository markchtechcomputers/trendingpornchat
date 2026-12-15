# Trending Now Android (Trusted Web Activity)

This project wraps the existing production site at https://chat.trendingporn.top.
It does not create a second backend or change website features.

## Identity
- Android application ID: `top.trendingporn.chat`
- Display name: Trending Now
- Entry point: `https://chat.trendingporn.top/`
- Web manifest: `https://chat.trendingporn.top/manifest.webmanifest`

## Build prerequisites
- Node.js 20+
- Java 17
- Android SDK / build-tools
- Bubblewrap CLI: `npm install --global @bubblewrap/cli`

## Generate / refresh Android project
From the repository root:

```sh
bubblewrap update --skipVersionUpgrade --manifest=.
```

This generates the Android Gradle project from `twa-manifest.json`.
For the first build, create a signing key and keep it safe. Never commit a production
keystore or its passwords. Use the same keystore for every future APK update.

```sh
keytool -genkeypair -v -keystore android-keystore.jks -alias trendingnow \
  -keyalg RSA -keysize 2048 -validity 10000
```

Then run `bubblewrap build --manifest=.`.

## Domain verification (required for full-screen TWA)
After the release keystore exists, obtain its SHA-256 certificate fingerprint:

```sh
keytool -list -v -keystore android-keystore.jks -alias trendingnow
```

Publish the Digital Asset Links JSON at:
`https://chat.trendingporn.top/.well-known/assetlinks.json`

Use relation `delegate_permission/common.handle_all_urls`, target namespace
`android_app`, package name `top.trendingporn.chat`, and the release certificate
SHA-256 fingerprint. The fingerprint must match the certificate that signs the APK.

Until this verification is published, Android may show browser UI around the site.
Do not publish a guessed fingerprint.

## Google authentication
The app launches the existing HTTPS site through Chrome's Trusted Web Activity.
Google OAuth therefore uses the browser authentication flow rather than an embedded
WebView login. The existing Google/Supabase redirect configuration still needs a live
device test before calling sign-in verified.

## Distribution
The intended first distribution route is a signed APK download from the website.
Google Play eligibility is separate and is not guaranteed for the platform's current
adult-oriented purpose/content.
