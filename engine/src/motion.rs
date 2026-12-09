//! Converts approved SVG artwork into a machine-independent motion plan.
//!
//! The plan is a list of cut paths in millimetres, measured from the top-left
//! corner of the material with Y increasing along the roll. Machine adapters
//! (the fake plotter now, the Roland GS-24 later) consume this plan rather than
//! the raw SVG.
//!
//! Unsupported SVG features are rejected rather than guessed at, because a
//! wrong guess wastes vinyl: `transform` attributes, elliptical arcs (`A`),
//! `<text>`, `<image>` and `<use>`.

use anyhow::{bail, Context, Result};

pub const MM_PER_INCH: f64 = 25.4;
/// Straight segments used to approximate each Bézier curve.
const CURVE_SEGMENTS: usize = 16;
const ELLIPSE_SEGMENTS: usize = 72;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }

    pub fn distance(self, other: Point) -> f64 {
        (other.x - self.x).hypot(other.y - self.y)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Orientation {
    AsDesigned,
    Rotate90,
    /// Use the artwork as designed if it fits the roll, otherwise rotate it 90°.
    Auto,
}

impl Orientation {
    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "as_designed" => Ok(Self::AsDesigned),
            "rotate_90" => Ok(Self::Rotate90),
            "auto" => Ok(Self::Auto),
            other => bail!("Unknown orientation '{other}'"),
        }
    }
}

/// Inputs that shape the plan, taken from the production job.
pub struct PlanOptions {
    pub artwork_width_in: f64,
    pub artwork_height_in: f64,
    pub roll_width_in: f64,
    pub copies: u32,
    pub spacing_in: f64,
    pub mirror: bool,
    pub orientation: Orientation,
    pub weed_border: bool,
    pub weed_margin_in: f64,
    pub passes: u32,
    pub speed_cm_per_s: f64,
}

#[derive(Debug)]
pub struct MotionPlan {
    /// True when the artwork was turned 90° to fit the roll.
    pub rotated: bool,
    /// Each path is cut with the blade down from its first point to its last.
    pub paths: Vec<Vec<Point>>,
    pub cut_mm: f64,
    pub travel_mm: f64,
    pub blade_lifts: usize,
    pub material_length_mm: f64,
    pub estimated_seconds: f64,
    pub warnings: Vec<String>,
}

