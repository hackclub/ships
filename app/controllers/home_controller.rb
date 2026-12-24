class HomeController < ApplicationController
  include GzippedJson

  def index
  end

  # Data for the homepage globe, cached for 10 minutes.
  def globe
    export = GlobeExport.new
    expires_in 10.minutes, public: true
    render_gzipped_json(export.read || export.refresh)
  end
end
