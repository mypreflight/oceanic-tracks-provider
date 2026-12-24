Feature: Reading the NOTAMs in force at our airports
  As the flight tracker backend
  I want every NOTAM in force, then only what changed
  So that a closure appears when it is published and goes when it is lifted

  Background:
    Given the NOTAM service issues tokens

  Scenario: One airport's NOTAMs, without cancellations and military ones
    Given the NOTAM service publishes Boston's NOTAMs
    When I ask the function for "/notams?location=KBOS"
    Then the response status should be 200
    And the response body should contain:
      """
      {
        "fetchedAt": "@any",
        "notams": [
          {
            "location": "KBOS",
            "number": "A5465/26",
            "classification": "international",
            "type": "new",
            "qcode": "QMXLC",
            "issuedAt": "2026-12-20T09:00:00.000Z",
            "updatedAt": "2026-12-20T09:00:00.000Z",
            "validFrom": "2026-12-20T10:00:00.000Z",
            "validTo": "2099-12-31T21:00:00.000Z",
            "isEndEstimated": false,
            "schedule": null,
            "text": "RWY 15L/33R CLSD",
            "message": "A5465/26 NOTAMN\nA) KBOS\nE) RWY 15L/33R CLSD"
          },
          {
            "location": "KBOS",
            "number": "12/416",
            "classification": "domestic",
            "type": "new",
            "qcode": null,
            "issuedAt": "2026-12-20T09:00:00.000Z",
            "updatedAt": "2026-12-20T09:00:00.000Z",
            "validFrom": "2026-12-20T10:00:00.000Z",
            "validTo": "2099-12-31T21:00:00.000Z",
            "isEndEstimated": true,
            "schedule": null,
            "text": "RWY 14/32 CLSD EXC TAX",
            "message": "!BOS 12/416 BOS RWY 14/32 CLSD EXC TAX 2612201000-9912312100EST"
          }
        ]
      }
      """

  Scenario: What changed, and what ended by a mark or only by name
    Given the NOTAM service publishes changes
    When I ask the function for "/notams/changes?since={ten minutes ago}&locations=KBOS,EDDF"
    Then the response status should be 200
    And the response body should contain:
      """
      {
        "fetchedAt": "@any",
        "readUpTo": "2099-01-01T00:00:00.000Z",
        "notams": [
          {
            "location": "EDDF",
            "number": "A6500/26",
            "classification": "international",
            "type": "replacement",
            "qcode": "QMXLC",
            "issuedAt": "2026-12-20T09:00:00.000Z",
            "updatedAt": "2099-01-01T00:00:00.000Z",
            "validFrom": "2026-12-20T10:00:00.000Z",
            "validTo": "2099-12-31T21:00:00.000Z",
            "isEndEstimated": false,
            "schedule": null,
            "text": "TWY S CLSD",
            "message": "A6500/26 NOTAMR A6428/26\nA) EDDF\nE) TWY S CLSD"
          }
        ],
        "ended": [
          { "location": "EDDF", "number": "A6428/26" },
          { "location": "KBOS", "number": "A5464/26" },
          { "location": "KBOS", "number": "A5465/26" }
        ]
      }
      """
    And the NOTAM service should have answered 1 NOTAM request

  Scenario Outline: Every NOTAM of one class, from the full download
    Given the NOTAM service offers its international download at "<url>"
    When I ask the function for "/notams/all?classification=international&locations=KBOS,EDDF"
    Then the response status should be 200
    And the response body should contain:
      """
      {
        "fetchedAt": "@any",
        "notams": [
          {
            "location": "KBOS",
            "number": "A5465/26",
            "classification": "international",
            "type": "new",
            "qcode": "QMXLC",
            "issuedAt": "2026-12-20T09:00:00.000Z",
            "updatedAt": "2026-12-20T09:00:00.000Z",
            "validFrom": "2026-12-20T10:00:00.000Z",
            "validTo": "2099-12-31T21:00:00.000Z",
            "isEndEstimated": false,
            "schedule": null,
            "text": "RWY 15L/33R CLSD",
            "message": "A5465/26 NOTAMN"
          },
          {
            "location": "EDDF",
            "number": "A0428/26",
            "classification": "international",
            "type": "new",
            "qcode": "QMXLC",
            "issuedAt": "2026-12-20T09:00:00.000Z",
            "updatedAt": "2026-12-20T09:00:00.000Z",
            "validFrom": "2026-12-20T10:00:00.000Z",
            "validTo": null,
            "isEndEstimated": false,
            "schedule": null,
            "text": "TWY S CLSD",
            "message": "A0428/26 NOTAMN"
          }
        ]
      }
      """

    Examples:
      | url                             |
      | /v1/content/the-download        |
      | /nmsapi/v1/content/the-download |

  Scenario Outline: A download that can't be trusted answers bad gateway, never fewer NOTAMs
    Given the NOTAM service offers its international download at "<url>"
    And the NOTAM service cuts its international download short
    When I ask the function for "/notams/all?classification=international&locations=KBOS"
    Then the response status should be 502

    Examples:
      | url                                   |
      | /v1/content/the-download              |
      | https://elsewhere.example.com/content |

  Scenario Outline: A request it can't read is refused before the FAA is asked
    When I ask the function for "<target>"
    Then the response status should be 400
    And the NOTAM service should have answered 0 NOTAM requests

    Examples:
      | target                                                    |
      | /notams                                                   |
      | /notams?location=KBOS,EDDF                                |
      | /notams/all?classification=military&locations=KBOS        |
      | /notams/changes?since={ten minutes ago}                   |
      | /notams/changes?since=2026-01-01T00:00:00Z&locations=KBOS |
