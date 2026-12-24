class CreateApiV2Tables < ActiveRecord::Migration[8.1]
  def change
    create_table :sync_states do |t|
      t.string :name, null: false, index: { unique: true }
      t.datetime :finished_at
      t.bigint :cursor
    end

    create_table :api_keys do |t|
      t.references :user, null: false, foreign_key: true
      t.string :name, null: false
      t.string :token_digest, null: false, index: { unique: true }
      t.string :last_four, null: false
      t.string :scopes, array: true, null: false, default: [ "read" ]
      t.datetime :expires_at
      t.datetime :last_used_at
      t.timestamps
    end

    create_table :webhooks do |t|
      t.references :user, null: false, foreign_key: true
      t.string :url
      t.boolean :slack_dm, null: false, default: false
      t.string :events, array: true, null: false, default: []
      t.string :scope, null: false, default: "mine"
      t.string :program_slug
      t.text :secret_ciphertext
      t.boolean :active, null: false, default: true
      t.timestamps
    end

    create_table :webhook_deliveries do |t|
      t.references :webhook, null: false, foreign_key: { on_delete: :cascade }
      t.uuid :event_id, null: false
      t.string :event, null: false
      t.jsonb :payload, null: false
      t.string :status, null: false, default: "pending"
      t.integer :attempts, null: false, default: 0
      t.integer :response_code
      t.string :error
      t.datetime :last_attempt_at
      t.timestamps
      t.index :created_at
    end

    create_table :fines do |t|
      t.string :transaction_id, null: false, index: { unique: true }
      t.integer :amount_cents, null: false
      t.string :memo, null: false
      t.date :date, null: false, index: true
      t.string :program_slug, index: true
      t.string :program_name
      t.timestamps
    end
  end
end
