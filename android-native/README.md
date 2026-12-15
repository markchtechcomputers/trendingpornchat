# Trending Now — Native Android

This is the separate Kotlin + Jetpack Compose Android application. It is not a PWA, TWA, WebView wrapper, or browser tab. The existing website and Supabase project remain untouched.

## Package
- Application ID: `top.trendingporn.chat`
- App name: Trending Now
- Minimum Android: 7.0 (API 24)
- UI: Jetpack Compose / Material 3

## Current milestone
The native project structure, launcher activity, visual foundation, and CI build path are established. The visible sign-in screen is currently a UI shell: authentication is **not yet wired** and the post-login tabs are placeholders. Do not distribute this milestone as a working production app.

## Authentication integration requirements
The existing web app uses Supabase Auth directly with the project publishable key, and its own server APIs for community data. The native implementation must preserve that same Supabase project and user identity. Email/password sign-in must respect the project's configured CAPTCHA requirement. Google sign-in must use Android Credential Manager to obtain a Google ID token and exchange it with Supabase Auth; it requires the existing Google Web OAuth client ID and an Android OAuth client ID for package `top.trendingporn.chat` with the release signing SHA-1/SHA-256. Never embed a service-role key.

## Build locally
Open this folder in Android Studio (Gradle JDK 17), or run:
```sh
cd android-native
gradle assembleDebug
```

A debug APK is a development build and uses the `.debug` application ID suffix. A production update must be signed with the same release keystore used for the existing APK.

## Planned milestones
1. Native Supabase session, login, registration, recovery and Google Credential Manager.
2. Native community feed and member profiles through the existing authorized server API.
3. Native one-to-one/group messaging, media albums and push notifications.
4. Release signing, APK installation tests and real-device regression tests.
