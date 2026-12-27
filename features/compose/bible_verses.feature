Feature: Bible verses in compose
  Signed-in authors can insert Douay-Rheims or King James verses into a note
  or reply. Verses are kind 30041 events from GC Publishing, embedded as
  `nostr:naddr` lines so clients can render the passage.

  Scenario: Composer and reply form can insert a citation
    Given I am signed in
    When I open Compose or a comment / reply form
    Then the media toolbar has a Bible control
    And I can look up a citation such as "John 3:16", "DRB 1 Kings 2:1-12", or "KJV 1 Kings 2:1-12"
    And a leading DRB or no prefix uses Douay-Rheims book names
    And a leading KJV uses Protestant book names and rejects deuterocanonical books
    And Insert adds one nostr:naddr line per verse after the draft text
    And a citation longer than 80 verses is refused
    And when Mercury and relays miss, lookup loads the matching Douay or King James seed shards

  Scenario: Embedded verses render as a passage
    Given a note or comment whose content is consecutive bible verse naddrs
    When the body is shown
    Then those verses appear as one passage card with the reference, verse numbers, and edition
    And the passage heading opens that span in the Douay-Rheims or King James Bible, not a reading plan
