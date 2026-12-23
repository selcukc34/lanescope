# The tw-mock image: the released tw-mock.cjs on Node.js 20 (Alpine), run as
# the non-root user "node". Built by .github/workflows/docker-tw-mock.yml from
# a folder holding the release's tw-mock.cjs (its SHA-256 checked first),
# THIRD_PARTY_NOTICES.txt and LICENSE; see docs/RELEASING.md.
#
#   docker run --rm -v "$PWD:/work" ghcr.io/selcukc34/tw-mock:<version> test
#
# /work is the project folder (tw-mock.config.json, exports/, tests/). Scripts
# of an export run in node:vm, which is no security boundary: run exports you
# trust.
FROM node:20-alpine

ARG VERSION
LABEL org.opencontainers.image.title="tw-mock" \
      org.opencontainers.image.description="Runs the server-side JavaScript of a .twx export in Node with a mock tw object" \
      org.opencontainers.image.source="https://github.com/selcukc34/lanescope" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${VERSION}"

COPY --chmod=0444 tw-mock.cjs THIRD_PARTY_NOTICES.txt LICENSE /opt/tw-mock/

USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/tw-mock/tw-mock.cjs"]
CMD ["--help"]
