# co-write server: `docker build -t co-write-server apps/server`. Configured entirely by the
# environment variables in .env.example; see deploy/docker-compose.yml for a complete instance.

FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
# Gradle and the dependencies first, so source changes reuse this layer.
COPY gradlew settings.gradle.kts build.gradle.kts ./
COPY gradle gradle
RUN ./gradlew --no-daemon --quiet dependencies > /dev/null
COPY src src
RUN ./gradlew --no-daemon --quiet installDist

FROM eclipse-temurin:21-jre
ARG VERSION=0.0.0-dev
ENV APP_VERSION=$VERSION \
    PORT=8080
COPY --from=build /src/build/install/co-write-server /opt/co-write-server
# Any non-root uid will do; the server writes nothing to disk.
USER 10001:10001
EXPOSE 8080
# /health answers 503 while PostgreSQL is unreachable, so this tracks the database too.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" > /dev/null || exit 1
ENTRYPOINT ["/opt/co-write-server/bin/co-write-server"]
