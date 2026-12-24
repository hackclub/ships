module ProjectsHelper
  FLAG_COLORS = { r: "#d8232f", b: "#1557b8", y: "#ffcf33", w: "#ffffff", k: "#10131a" }.freeze

  # international maritime signal flags on a 60x60 grid: [color, path] or [color, path, stroke width]
  FLAGS = {
    "A" => [ [ :w, "M0 0H30V60H0z" ], [ :b, "M30 0H60L45 30L60 60H30z" ] ],
    "B" => [ [ :r, "M0 0H60L45 30L60 60H0z" ] ],
    "C" => [ [ :b, "M0 0H60V60H0z" ], [ :w, "M0 12H60V48H0z" ], [ :r, "M0 24H60V36H0z" ] ],
    "D" => [ [ :y, "M0 0H60V60H0z" ], [ :b, "M0 15H60V45H0z" ] ],
    "E" => [ [ :b, "M0 0H60V30H0z" ], [ :r, "M0 30H60V60H0z" ] ],
    "F" => [ [ :w, "M0 0H60V60H0z" ], [ :r, "M30 0L60 30L30 60L0 30z" ] ],
    "G" => [ [ :y, "M0 0H60V60H0z" ], [ :b, "M10 0H20V60H10zM30 0H40V60H30zM50 0H60V60H50z" ] ],
    "H" => [ [ :w, "M0 0H30V60H0z" ], [ :r, "M30 0H60V60H30z" ] ],
    "I" => [ [ :y, "M0 0H60V60H0z" ], [ :k, "M15 30a15 15 0 1 0 30 0a15 15 0 1 0 -30 0z" ] ],
    "J" => [ [ :b, "M0 0H60V60H0z" ], [ :w, "M0 20H60V40H0z" ] ],
    "K" => [ [ :y, "M0 0H30V60H0z" ], [ :b, "M30 0H60V60H30z" ] ],
    "L" => [ [ :y, "M0 0H60V60H0z" ], [ :k, "M30 0H60V30H30zM0 30H30V60H0z" ] ],
    "M" => [ [ :b, "M0 0H60V60H0z" ], [ :w, "M0 0L60 60M60 0L0 60", 11 ] ],
    "N" => [ [ :w, "M0 0H60V60H0z" ], [ :b, "M0 0H15V15H0zM30 0H45V15H30zM15 15H30V30H15zM45 15H60V30H45zM0 30H15V45H0zM30 30H45V45H30zM15 45H30V60H15zM45 45H60V60H45z" ] ],
    "O" => [ [ :y, "M0 0V60H60z" ], [ :r, "M0 0H60V60z" ] ],
    "P" => [ [ :b, "M0 0H60V60H0z" ], [ :w, "M20 20H40V40H20z" ] ],
    "Q" => [ [ :y, "M0 0H60V60H0z" ] ],
    "R" => [ [ :r, "M0 0H60V60H0z" ], [ :y, "M24 0H36V60H24zM0 24H60V36H0z" ] ],
    "S" => [ [ :w, "M0 0H60V60H0z" ], [ :b, "M20 20H40V40H20z" ] ],
    "T" => [ [ :r, "M0 0H20V60H0z" ], [ :w, "M20 0H40V60H20z" ], [ :b, "M40 0H60V60H40z" ] ],
    "U" => [ [ :w, "M0 0H60V60H0z" ], [ :r, "M0 0H30V30H0zM30 30H60V60H30z" ] ],
    "V" => [ [ :w, "M0 0H60V60H0z" ], [ :r, "M0 0L60 60M60 0L0 60", 11 ] ],
    "W" => [ [ :b, "M0 0H60V60H0z" ], [ :w, "M12 12H48V48H12z" ], [ :r, "M23 23H37V37H23z" ] ],
    "X" => [ [ :w, "M0 0H60V60H0z" ], [ :b, "M24 0H36V60H24zM0 24H60V36H0z" ] ],
    "Y" => [ [ :y, "M0 0H60V60H0z" ], [ :r, "M12 0H24L0 24V12zM36 0H48L0 48V36zM60 0V12L12 60H0zM60 24V36L36 60H24zM60 48V60H48z" ] ],
    "Z" => [ [ :y, "M0 0H60L30 30z" ], [ :b, "M60 0V60L30 30z" ], [ :r, "M0 60H60L30 30z" ], [ :k, "M0 0V60L30 30z" ] ]
  }.freeze

  def project_name(entry)
    entry.name || entry.ysws.presence || "Untitled"
  end

  def project_program(entry)
    entry.ysws if entry.name && entry.ysws.present?
  end

  # Spells the start of a name in signal flags.
  def signal_flags(name)
    letters = name.upcase.scan(/[A-Z]/).first(5).presence || %w[S H I P]

    safe_join(letters.map do |letter|
      shapes = FLAGS.fetch(letter).map do |color, path, stroke|
        paint = stroke ? { stroke: FLAG_COLORS[color], "stroke-width": stroke } : { fill: FLAG_COLORS[color] }
        tag.path(d: path, **paint)
      end
      tag.svg(safe_join(shapes), class: "flag", viewBox: "0 0 60 60", "aria-hidden": true)
    end)
  end

  def new_tab_link(text, url, **options)
    url = safe_external_url(url)
    link_to(text, url, target: "_blank", rel: "noopener noreferrer", **options) if url
  end
end