pub fn plan(svg: &str, options: &PlanOptions) -> Result<MotionPlan> {
    let artwork = parse_svg(svg)?;
    if artwork.paths.is_empty() {
        bail!("Artwork contains no cuttable vector paths");
    }

    let design_width_mm = options.artwork_width_in * MM_PER_INCH;
    let design_height_mm = options.artwork_height_in * MM_PER_INCH;
    let scale_x = design_width_mm / artwork.view_width;
    let scale_y = design_height_mm / artwork.view_height;
    let mut warnings = Vec::new();
    if (scale_x - scale_y).abs() / scale_x.max(scale_y) > 0.01 {
        warnings.push(format!(
            "Artwork is stretched: viewBox aspect differs from {:.2} × {:.2} in",
            options.artwork_width_in, options.artwork_height_in
        ));
    }

    let margin_mm = if options.weed_border { options.weed_margin_in * MM_PER_INCH } else { 0.0 };
    let roll_mm = options.roll_width_in * MM_PER_INCH;
    let fits = |width: f64| width + 2.0 * margin_mm <= roll_mm + 1e-6;
    let rotated = match options.orientation {
        Orientation::AsDesigned => false,
        Orientation::Rotate90 => true,
        Orientation::Auto => !fits(design_width_mm) && fits(design_height_mm),
    };
    let (width_mm, height_mm) = if rotated { (design_height_mm, design_width_mm) } else { (design_width_mm, design_height_mm) };
    let footprint_width = width_mm + 2.0 * margin_mm;
    if !fits(width_mm) {
        bail!(
            "Artwork with weed border is {:.2} in across the roll but the roll is {:.2} in{}",
            footprint_width / MM_PER_INCH,
            options.roll_width_in,
            if options.orientation == Orientation::AsDesigned { ". Set orientation to auto or rotate_90 to turn it." } else { "" }
        );
    }

    // Normalize artwork into millimetres, origin at the artwork's top-left.
    let base: Vec<Vec<Point>> = artwork
        .paths
        .iter()
        .map(|path| {
            path.iter()
                .map(|p| {
                    let mut x = (p.x - artwork.view_min_x) * scale_x;
                    let y = (p.y - artwork.view_min_y) * scale_y;
                    if options.mirror {
                        x = design_width_mm - x;
                    }
                    // Rotate 90° clockwise: the design's top edge runs down the roll's right side.
                    if rotated { Point::new(design_height_mm - y, x) } else { Point::new(x, y) }
                })
                .collect()
        })
        .collect();

    for path in &base {
        for p in path {
            if p.x < -0.01 || p.y < -0.01 || p.x > width_mm + 0.01 || p.y > height_mm + 0.01 {
                warnings.push("Some artwork lies outside the declared artwork size and may be cut off the sign".into());
                break;
            }
        }
        if warnings.last().is_some_and(|w| w.starts_with("Some artwork")) {
            break;
        }
    }

    let copies = options.copies.max(1);
    let passes = options.passes.max(1);
    let pitch = height_mm + 2.0 * margin_mm + options.spacing_in * MM_PER_INCH;
    let mut paths = Vec::new();
    for copy in 0..copies {
        let dy = copy as f64 * pitch + margin_mm;
        let dx = margin_mm;
        let shifted: Vec<Vec<Point>> = base
            .iter()
            .map(|path| path.iter().map(|p| Point::new(p.x + dx, p.y + dy)).collect())
            .collect();
        let mut copy_paths = order_paths(shifted);
        if options.weed_border {
            let top = dy - margin_mm;
            let bottom = dy + height_mm + margin_mm;
            copy_paths.push(vec![
                Point::new(0.0, top),
                Point::new(footprint_width, top),
                Point::new(footprint_width, bottom),
                Point::new(0.0, bottom),
                Point::new(0.0, top),
            ]);
        }
        for path in copy_paths {
            for _ in 0..passes {
                paths.push(path.clone());
            }
        }
    }

    let mut cut_mm = 0.0;
    let mut travel_mm = 0.0;
    let mut cursor = Point::new(0.0, 0.0);
    for path in &paths {
        travel_mm += cursor.distance(path[0]);
        cut_mm += path.windows(2).map(|w| w[0].distance(w[1])).sum::<f64>();
        cursor = *path.last().unwrap();
    }
    travel_mm += cursor.distance(Point::new(0.0, 0.0));

    let speed_mm_s = (options.speed_cm_per_s * 10.0).max(1.0);
    let estimated_seconds = cut_mm / speed_mm_s + travel_mm / (speed_mm_s * 1.6) + paths.len() as f64 * 0.35;
    let material_length_mm = copies as f64 * pitch - options.spacing_in * MM_PER_INCH;

    Ok(MotionPlan {
        rotated,
        blade_lifts: paths.len(),
        paths,
        cut_mm,
        travel_mm,
        material_length_mm,
        estimated_seconds,
        warnings,
    })
}

/// Greedy nearest-neighbour ordering to cut down travel between paths.
fn order_paths(mut remaining: Vec<Vec<Point>>) -> Vec<Vec<Point>> {
    let mut ordered = Vec::with_capacity(remaining.len());
    let mut cursor = Point::new(0.0, 0.0);
    while !remaining.is_empty() {
        let (index, _) = remaining
            .iter()
            .enumerate()
            .map(|(i, path)| (i, cursor.distance(path[0])))
            .fold((0, f64::INFINITY), |best, item| if item.1 < best.1 { item } else { best });
        let path = remaining.swap_remove(index);
        cursor = *path.last().unwrap();
        ordered.push(path);
    }
    ordered
}

struct ParsedArtwork {
    view_min_x: f64,
    view_min_y: f64,
    view_width: f64,
    view_height: f64,
    paths: Vec<Vec<Point>>,
}

