plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    application
    jacoco
}

group = "dev.cowrite"
version = "0.0.0"

kotlin {
    jvmToolchain(21)
}

application {
    mainClass.set("dev.cowrite.server.MainKt")
}

repositories {
    mavenCentral()
}

dependencies {
    implementation(libs.ktor.server.core)
    implementation(libs.ktor.server.netty)
    implementation(libs.ktor.server.content.negotiation)
    implementation(libs.ktor.server.cors)
    implementation(libs.ktor.server.websockets)
    implementation(libs.ktor.server.rate.limit)
    implementation(libs.ktor.serialization.json)
    implementation(libs.serialization.json)
    implementation(libs.hikari)
    implementation(libs.postgres)
    implementation(libs.logback)

    testImplementation(libs.kotlin.test)
    testImplementation(libs.ktor.server.test.host)
}

tasks.test {
    useJUnitPlatform()
    // ContractTest reads it; without this, Gradle would not run it again when only the file changes.
    inputs.files("../../packages/shared/contract.json")
}

// CI runs it, with a database: without one, the JDBC tests are skipped and there is less. A little
// below what there was in December 2026: raise them, never lower them.
tasks.jacocoTestCoverageVerification {
    dependsOn(tasks.test)
    violationRules {
        rule {
            limit {
                counter = "LINE"
                minimum = "0.92".toBigDecimal()
            }
            limit {
                counter = "BRANCH"
                minimum = "0.70".toBigDecimal()
            }
        }
    }
}
