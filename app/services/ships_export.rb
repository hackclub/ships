require "zlib"

# Every ship as gzipped JSON lines, along with where to continue in the change feed.
class ShipsExport
  CACHE_KEY = "v2/ships_export".freeze
  BATCH_SIZE = 250

  def self.read
    Rails.cache.read(CACHE_KEY)
  end

  def self.refresh
    # taken first, so anything that changes while this runs shows up in the feed again
    cursor = YswsProjectEntry.last_settled_change_seq
    io = StringIO.new("".b)
    gzip = Zlib::GzipWriter.new(io)
    YswsProjectEntry.active.in_batches(of: BATCH_SIZE) do |batch|
      ShipSerializer.many(batch.to_a).each { |ship| gzip << ship.to_json << "\n" }
    end
    gzip.finish
    { cursor: cursor, gzip: io.string }.tap { |export| Rails.cache.write(CACHE_KEY, export, compress: false) }
  end
end
