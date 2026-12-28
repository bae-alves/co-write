package dev.cowrite.server

import dev.cowrite.server.features.oauth.HttpOAuthProvidersRepository
import dev.cowrite.server.features.oauth.OAuthIntents
import io.ktor.server.routing.getAllRoutes
import io.ktor.server.routing.routing
import io.ktor.server.testing.testApplication
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** ZAP attacks the routes that `zap/plan.yaml` lists and no others, so it has to list them all. */
class ZapPlanTest {
    /** `DELETE /api/docs/x` and the like. */
    private val planned =
        Regex("""- url: '\$\{TARGET}([^'?]*)[^\n]*\n(?:\s+method: (\w+))?""")
            .findAll(File("zap/plan.yaml").readText())
            .map { "${it.groupValues[2].ifEmpty { "GET" }} ${it.groupValues[1]}" }
            .toList()

    @Test
    fun `the plan has every route`() =
        testApplication {
            val routes = mutableListOf<String>()
            application {
                val db = FakeDatabase()
                val base = testDependencies(db)
                val oauth = OAuthIntents(db.oauth, HttpOAuthProvidersRepository(), base.auth, emptyList(), "http://localhost")
                module(testConfig, base.copy(oauth = oauth))
                routing {}.getAllRoutes().mapTo(routes) { it.toString() }
            }
            startApplication()

            // `/api/docs/{id}/(method:DELETE)`. ZAP's active scan does not speak WebSocket.
            val http = routes.filterNot { "Upgrade" in it }
            assertTrue(http.size > 20, "Found only $http")
            val missing =
                http.filterNot { route ->
                    val method = Regex("""\(method:(\w+)\)""").find(route)!!.groupValues[1]
                    val path = route.replace(Regex("""/\([^)]*\)"""), "").replace(Regex("""\{\w+}"""), "[^/]+")
                    planned.any { Regex("$method $path").matches(it) }
                }
            assertEquals(emptyList(), missing, "Add these to zap/plan.yaml, with the answer they should give")
        }
}
