plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The watch half of the phone app: same application id and the same Play upload key, so the two can talk
// over the Wear Data Layer and Play shows it as the watch version of Wanderbar.
android {
    namespace = "app.wanderbar.wear"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.wanderbar.mobile"
        minSdk = 30
        targetSdk = 35
        // Play needs every bundle of the app to have its own version code; the watch's stay far above the phone's.
        versionCode = 1_000_000 + (System.getenv("WEAR_BUILD_NUMBER")?.toIntOrNull() ?: 0)
        versionName = System.getenv("WEAR_VERSION_NAME") ?: "0.0.0"
    }

    signingConfigs {
        // The Play upload key EAS keeps (CI passes it in); without it, release builds stay unsigned for checks.
        create("upload") {
            val store = System.getenv("WEAR_KEYSTORE_PATH")
            if (store != null) {
                storeFile = file(store)
                storePassword = System.getenv("WEAR_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("WEAR_KEY_ALIAS")
                keyPassword = System.getenv("WEAR_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (System.getenv("WEAR_KEYSTORE_PATH") != null) signingConfig = signingConfigs.getByName("upload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.wear.compose:compose-material:1.4.0")
    implementation("androidx.wear.compose:compose-foundation:1.4.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-service:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.wear:wear-ongoing:1.0.0")
    implementation("androidx.health:health-services-client:1.1.0-alpha05")
    implementation("androidx.concurrent:concurrent-futures-ktx:1.2.0")
    // Health Services answers with ListenableFuture.
    implementation("com.google.guava:guava:33.3.1-android")
    implementation("com.google.android.gms:play-services-wearable:18.2.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")
}
