Rails.application.routes.draw do
  get "/dash", to: "dashboard#index", as: :dash
  get "/stats", to: "stats#index", as: :stats
  get "/globe.json", to: "home#globe", as: :globe
  get "/docs", to: "docs#index", as: :docs
  get "/vote", to: "voting#index", as: :vote
  get "/vote/rate", to: "voting#rate", as: :vote_rate
  get "/vote/leaderboard", to: "voting#leaderboard", as: :vote_leaderboard
  get "/docs/v1", to: "docs#v1", as: :docs_v1
  resources :api_keys, only: [ :index, :create, :destroy ]
  post "/regenerate_api_key", to: "docs#regenerate_api_key", as: :regenerate_api_key
  get "/entries/:id/virality", to: "ysws_entries#fetch_virality", as: :fetch_virality
  missing_asset = ->(_env) { [ 404, { "cache-control" => "no-store" }, [] ] }
  get "/assets/*path", to: missing_asset, format: false
  get "/vite/assets/*path", to: missing_asset, format: false

  # Define your application routes per the DSL in https://guides.rubyonrails.org/routing.html

  # OmniAuth routes - POST-only for security (CSRF protection via omniauth-rails_csrf_protection).
  # The POST /auth/:provider is handled by OmniAuth middleware.
  get "/oauth/callback", to: "sessions#create"
  get "/auth/failure", to: "sessions#failure"
  delete "/logout", to: "sessions#destroy"

  # Admin-only routes (controller has before_action :require_admin)
  get "/admin", to: "admin#index", as: :admin
  get "/admin/users", to: "admin#users", as: :admin_users
  post "/admin/impersonate/:id", to: "admin#impersonate", as: :admin_impersonate
  post "/admin/impersonate_by_email", to: "admin#impersonate_by_email", as: :admin_impersonate_by_email
  delete "/admin/stop_impersonating", to: "admin#stop_impersonating", as: :admin_stop_impersonating
  post "/admin/trigger_sync", to: "admin#trigger_sync", as: :admin_trigger_sync
  post "/admin/clear_cache", to: "admin#clear_cache", as: :admin_clear_cache
  post "/admin/refresh_screenshots", to: "admin#refresh_screenshots", as: :admin_refresh_screenshots

  # Mounted engines need route constraint for admin check
  admin_constraint = ->(request) {
    user_id = request.session[:user_id]
    user_id && User.find_by(id: user_id)&.admin?
  }

  constraints admin_constraint do
    mount Flipper::UI.app(Flipper) => "/flipper"
    mount Blazer::Engine => "/blazer"
    mount Audits1984::Engine => "/console" if defined?(Audits1984)
    mount MissionControl::Jobs::Engine, at: "/jobs"
  end

  # Reveal health status on /up that returns 200 if the app boots with no exceptions, otherwise 500.
  # Can be used by load balancers and uptime monitors to verify that the app is live.
  get "up" => "rails/health#show", as: :rails_health_check

  # Render dynamic PWA files from app/views/pwa/* (remember to link manifest in application.html.erb)
  # get "manifest" => "rails/pwa#manifest", as: :pwa_manifest
  # get "service-worker" => "rails/pwa#service_worker", as: :pwa_service_worker

  # Incoming webhooks (from external services like Airtable)
  post "/webhooks/airtable", to: "webhooks#airtable"

  # API routes
  namespace :api do
    namespace :v2, format: false, defaults: { format: :json } do
      get "openapi.json", to: "meta#openapi"

      resources :ships, only: [ :index, :show ] do
        collection do
          get :changes
          get :lookup
          post :lookup, action: :lookup_many
        end
        member do
          get :mentions
          get "screenshots/:index", action: :screenshot, constraints: { index: /\d{1,3}/ }
        end
      end
      get "exports/ships.ndjson.gz", to: "exports#ships"

      get "search", to: "search#index"
      get "autocomplete", to: "search#autocomplete"

      resources :users, only: :show do
        get :lookup, on: :collection
        get :ships, on: :member
      end
      resources :programs, only: [ :index, :show ]
      resources :fines, only: :index
      get "stats", to: "stats#index"
      get "stats/timeseries", to: "stats#timeseries"
      get "status", to: "stats#sync_status"

      get "me", to: "me#show"
      get "me/ships", to: "me#ships"
      resources :webhooks, only: [ :index, :show, :create, :update, :destroy ] do
        member do
          get :deliveries
          post :test
        end
      end

      match "*path", to: "meta#not_found", via: :all
    end

    namespace :v1 do
      resources :ysws_entries, only: [ :index ]
      resources :me, only: [ :index ]
      resources :cached_images, only: [ :show ]
      resources :screenshots, only: [ :show ]
      resources :stats, only: [ :index ]
      resources :dashboard, only: [ :index ]
      resources :webhook_subscriptions, only: [ :index, :show, :create, :update, :destroy ]

      namespace :admin do
        get "users", to: "admin#users"
        get "entries", to: "admin#entries"
        get "stats", to: "admin#stats"
      end

      namespace :voting do
        # ELO voting
        get "elo/matchup", to: "elo#matchup"
        post "elo/vote", to: "elo#vote"
        get "elo/leaderboard", to: "elo#leaderboard"

        # Star ratings
        post "ratings", to: "ratings#create"
        get "ratings/leaderboard", to: "ratings#leaderboard"
        get "ratings/:project_id", to: "ratings#show"
      end
    end
  end

  # Defines the root path route ("/")
  root "home#index"
end
