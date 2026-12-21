# VideoLand Connect for Android

Early Android companion app for VideoLand sign-in. The first alpha embeds the existing VideoLand website in a secure WebView so the existing VideoLand, FoxID and GitHub sign-in screens remain the source of truth.

## Build

Requires JDK 17, Android SDK Platform 35 and Gradle 8.9.

```bash
gradle :app:assembleDebug
```

The GitHub Actions workflow builds and uploads a debug APK artifact. This alpha is not yet a Play Store release. GitHub sign-in inside an embedded WebView may be restricted by GitHub; if so, the next iteration will add a native browser callback flow.

The app does not change, proxy, or hide the device IP address.
