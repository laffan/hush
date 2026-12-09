/*!
Document-style registry.

A "style" is a small Typst preamble that lives in front of the
converted markdown body. Adding a new style means appending a `Style`
to the table at the bottom of this file — the frontend mirrors the
list in `src/sidebar/doc-export-styles.js` so users can pick one.

Constraints on a style preamble:

  - Must not depend on any `@preview/...` package — the World we ship
    has no package storage so those imports would fail at compile.
  - Must reference at least one font we know is available — either a
    `typst-assets` family (Libertinus Serif, New Computer Modern, DejaVu
    Sans Mono) or one of the faces Hush bundles in `world::EXTRA_FONTS`
    (the "Lato" sans-serif used by the Article style).
  - Should expose a `body` content slot via the conventional `#show`
    + `#set` pattern so the body emitted by the markdown converter
    drops in without further wrapping.
*/

pub struct Style {
    pub id: &'static str,
    pub name: &'static str,
    /// The line spacing the style is designed around, when it has one.
    /// `wrap` always applies the modal's spacing (the user's choice wins);
    /// this is what the modal switches its dropdown to when the style is
    /// picked — Draft asks for double spacing.
    pub line_spacing: Option<f32>,
    preamble: &'static str,
}

/// Per-export knobs that aren't baked into a style — these come from
/// the modal toggles. Keeping them here (rather than per-style)
/// because they're orthogonal: any style can choose to show or hide
/// page numbers, number its headings, and so on.
///
/// `bibliography` carries both "render a bibliography?" and "which
/// citation grammar?" in one slot — `Some` means yes, with the chosen
/// CSL; `None` means no bibliography (cites still resolve to a red
/// missing-marker, per `markdown::missing_cite_marker`).
pub struct WrapOptions {
    pub bibliography: Option<crate::typst_export::csl::CitationStyle>,
    pub number_headings: bool,
    pub page_numbers: bool,
    /// Multiplier exposed in the modal — 1.0, 1.5, or 2.0. Mapped to a
    /// concrete Typst `leading` value inside `wrap`.
    pub line_spacing: f32,
    /// Header-size multiplier from the modal's slider. Each style's
    /// preamble multiplies its per-level heading `em` sizes by the
    /// `header-scale` binding `wrap` emits, so the headings keep their
    /// relationship to one another while their size *relative to the
    /// body text* tracks the slider. `1.0` leaves the style's design
    /// sizes untouched.
    pub header_scale: f32,
    /// Extra breathing room above every heading, in `em`, from the
    /// modal's slider. `0.0` (the default) emits nothing at all, so an
    /// export that doesn't touch the knob renders exactly as it did
    /// before the option existed.
    pub heading_space: f32,
    /// When the export was made, already formatted for the reader (the
    /// frontend knows the locale and time zone). Bound as
    /// `export-timestamp` ahead of every preamble — empty when absent —
    /// so a style can print it (Draft does, in its header).
    pub timestamp: Option<String>,
}

/// A Rust string as a Typst string literal's contents.
fn typst_str(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', " ")
}

pub fn lookup(id: &str) -> Option<&'static Style> {
    STYLES.iter().find(|s| s.id == id)
}

pub fn list() -> &'static [Style] {
    STYLES
}

/// Map a user-facing line-spacing multiplier to a Typst `leading`
/// value. Typst's default leading is ~0.65em; the formal preamble used
/// 0.85em for "1.5 line spacing" before this was made a knob.
fn leading_for(mult: f32) -> f32 {
    if mult >= 1.75 {
        1.5
    } else if mult <= 1.1 {
        0.45
    } else {
        0.85
    }
}

