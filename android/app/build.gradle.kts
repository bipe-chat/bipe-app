// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

// IDs: ADR 0294. Every build has the application ID chat.bipe.app (ADR 0061); debug builds add .debug.
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    // Store captures (bipe-chat/bipe#457): renders src/screenshotTest previews on the JVM, no emulator.
    alias(libs.plugins.android.compose.screenshot)
}

// The Firebase project's client values (not secrets: they ship in every APK). BuildConfig field to Gradle property.
// Spec app-update (ADR 0233): testflight.yml passes -PbipeSelfUpdate=true for the tester APK only. Never a Play build.
val selfUpdate = findProperty("bipeSelfUpdate") == "true"

val firebaseValues = mapOf(
    "FIREBASE_APP_ID" to "bipeFirebaseAppId",
    "FIREBASE_PROJECT_ID" to "bipeFirebaseProjectId",
    "FIREBASE_API_KEY" to "bipeFirebaseApiKey",
    "FIREBASE_SENDER_ID" to "bipeFirebaseSenderId",
)

android {
    namespace = "chat.bipe.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "chat.bipe.app"
        minSdk = 26
        targetSdk = 36
        // Every build passes the version from `node tools/version.mjs --gradle` (ADR 0088): the version name of
        // version.json (ADR 0163), its build plus the commit count, and the commit. Else placeholders.
        versionCode = (findProperty("bipeBuildNumber") as String?)?.toInt() ?: 1
        versionName = (findProperty("bipeVersionName") as String?) ?: "0.1.0"
        buildConfigField("String", "BIPE_COMMIT", "\"${(findProperty("bipeCommit") as String?).orEmpty()}\"")
        // Trust step 5, Verificar com gov.br (spec govbr-verify, bipe-chat/bipe#544): a build value, never a stored or remote
        // one. Off here and so in every release build; the debug build type turns it on, until
        // bipe-chat/bipe#542 and bipe-chat/bipe#17 close. The manifest placeholder enables the PDF intake alias with it.
        buildConfigField("boolean", "BIPE_GOVBR", "false")
        manifestPlaceholders["bipeGovbrEnabled"] = "false"
        // Spec app-update (ADR 0233): only the tester APK of testflight.yml updates itself from bipe.chat.
        buildConfigField("boolean", "BIPE_SELF_UPDATE", "false")
    }

    // ADR 0150: the play flavour may use Google Block Store; foss has no Google Play services (the build without
    // Google that ADR 0150 keeps possible). Tester and store builds are play.
    flavorDimensions += "distribution"
    productFlavors {
        create("play") {
            dimension = "distribution"
            isDefault = true
            // FCM (ADR 0150): the Firebase project's client values, from CI repository variables. Empty: no pushes.
            for ((field, property) in firebaseValues) {
                buildConfigField("String", field, "\"${(findProperty(property) as String?).orEmpty()}\"")
            }
        }
        create("foss") {
            dimension = "distribution"
        }
    }

    // Play upload key (bipe-chat/bipe#604): the house Play release passes the keystore in UPLOAD_STORE_FILE and
    // UPLOAD_STORE_PASSWORD (environment variables, so they never show on a command line).
    val uploadStoreFile = providers.environmentVariable("UPLOAD_STORE_FILE").orNull
    signingConfigs {
        if (uploadStoreFile != null) {
            create("upload") {
                storeFile = file(uploadStoreFile)
                storePassword = providers.environmentVariable("UPLOAD_STORE_PASSWORD").get()
                keyAlias = "upload"
                keyPassword = storePassword
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("boolean", "BIPE_GOVBR", "true")
            manifestPlaceholders["bipeGovbrEnabled"] = "true"
        }
        release {
            // APK size (bipe-app was 317 MB): R8 removes unused code and resources. proguard-rules.pro keeps what the
            // Rust SDK, LiveKit and WebRTC reach through JNA and JNI.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // The tester APK (testflight.yml, bipe.chat/baixar, the only build with selfUpdate) holds arm64 only: the
            // four ABIs of the Rust SDK and WebRTC made 284 MB of the 317. The store AAB keeps every ABI; Play sends
            // each phone only its own.
            if (selfUpdate) {
                ndk { abiFilters += "arm64-v8a" }
            }
            // The "upload" config holds the key given by the workflow: the Play upload key in store-release.yml, the
            // fixed tester key in testflight.yml (one key for every tester APK, so installs update). Play signs the
            // store build again with the app signing key. Local builds without a key use debug signing.
            signingConfig = signingConfigs.findByName("upload") ?: signingConfigs.getByName("debug")
            buildConfigField("boolean", "BIPE_SELF_UPDATE", selfUpdate.toString())
        }
    }

    // Spec app-update: REQUEST_INSTALL_PACKAGES and the installer status receiver go only into the tester APK.
    // Google Play forbids an app that updates itself outside Play, so the Play build never has them.
    if (selfUpdate) {
        sourceSets.getByName("release").manifest.srcFile("src/selfUpdate/AndroidManifest.xml")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // pt-BR is the default language (res/values), en the second one (res/values-en).
    // Keep only these two in the APK, so dependency strings in other languages never show.
    // The per-app language setting reads res/xml/locales_config.xml.
    androidResources {
        localeFilters += listOf("pt-rBR", "en")
    }

    // Store captures (bipe-chat/bipe#457): the screenshotTest source set of the Compose Preview Screenshot Testing plugin.
    experimentalProperties["android.experimental.enableScreenshotTest"] = true
}

kotlin {
    jvmToolchain(17)
}

// Screenshot previews run on the host JVM, so core calls need its host native library as unit tests do.
val captureCoreVersion = (groovy.json.JsonSlurper().parse(rootDir.resolve("../core/release/release.json")) as Map<*, *>)["version"] as String

dependencies {
    implementation(project(":libraries:bipe"))
    implementation(project(":libraries:phosphor"))
    implementation(libs.matrix.rust.sdk)
    // The SDK's TLS check calls org.rustls.platformverifier.CertificateVerifier through JNI (bipe-chat/bipe#626).
    implementation(libs.rustls.platform.verifier)
    implementation(libs.kotlinx.coroutines.android)
    // Structure report of the earlier app's data (bipe-chat/bipe#603, account/LegacyData.kt).
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.browser)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    // Video resize before upload (spec upload-preview, quality standard).
    implementation(libs.androidx.media3.common)
    implementation(libs.androidx.media3.effect)
    implementation(libs.androidx.media3.transformer)
    implementation(libs.androidx.compose.material.icons.extended)
    // Link a computer (spec link-computer-scan): the camera and the QR decoder.
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    implementation(libs.zxing.core)
    // Calls (spec call, ADR 0186): LiveKit media with per-participant E2EE keys.
    implementation(libs.livekit.android)
    implementation(libs.webrtc.android)
    // A locked phone rings (bipe-chat/bipe#760): Bluetooth, headset and car buttons, audio focus.
    implementation(libs.androidx.core.telecom)
    // Recovery token sync (ADR 0059, ADR 0150): src/play/.../BlockStoreRecoveryTokenSync.kt.
    "playImplementation"(libs.play.services.auth.blockstore)
    // Push transport (ADR 0150): src/play/.../PushTransports.kt.
    "playImplementation"(libs.firebase.messaging)
    // Deferred invite (ADR 0154): src/play/.../InstallReferrers.kt.
    "playImplementation"(libs.installreferrer)
    // Age signal (ADR 0229): src/play/.../AgeSignalSources.kt.
    "playImplementation"(libs.play.age.signals)
    // Rating prompt (factory standards/ratings.md): src/play/.../NativeRatingPrompt.kt.
    "playImplementation"(libs.play.review.ktx)
    // Store captures (bipe-chat/bipe#457): src/screenshotTest, not in the APK.
    screenshotTestImplementation(platform(libs.androidx.compose.bom))
    screenshotTestImplementation(libs.screenshot.validation.api)
    screenshotTestImplementation(libs.androidx.compose.ui.tooling)
    screenshotTestImplementation("chat.bipe.core:bipe-core-jvm:$captureCoreVersion@jar")
    screenshotTestImplementation(libs.jna)
}
