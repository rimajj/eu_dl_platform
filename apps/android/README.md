# Android-Hülle (Capacitor)

**Warum?** Eine PWA im Chrome-Browser bekommt keine GPS-Positionen mehr, sobald der Bildschirm ausgeht oder
die App im Hintergrund ist. Beim Ablaufen großer Parzellen (30–60 Minuten) ist das ein echtes Problem.
Die Hülle packt dieselbe PWA in ein APK und nutzt `@capacitor-community/background-geolocation`
(Vordergrunddienst mit Benachrichtigung). Alles andere ist identisch mit der PWA; `src/gps.ts` erkennt die Hülle automatisch.

Für Kooperativen, deren Techniker nur kleine Parzellen (< 4 ha, Punkt) erfassen, reicht die PWA (Bildschirm bleibt per Wake-Lock an).

## Bauen

Voraussetzungen: Node 22, JDK 21, Android SDK (Android Studio oder `cmdline-tools`).

```bash
# im Repo-Wurzelverzeichnis
npm ci
VITE_API_BASE=https://eudr.ihre-kooperative.org npm run build -w @chacra/web
cd apps/android
npx cap sync android
cd android && ./gradlew assembleDebug        # Test-APK: app/build/outputs/apk/debug/
# Release: Keystore anlegen und in android/app/build.gradle signingConfigs eintragen, dann ./gradlew assembleRelease
```

Ohne `VITE_API_BASE` fragt die App beim Anmelden nach der Server-Adresse.
Auf dem Server `CORS_ORIGIN=https://localhost` (Herkunft der Capacitor-App) zusätzlich erlauben.

Status: Projekt erzeugt und konfiguriert. In der Build-Umgebung dieses Repos war kein Android SDK vorhanden,
daher wurde das APK hier nicht gebaut und nicht auf einem Gerät getestet (siehe STATUS.md).
