plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.serialization")
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    val ktorVersion = "3.4.2"
    implementation("io.ktor:ktor-client-core:$ktorVersion")
    implementation("io.ktor:ktor-client-okhttp:$ktorVersion")
    implementation("io.ktor:ktor-client-content-negotiation:$ktorVersion")
    implementation("io.ktor:ktor-serialization-kotlinx-json:$ktorVersion")
    implementation("io.ktor:ktor-client-encoding:$ktorVersion")
    implementation("org.brotli:dec:0.1.2")
    implementation("com.github.teamnewpipe:NewPipeExtractor:v0.26.3")
    implementation("com.google.re2j:re2j:1.8")
    implementation("org.mozilla:rhino:1.9.1")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:5.3.2")
    testImplementation("junit:junit:4.13.2")
}
