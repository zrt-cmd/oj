# The sandbox is a separate machine/container trust boundary, never the API image.
ARG GO_JUDGE_IMAGE=criyle/go-judge:v1.14.0
ARG JUDGE_PYTHON_IMAGE=python:3.12-slim-bookworm
ARG JUDGE_NODE_IMAGE=node:22-bookworm-slim
FROM ${GO_JUDGE_IMAGE} AS binary
FROM ${JUDGE_NODE_IMAGE} AS node
FROM mcr.microsoft.com/dotnet/sdk:8.0-bookworm-slim AS dotnet
FROM node AS typescript
RUN npm install --global --omit=dev --no-audit --no-fund typescript@5.7.3 @types/node@22.15.3
FROM ${JUDGE_PYTHON_IMAGE}
ARG DEBIAN_MIRROR=https://deb.debian.org
COPY --from=binary /opt/go-judge /usr/local/bin/go-judge
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=typescript /usr/local/lib/node_modules/typescript /usr/local/lib/node_modules/typescript
COPY --from=typescript /usr/local/lib/node_modules/@types /usr/local/lib/node_modules/@types
COPY --from=dotnet /usr/share/dotnet/ /usr/share/dotnet/
RUN sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl gcc g++ libc6-dev openjdk-17-jdk-headless golang-go rustc \
        libicu72 libssl3 zlib1g \
    && rm -rf /var/lib/apt/lists/*
# Keep the JDK self-contained within the sandbox's existing read-only /usr mount.
RUN find /usr/lib/jvm -type l -lname '/etc/*' -exec sh -ec ' \
    for link do \
        cp -L -- "$link" "$link.oj-copy"; \
        mv -f -- "$link.oj-copy" "$link"; \
    done' sh {} +
ARG MAVEN_REPOSITORY=https://repo.maven.apache.org/maven2
RUN set -eu; \
    mkdir -p /usr/local/share/oj/kotlin; \
    cd /usr/local/share/oj/kotlin; \
    for artifact in \
        org/jetbrains/kotlin/kotlin-compiler-embeddable/2.1.21/kotlin-compiler-embeddable-2.1.21.jar \
        org/jetbrains/kotlin/kotlin-stdlib/2.1.21/kotlin-stdlib-2.1.21.jar \
        org/jetbrains/kotlin/kotlin-script-runtime/2.1.21/kotlin-script-runtime-2.1.21.jar \
        org/jetbrains/kotlin/kotlin-reflect/1.6.10/kotlin-reflect-1.6.10.jar \
        org/jetbrains/kotlin/kotlin-daemon-embeddable/2.1.21/kotlin-daemon-embeddable-2.1.21.jar \
        org/jetbrains/intellij/deps/trove4j/1.0.20200330/trove4j-1.0.20200330.jar \
        org/jetbrains/kotlinx/kotlinx-coroutines-core-jvm/1.8.0/kotlinx-coroutines-core-jvm-1.8.0.jar \
        org/jetbrains/annotations/13.0/annotations-13.0.jar; do \
        curl -fSsL --retry 3 --connect-timeout 15 "$MAVEN_REPOSITORY/$artifact" -o "${artifact##*/}"; \
    done
COPY --chmod=755 deploy/judge-compile.sh /usr/local/bin/judge-compile
RUN printf '%s\n' '{"runtimeOptions":{"tfm":"net8.0","framework":{"name":"Microsoft.NETCore.App","version":"8.0.0"}}}' \
    > /usr/local/share/oj/csharp.runtimeconfig.json
WORKDIR /opt
EXPOSE 5050
ENTRYPOINT ["/usr/local/bin/go-judge"]
