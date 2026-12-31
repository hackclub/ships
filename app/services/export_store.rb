class ExportStore
  Copy = Data.define(:version, :value)

  COPIES = Concurrent::Map.new
  LOCKS = Concurrent::Map.new

  class << self
    def write(key, value, expires_in: nil)
      Rails.cache.write(key, value, expires_in: expires_in, compress: false)
      Rails.cache.write(version_key(key), SecureRandom.uuid, expires_in: expires_in)
    end

    def read(key)
      version = Rails.cache.read(version_key(key))
      return Rails.cache.read(key) unless version

      copy = COPIES[key]
      return copy.value if copy&.version == version

      lock = LOCKS.compute_if_absent(key) { Mutex.new }
      if lock.try_lock
        begin
          load(key, version)
        ensure
          lock.unlock
        end
      elsif copy
        copy.value
      else
        lock.synchronize { load(key, version) }
      end
    end

    private

    def version_key(key)
      "#{key}/version"
    end

    def load(key, version)
      copy = COPIES[key]
      return copy.value if copy&.version == version

      value = Rails.cache.read(key)
      COPIES[key] = Copy.new(version, value) if value
      value
    end
  end
end