fn parse_svg(svg: &str) -> Result<ParsedArtwork> {
    let doc = roxmltree::Document::parse(svg).context("Artwork is not valid SVG/XML")?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg" {
        bail!("Artwork root element must be <svg>");
    }

    let (view_min_x, view_min_y, view_width, view_height) = match root.attribute("viewBox") {
        Some(vb) => {
            let n = numbers(vb)?;
            if n.len() != 4 || n[2] <= 0.0 || n[3] <= 0.0 {
                bail!("SVG viewBox must have four numbers with positive width and height");
            }
            (n[0], n[1], n[2], n[3])
        }
        None => bail!("SVG must declare a viewBox so its physical scale is known"),
    };

    let mut paths = Vec::new();
    for node in root.descendants().filter(|n| n.is_element()) {
        let tag = node.tag_name().name();
        if node.attribute("transform").is_some() {
            bail!("SVG transforms are not supported yet (found on <{tag}>). Flatten transforms before export.");
        }
        if node.attribute("display") == Some("none") || node.attribute("visibility") == Some("hidden") {
            continue;
        }
        let attr = |name: &str| -> Result<f64> { number_attr(node, name) };
        match tag {
            "svg" | "g" | "title" | "desc" | "defs" | "metadata" | "style" => {}
            "text" | "tspan" => bail!("Artwork contains live text. Convert text to outlines before production."),
            "image" => bail!("Artwork contains a raster <image>, which cannot be cut"),
            "use" => bail!("SVG <use> references are not supported yet"),
            "rect" => {
                let (x, y, w, h) = (attr("x")?, attr("y")?, attr("width")?, attr("height")?);
                if w > 0.0 && h > 0.0 {
                    paths.push(vec![
                        Point::new(x, y),
                        Point::new(x + w, y),
                        Point::new(x + w, y + h),
                        Point::new(x, y + h),
                        Point::new(x, y),
                    ]);
                }
            }
            "line" => paths.push(vec![
                Point::new(attr("x1")?, attr("y1")?),
                Point::new(attr("x2")?, attr("y2")?),
            ]),
            "polyline" | "polygon" => {
                let n = numbers(node.attribute("points").unwrap_or(""))?;
                let mut points: Vec<Point> = n.chunks_exact(2).map(|c| Point::new(c[0], c[1])).collect();
                if tag == "polygon" && !points.is_empty() {
                    points.push(points[0]);
                }
                if points.len() > 1 {
                    paths.push(points);
                }
            }
            "circle" => {
                let r = attr("r")?;
                paths.push(ellipse(attr("cx")?, attr("cy")?, r, r));
            }
            "ellipse" => paths.push(ellipse(attr("cx")?, attr("cy")?, attr("rx")?, attr("ry")?)),
            "path" => paths.extend(parse_path(node.attribute("d").unwrap_or(""))?),
            // Unknown presentational elements (gradients, clip paths in defs, etc.) are skipped.
            _ => {}
        }
    }

    paths.retain(|p| p.len() > 1);
    Ok(ParsedArtwork { view_min_x, view_min_y, view_width, view_height, paths })
}

fn number_attr(node: roxmltree::Node, name: &str) -> Result<f64> {
    match node.attribute(name) {
        None => Ok(0.0),
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.ends_with('%') {
                bail!("Percentage lengths are not supported (<{} {name}=\"{raw}\">)", node.tag_name().name());
            }
            let numeric = trimmed.trim_end_matches("px");
            numeric
                .parse::<f64>()
                .with_context(|| format!("Invalid number in <{} {name}=\"{raw}\">", node.tag_name().name()))
        }
    }
}

fn numbers(raw: &str) -> Result<Vec<f64>> {
    let mut lexer = Lexer::new(raw);
    let mut out = Vec::new();
    while lexer.skip_separators() {
        out.push(lexer.number()?);
    }
    Ok(out)
}

fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<Point> {
    (0..=ELLIPSE_SEGMENTS)
        .map(|i| {
            let t = i as f64 / ELLIPSE_SEGMENTS as f64 * std::f64::consts::TAU;
            Point::new(cx + rx * t.cos(), cy + ry * t.sin())
        })
        .collect()
}

