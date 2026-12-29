@mvp
Feature: Comments, threads, and ratings
  As a reader
  I want comment threads on an edition or wiki, and star ratings on an edition
  So that the page behaves like a book page

  Scenario: Edition threads nest replies
    Given an edition has a kind 1111 comment targeted at that 30040, with a reply
    And kind 1 notes that e-tag the edition or a comment in the thread are shown too
    And kind 1 notes that q-tag the edition appear under Quotes, not nested as replies
    And kind 9802 highlights of the edition are marked inline in the edition/section body (not listed under Comments)
    And those response lookups use social and document relays (plus inbox/outbox when signed in)
    When I open that edition
    Then I see the root and its reply nested on the edition page before Read
    And I see each commenter's userbadge
    And each comment shows a relative created-at time (with the absolute time on hover)
    And kind 1 replies nest under their parent e-tag (or as roots when that e-tag is the edition)
    And consecutive `>` quote lines in a kind 1 or kind 1111 body, with no other text between them, render as one blockquote
    And a lone `-`, `*`, or numbered line in a kind 1 or kind 1111 body stays plaintext; an ordered or unordered list needs at least two consecutive entries
    And each kind 1 or kind 1111 response has a heart button that shows the count of kind 7 "+" likes (rendered as the jumble heart emoji)
    And each response also has a bookmark-icon toggle beside the heart (kind 10003 for other people's events, kind 10001 pin for my own)

  Scenario: Edition comments include notes, quotes, and highlights
    Given an edition has kind 1111 comments and kind 1 notes that e-tag or a-tag the edition
    And kind 1 notes that q-tag the edition
    And kind 9802 highlights that a-tag the edition
    When I open that edition's Comments section
    Then I see the kind 1111 / kind 1 thread
    And Quotes lists those q-tag notes under their own section heading, styled like Comments (not nested as replies)
    And a Quote of or Reply to blurb is enough: the same quoted or parent note is not also rendered as an embed card on that row
    And Other responses use the same thread-row layout as Comments
    And those 9802 highlights are marked inline in the edition/section body, not listed under Comments
    And those lookups use the social stack plus document relays and, when signed in, my inbox and outbox
    And when Trust filter is on and scores hydrated, comments, quotes, and highlights from authors below the minimum are hidden (self and follows never; unknown-rank follows-of-follows soft-pass)
    When I am reading a section
    Then the bottom of that section has a more menu with highlight, copy pointer, njump.me, jumble.imwald.eu, and comment actions
    And that copy pointer embeds the relay the event was found on when known
    And there is no horizontal rule above those controls
    When I open Comments from that menu
    Then I see kind 1111 comments targeted at that section
    And kind 1 replies that e-tag that section or those comments
    And when I am signed in I can compose a new root comment on that section

  Scenario: Comments stay scoped
    Given I am signed in
    When I comment or reply on an edition, section, or wiki
    Then a kind 1111 NIP-22 event is targeted at that item
    And it does not appear on an unrelated work
    When I open a kind 1 note, kind 1111 comment, or other social event as its own thread
    Then the Details more menu includes Download as a file
    When I reply to a kind 1 note
    Then that reply is a kind 1 NIP-10 note with root and reply e-tags
    When I reply to a kind 1111 comment or a kind 9802 highlight
    Then that reply is a kind 1111 NIP-22 comment
    And a reply recovers a missing root author P from the E/A pointer, and a missing parent author p from the e/a pointer or parent event
    When I reply to a kind 34259 rating
    Then that reply is a kind 1111 NIP-22 comment targeted at that rating
    When I like a rating, highlight, kind 1 note, or kind 1111 comment
    Then a kind 7 reaction with content "+" is published (shown as a heart with a count)
    And liking again removes my reaction with a kind 5 deletion
    And I cannot like my own events (heart button disabled)
    And when I am signed out the heart and reply buttons are disabled
    And the bookmark toggle on someone else's event asks whether to bookmark publicly or privately before publishing kind 10003
    And a private bookmark is stored in encrypted NIP-51 content tags; a public one is a normal list tag
    And other bookmark entries are preserved either way
    And the bookmark toggle on my own event pins or unpins on kind 10001 publicly (no visibility prompt)
    And tapping an active bookmark or pin removes only that entry

  Scenario: Ratings use kind 34259 on an edition
    Given ratings are kind 34259 events with m=book, books, novel, or publication whose d and a/A tags are 30040:<pubkey>:<d-tag>
    And the rating tag is stars/5 in (0, 1] with an s tag for whole stars 1–5
    And optional review text lives in the rating content with c=true
    And wikis are not rated
    And an edition has kind 34259 ratings
    When I open that edition
    Then I see an aggregate on a 1-to-5 star scale with star icons and each scored rater's userbadge and stars
    And unscored 34259 events without a valid rating tag do not change the average
    When I am signed in and submit a rating
    Then it references that edition with jumble-compatible tags
    And my previous rating of the same d-tag is replaced
    And a rating of another edition of the same i-tag is a different rating
    And kind 1111 remains the comment thread, separate from the rating form
    And each listed rating has a heart button and a reply control for kind 1111 replies
    And when I already have a published rating the form is closed until I click the edit control on my review
    And a liked heart is filled red; an unliked heart is a line icon with a normal-weight count
    When I clear the rating form
    Then my stars and review text in the form are cleared
    And no kind 5 deletion is published
    And any preexisting rating of mine stays listed
    When I cancel editing an existing rating
    Then the form closes and my published review stays listed unchanged

  Scenario: A 30040 or 30041 thread shows its containing indexes
    Given I open /feed?thread= for a 30040 or 30041 that belongs to one or more indexes
    Then the thread shows the publication header cover, title, and publisher
    And the thread cover is smaller than the publication page cover
    And the thread omits the type, sources, and verse-styling fact row
    And the thread omits the publication summary
    And the thread shows the containing In trail outermost first, in the same type as the cover and reader trails
    And when that event is contained by more than one index, the first path is shown and the rest sit in an accordion
    And each parent in a trail opens that index in the reader
