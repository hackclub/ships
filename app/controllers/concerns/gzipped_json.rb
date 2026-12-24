# Sends an already gzipped JSON string without holding the inflated copy in memory.
module GzippedJson
  private

  def render_gzipped_json(gzip)
    response.headers["Vary"] = "Accept-Encoding"
    response.content_type = "application/json"

    if request.accept_encoding.to_s.match?(/\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|\z))/)
      response.headers["Content-Encoding"] = "gzip"
      self.response_body = gzip
    else
      self.response_body = inflate(gzip)
    end
  end

  def inflate(gzip)
    Enumerator.new do |body|
      reader = Zlib::GzipReader.new(StringIO.new(gzip))
      while (chunk = reader.read(256.kilobytes))
        body << chunk
      end
    end
  end
end
