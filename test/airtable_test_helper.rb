module AirtableTestHelper
  # Answers Airtable requests with the given responses in order, returning the requests made.
  def with_airtable(*responses)
    requests = []
    connection = Faraday.new do |f|
      f.adapter(:test) do |stub|
        stub.get(/.*/) do |env|
          requests << env.url
          status, body = responses.shift
          [ status, {}, body.to_json ]
        end
      end
    end
    HackclubAirtable.instance_variable_set(:@connection, connection)
    yield
    requests
  ensure
    HackclubAirtable.instance_variable_set(:@connection, nil)
  end
end
