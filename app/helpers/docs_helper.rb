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
end
