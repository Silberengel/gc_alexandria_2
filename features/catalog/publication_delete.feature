Feature: Delete a publication
  Authors can remove a publication index and, when they choose, every chapter
  and subsection they wrote.

  Scenario: A deleted edition stays gone after refresh
    Given I deleted a publication index with a kind 5 that tags its id and address
    When I refresh or reopen that publication address
    Then I see the edition-not-found page
    And the client cache does not put that deleted index back

  Scenario: Author deletes the entire publication
    Given I am signed in as the publication author
    When I open the publication menu
    Then I see Delete entire publication
    When I confirm that permanent delete
    Then a kind 5 deletion is published for the index
    And a kind 5 deletion is published for every nested 30040 and 30041 I authored
    And chapters authored by another pubkey are left in place
