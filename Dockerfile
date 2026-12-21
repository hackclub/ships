# syntax=docker/dockerfile:1
# check=error=true;skip=SecretsUsedInArgOrEnv

# This Dockerfile is designed for production, not development.
# docker build -t ships .
# docker run -d -p 8743:8743 -e RAILS_MASTER_KEY=<value from config/master.key> --name ships ships

FROM dhi.io/ruby:4-dev AS build

WORKDIR /rails

ENV RAILS_ENV="production" \
    BUNDLE_DEPLOYMENT="1" \
    BUNDLE_PATH="/usr/local/bundle" \
    BUNDLE_WITHOUT="development:test"

COPY --from=dhi.io/bun:1-dev /usr/bin/bun /usr/local/bin/bun

COPY Gemfile Gemfile.lock ./
RUN bundle install && \
    rm -rf ~/.bundle/ "${GEM_HOME}"/cache "${GEM_HOME}"/bundler/gems/*/.git && \
    bundle exec bootsnap precompile --gemfile

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

RUN bundle exec bootsnap precompile app/ lib/

# Precompiling assets for production without requiring secret RAILS_MASTER_KEY
RUN SECRET_KEY_BASE_DUMMY=1 ./bin/rails assets:precompile && \
    rm -rf node_modules && \
    mkdir -p /usr/local/lib && cp /usr/lib/*-linux-gnu/libjemalloc.so.2 /usr/local/lib/

# hardened runtime: no shell or package manager, runs as nonroot (65532)
FROM dhi.io/ruby:4 AS runtime

WORKDIR /rails

ENV RAILS_ENV="production" \
    BUNDLE_DEPLOYMENT="1" \
    BUNDLE_PATH="/usr/local/bundle" \
    BUNDLE_WITHOUT="development:test" \
    LD_PRELOAD="/usr/local/lib/libjemalloc.so.2"

COPY --from=build /usr/local/lib/libjemalloc.so.2 /usr/local/lib/libjemalloc.so.2
COPY --from=build /usr/local/bundle /usr/local/bundle
COPY --from=build --chown=65532:65532 /rails /rails

# entrypoint drops to 65532 after taking ownership of the storage volume
USER 0

# Entrypoint prepares the database.
ENTRYPOINT ["ruby", "bin/docker-entrypoint"]

EXPOSE 8743
CMD ["ruby", "bin/rails", "server", "-b", "0.0.0.0", "-p", "8743"]
