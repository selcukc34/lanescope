# The tw-mock image: the released tw-mock.cjs on Node.js 24 (Alpine), run as
# the non-root user "node". Built by .github/workflows/docker-tw-mock.yml from
# a folder holding the release's tw-mock.cjs (its SHA-256 checked first),
# THIRD_PARTY_NOTICES.txt and LICENSE; see docs/RELEASING.md.
#
#   docker run --rm -v "$PWD:/work" ghcr.io/selcukc34/tw-mock:<version> test
#
# /work is the project folder (tw-mock.config.json, exports/, tests/). Scripts
# of an export run in node:vm, which is no security boundary: run exports you
# trust.
#
# The base image is pinned by the digest of its multi-platform index;
# Dependabot (docker ecosystem, this folder) proposes the next digest.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

ARG VERSION
LABEL org.opencontainers.image.title="tw-mock" \
      org.opencontainers.image.description="Runs the server-side JavaScript of a .twx export in Node with a mock tw object" \
      org.opencontainers.image.source="https://github.com/selcukc34/lanescope" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${VERSION}"

# The folder first: a folder COPY creates would get the files' mode 0444 as
# well, and the user "node" could not enter it.
RUN mkdir -p /opt/tw-mock
COPY --chmod=0444 tw-mock.cjs THIRD_PARTY_NOTICES.txt LICENSE /opt/tw-mock/

USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/tw-mock/tw-mock.cjs"]
CMD ["--help"]
