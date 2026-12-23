module Api
  module V1
    class YswsEntriesController < ApplicationController
      # GET /api/v1/ysws_entries
      # Returns YSWS project entries from the last 3 months as JSON, cached for 10 minutes.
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

        gzip ||= export.refresh

        # Set HTTP caching headers for CDN/browser caching
        expires_in 10.minutes, public: true
        response.headers["Vary"] = "Accept-Encoding"
        response.content_type = "application/json"

        if request.accept_encoding.to_s.match?(/\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|\z))/)
          response.headers["Content-Encoding"] = "gzip"
          self.response_body = gzip
        else
          self.response_body = inflate(gzip)
        end
      end

      private

      def inflate(gzip)
        Enumerator.new do |body|
          reader = Zlib::GzipReader.new(StringIO.new(gzip))
          while (chunk = reader.read(256.kilobytes))
            body << chunk
          end
        end
      end
    end
  end
end
