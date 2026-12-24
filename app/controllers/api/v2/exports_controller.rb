module Api
  module V2
    class ExportsController < BaseController
      requires_sync

      def ships
        export = ShipsExport.read
        unless export
          RefreshYswsEntriesExportJob.perform_later
          response.headers["Retry-After"] = "60"
          raise Error.new(:unavailable, "The export is being built, try again in a minute")
        end

        expires_in 10.minutes, public: true
        response.headers["X-Changes-Cursor"] = export[:cursor].to_s
        send_data export[:gzip], type: "application/gzip", filename: "ships.ndjson.gz"
      end
    end
  end
end
