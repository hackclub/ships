# Turns the country names and codes people type into ISO codes.
class Country
  NAMES = TZInfo::Country.all.to_h { |country| [ country.code, country.name ] }.merge(
    CountryNormalizer::COUNTRY_CODE_MAP.select { |code, _| code.length == 2 && code != "UK" },
    "CD" => "DR Congo", "CF" => "Central African Republic", "CG" => "Republic of the Congo", "KP" => "North Korea",
    "MM" => "Myanmar", "SZ" => "Eswatini", "AS" => "American Samoa", "WS" => "Samoa", "VG" => "British Virgin Islands",
    "VI" => "U.S. Virgin Islands", "BQ" => "Caribbean Netherlands", "TF" => "French Southern Territories"
  ).freeze

  ALIASES = {
    "usa" => "US", "united states of america" => "US", "uk" => "GB", "england" => "GB", "scotland" => "GB", "wales" => "GB",
    "northern ireland" => "GB", "england, united kingdom" => "GB", "great britain" => "GB", "brasil" => "BR", "espana" => "ES",
    "deutschland" => "DE", "italia" => "IT", "nederland" => "NL", "the netherlands" => "NL", "sverige" => "SE", "turkiye" => "TR",
    "ceska republika" => "CZ", "cesko" => "CZ", "czechia" => "CZ", "maroc" => "MA", "tunisie" => "TN", "hksar" => "HK",
    "the republic of serbia" => "RS", "viet nam" => "VN", "korea" => "KR", "ivory coast" => "CI", "macao" => "MO"
  }.freeze

  def self.key(value)
    ActiveSupport::Inflector.transliterate(value.to_s.strip).downcase
  end

  CODES = NAMES.to_h { |code, name| [ key(name), code ] }.merge(ALIASES).freeze

  def self.code(value)
    NAMES.key?(value.to_s.strip.upcase) ? value.strip.upcase : CODES[key(value)]
  end

  # @return [Hash, nil] The code is nil when the text isn't a country we recognize.
  def self.describe(code, text)
    { code: code, name: NAMES[code] || text.strip } if text.present?
  end
end
