class DropCachedImages < ActiveRecord::Migration[8.1]
  def up
    execute "DELETE FROM active_storage_attachments WHERE record_type = 'CachedImage'"
    execute "DELETE FROM active_storage_blobs b WHERE NOT EXISTS (SELECT 1 FROM active_storage_attachments a WHERE a.blob_id = b.id)"
    drop_table :cached_images
  end

  def down
    raise ActiveRecord::IrreversibleMigration
  end
end
