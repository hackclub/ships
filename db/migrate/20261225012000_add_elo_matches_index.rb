class AddEloMatchesIndex < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def change
    add_index :ysws_project_entries, :elo_matches_count, where: "elo_matches_count > 0", algorithm: :concurrently
  end
end
