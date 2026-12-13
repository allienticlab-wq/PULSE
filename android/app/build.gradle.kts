plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val pulseAppUrl: String = (
    project.findProperty("PULSE_APP_URL") as? String
        ?: System.getenv("PULSE_APP_URL")
        ?: "https://pulse.xperiserv.in"
    ).trim().removeSuffix("/")

val pulseAppHost: String = try {
    java.net.URI(pulseAppUrl).host ?: "pulse.xperiserv.in"
} catch (_: Exception) {
    "pulse.xperiserv.in"
}

android {
    namespace = "in.xperiserv.pulse"
    compileSdk = 35

    defaultConfig {
        applicationId = "in.xperiserv.pulse"
        minSdk = 24
        targetSdk = 35
        versionCode = (System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull() ?: 1)
        versionName = (System.getenv("ANDROID_VERSION_NAME") ?: "1.0.0")

        buildConfigField("String", "PULSE_APP_URL", "\"$pulseAppUrl\"")
        buildConfigField("String", "PULSE_APP_HOST", "\"$pulseAppHost\"")
        manifestPlaceholders["pulseAppHost"] = pulseAppHost
    }

    signingConfigs {
        val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
        val keystorePass = System.getenv("ANDROID_KEYSTORE_PASSWORD")
        val keyAlias = System.getenv("ANDROID_KEY_ALIAS")
        val keyPass = System.getenv("ANDROID_KEY_PASSWORD")
        if (!keystorePath.isNullOrBlank() && !keystorePass.isNullOrBlank() && !keyAlias.isNullOrBlank() && !keyPass.isNullOrBlank()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = keystorePass
                this.keyAlias = keyAlias
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfigs.findByName("release")?.let {
                signingConfig = it
            }
        }
        debug {
            isMinifyEnabled = false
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
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.browser:browser:1.8.0")
}
