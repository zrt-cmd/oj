# The sandbox is a separate machine/container trust boundary, never the API image.
FROM criyle/go-judge:v1.14.0 AS binary
FROM python:3.12-slim-bookworm
COPY --from=binary /opt/go-judge /usr/local/bin/go-judge
WORKDIR /opt
EXPOSE 5050
ENTRYPOINT ["/usr/local/bin/go-judge"]
