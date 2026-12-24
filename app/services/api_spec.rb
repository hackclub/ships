# The OpenAPI description of v2, which the docs page and the tests are built from.
class ApiSpec
  def self.document
    @document ||= YAML.load_file(Rails.root.join("config/openapi/v2.yml"), aliases: true)
  end
end
