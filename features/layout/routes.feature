@mvp
Feature: Routes
  As a visitor
  I want one set of paths
  So that every surface is reached the same way

  Scenario: App paths
    When I open one of:
      | path                         | result                                              |
      | /                            | landing                                             |
      | /search                      | global Nostr-event search results                   |
      | /p/{npub\|nprofile\|hex\|nip05} | profile                                          |
      | /p/{id}/{kind}               | profile filtered to that kind (30023 = blog)      |
      | /publication/d/{d}           | disambiguation of matching top-level 30040 naddrs   |
      | /publication/d/{d}/p/{npub}  | that 30040                                          |
      | /publication/{naddr\|nevent} | that 30040; bar becomes /publication/d/{d}/p/{npub} |
      | /publication/naddr/{naddr}   | same as /publication/{naddr} (external linker form) |
      | /wiki/d/{d}                  | disambiguation of matching 30818 wiki pages         |
      | /wiki/d/{d}/p/{npub}         | that wiki page (kind 30818)                         |
      | /wiki/{naddr\|nevent}        | that wiki; bar becomes /wiki/d/{d}/p/{npub}         |
      | /wiki/naddr/{naddr}          | same as /wiki/{naddr} (external linker form)        |
      | /spec/d/{d}                  | disambiguation of matching 30817 specs              |
      | /spec/d/{d}/p/{npub}         | that spec page (kind 30817)                         |
      | /spec/{naddr\|nevent}        | that spec; bar becomes /spec/d/{d}/p/{npub}         |
      | /spec/naddr/{naddr}          | same as /spec/{naddr} (external linker form)        |
      | /article/d/{d}               | disambiguation of matching 30023 long-form articles |
      | /article/d/{d}/p/{npub}      | that long-form article (kind 30023, Markdown)       |
      | /article/{naddr\|nevent}     | that article; bar becomes /article/d/{d}/p/{npub}   |
      | /article/naddr/{naddr}       | same as /article/{naddr} (external linker form)     |
      | /settings                    | appearance and cache                                |
      | /about                       | About and getting started                           |
      | /contact                     | Contact when signed in; otherwise redirects to /    |
    Then that is the path for that surface

  Scenario: Publications hub links the publication spec
    When I open /publications
    Then I see a text link labeled "Curated Publications specification: NKBIP-01"
    And I see a text link to /audiobooks

  Scenario: Audiobooks hub lists type=audiobook publications
    When I open /audiobooks
    Then I see publication indexes with type=audiobook
    And publications without type=audiobook are omitted, including catalog stubs that only mention audiobooks in t-tags
    And the listing starts on All so Books API editions outside the trusted npub set stay visible
    And search stays on /audiobooks/search and keeps the same type filter

  Scenario: Path deep-links open the hash SPA
    When another site links to https://host/publication/naddr/{naddr} or /publication/{naddr} without a #/
    Then the app rewrites to /#/publication/{naddr} before the router mounts
    And the edition page opens instead of the landing page
    And /wiki/naddr/{naddr}, /spec/naddr/{naddr}, /article/naddr/{naddr}, and /p/{npub} path links rewrite the same way
    And Douay `/luke/9` and King James `/kjv/john/3` path links rewrite the same way
