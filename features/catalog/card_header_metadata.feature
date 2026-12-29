@mvp
Feature: Publication and wiki card metadata
  As a visitor
  I want cards and headers to show publisher, authors, titles, topics, and source
  So that I can search those terms and still credit Gutenberg, Open Library, and Wikipedia

  Background:
    Given these fields apply to kind 30040, 30818, 30817, and 30023 cards and headers
    And i and l tags appear only on the full-page header, never on search, shelf, landing, or bookshelf cards

  Scenario: Field sources and clicks
    When I see a publication or wiki card or header
    Then published by is a userbadge for the signing pubkey
    And author is every author-tag, else every N-tag, omitted if neither; each opens /search as an explicit author lookup (Mercury author and N; relays #N)
    And title is every title-tag, else every T-tag, omitted if neither
    And on a card the title and cover open that edition or wiki page
    And the summary is plain text (not a link)
    And on a full-page header each title opens /search as an explicit title lookup (Mercury title and T; relays #T)
    And subject is every t-tag, omitted if none; each opens /search as an explicit #t lookup
    And summary is the summary-tag, else a short content excerpt, omitted if neither
    And card and header summaries are plain text with AsciiDoc and Markdown markup stripped
    And source is the first s-tag, else the first source-tag, omitted if neither; it opens that URL and not /search
    And a kind 30023 from the Zap Cooking client also lists https://zap.cooking/recipe/{its naddr} as a source
    And clicking author or subject field links still opens /search; other card chrome opens the edition or wiki page
    And publication cards are labeled Publication with book-style covers
    And wiki and spec cards are labeled Wiki or Spec with parchment-style or blueprint covers so they are easy to tell apart
    And kind 30023 long-form cards are labeled Article with magazine-style covers and Markdown bodies
    And a kind 30023 tagged recipe, recipes, zapcooking, chefstr, foodstr, or nostrcooking, or client Zap Cooking, uses a recipe-book cover when no image is present

  Scenario: Identifier and language stay on the full page
    Given an event has i or l tags
    When I see it as a search, shelf, landing, or bookshelf card
    Then those values are hidden
    When I open its full /publication/ or /wiki/ page
    Then the header shows them
    And an i-tag opens /search for that identifier as an explicit identifier lookup
    And an l-tag language value is shown as a labeled fact with a search link

  Scenario: Full edition header is thorough like a library card
    When I open a /publication/ edition page
    Then I see the cover beside the bibliographic block on a wide viewport
    And on a narrow screen the cover stacks above the bibliographic block
    And I see titles, authors with roles when present, the Nostr publisher badge, and summary
    And type, imprint, version, section count, release date, and Sources appear as labeled facts in a table across the row
    And Sources covers the source URL and every i-tag (ISBN is searchable/copyable; Open Library, Gutenberg, Wikidata and similar resolve to external links)
    And language appears as a labeled fact with a search link when present
    And subject t-tags appear under Topics as plain search links (no leading #)
    And Language and Topics share one row when either is present
    And the Details accordion stacks label-above-value on a narrow screen so long ids and relay URLs wrap without horizontal scroll
    And Details has a heart reaction count button, a bookmark/pin toggle beside it, a download icon, and a more menu to copy the pointer, download the file, and open the event on njump.me or jumble.imwald.eu
    And the download icon opens Download as a file, EPUB, and PDF, with File as the assembled AsciiDoc book
    And File, EPUB, and PDF include nested 30040 subchapters and their sections, not only the edition's top-level headings
    And that copied naddr or nevent always includes the relay the event was found on (then stack defaults)
    And a non-URL source string is a plain source label
    And shelf and Read actions are grouped separately from those labels
    And L NIP-32 namespace tags are not shown as the language
    When I opened that page from a shelf or search card that already showed the edition
    Then that header paints from the known event before any relay round-trip
