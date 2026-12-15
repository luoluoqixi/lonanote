plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val localSigning = System.getenv("NSH_ANDROID_KEYSTORE").isNullOrBlank()
val mobileAbis = setOf("arm64-v8a", "armeabi-v7a", "x86_64")
val developmentAbi = providers.gradleProperty("nsh.devAbi").orNull

android {
    namespace = "org.nsh.template"
    compileSdk = 36
    ndkVersion = "27.0.12077973"
    defaultConfig {
        applicationId = "org.nsh.template"
        minSdk = 26
        targetSdk = 36
        versionCode = __BUILD__
        versionName = "__VERSION__"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    if (!localSigning) {
        signingConfigs.create("distribution") {
            storeFile = file(System.getenv("NSH_ANDROID_KEYSTORE"))
            storePassword = requireNotNull(System.getenv("NSH_ANDROID_STORE_PASSWORD"))
            keyAlias = requireNotNull(System.getenv("NSH_ANDROID_KEY_ALIAS"))
            keyPassword = requireNotNull(System.getenv("NSH_ANDROID_KEY_PASSWORD"))
        }
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".nshdebug"
            ndk.abiFilters += developmentAbi?.let {
                require(it in mobileAbis) { "当前工程未启用 Android ABI $it" }
                setOf(it)
            } ?: mobileAbis
        }
        release {
            isDebuggable = false
            isMinifyEnabled = false
            ndk.abiFilters += mobileAbis
            ndk.debugSymbolLevel = "FULL"
            // 本地验收使用开发签名，正式发布应提供独立的上传密钥。
            signingConfig = signingConfigs.getByName(if (localSigning) "debug" else "distribution")
        }
    }
    listOf("debug", "release").forEach { mode ->
        sourceSets.getByName(mode) {
            val generated = layout.buildDirectory.dir("generated/nsh/$mode")
            java.srcDir(generated.map { it.dir("java") })
            jniLibs.srcDir(generated.map { it.dir("jniLibs") })
            assets.srcDir(generated.map { it.dir("assets") })
        }
    }
}
apply(from = rootProject.file("nsh/mobile.gradle"))
