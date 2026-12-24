module DocsHelper
  def copy_button(label, text, **options)
    tag.button(label, type: "button", class: [ "button", options[:class] ],
      data: { controller: "copy", action: "copy#copy", copy_text_value: text })
  end

  def curl_command(endpoint)
    command = %(curl "#{request.base_url}#{endpoint[:path]}")
    command += %( \\\n  -H "Authorization: Bearer #{current_user.api_key}") if endpoint[:auth] && logged_in?
    command
  end

  def endpoint_access(endpoint)
    { false => "Public", true => "Needs an API key", admin: "Admins only" }.fetch(endpoint[:auth])
  end

  # @yield [method, path, operation] Every v2 endpoint under a tag.
  def each_api_operation(tag)
    ApiSpec.document["paths"].each do |path, operations|
      operations.except("parameters").each do |method, operation|
        next unless operation["tags"].include?(tag)

        yield method.upcase, path, operation.merge("parameters" => operations.fetch("parameters", []) + operation.fetch("parameters", []))
      end
    end
  end

  def api_schema(node)
    node&.key?("$ref") ? api_schema(ApiSpec.document.dig(*node["$ref"].delete_prefix("#/").split("/"))) : node
  end

  def api_operation_access(operation)
    scope = operation.dig("security", 0, "key", 0)
    scope ? "Needs an API key with the #{scope} scope" : "Public"
  end

  # @return [Array<Hash>] What can be sent, from the query, path and body.
  def api_inputs(operation)
    parameters = operation["parameters"].map { |parameter| api_schema(parameter) }
      .map { |parameter| { name: parameter["name"], schema: parameter["schema"], required: parameter["required"], text: parameter["description"] } }
    body = api_schema(operation.dig("requestBody", "content", "application/json", "schema")) || {}
    parameters + body.fetch("properties", {}).map { |name, schema| { name: name, schema: schema, required: body["required"]&.include?(name), text: schema["description"] } }
  end

  # @return [Array<Hash>, nil] The fields inside data, one level of nesting deep.
  def api_outputs(operation)
    success = api_schema(operation["responses"].find { |status, _| status.start_with?("2") }&.last)
    data = api_schema(success&.dig("content", "application/json", "schema", "properties", "data"))
    data = api_schema(data["items"]) if data && data["type"] == "array"
    data && api_fields(data)
  end

  def api_fields(schema, prefix = "", nested: true)
    schema.fetch("properties", {}).flat_map do |name, property|
      resolved = api_schema(property)
      field = { name: "#{prefix}#{name}", schema: resolved, text: property["description"] || resolved["description"] }
      child = resolved["items"] ? api_schema(resolved["items"]) : resolved
      children = nested && child["properties"] ? api_fields(child, "#{prefix}#{name}#{"[]" if resolved["items"]}.", nested: false) : []
      [ field, *children ]
    end
  end

  def api_type(schema)
    return schema["enum"].map { |value| value || "null" }.join(" | ") if schema["enum"]

    Array(schema["type"]).join(" | ")
  end

  def api_curl(method, path, operation)
    command = %(curl "#{request.base_url}/api/v2#{path}")
    command = command.sub("curl ", "curl -X #{method} ") unless method == "GET"
    command += %( \\\n  -H "Authorization: Bearer YOUR_API_KEY") if operation["security"]
    command += %( \\\n  -H "Content-Type: application/json" -d '{}') if operation["requestBody"]
    command
  end
end
