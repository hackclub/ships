module Api
  module V2
    class WebhooksController < BaseController
      FIELDS = %w[url slack_dm events scope program active].freeze

      accepts create: FIELDS, update: FIELDS, deliveries: %w[limit cursor]
      requires_key "webhooks"

      def index
        render_data current_user.webhooks.order(:id).map { |webhook| webhook_json(webhook) }
      end

      def show
        render_data webhook_json(webhook)
      end

      # The secret is only in this response.
      def create
        webhook = current_user.webhooks.create!(attributes)
        render status: :created, json: { data: webhook_json(webhook).merge(secret: webhook.secret) }
      end

      def update
        webhook.update!(attributes)
        render_data webhook_json(webhook)
      end

      def destroy
        webhook.destroy!
        head :no_content
      end

      def deliveries
        render_page(webhook.deliveries.where(created_at: WebhookDelivery::KEPT_FOR.ago..), :created_at, "desc") { |rows| rows.map { |row| delivery_json(row) } }
      end

      def test
        delivery = webhook.deliveries.create!(WebhookDelivery.build_attributes(webhook, "ping", {}))
        DeliverWebhookJob.perform_later(delivery.id)
        render status: :accepted, json: { data: delivery_json(delivery) }
      end

      private

      def webhook
        @webhook ||= current_user.webhooks.find(params[:id])
      end

      def attributes
        body = request.request_parameters.slice(*FIELDS)
        invalid(:events, "events must be a list of text") if body.key?("events") && !(body["events"].is_a?(Array) && body["events"].all?(String))
        %w[url scope program].each { |name| invalid(name, "#{name} must be text") unless body[name].nil? || body[name].is_a?(String) }
        %w[slack_dm active].each { |name| invalid(name, "#{name} must be true or false") if body.key?(name) && !body[name].in?([ true, false ]) }

        attributes = body.except("program")
        attributes["events"] = attributes["events"].uniq if attributes["events"]
        attributes["program_slug"] = program_slug(body["program"]) if body.key?("program")
        attributes
      end

      def program_slug(name)
        return if name.blank?

        slug = YswsProjectEntry.program_slug(name)
        YswsProjectEntry.exists?(program_slug: slug) ? slug : invalid(:program, "There is no program called #{name.truncate(100)}")
      end

      def webhook_json(webhook)
        {
          id: webhook.id, url: webhook.url, slack_dm: webhook.slack_dm, events: webhook.events, scope: webhook.scope, program: webhook.program_slug,
          active: webhook.active, created_at: ShipSerializer.time(webhook.created_at), updated_at: ShipSerializer.time(webhook.updated_at)
        }
      end

      def delivery_json(delivery)
        {
          id: delivery.event_id, event: delivery.event, status: delivery.status, attempts: delivery.attempts, response_code: delivery.response_code,
          error: delivery.error, payload: delivery.payload, last_attempt_at: ShipSerializer.time(delivery.last_attempt_at), created_at: ShipSerializer.time(delivery.created_at)
        }
      end
    end
  end
end
