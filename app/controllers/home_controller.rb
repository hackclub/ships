class HomeController < ApplicationController
  include GzippedJson

  def index
    @ship_count = Rails.cache.fetch("ship_count", expires_in: 15.minutes) { YswsProjectEntry.active.count }
  end

  # Data for the homepage globe, cached for 10 minutes.
  def globe
    export = GlobeExport.new
    expires_in 10.minutes, public: true
    gzip = export.read || export.refresh
    # gzip ends with its uncompressed size
    response.headers["X-Full-Length"] = gzip.byteslice(-4, 4).unpack1("V").to_s
    render_gzipped_json(gzip)
  end
end