/// Compose the final Typst source: preamble → per-export overrides
/// → markdown body → optional bibliography directive.
///
/// Doc title is intentionally not rendered — the source markdown owns
/// its own front matter (a `#` heading if the author wants one), and
/// the export filename carries the document name into the OS.
pub fn wrap(style: &Style, body: &str, opts: &WrapOptions) -> String {
    let mut out = String::with_capacity(style.preamble.len() + body.len() + 256);

    // Header-size slider. The styles' preambles reference `header-scale`
    // when sizing each heading level, so binding it here (before the
    // preamble) scales every heading by the same factor — preserving the
    // levels' relationship while changing their size relative to the
    // body. Clamp to a sane range so a stray value can't blow the layout.
    let header_scale = if opts.header_scale.is_finite() {
        opts.header_scale.clamp(0.5, 3.0)
    } else {
        1.0
    };
    out.push_str(&format!("#let header-scale = {}\n", header_scale));
    out.push_str(&format!(
        "#let export-timestamp = \"{}\"\n",
        typst_str(opts.timestamp.as_deref().unwrap_or(""))
    ));

    out.push_str(style.preamble);
    out.push('\n');

    // Page numbering rides on top of whatever the style already
    // configured for `#set page(...)`. Typst lets a later `#set` win
    // over earlier ones in the same scope, so this is safe to append.
    if opts.page_numbers {
        // "1" centred in the footer is the conventional default for a
        // formal doc. Styles can override later if they need totals
        // ("1 / 1") or roman numerals.
        out.push_str("#set page(numbering: \"1\")\n");
    }

    if opts.number_headings {
        // `"1.1"` produces 1, 1.1, 1.1.1 (per the spec — h1 is just
        // "1", h2 adds the second component, h3 the third).
        out.push_str("#set heading(numbering: \"1.1\")\n");
    }

    // Heading top margin. Emitted as *weak* spacing, which gives the
    // knob the semantics people expect from a margin: it collapses at
    // the top of a page (no stranded gap above a heading that opens a
    // page) and merges with the spacing the style already puts above
    // its headings by taking the larger of the two rather than summing
    // them — so the slider reads as "at least this much room", not "add
    // this much to whatever the style did".
    //
    // Deliberately a `#show` on the bare `heading` selector: the styles
    // set their per-level spacing with `heading.where(level: N)` rules,
    // and this composes with all of them (and with any style added
    // later) instead of having to be threaded through each preamble.
    let heading_space = if opts.heading_space.is_finite() {
        opts.heading_space.clamp(0.0, 6.0)
    } else {
        0.0
    };
    if heading_space > 0.0 {
        out.push_str(&format!(
            "#show heading: it => {{ v({}em, weak: true); it }}\n",
            heading_space
        ));
    }

    // Override the preamble's default leading with whatever the modal
    // dropdown selected. Mapped to concrete em values that match the
    // visual feel of "single / 1.5 / double" spaced text at 11pt.
    let leading_em = leading_for(opts.line_spacing);
    out.push_str(&format!("#set par(leading: {}em)\n", leading_em));

    out.push('\n');
    out.push_str(body);

    if let Some(cite_style) = &opts.bibliography {
        // The bibliography file is registered at `/refs.yml` by the
        // World — Typst's `#bibliography()` accepts a path and a CSL
        // style argument (either a built-in name like "apa" or a path
        // to a CSL file registered alongside refs.yml).
        // `CitationStyle::typst_style_arg()` hands us the right one.
        //
        // Force a single column for the bibliography. On a multi-column
        // style (Article) the reference list reads better full-width;
        // placing the `#set page(columns: 1)` right after the pagebreak
        // applies it to the bibliography page. On single-column styles
        // (Formal) it's a harmless no-op.
        out.push_str("\n#pagebreak()\n");
        out.push_str("#set page(columns: 1)\n");
        out.push_str(&format!(
            "#bibliography(\"/refs.yml\", style: \"{}\")\n",
            cite_style.typst_style_arg()
        ));
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn formal() -> &'static Style {
        lookup("formal").unwrap()
    }

    fn base() -> WrapOptions {
        WrapOptions {
            bibliography: None,
            number_headings: false,
            page_numbers: false,
            line_spacing: 1.5,
            header_scale: 1.0,
            heading_space: 0.0,
            timestamp: None,
        }
    }

    #[test]
    fn timestamp_bound_and_escaped() {
        let none = wrap(formal(), "body", &base());
        assert!(none.contains("#let export-timestamp = \"\"\n"), "got: {}", none);
        let t = wrap(formal(), "body", &WrapOptions { timestamp: Some("9 \"Dec\" \\ 2026".into()), ..base() });
        assert!(t.contains(r#"#let export-timestamp = "9 \"Dec\" \\ 2026""#), "got: {}", t);
    }

    #[test]
    fn draft_style_registered_with_double_spacing() {
        let d = lookup("draft").expect("draft style");
        assert_eq!(d.line_spacing, Some(2.0));
        assert!(d.preamble.contains("export-timestamp"));
    }

    #[test]
    fn heading_space_directive_only_when_set() {
        let off = wrap(formal(), "body", &base());
        assert!(!off.contains("#show heading: it =>"), "got: {}", off);
        let on = wrap(formal(), "body", &WrapOptions { heading_space: 1.5, ..base() });
        assert!(on.contains("#show heading: it => { v(1.5em, weak: true); it }"), "got: {}", on);
        // Out-of-range values clamp rather than passing through raw.
        let huge = wrap(formal(), "body", &WrapOptions { heading_space: 99.0, ..base() });
        assert!(huge.contains("v(6em, weak: true)"), "got: {}", huge);
    }

    #[test]
    fn page_numbers_directive_emitted_when_on() {
        let out = wrap(formal(), "body", &WrapOptions { page_numbers: true, ..base() });
        assert!(out.contains("#set page(numbering: \"1\")"), "got: {}", out);
    }

    #[test]
    fn heading_numbering_directive_emitted_when_on() {
        let out = wrap(formal(), "body", &WrapOptions { number_headings: true, ..base() });
        assert!(out.contains("#set heading(numbering: \"1.1\")"), "got: {}", out);
    }

    #[test]
    fn neither_directive_when_off() {
        let out = wrap(formal(), "body", &base());
        assert!(!out.contains("#set heading(numbering"));
        assert!(!out.contains("#set page(numbering"));
    }

    #[test]
    fn header_scale_binding_emitted() {
        let scaled = wrap(formal(), "body", &WrapOptions { header_scale: 1.5, ..base() });
        assert!(scaled.contains("#let header-scale = 1.5"), "got: {}", scaled);
        // Out-of-range values clamp rather than passing through raw.
        let huge = wrap(formal(), "body", &WrapOptions { header_scale: 99.0, ..base() });
        assert!(huge.contains("#let header-scale = 3"), "got: {}", huge);
    }

    #[test]
    fn line_spacing_emitted_in_wrap() {
        let single = wrap(formal(), "body", &WrapOptions { line_spacing: 1.0, ..base() });
        assert!(single.contains("#set par(leading: 0.45em)"), "got: {}", single);
        let one_half = wrap(formal(), "body", &WrapOptions { line_spacing: 1.5, ..base() });
        assert!(one_half.contains("#set par(leading: 0.85em)"), "got: {}", one_half);
        let double = wrap(formal(), "body", &WrapOptions { line_spacing: 2.0, ..base() });
        assert!(double.contains("#set par(leading: 1.5em)"), "got: {}", double);
    }
}

// ───────────────────── registered styles ─────────────────────

static STYLES: &[Style] = &[
    Style {
        id: "formal",
        name: "Formal",
        line_spacing: None,
        preamble: FORMAL_PREAMBLE,
    },
    Style {
        id: "article-2col",
        name: "Article (2 Column)",
        line_spacing: None,
        preamble: ARTICLE_TWO_COLUMN_PREAMBLE,
    },
    Style {
        id: "draft",
        name: "Draft",
        line_spacing: Some(2.0),
        preamble: DRAFT_PREAMBLE,
    },
];

/// A working draft to mark up by hand: double spaced (the style's
/// `line_spacing` hint), ragged right so the word spacing stays even, a
/// 2.5in right margin to write in, and a header on every page saying
/// it is a draft and when it was exported (`export-timestamp`).
/// Paragraph spacing matches the double-spaced leading, so the page
/// reads as one even run of lines, as a typed manuscript does.
const DRAFT_PREAMBLE: &str = r##"
#set page(
  paper: "us-letter",
  margin: (left: 1in, right: 2.5in, top: 1in, bottom: 1in),
  fill: white,
  header: {
    set text(font: "Libertinus Serif", size: 8.5pt, fill: luma(110))
    smallcaps[Draft]
    h(1fr)
    export-timestamp
  },
)
#set text(
  font: "Libertinus Serif",
  size: 12pt,
  lang: "en",
)
#set par(
  justify: false,
  leading: 1.5em,
  first-line-indent: (amount: 0.5in, all: false),
  spacing: 1.5em,
)
#show heading: set text(weight: "semibold")
#show heading.where(level: 1): it => block(below: 1.5em)[#text(size: header-scale * 1.3em)[#it]]
#show heading.where(level: 2): it => block(above: 1.6em, below: 1.2em)[#text(size: header-scale * 1.12em)[#it]]
#show heading.where(level: 3): it => block(above: 1.3em, below: 1em)[#text(size: header-scale * 1em)[#it]]
#show link: set text(fill: rgb("#1a4b8c"))
#show raw.where(block: true): block.with(
  fill: luma(245),
  inset: 8pt,
  radius: 4pt,
  width: 100%,
)
#show quote.where(block: true): it => block(
  stroke: (left: 2pt + luma(180)),
  inset: (left: 1em, top: 0.4em, bottom: 0.4em),
  it.body,
)
"##;

