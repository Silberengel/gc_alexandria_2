Feature: Compose event search
  Signed-in authors can search for a note or document and insert a nostr embed
  without leaving the draft.

  Scenario: Composer and reply form can embed a found event
    Given I am signed in
    When I open Compose or a comment / reply form
    Then the media toolbar has an Embed control
    And I can search by text, note1, nevent, naddr, or event id
    And I can filter the search to notes, comments, articles, wiki, and publications
    And a blank reply search lists events from that thread first
    And choosing a hit inserts a nostr:nevent or nostr:naddr line after the draft text
