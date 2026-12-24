# Reduces the many spellings of a code URL to one, without merging different projects.
class CodeUrl
  FORGES = %w[github.com gitlab.com codeberg.org].freeze
  DEFAULT_BRANCH = %r{\A(?:tree|src/branch)/(?:main|master)\z}

  attr_reader :host, :owner, :repo

  def initialize(url)
    url = url.to_s.strip
    url = url.sub(%r{\A(?:https?://)+(?=https?://)}i, "")
    url = "https://#{url}" unless url.match?(%r{\A[a-z][a-z0-9+.-]*://}i)
    return unless (match = url.match(%r{\Ahttps?://(?:[^/?#@]*@)?([^/?#:]+\.[^/?#:]+)(?::\d+)?([^?#]*)(.*)\z}im))

    @host = match[1].downcase.delete_prefix("www.")
    @path = match[2].squeeze("/").delete_suffix("/")
    # sites like strudel.cc keep the whole project in the fragment
    @suffix = FORGES.include?(@host) ? "" : match[3]
    parse_repo if FORGES.include?(@host)
  end

  def canonical
    return unless host
    return "#{host}#{@path}#{@suffix}" unless repo

    [ repo_key, @subpath.presence ].compact.join("/")
  end

  def repo_key
    "#{host}/#{owner}/#{repo}".downcase if repo
  end

  def github_owner
    owner if host == "github.com"
  end

  private

  def parse_repo
    project, subpath = @path.delete_prefix("/").split("/-/", 2)
    parts = project.to_s.split("/")
    # gitlab projects can sit inside nested groups
    depth = host == "gitlab.com" ? parts.size - 1 : 1
    @owner = parts.first(depth).join("/").presence
    @repo = parts[depth]&.delete_suffix(".git").presence if @owner
    @subpath = subpath || parts.drop(depth + 1).join("/")
    @subpath = nil if @subpath.match?(DEFAULT_BRANCH)
  end
end
