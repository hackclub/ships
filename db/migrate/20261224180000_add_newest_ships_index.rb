class AddNewestShipsIndex < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def change
    add_index :ysws_project_entries, "approved_at DESC NULLS LAST, id DESC", name: "index_ysws_project_entries_on_newest", where: "deleted_at IS NULL", algorithm: :concurrently
  end
end
