require "test_helper"

class CodeUrlTest < ActiveSupport::TestCase
  self.fixture_table_names = []

  test "canonical urls" do
    {
      "https://github.com/Ada/Thing.git" => "github.com/ada/thing",
      " http://www.GitHub.com/ada/thing/?tab=readme#x " => "github.com/ada/thing",
      "github.com/ada/thing/tree/main" => "github.com/ada/thing",
      "https://github.com/ada/thing/tree/dev" => "github.com/ada/thing/tree/dev",
      "https://github.com/hackclub/sprig/pull/4265" => "github.com/hackclub/sprig/pull/4265",
      "https://github.com/a/b/blob/main/Case.step" => "github.com/a/b/blob/main/Case.step",
      "https://https://github.com/ada/thing" => "github.com/ada/thing",
      "https://github.com/ada" => "github.com/ada",
      "https://gitlab.com/group/sub/repo/-/tree/main" => "gitlab.com/group/sub/repo",
      "https://codeberg.org/a/b/src/branch/main/" => "codeberg.org/a/b",
      "https://strudel.cc/#abc" => "strudel.cc#abc",
      "https://strudel.cc/#ABC" => "strudel.cc#ABC",
      "https://user:pass@example.com:8080/x/" => "example.com/x",
      "nope" => nil, "" => nil, nil => nil, "ftp://example.com/x" => nil, "javascript:alert(1)" => nil
    }.each { |url, canonical| canonical.nil? ? assert_nil(CodeUrl.new(url).canonical, url.inspect) : assert_equal(canonical, CodeUrl.new(url).canonical) }
  end

  test "very long urls can be stored" do
    url = "https://strudel.cc/##{SecureRandom.alphanumeric(20_000)}"
    YswsProjectEntry.create!(airtable_id: "rec1", code_url: url)
    assert YswsProjectEntry.exists?(canonical_code_url: CodeUrl.new(url).canonical)
  end

  test "countries" do
    { "us" => "US", "USA" => "US", " india " => "IN", "T\u00fcrkiye" => "TR", "M\u00e9xico" => "MX", "R\u00e9union" => "RE", "UK" => "GB", "Czech Republic " => "CZ", "Egypr" => nil, nil => nil, "" => nil }
      .each { |text, code| code.nil? ? assert_nil(Country.code(text)) : assert_equal(code, Country.code(text), text) }
    assert_equal({ code: nil, name: "Egypr" }, Country.describe(nil, "Egypr"))
  end
end