/// White page, serif body, generous line spacing — the brief from the
/// initial spec. New Computer Modern Math is loaded for inline math so
/// `$x^2$` snippets don't fall back to a missing-glyph box.
const FORMAL_PREAMBLE: &str = r##"
#set page(
  paper: "us-letter",
  margin: (x: 1.25in, y: 1in),
  fill: white,
)
#set text(
  font: "Libertinus Serif",
  size: 11pt,
  lang: "en",
)
#set par(
  justify: true,
  leading: 0.85em,
  first-line-indent: (amount: 1.5em, all: false),
  spacing: 1.2em,
)
#show heading: set text(weight: "semibold")
#show heading.where(level: 1): it => block(below: 1.8em)[#text(size: header-scale * 1.4em)[#it]]
#show heading.where(level: 2): it => block(above: 1.4em, below: 1.4em)[#text(size: header-scale * 1.2em)[#it]]
#show heading.where(level: 3): it => block(above: 1.1em, below: 1.1em)[#text(size: header-scale * 1.05em)[#it]]
#show link: set text(fill: rgb("#1a4b8c"))
#show raw.where(block: true): block.with(
  fill: luma(245),
  inset: 8pt,
  radius: 4pt,
  width: 100%,
)
#show quote: set block(spacing: 1.2em)
#show quote.where(block: true): it => block(
  stroke: (left: 2pt + luma(180)),
  inset: (left: 1em, top: 0.4em, bottom: 0.4em),
  it.body,
)
"##;

