@mvp
Feature: Mobile-first layout
  As a reader on a phone, tablet, or laptop
  I want one layout that starts small and grows
  So that I never get a cramped desktop site or a phone column on a wide screen

  Scenario: One layout at every width
    When I open the site at a phone width
    Then each page is a usable single column
    And on a narrow screen the top bar keeps the brand, a Menu control, and the search bar; section links sit in the Menu accordion
    And on a narrow screen the site footer keeps Menu, Back, Go to top, and the profile picture or Sign in; other footer controls sit in the Menu accordion
    And primary actions and comment threads do not require the page itself to scroll horizontally
    And edition headers and the Details accordion wrap without forcing page-wide horizontal scroll
    And each shelf may scroll horizontally inside its own shelf-bar in full view
    When I widen to a tablet, then a laptop or desktop
    Then the catalog gains columns and the top bar fills the width
    And on a very wide screen the top bar keeps brand, tabs, search, and session on one row
    And I do not switch information architecture
    And in-reader prose keeps the publication reading measure
    And page shells (headers, OP cards, ratings, comments, issues, catalogs) share one centered column capped at the page max so wide monitors do not stretch edge to edge
    And on every width (phone through desktop) the table of contents is the same floating control: a quiet icon at the bottom-right over the text
    And that icon opens a fixed viewport panel in place and closes it again without covering the top bar or sliding under the site footer
    And the floating ToC stays inside the center scroll band (below the header, above the footer)
    And there is no separate sticky or sidebar ToC on wide screens — do not restore position:sticky desktop ToC rules
    And tapping or clicking outside the open ToC closes it
    And Highlights and What we are discussing sit in two columns
    And in full view search result cards grow to two, then up to three columns on a wide screen
    And full/table layout icon buttons are available on home, search, and profile listings
