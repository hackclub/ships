module SignInTestHelper
  def sign_in(user)
    key = Rails.application.config.session_options[:key]
    jar = ActionDispatch::Request.new(Rails.application.env_config.dup).cookie_jar
    jar.encrypted[key] = { value: { "session_id" => SecureRandom.hex(16), "user_id" => user.id } }
    cookies[key] = jar[key]
  end
end
