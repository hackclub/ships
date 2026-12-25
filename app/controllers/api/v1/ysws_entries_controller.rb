module Api
  module V1
    class YswsEntriesController < ApplicationController
      include GzippedJson

      # GET /api/v1/ysws_entries
      # Returns YSWS project entries from the last 3 months as JSON, prebuilt by RefreshPageDataJob.
      # Use ?all=true to get all entries, prebuilt by RefreshYswsEntriesExportJob.
      # Use ?boba=false to exclude "Boba Drops" entries.
      def index
        all = params[:all] == "true"
        export = YswsEntriesExport.new(all: all, boba: params[:boba] != "false")
        gzip = export.read

        if gzip.nil? && all
          RefreshYswsEntriesExportJob.perform_later
          response.headers["Retry-After"] = "60"
          return render json: { error: "Export is being built, try again in a minute" }, status: :service_unavailable
        end

        expires_in 10.minutes, public: true
        render_gzipped_json(gzip || export.refresh)
      end
    end
  end
end
