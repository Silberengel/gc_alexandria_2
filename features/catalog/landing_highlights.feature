@mvp
Feature: Landing publication highlights
  As a visitor
  I want the newest highlights on book editions
  So that I can see what people are quoting

  Background:
    Given highlights are kind 9802 NIP-84 events
    And a publication or section highlight references an a-tag kind:pubkey:d-tag
    And an a-tag on 30040 is that edition; an a-tag on 30041 rolls up to its parent 30040
    And an i-tag as the highlight source is for websites, not publications, and is omitted here
    And this list reads the document/search and social/interaction selectors
    And live hits merge Mercury, relay, and client-cache highlights so a just-published quote is not dropped when Mercury still has older rows
    And the publication title opens that edition at the top
    And View highlight opens the reader focused on that quote (?section=&quote= when section-scoped, else ?quote=)
    And the landing page shows at most 10 of those highlights
    And when Trust filter is on and scores hydrated, highlights from authors below the minimum are hidden (self and follows never; unknown-rank follows-of-follows soft-pass)

  Scenario: One newest highlight per edition
    Given edition G has an older highlight and a newer highlight
    And another 30040 shares G's i-tag but not its a-tag
    When I open the home page
    Then each entry is a different edition a-tag
    And G shows only the newer highlight
    And the other i-tag copy is a separate row if it has its own 9802
    And entries are ordered by that newest highlight's created_at

  Scenario: A row is usable
    Given three different npubs have highlighted edition H via a-tags
    And one of those npubs highlighted it twice
    When I open the home page
    Then the publication title is the link to the edition top
    And the highlighter's userbadge sits above the muted excerpt under the title
    And that userbadge shows their profile picture (including when the highlighter is me)
    And a View highlight control deep-links to that quote in the reader
    And the landing page does not show reaction or reply controls on highlights

  Scenario: A section highlight names the edition
    When a highlight's a-tag is a 30041 section
    Then the title is "Publication Title: Section Title"
    And the title opens the parent 30040 at the top
    And View highlight opens the parent 30040 with ?section={section address}&quote={excerpt}
    And the reader opens that section first (without waiting for the full stream) and scrolls the quote into view
