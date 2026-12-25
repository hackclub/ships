# API endpoint that redirects to fresh screenshot URLs from Airtable.
# This avoids storing expiring URLs in the database.
module Api
  module V1
    class ScreenshotsController < Api::V1::ApplicationController
      # GET /api/v1/screenshots/:airtable_id
      # Redirects to the original, or to one of Airtable's thumbnails with ?size=small, large or full.
      def show
        entry = YswsProjectEntry.active.find_by(airtable_id: params[:id])
        return render json: { error: "Entry not found" }, status: :not_found unless entry

        url = AirtableScreenshots.url(entry, 0, params[:size].to_s)
        return render json: { error: "No screenshot available" }, status: :not_found unless url

        expires_in 30.minutes
        redirect_to url, allow_other_host: true
      end
    end
  end
end
