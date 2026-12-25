FROM elixir:1.19-otp-28-slim AS build
WORKDIR /app
ENV MIX_ENV=prod
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*
RUN mix local.hex --force && mix local.rebar --force
COPY mix.exs mix.lock ./
RUN mix deps.get --only prod && mix deps.compile
COPY lib lib
RUN mix release

# The same image, so the release finds the libraries it was built with.
FROM elixir:1.19-otp-28-slim
WORKDIR /app
RUN useradd --system relay
COPY --from=build --chown=relay /app/_build/prod/rel/tiny_axe_relay ./
USER relay
CMD ["bin/tiny_axe_relay", "start"]
