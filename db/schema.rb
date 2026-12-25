# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_25_012000) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"
  enable_extension "pg_trgm"

  create_table "active_storage_attachments", force: :cascade do |t|
    t.bigint "blob_id", null: false
    t.datetime "created_at", null: false
    t.string "name", null: false
    t.bigint "record_id", null: false
    t.string "record_type", null: false
    t.index ["blob_id"], name: "index_active_storage_attachments_on_blob_id"
    t.index ["record_type", "record_id", "name", "blob_id"], name: "index_active_storage_attachments_uniqueness", unique: true
  end

  create_table "active_storage_blobs", force: :cascade do |t|
    t.bigint "byte_size", null: false
    t.string "checksum"
    t.string "content_type"
    t.datetime "created_at", null: false
    t.string "filename", null: false
    t.string "key", null: false
    t.text "metadata"
    t.string "service_name", null: false
    t.index ["key"], name: "index_active_storage_blobs_on_key", unique: true
  end

  create_table "active_storage_variant_records", force: :cascade do |t|
    t.bigint "blob_id", null: false
    t.string "variation_digest", null: false
    t.index ["blob_id", "variation_digest"], name: "index_active_storage_variant_records_uniqueness", unique: true
  end

  create_table "api_keys", force: :cascade do |t|
    t.bigint "user_id", null: false
    t.string "name", null: false
    t.string "token_digest", null: false
    t.string "last_four", null: false
    t.string "scopes", default: ["read"], null: false, array: true
    t.datetime "expires_at"
    t.datetime "last_used_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["token_digest"], name: "index_api_keys_on_token_digest", unique: true
    t.index ["user_id"], name: "index_api_keys_on_user_id"
  end

  create_table "audits1984_audits", force: :cascade do |t|
    t.bigint "auditor_id", null: false
    t.datetime "created_at", null: false
    t.text "notes"
    t.bigint "session_id", null: false
    t.integer "status", default: 0, null: false
    t.datetime "updated_at", null: false
    t.index ["auditor_id"], name: "index_audits1984_audits_on_auditor_id"
    t.index ["session_id"], name: "index_audits1984_audits_on_session_id"
  end

  create_table "blazer_audits", force: :cascade do |t|
    t.datetime "created_at"
    t.string "data_source"
    t.bigint "query_id"
    t.text "statement"
    t.bigint "user_id"
    t.index ["query_id"], name: "index_blazer_audits_on_query_id"
    t.index ["user_id"], name: "index_blazer_audits_on_user_id"
  end

  create_table "blazer_checks", force: :cascade do |t|
    t.string "check_type"
    t.datetime "created_at", null: false
    t.bigint "creator_id"
    t.text "emails"
    t.datetime "last_run_at"
    t.text "message"
    t.bigint "query_id"
    t.string "schedule"
    t.text "slack_channels"
    t.string "state"
    t.datetime "updated_at", null: false
    t.index ["creator_id"], name: "index_blazer_checks_on_creator_id"
    t.index ["query_id"], name: "index_blazer_checks_on_query_id"
  end

  create_table "blazer_dashboard_queries", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.bigint "dashboard_id"
    t.integer "position"
    t.bigint "query_id"
    t.datetime "updated_at", null: false
    t.index ["dashboard_id"], name: "index_blazer_dashboard_queries_on_dashboard_id"
    t.index ["query_id"], name: "index_blazer_dashboard_queries_on_query_id"
  end

  create_table "blazer_dashboards", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.bigint "creator_id"
    t.string "name"
    t.datetime "updated_at", null: false
    t.index ["creator_id"], name: "index_blazer_dashboards_on_creator_id"
  end

  create_table "blazer_queries", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.bigint "creator_id"
    t.string "data_source"
    t.text "description"
    t.string "name"
    t.text "statement"
    t.string "status"
    t.datetime "updated_at", null: false
    t.index ["creator_id"], name: "index_blazer_queries_on_creator_id"
  end

  create_table "console1984_commands", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.bigint "sensitive_access_id"
    t.bigint "session_id", null: false
    t.text "statements"
    t.datetime "updated_at", null: false
    t.index ["sensitive_access_id"], name: "index_console1984_commands_on_sensitive_access_id"
    t.index ["session_id", "created_at", "sensitive_access_id"], name: "on_session_and_sensitive_chronologically"
  end

  create_table "console1984_sensitive_accesses", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "justification"
    t.bigint "session_id", null: false
    t.datetime "updated_at", null: false
    t.index ["session_id"], name: "index_console1984_sensitive_accesses_on_session_id"
  end

  create_table "console1984_sessions", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "reason"
    t.datetime "updated_at", null: false
    t.bigint "user_id", null: false
    t.index ["created_at"], name: "index_console1984_sessions_on_created_at"
    t.index ["user_id", "created_at"], name: "index_console1984_sessions_on_user_id_and_created_at"
  end

  create_table "console1984_users", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "username", null: false
    t.index ["username"], name: "index_console1984_users_on_username"
  end

  create_table "elo_matches", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.bigint "loser_project_id", null: false
    t.float "loser_rating_after", null: false
    t.float "loser_rating_before", null: false
    t.datetime "updated_at", null: false
    t.bigint "user_id", null: false
    t.bigint "winner_project_id", null: false
    t.float "winner_rating_after", null: false
    t.float "winner_rating_before", null: false
    t.index ["loser_project_id"], name: "index_elo_matches_on_loser_project_id"
    t.index ["user_id", "winner_project_id", "loser_project_id"], name: "index_elo_matches_on_user_and_ordered_pair", unique: true
    t.index ["user_id"], name: "index_elo_matches_on_user_id"
    t.index ["winner_project_id"], name: "index_elo_matches_on_winner_project_id"
  end

  create_table "fines", force: :cascade do |t|
    t.string "transaction_id", null: false
    t.integer "amount_cents", null: false
    t.string "memo", null: false
    t.date "date", null: false
    t.string "program_slug"
    t.string "program_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["date"], name: "index_fines_on_date"
    t.index ["program_slug"], name: "index_fines_on_program_slug"
    t.index ["transaction_id"], name: "index_fines_on_transaction_id", unique: true
  end

  create_table "flipper_features", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "key", null: false
    t.datetime "updated_at", null: false
    t.index ["key"], name: "index_flipper_features_on_key", unique: true
  end

  create_table "flipper_gates", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "feature_key", null: false
    t.string "key", null: false
    t.datetime "updated_at", null: false
    t.text "value"
    t.index ["feature_key", "key", "value"], name: "index_flipper_gates_on_feature_key_and_key_and_value", unique: true
  end

  create_table "project_ratings", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.integer "originality", default: 3, null: false
    t.bigint "project_id", null: false
    t.integer "technical", default: 3, null: false
    t.datetime "updated_at", null: false
    t.integer "usability", default: 3, null: false
    t.bigint "user_id", null: false
    t.index ["project_id"], name: "index_project_ratings_on_project_id"
    t.index ["user_id", "project_id"], name: "index_project_ratings_on_user_id_and_project_id", unique: true
    t.index ["user_id"], name: "index_project_ratings_on_user_id"
  end

  create_table "sync_states", force: :cascade do |t|
    t.string "name", null: false
    t.datetime "finished_at"
    t.bigint "cursor"
    t.index ["name"], name: "index_sync_states_on_name", unique: true
  end

  create_table "users", force: :cascade do |t|
    t.text "access_token_ciphertext"
    t.text "address"
    t.boolean "admin"
    t.string "api_key"
    t.datetime "created_at", null: false
    t.string "display_name_from_slack"
    t.string "email"
    t.string "first_name"
    t.string "last_name"
    t.string "name"
    t.string "provider"
    t.string "slack_id"
    t.string "uid"
    t.datetime "updated_at", null: false
    t.string "verification_status"
    t.index ["api_key"], name: "index_users_on_api_key", unique: true
    t.index ["email"], name: "index_users_on_email"
    t.index ["slack_id"], name: "index_users_on_slack_id"
  end

  create_table "webhook_deliveries", force: :cascade do |t|
    t.bigint "webhook_id", null: false
    t.uuid "event_id", null: false
    t.string "event", null: false
    t.jsonb "payload", null: false
    t.string "status", default: "pending", null: false
    t.integer "attempts", default: 0, null: false
    t.integer "response_code"
    t.string "error"
    t.datetime "last_attempt_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["created_at"], name: "index_webhook_deliveries_on_created_at"
    t.index ["webhook_id"], name: "index_webhook_deliveries_on_webhook_id"
  end

  create_table "webhook_subscriptions", force: :cascade do |t|
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.string "event_type", null: false
    t.boolean "slack_dm", default: false, null: false
    t.datetime "updated_at", null: false
    t.string "url"
    t.bigint "user_id", null: false
    t.index ["user_id", "event_type"], name: "index_webhook_subscriptions_on_user_id_and_event_type"
    t.index ["user_id"], name: "index_webhook_subscriptions_on_user_id"
  end

  create_table "webhooks", force: :cascade do |t|
    t.bigint "user_id", null: false
    t.string "url"
    t.boolean "slack_dm", default: false, null: false
    t.string "events", default: [], null: false, array: true
    t.string "scope", default: "mine", null: false
    t.string "program_slug"
    t.text "secret_ciphertext"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["user_id"], name: "index_webhooks_on_user_id"
  end

  create_table "ysws_project_entries", force: :cascade do |t|
    t.string "airtable_id"
    t.datetime "approved_at"
    t.string "archived_demo"
    t.string "archived_repo"
    t.string "code_url"
    t.string "country"
    t.datetime "created_at", null: false
    t.datetime "deleted_at"
    t.string "demo_url"
    t.text "description"
    t.integer "elo_matches_count", default: 0, null: false
    t.float "elo_rating", default: 1500.0, null: false
    t.string "email"
    t.integer "github_stars"
    t.string "github_username"
    t.string "heard_through"
    t.decimal "hours_spent"
    t.decimal "hours_spent_actual"
    t.text "map_lat_ciphertext"
    t.text "map_long_ciphertext"
    t.string "playable_url"
    t.integer "ratings_count", default: 0, null: false
    t.decimal "ratings_median", precision: 3, scale: 2
    t.string "screenshot_url"
    t.datetime "updated_at", null: false
    t.boolean "viral_notified", default: false, null: false
    t.string "ysws"
    t.string "canonical_code_url"
    t.string "repo_key"
    t.string "repo_name"
    t.string "github_login"
    t.string "program_slug"
    t.string "country_code"
    t.jsonb "screenshots", default: [], null: false
    t.boolean "announced", default: false, null: false
    t.datetime "synced_at"
    t.datetime "changed_at", default: -> { "CURRENT_TIMESTAMP" }, null: false
    t.bigserial "change_seq", null: false
    t.virtual "search_vector", type: :tsvector, as: "(((setweight(to_tsvector('english'::regconfig, regexp_replace((COALESCE(repo_name, ''::character varying))::text, '[-_.]+'::text, ' '::text, 'g'::text)), 'A'::\"char\") || setweight(to_tsvector('english'::regconfig, (COALESCE(ysws, ''::character varying))::text), 'B'::\"char\")) || setweight(to_tsvector('english'::regconfig, (COALESCE(github_login, ''::character varying))::text), 'B'::\"char\")) || setweight(to_tsvector('english'::regconfig, COALESCE(description, ''::text)), 'C'::\"char\"))", stored: true
    t.index ["airtable_id"], name: "index_ysws_project_entries_on_airtable_id", unique: true
    t.index ["approved_at", "id"], name: "index_ysws_project_entries_on_newest", order: { approved_at: "DESC NULLS LAST", id: :desc }, where: "(deleted_at IS NULL)"
    t.index ["approved_at"], name: "index_ysws_project_entries_on_approved_at"
    t.index ["canonical_code_url"], name: "index_ysws_project_entries_on_canonical_code_url", using: :hash
    t.index ["change_seq"], name: "index_ysws_project_entries_on_change_seq", unique: true
    t.index ["changed_at"], name: "index_ysws_project_entries_on_changed_at"
    t.index ["country"], name: "index_ysws_project_entries_on_country"
    t.index ["country_code"], name: "index_ysws_project_entries_on_country_code"
    t.index ["deleted_at"], name: "index_ysws_project_entries_on_deleted_at"
    t.index ["elo_matches_count"], name: "index_ysws_project_entries_on_elo_matches_count", where: "(elo_matches_count > 0)"
    t.index ["elo_rating"], name: "index_ysws_project_entries_on_elo_rating"
    t.index ["email"], name: "index_ysws_project_entries_on_email"
    t.index ["github_login"], name: "index_ysws_project_entries_on_github_login"
    t.index ["github_login"], name: "index_ysws_project_entries_on_github_login_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["github_stars"], name: "index_ysws_project_entries_on_github_stars"
    t.index ["program_slug"], name: "index_ysws_project_entries_on_program_slug"
    t.index ["ratings_median", "ratings_count"], name: "index_ysws_project_entries_on_ratings_median_and_ratings_count"
    t.index ["repo_key"], name: "index_ysws_project_entries_on_repo_key", using: :hash
    t.index ["repo_name"], name: "index_ysws_project_entries_on_repo_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_vector"], name: "index_ysws_project_entries_on_search_vector", using: :gin
    t.index ["ysws"], name: "index_ysws_project_entries_on_ysws"
  end

  add_foreign_key "active_storage_attachments", "active_storage_blobs", column: "blob_id"
  add_foreign_key "active_storage_variant_records", "active_storage_blobs", column: "blob_id"
  add_foreign_key "api_keys", "users"
  add_foreign_key "elo_matches", "users"
  add_foreign_key "elo_matches", "ysws_project_entries", column: "loser_project_id"
  add_foreign_key "elo_matches", "ysws_project_entries", column: "winner_project_id"
  add_foreign_key "project_ratings", "users"
  add_foreign_key "project_ratings", "ysws_project_entries", column: "project_id"
  add_foreign_key "webhook_deliveries", "webhooks", on_delete: :cascade
  add_foreign_key "webhook_subscriptions", "users"
  add_foreign_key "webhooks", "users"
end
