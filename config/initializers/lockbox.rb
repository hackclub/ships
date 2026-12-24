Lockbox.master_key = Rails.application.credentials.dig(:lockbox, :master_key) || ("0" * 64 if Rails.env.local?)