/// Two-column, sans-serif magazine/journal layout. Uses the bundled
/// "Karla" face (registered in `world::extra_font_blobs`) since
/// `typst-assets` has no proportional sans of its own. Body text is a
/// touch smaller than the Formal style because two columns are narrower.
const ARTICLE_TWO_COLUMN_PREAMBLE: &str = r##"
#set page(
  paper: "us-letter",
  margin: (x: 1in, y: 1in),
  fill: white,
  columns: 2,
)
#set text(
  font: "Karla",
  size: 9.5pt,
  lang: "en",
)
#set par(
  justify: true,
  leading: 0.7em,
  first-line-indent: (amount: 1.2em, all: false),
  spacing: 0.9em,
)
#show heading: set text(weight: "bold")
#show heading.where(level: 1): it => block(above: 1.4em, below: 1.1em)[#text(size: header-scale * 1.5em)[#it]]
#show heading.where(level: 2): it => block(above: 2em, below: 0.7em)[#text(size: header-scale * 1.2em)[#it]]
#show heading.where(level: 3): it => block(above: 1.5em, below: 0.6em)[#text(size: header-scale * 1.05em)[#it]]
#show link: set text(fill: rgb("#1a4b8c"))
#show raw.where(block: true): block.with(
  fill: luma(245),
  inset: 6pt,
  radius: 3pt,
  width: 100%,
)
#show quote: set block(spacing: 1em)
#show quote.where(block: true): it => block(
  stroke: (left: 2pt + luma(180)),
  inset: (left: 0.8em, top: 0.3em, bottom: 0.3em),
  it.body,
)
"##;

