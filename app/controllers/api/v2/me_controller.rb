module Api
  module V2
    class MeController < BaseController
      accepts ships: %w[limit cursor]
      requires_key "read"
      requires_sync only: :ships

      def show
        render_data({
          email: current_user.email, slack_id: current_user.slack_id.presence, display_name: current_user.display_name_from_slack.presence,
          key: { name: api_key.name, scopes: api_key.scopes, expires_at: ShipSerializer.time(api_key.expires_at) }
        })
      end

      def ships
        entries = current_user.email.present? ? YswsProjectEntry.active.where(email: current_user.email) : YswsProjectEntry.none
        render_page(entries, :approved_at, "desc") { |rows| ShipSerializer.many(rows) }
      end
    end
  end
end