/// Minimal SVG path-data tokenizer.
struct Lexer<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Lexer<'a> {
    fn new(raw: &'a str) -> Self {
        Self { bytes: raw.as_bytes(), pos: 0 }
    }

    /// Skips whitespace and commas. Returns true if input remains.
    fn skip_separators(&mut self) -> bool {
        while self.pos < self.bytes.len() && (self.bytes[self.pos].is_ascii_whitespace() || self.bytes[self.pos] == b',') {
            self.pos += 1;
        }
        self.pos < self.bytes.len()
    }

    fn peek_command(&mut self) -> Option<char> {
        if !self.skip_separators() {
            return None;
        }
        let c = self.bytes[self.pos] as char;
        c.is_ascii_alphabetic().then_some(c).filter(|c| *c != 'e' && *c != 'E')
    }

    fn at_number(&mut self) -> bool {
        self.skip_separators()
            && matches!(self.bytes[self.pos], b'0'..=b'9' | b'.' | b'-' | b'+')
    }

    fn number(&mut self) -> Result<f64> {
        self.skip_separators();
        let start = self.pos;
        let b = self.bytes;
        if self.pos < b.len() && matches!(b[self.pos], b'-' | b'+') {
            self.pos += 1;
        }
        let mut seen_dot = false;
        while self.pos < b.len() && (b[self.pos].is_ascii_digit() || (b[self.pos] == b'.' && !seen_dot)) {
            seen_dot |= b[self.pos] == b'.';
            self.pos += 1;
        }
        if self.pos < b.len() && matches!(b[self.pos], b'e' | b'E') {
            self.pos += 1;
            if self.pos < b.len() && matches!(b[self.pos], b'-' | b'+') {
                self.pos += 1;
            }
            while self.pos < b.len() && b[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
        }
        let text = std::str::from_utf8(&b[start..self.pos]).unwrap_or("");
        text.parse::<f64>()
            .with_context(|| format!("Expected a number in path data near position {start}"))
    }
}

fn parse_path(d: &str) -> Result<Vec<Vec<Point>>> {
    let mut lexer = Lexer::new(d);
    let mut subpaths: Vec<Vec<Point>> = Vec::new();
    let mut current_path: Vec<Point> = Vec::new();
    let mut cursor = Point::new(0.0, 0.0);
    let mut start = cursor;
    let mut last_control: Option<Point> = None; // for S/T reflection
    let mut last_command = ' ';
    let mut command: Option<char> = None;

    loop {
        if let Some(c) = lexer.peek_command() {
            lexer.pos += 1;
            command = Some(c);
        } else if !lexer.at_number() {
            break;
        }
        let Some(cmd) = command else { bail!("Path data must start with a command") };
        let relative = cmd.is_ascii_lowercase();
        let rel = |p: Point, cursor: Point| if relative { Point::new(cursor.x + p.x, cursor.y + p.y) } else { p };
        let upper = cmd.to_ascii_uppercase();

        match upper {
            'M' => {
                let p = rel(Point::new(lexer.number()?, lexer.number()?), cursor);
                if current_path.len() > 1 {
                    subpaths.push(std::mem::take(&mut current_path));
                }
                current_path = vec![p];
                cursor = p;
                start = p;
                // Further coordinate pairs after M are implicit line-tos.
                command = Some(if relative { 'l' } else { 'L' });
            }
            'L' => {
                let p = rel(Point::new(lexer.number()?, lexer.number()?), cursor);
                line_to(&mut current_path, cursor, p);
                cursor = p;
            }
            'H' => {
                let x = lexer.number()?;
                let p = Point::new(if relative { cursor.x + x } else { x }, cursor.y);
                line_to(&mut current_path, cursor, p);
                cursor = p;
            }
            'V' => {
                let y = lexer.number()?;
                let p = Point::new(cursor.x, if relative { cursor.y + y } else { y });
                line_to(&mut current_path, cursor, p);
                cursor = p;
            }
            'C' | 'S' => {
                let c1 = if upper == 'C' {
                    rel(Point::new(lexer.number()?, lexer.number()?), cursor)
                } else {
                    match (last_command.to_ascii_uppercase(), last_control) {
                        ('C' | 'S', Some(lc)) => Point::new(2.0 * cursor.x - lc.x, 2.0 * cursor.y - lc.y),
                        _ => cursor,
                    }
                };
                let c2 = rel(Point::new(lexer.number()?, lexer.number()?), cursor);
                let end = rel(Point::new(lexer.number()?, lexer.number()?), cursor);
                if current_path.is_empty() {
                    current_path.push(cursor);
                }
                for i in 1..=CURVE_SEGMENTS {
                    let t = i as f64 / CURVE_SEGMENTS as f64;
                    let mt = 1.0 - t;
                    current_path.push(Point::new(
                        mt.powi(3) * cursor.x + 3.0 * mt * mt * t * c1.x + 3.0 * mt * t * t * c2.x + t.powi(3) * end.x,
                        mt.powi(3) * cursor.y + 3.0 * mt * mt * t * c1.y + 3.0 * mt * t * t * c2.y + t.powi(3) * end.y,
                    ));
                }
                last_control = Some(c2);
                cursor = end;
            }
            'Q' | 'T' => {
                let c = if upper == 'Q' {
                    rel(Point::new(lexer.number()?, lexer.number()?), cursor)
                } else {
                    match (last_command.to_ascii_uppercase(), last_control) {
                        ('Q' | 'T', Some(lc)) => Point::new(2.0 * cursor.x - lc.x, 2.0 * cursor.y - lc.y),
                        _ => cursor,
                    }
                };
                let end = rel(Point::new(lexer.number()?, lexer.number()?), cursor);
                if current_path.is_empty() {
                    current_path.push(cursor);
                }
                for i in 1..=CURVE_SEGMENTS {
                    let t = i as f64 / CURVE_SEGMENTS as f64;
                    let mt = 1.0 - t;
                    current_path.push(Point::new(
                        mt * mt * cursor.x + 2.0 * mt * t * c.x + t * t * end.x,
                        mt * mt * cursor.y + 2.0 * mt * t * c.y + t * t * end.y,
                    ));
                }
                last_control = Some(c);
                cursor = end;
            }
            'A' => bail!("Elliptical arcs (A) in path data are not supported yet. Convert arcs to curves before export."),
            'Z' => {
                if current_path.len() > 1 {
                    if cursor != start {
                        current_path.push(start);
                    }
                    subpaths.push(std::mem::take(&mut current_path));
                }
                cursor = start;
                current_path = vec![start];
                command = None;
            }
            other => bail!("Unknown path command '{other}'"),
        }
        if !matches!(upper, 'C' | 'S' | 'Q' | 'T') {
            last_control = None;
        }
        last_command = cmd;
    }

    if current_path.len() > 1 {
        subpaths.push(current_path);
    }
    Ok(subpaths)
}

