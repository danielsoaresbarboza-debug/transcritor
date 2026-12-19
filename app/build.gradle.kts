plugins {
    id("com.android.application")
}

val build = (System.getenv("NUM") ?: System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "app.transcritor"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.transcritor"
        minSdk = 29
        targetSdk = 34
        versionCode = build
        versionName = "1.0.$build"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    signingConfigs {
        create("release") {
            storeFile = file("transcritor.jks")
            storePassword = "transcritor"
            keyAlias = "transcritor"
            keyPassword = "transcritor"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    androidResources {
        noCompress += listOf("html", "js", "css", "onnx", "json")
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.core:core:1.13.1")
    // leitura do texto das imagens, no próprio celular (modelo embutido, funciona sem internet)
    implementation("com.google.mlkit:text-recognition:16.0.1")
    // login do Google só com a permissão drive.file (sincronizar com o Drive)
    implementation("com.google.android.gms:play-services-auth:21.2.0")
    // alinha as versões do Kotlin trazidas pelas bibliotecas (evita classes duplicadas)
    implementation(platform("org.jetbrains.kotlin:kotlin-bom:1.8.22"))
}
