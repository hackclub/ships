class AddApiV2ColumnsToYswsProjectEntries < ActiveRecord::Migration[8.1]
  def change
    enable_extension "pg_trgm"

    change_table :ysws_project_entries, bulk: true do |t|
      t.string :canonical_code_url
      t.string :repo_key
      t.string :repo_name
      t.string :github_login
      t.string :program_slug
      t.string :country_code
      t.jsonb :screenshots, null: false, default: []
      t.boolean :announced, null: false, default: false
      t.datetime :synced_at
      t.datetime :changed_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
      t.bigserial :change_seq, null: false
    end

    add_column :ysws_project_entries, :search_vector, :virtual, type: :tsvector, stored: true, as: <<~SQL.squish
      setweight(to_tsvector('english'::regconfig, regexp_replace(COALESCE(repo_name, ''), '[-_.]+', ' ', 'g')), 'A') ||
      setweight(to_tsvector('english'::regconfig, COALESCE(ysws, '')), 'B') ||
      setweight(to_tsvector('english'::regconfig, COALESCE(github_login, '')), 'B') ||
      setweight(to_tsvector('english'::regconfig, COALESCE(description, '')), 'C')
    SQL

    change_table :ysws_project_entries do |t|
      # some sites put the whole project in the url, which is too long for a btree
      t.index :canonical_code_url, using: :hash
      t.index :repo_key, using: :hash
      t.index :github_login
      t.index :program_slug
      t.index :country_code
      t.index :changed_at
      t.index :change_seq, unique: true
      t.index :search_vector, using: :gin
      t.index :repo_name, using: :gin, opclass: :gin_trgm_ops, name: "index_ysws_project_entries_on_repo_name_trgm"
      t.index :github_login, using: :gin, opclass: :gin_trgm_ops, name: "index_ysws_project_entries_on_github_login_trgm"
    end

    add_index :users, :email
    add_index :users, :slack_id
  end
end