fn line_to(path: &mut Vec<Point>, cursor: Point, p: Point) {
    if path.is_empty() {
        path.push(cursor);
    }
    path.push(p);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> PlanOptions {
        PlanOptions {
            artwork_width_in: 24.0,
            artwork_height_in: 18.0,
            roll_width_in: 24.0,
            copies: 1,
            spacing_in: 0.25,
            mirror: false,
            orientation: Orientation::AsDesigned,
            weed_border: false,
            weed_margin_in: 0.0,
            passes: 1,
            speed_cm_per_s: 15.0,
        }
    }

    const SAMPLE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="24in" height="18in" viewBox="0 0 960 720"><rect x="80" y="80" width="800" height="560" fill="none" stroke="#000000" stroke-width="4"/><path d="M180 360 H650 V280 L820 360 L650 440 V360 Z" fill="none" stroke="#000000" stroke-width="4"/></svg>"##;

    #[test]
    fn sample_has_two_closed_paths() {
        let plan = plan(SAMPLE, &options()).unwrap();
        assert_eq!(plan.paths.len(), 2);
        for path in &plan.paths {
            assert_eq!(path.first(), path.last(), "path should be closed");
        }
    }

    #[test]
    fn scales_viewbox_to_millimetres() {
        // 960 user units == 24 in, so the 800-unit rect is 20 in wide.
        let plan = plan(SAMPLE, &options()).unwrap();
        let rect = plan.paths.iter().find(|p| p.len() == 5 && (p[1].x - p[0].x).abs() > 400.0).unwrap();
        assert!(((rect[1].x - rect[0].x) - 20.0 * MM_PER_INCH).abs() < 1e-6);
    }

    #[test]
    fn mirror_flips_horizontally() {
        let mut o = options();
        let svg = r#"<svg viewBox="0 0 100 100"><line x1="10" y1="0" x2="20" y2="0"/></svg>"#;
        o.artwork_width_in = 100.0 / MM_PER_INCH;
        o.artwork_height_in = 100.0 / MM_PER_INCH;
        o.roll_width_in = 10.0;
        let normal = plan(svg, &o).unwrap();
        o.mirror = true;
        let mirrored = plan(svg, &o).unwrap();
        assert!((normal.paths[0][0].x - 10.0).abs() < 1e-9);
        assert!((mirrored.paths[0][0].x - 90.0).abs() < 1e-9);
    }

    #[test]
    fn copies_and_passes_multiply_paths() {
        let mut o = options();
        o.copies = 3;
        o.passes = 2;
        let plan = plan(SAMPLE, &o).unwrap();
        assert_eq!(plan.paths.len(), 2 * 3 * 2);
    }

    #[test]
    fn weed_border_adds_a_path_and_must_fit_roll() {
        let mut o = options();
        o.weed_border = true;
        o.weed_margin_in = 0.25;
        // 24 in artwork + 0.5 in border does not fit a 24 in roll.
        assert!(plan(SAMPLE, &o).is_err());
        o.roll_width_in = 30.0;
        assert_eq!(plan(SAMPLE, &o).unwrap().paths.len(), 3);
    }

    #[test]
    fn auto_orientation_rotates_only_when_needed() {
        let mut o = options();
        o.weed_border = true;
        o.weed_margin_in = 0.25;
        o.orientation = Orientation::Auto;
        let rotated = plan(SAMPLE, &o).unwrap();
        assert!(rotated.rotated);
        // Rotated footprint: 18.5 in across the roll, 24.5 in along it.
        let max_x = rotated.paths.iter().flatten().map(|p| p.x).fold(0.0, f64::max);
        assert!((max_x - 18.5 * MM_PER_INCH).abs() < 1e-6);
        assert!((rotated.material_length_mm - 24.5 * MM_PER_INCH).abs() < 1e-6);

        o.roll_width_in = 30.0;
        assert!(!plan(SAMPLE, &o).unwrap().rotated);
    }

    #[test]
    fn rotation_keeps_artwork_inside_footprint() {
        let mut o = options();
        o.orientation = Orientation::Rotate90;
        let plan = plan(SAMPLE, &o).unwrap();
        for p in plan.paths.iter().flatten() {
            assert!(p.x >= -1e-9 && p.x <= 18.0 * MM_PER_INCH + 1e-9);
            assert!(p.y >= -1e-9 && p.y <= 24.0 * MM_PER_INCH + 1e-9);
        }
    }

    #[test]
    fn relative_commands_and_multiple_subpaths() {
        let paths = parse_path("m0 0 l10 0 0 10 z m20 0 h5 v5 z").unwrap();
        assert_eq!(paths.len(), 2);
        assert_eq!(paths[0], vec![Point::new(0.0, 0.0), Point::new(10.0, 0.0), Point::new(10.0, 10.0), Point::new(0.0, 0.0)]);
        assert_eq!(paths[1][0], Point::new(20.0, 0.0));
        assert_eq!(paths[1][2], Point::new(25.0, 5.0));
    }

    #[test]
    fn curves_are_flattened_and_end_on_target() {
        let paths = parse_path("M0,0 C0,10 10,10 10,0 Q15,-5 20,0").unwrap();
        let path = &paths[0];
        assert_eq!(path.len(), 1 + 2 * CURVE_SEGMENTS);
        assert!(path[CURVE_SEGMENTS].distance(Point::new(10.0, 0.0)) < 1e-9);
        assert!(path.last().unwrap().distance(Point::new(20.0, 0.0)) < 1e-9);
    }

    #[test]
    fn compact_numbers_parse() {
        let paths = parse_path("M1.5.5L-2-3e1").unwrap();
        assert_eq!(paths[0], vec![Point::new(1.5, 0.5), Point::new(-2.0, -30.0)]);
    }

    #[test]
    fn unsafe_features_are_rejected() {
        for svg in [
            r#"<svg viewBox="0 0 10 10"><text>Hi</text></svg>"#,
            r#"<svg viewBox="0 0 10 10"><g transform="scale(2)"><rect width="1" height="1"/></g></svg>"#,
            r#"<svg viewBox="0 0 10 10"><path d="M0 0 A5 5 0 0 1 10 0"/></svg>"#,
            r#"<svg width="10" height="10"><rect width="1" height="1"/></svg>"#,
            r#"<svg viewBox="0 0 10 10"></svg>"#,
        ] {
            assert!(plan(svg, &options()).is_err(), "should reject: {svg}");
        }
    }
}
