require "test_helper"
require "sign_in_test_helper"

class ApiKeysControllerTest < ActionDispatch::IntegrationTest
  include SignInTestHelper

  self.fixture_table_names = []

  setup { @user = User.create!(email: "a@example.com", uid: "1", provider: "test") }

  test "a key is shown once and can be deleted" do
    sign_in @user
    post api_keys_path, params: { api_key: { name: "Bot", scopes: %w[read webhooks] } }
    assert_response :created
    token = css_select(".new-key").text
    assert_equal @user.api_keys.sole.token_digest, ApiKey.digest(token)
    assert_equal "no-store", response.headers["Cache-Control"]

    get api_keys_path
    assert_no_match(/#{token}/, response.body)
    assert_select ".keys li", /Bot/

    delete api_key_path(@user.api_keys.sole)
    assert_empty @user.api_keys.reload
  end

  test "only for your own account" do
    post api_keys_path, params: { api_key: { name: "Bot" } }
    assert_redirected_to root_path

    other = User.create!(email: "b@example.com", uid: "2", provider: "test").api_keys.create!(name: "x")
    sign_in @user
    delete api_key_path(other)
    assert_response :not_found
    post api_keys_path, params: { api_key: { name: "Bot", scopes: %w[admin] } }
    assert_redirected_to api_keys_path
    assert_empty @user.api_keys
  end
end
