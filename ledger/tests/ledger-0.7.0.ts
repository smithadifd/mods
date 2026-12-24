// Answers a real ledger 0.7.0 printed with `--json`: the installed `ledger` command, run against a new database that
// the command itself filled with the made-up items below. Only these values are replaced: every timestamp is moved by
// one and the same span, so the first event falls on 2026-01-01T00:00:00Z and every distance between two stamps is the
// ledger's own (an event hash therefore no longer matches its row); each generated idempotency key, with `key-N`; and
// the folder of the database, with /data. Every other value is the ledger's own (keys sorted, indented).

// `doctor`: one lease has ended (pond), no claim is stale.
export const LEDGER_0_7_0_DOCTOR_STDOUT = `{
  "data": {
    "expired_claims": {
      "items": [
        {
          "age_seconds": 3,
          "claim_event_id": 20,
          "claimed_at": "2026-01-01T00:00:03.423Z",
          "expired_for_seconds": 2,
          "expires_at": "2026-01-01T00:00:04.420Z",
          "holder": "seat-c",
          "item_id": "pond",
          "operator": ""
        }
      ],
      "status": "ok"
    },
    "path": "/data/home.db",
    "schema_version": 10,
    "search": {
      "path": "/data/search.db",
      "reasons": [],
      "severity": "ok",
      "status": "current"
    },
    "stale_claims": {
      "items": [],
      "status": "ok"
    },
    "stamps": {
      "actor": "seat-a",
      "harness": "cli",
      "model": "missing",
      "session": "missing"
    },
    "summary": {
      "events_total": 27,
      "items_by_status": {
        "blocked": 1,
        "claimed": 3,
        "closed": 2,
        "open": 2
      },
      "items_by_type": {
        "decision": 1,
        "initiative": 1,
        "ticket": 6
      },
      "last_event_at": "2026-01-01T00:00:04.451Z",
      "leases": 3,
      "open_questions": 1
    }
  },
  "error": null,
  "ok": true
}
`

// `query`: an initiative with three children, two of them closed; one blocked item; one open decision; two claims held
// (beds by seat-a, shed by seat-b) and one whose lease has ended (pond), which this ledger reports as `open` with the
// recorded status and the old holder beside it.
export const LEDGER_0_7_0_QUERY_STDOUT = `{
  "data": {
    "items": [
      {
        "children_open": 0,
        "claim": "seat-a",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.213Z",
        "created_event_id": 2,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "beds",
        "owner": "seat-a",
        "parent_id": "garden",
        "recorded_status": "claimed",
        "revision": 27,
        "stale_claim": false,
        "state_event_id": 16,
        "status": "claimed",
        "title": "Build the raised beds",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:02.717Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:01.592Z",
        "created_event_id": 10,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "fence",
        "owner": null,
        "parent_id": null,
        "recorded_status": "blocked",
        "revision": 12,
        "stale_claim": false,
        "state_event_id": 12,
        "status": "blocked",
        "title": "Mend the fence",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:01.886Z"
      },
      {
        "children_open": 1,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.000Z",
        "created_event_id": 1,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "garden",
        "owner": null,
        "parent_id": null,
        "recorded_status": "open",
        "revision": 1,
        "stale_claim": false,
        "state_event_id": null,
        "status": "open",
        "title": "Plan the garden",
        "type": "initiative",
        "updated_at": "2026-01-01T00:00:00.000Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:02.033Z",
        "created_event_id": 13,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "hedge",
        "owner": null,
        "parent_id": null,
        "recorded_status": "open",
        "revision": 15,
        "stale_claim": false,
        "state_event_id": null,
        "status": "open",
        "title": "Hedge or wall on the north side",
        "type": "decision",
        "updated_at": "2026-01-01T00:00:02.033Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.929Z",
        "created_event_id": 6,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "paths",
        "owner": null,
        "parent_id": "garden",
        "recorded_status": "closed",
        "revision": 9,
        "stale_claim": false,
        "state_event_id": 9,
        "status": "closed",
        "title": "Lay the paths",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:01.441Z"
      },
      {
        "children_open": 0,
        "claim": "seat-c",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:03.255Z",
        "created_event_id": 19,
        "expired_holder": "seat-c",
        "expires_at": "2026-01-01T00:00:04.420Z",
        "item_id": "pond",
        "owner": "seat-c",
        "parent_id": null,
        "recorded_status": "claimed",
        "revision": 20,
        "stale_claim": false,
        "state_event_id": 20,
        "status": "open",
        "title": "Dig the pond",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.423Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.531Z",
        "created_event_id": 4,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "seeds",
        "owner": null,
        "parent_id": "garden",
        "recorded_status": "closed",
        "revision": 8,
        "stale_claim": false,
        "state_event_id": 8,
        "status": "closed",
        "title": "Order the seeds",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:01.277Z"
      },
      {
        "children_open": 0,
        "claim": "seat-b",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:02.876Z",
        "created_event_id": 17,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "shed",
        "owner": "lead",
        "parent_id": null,
        "recorded_status": "claimed",
        "revision": 18,
        "stale_claim": false,
        "state_event_id": 18,
        "status": "claimed",
        "title": "Paint the shed",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.086Z"
      }
    ],
    "limit": 5000,
    "truncated": false
  },
  "error": null,
  "ok": true
}
`

// `ready`: pond is ready again, its lease having ended.
export const LEDGER_0_7_0_READY_STDOUT = `{
  "data": {
    "items": [
      {
        "claim": null,
        "created_at": "2026-01-01T00:00:00.000Z",
        "created_event_id": 1,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "garden",
        "owner": null,
        "recorded_status": "open",
        "state_event_id": null,
        "status": "open",
        "title": "Plan the garden",
        "type": "initiative",
        "updated_at": "2026-01-01T00:00:00.000Z"
      },
      {
        "claim": null,
        "created_at": "2026-01-01T00:00:02.033Z",
        "created_event_id": 13,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "hedge",
        "owner": null,
        "recorded_status": "open",
        "state_event_id": null,
        "status": "open",
        "title": "Hedge or wall on the north side",
        "type": "decision",
        "updated_at": "2026-01-01T00:00:02.033Z"
      },
      {
        "claim": "seat-c",
        "created_at": "2026-01-01T00:00:03.255Z",
        "created_event_id": 19,
        "expired_holder": "seat-c",
        "expires_at": "2026-01-01T00:00:04.420Z",
        "item_id": "pond",
        "owner": "seat-c",
        "recorded_status": "claimed",
        "state_event_id": 20,
        "status": "open",
        "title": "Dig the pond",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.423Z"
      }
    ],
    "limit": 5000,
    "truncated": false
  },
  "error": null,
  "ok": true
}
`

// `decisions`: the one decision record, on hedge.
export const LEDGER_0_7_0_DECISIONS_STDOUT = `{
  "data": {
    "decisions": [
      {
        "decision_event_id": 15,
        "effect": "A hedge on the north side",
        "evidence": null,
        "item_id": "hedge",
        "phase": "plan",
        "recorded_at": "2026-01-01T00:00:02.348Z",
        "relayed_by": null,
        "result": null,
        "result_event_id": null,
        "source_event_id": null,
        "standing": "lean",
        "standing_event_id": null,
        "superseded_by": null,
        "tags": [
          {
            "id": "garden",
            "type": "project"
          }
        ],
        "verbatim": "no quote on file",
        "who": "Robin",
        "who_kind": "person"
      }
    ],
    "limit": 5000,
    "truncated": false
  },
  "error": null,
  "ok": true
}
`

// `card hedge`: an open question with two options.
export const LEDGER_0_7_0_CARD_HEDGE_STDOUT = `{
  "data": {
    "blockers": [],
    "children": [],
    "children_rollup": {
      "closed": 0,
      "total": 0
    },
    "claim": null,
    "cuts": [],
    "decision_records": [
      {
        "effect": "A hedge on the north side",
        "event_id": 15,
        "evidence": null,
        "phase": "plan",
        "relayed_by": null,
        "result": null,
        "result_event_id": null,
        "source_event_id": null,
        "standing": "lean",
        "standing_event_id": null,
        "superseded_by": null,
        "tags": [
          {
            "id": "garden",
            "type": "project"
          }
        ],
        "verbatim": "no quote on file",
        "who": "Robin",
        "who_kind": "person"
      }
    ],
    "decisions": [],
    "expired_holder": null,
    "expires_at": null,
    "footer": "This card is a projection; the events are the authority (python3 -m ledger --db /data/home.db export-item -- hedge)",
    "item_id": "hedge",
    "links": [],
    "next_step": "Answer open questions before continuing.",
    "notes": [],
    "open_questions": [
      {
        "added": null,
        "ask": null,
        "asked_event_id": 14,
        "default": null,
        "default_only": false,
        "effort": null,
        "options": [
          {
            "description": "slower, cheaper",
            "label": "Hedge"
          },
          {
            "description": "faster, dearer",
            "label": "Wall"
          }
        ],
        "question": "Hedge or wall?",
        "recommendation": null,
        "unblocks": null
      }
    ],
    "owner": null,
    "pointers": [],
    "progress": [],
    "recorded_status": "open",
    "refs": [],
    "reviews": [],
    "revision": {
      "hash": "e0c99e8b89a5e3ef2911eb2a284f0a53fac304889e1d26ce2c3f493cdbb8abf5",
      "id": 27
    },
    "skills": [],
    "source_event_ids": [
      13,
      14,
      15
    ],
    "source_event_ids_omitted": 0,
    "spec_claim_version": null,
    "spec_moved": null,
    "spec_version": null,
    "status": "open",
    "stop": null,
    "title": "Hedge or wall on the north side",
    "tried": [],
    "truncated": [],
    "type": "decision"
  },
  "error": null,
  "ok": true
}
`

// `card pond`: a claim whose lease has ended. The status reads `open`; the claim still names the old holder.
export const LEDGER_0_7_0_CARD_POND_STDOUT = `{
  "data": {
    "blockers": [],
    "children": [],
    "children_rollup": {
      "closed": 0,
      "total": 0
    },
    "claim": "seat-c",
    "cuts": [],
    "decision_records": [],
    "decisions": [],
    "expired_holder": "seat-c",
    "expires_at": "2026-01-01T00:00:04.420Z",
    "footer": "This card is a projection; the events are the authority (python3 -m ledger --db /data/home.db export-item -- pond)",
    "item_id": "pond",
    "links": [],
    "next_step": "Continue claimed work (seat-c).",
    "notes": [],
    "open_questions": [],
    "owner": "seat-c",
    "pointers": [],
    "progress": [],
    "recorded_status": "claimed",
    "refs": [],
    "reviews": [],
    "revision": {
      "hash": "e0c99e8b89a5e3ef2911eb2a284f0a53fac304889e1d26ce2c3f493cdbb8abf5",
      "id": 27
    },
    "skills": [],
    "source_event_ids": [
      19,
      20
    ],
    "source_event_ids_omitted": 0,
    "spec_claim_version": null,
    "spec_moved": null,
    "spec_version": null,
    "status": "open",
    "stop": null,
    "title": "Dig the pond",
    "tried": [],
    "truncated": [],
    "type": "ticket"
  },
  "error": null,
  "ok": true
}
`

// `export-item beds`: eleven events, one of most kinds the item screen draws.
export const LEDGER_0_7_0_EXPORT_BEDS_STDOUT = `{
  "data": {
    "completeness": {
      "events_decayed": 0,
      "events_on_item": 11,
      "events_returned": 11
    },
    "events": [
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "6437a5b7eddd9c57643f3a93964bcc8be535ee31451b016cd8d6ca7829c9407d",
        "id": 2,
        "idempotency_key": "key-1",
        "item_id": "beds",
        "kind": "item.created",
        "model": null,
        "payload": {
          "title": "Build the raised beds",
          "type": "ticket"
        },
        "payload_version": 1,
        "prev_hash": "062ee28b3c8d7cd0b383d0acd9bf925bfb6d4fb9cf6c8060d2381743d3193115",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:00.213Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "7602f855d204d664bc032f385536c1928c9402da850d526746535d04af47b9b2",
        "id": 3,
        "idempotency_key": "key-2",
        "item_id": "beds",
        "kind": "item.linked",
        "model": null,
        "payload": {
          "rel": "child-of",
          "target": "garden"
        },
        "payload_version": 1,
        "prev_hash": "6437a5b7eddd9c57643f3a93964bcc8be535ee31451b016cd8d6ca7829c9407d",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:00.372Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "ce8b0f449c4022f7ffc48d6717eebb3dc1ea396ebaa2694ebbfb6cc5f48b64c9",
        "id": 11,
        "idempotency_key": "key-3",
        "item_id": "beds",
        "kind": "item.linked",
        "model": null,
        "payload": {
          "rel": "blocks",
          "target": "fence"
        },
        "payload_version": 1,
        "prev_hash": "ca1e4ebd9e12f37e40291504d7309f25181c21776ba4a9916d41235aeb8d980f",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:01.741Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "e10c8d31407705fafd9fe58d42fcf3bdcb24397e252c9462804bd4fd3b60e006",
        "id": 16,
        "idempotency_key": "key-4",
        "item_id": "beds",
        "kind": "item.state",
        "model": null,
        "payload": {
          "claim": "seat-a",
          "expires_at": "2026-01-11T00:00:02.714Z",
          "owner": "seat-a",
          "status": "claimed"
        },
        "payload_version": 1,
        "prev_hash": "a8335713ded037d7581cc3dc8e73a08f730e1a31c5c0174303fe617902c69488",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:02.717Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "c910635730269e7f06f44e1487e8e2f736348c646294d85629976d15b067b6d7",
        "id": 21,
        "idempotency_key": "spec:beds:v1",
        "item_id": "beds",
        "kind": "item.spec",
        "model": null,
        "payload": {
          "acceptance": "- three beds stand",
          "body_md": "Three beds, 2 m by 1 m.",
          "content_hash": "ad067fc45fbca004f90a0d90508145ece289e60802c250f829a65c3edee5504a",
          "size": "S",
          "title": "Build the raised beds",
          "version": 1
        },
        "payload_version": 1,
        "prev_hash": "574d9d02a0a4c2da6e440dcd2da3247aa4e936d8d542ecb0153da46ce2ba7f24",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.579Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "40e5b319fc20224c762608c5c6d4e55d90829c1a439caee405f5014719f36b30",
        "id": 22,
        "idempotency_key": "key-5",
        "item_id": "beds",
        "kind": "item.note",
        "model": null,
        "payload": {
          "text": "Oak boards, 2 m long."
        },
        "payload_version": 1,
        "prev_hash": "c910635730269e7f06f44e1487e8e2f736348c646294d85629976d15b067b6d7",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.722Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "d350dd341deae157c0d12dceec3bcdf8d4f6b18884ff08ca02747e5bee56f7d2",
        "id": 23,
        "idempotency_key": "key-6",
        "item_id": "beds",
        "kind": "item.linked",
        "model": null,
        "payload": {
          "rel": "pr",
          "target": "https://github.com/example/garden/pull/7"
        },
        "payload_version": 1,
        "prev_hash": "40e5b319fc20224c762608c5c6d4e55d90829c1a439caee405f5014719f36b30",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.860Z",
        "session": null
      },
      {
        "actor": "seat-b",
        "channel": null,
        "harness": "cli",
        "hash": "2eb3fae22a2d9228cffa0e4ba4ed71d71595271fc9c7c1009b7710e1feaa3e5c",
        "id": 24,
        "idempotency_key": "key-7",
        "item_id": "beds",
        "kind": "item.linked",
        "model": null,
        "payload": {
          "rel": "session",
          "target": "sess-made-up"
        },
        "payload_version": 1,
        "prev_hash": "d350dd341deae157c0d12dceec3bcdf8d4f6b18884ff08ca02747e5bee56f7d2",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.000Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "18dc2b4ee09b4d0b1605244a1fd8fae1d86eae3dc502864238d8ee918d7cbe9c",
        "id": 25,
        "idempotency_key": "key-8",
        "item_id": "beds",
        "kind": "item.tried",
        "model": null,
        "payload": {
          "outcome": "warped in the rain",
          "phase": "build",
          "what": "pine boards"
        },
        "payload_version": 1,
        "prev_hash": "2eb3fae22a2d9228cffa0e4ba4ed71d71595271fc9c7c1009b7710e1feaa3e5c",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.138Z",
        "session": null
      },
      {
        "actor": "seat-r",
        "channel": null,
        "harness": "cli",
        "hash": "58beb71bd35abaf4d415510baf42630cbbca168f38c36f0d40d50c9148eae522",
        "id": 26,
        "idempotency_key": "key-9",
        "item_id": "beds",
        "kind": "review.recorded",
        "model": null,
        "payload": {
          "reviewer": "seat-r",
          "round": 1,
          "verdict": "pass"
        },
        "payload_version": 1,
        "prev_hash": "18dc2b4ee09b4d0b1605244a1fd8fae1d86eae3dc502864238d8ee918d7cbe9c",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.284Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "e0c99e8b89a5e3ef2911eb2a284f0a53fac304889e1d26ce2c3f493cdbb8abf5",
        "id": 27,
        "idempotency_key": "key-10",
        "item_id": "beds",
        "kind": "item.stopped",
        "model": null,
        "payload": {
          "phase": "build",
          "point": "Two beds stand; the third needs boards.",
          "refs": [
            "#7"
          ]
        },
        "payload_version": 1,
        "prev_hash": "58beb71bd35abaf4d415510baf42630cbbca168f38c36f0d40d50c9148eae522",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.451Z",
        "session": null
      }
    ],
    "item_id": "beds"
  },
  "error": null,
  "ok": true
}
`

// `export-item pond`: created, then claimed with a one-second lease.
export const LEDGER_0_7_0_EXPORT_POND_STDOUT = `{
  "data": {
    "completeness": {
      "events_decayed": 0,
      "events_on_item": 2,
      "events_returned": 2
    },
    "events": [
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "9020da4188a91d93f0bd27a5bf1abf5b1328aec35a21ee3eac9b9f47ccdc99d1",
        "id": 19,
        "idempotency_key": "key-11",
        "item_id": "pond",
        "kind": "item.created",
        "model": null,
        "payload": {
          "title": "Dig the pond",
          "type": "ticket"
        },
        "payload_version": 1,
        "prev_hash": "18a5f7ac88fdebea9c1a2026330aff45a4885fa8d4f69f10dca75d4b068221d8",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.255Z",
        "session": null
      },
      {
        "actor": "seat-c",
        "channel": null,
        "harness": "cli",
        "hash": "574d9d02a0a4c2da6e440dcd2da3247aa4e936d8d542ecb0153da46ce2ba7f24",
        "id": 20,
        "idempotency_key": "key-12",
        "item_id": "pond",
        "kind": "item.state",
        "model": null,
        "payload": {
          "claim": "seat-c",
          "expires_at": "2026-01-01T00:00:04.420Z",
          "owner": "seat-c",
          "status": "claimed"
        },
        "payload_version": 1,
        "prev_hash": "9020da4188a91d93f0bd27a5bf1abf5b1328aec35a21ee3eac9b9f47ccdc99d1",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.423Z",
        "session": null
      }
    ],
    "item_id": "pond"
  },
  "error": null,
  "ok": true
}
`

// `search hedge`: the item and its two decision events.
export const LEDGER_0_7_0_SEARCH_STDOUT = `{
  "data": {
    "cards": [
      {
        "date": "2026-01-01T00:00:02.188Z",
        "doc_type": "decision",
        "id": "hedge:14",
        "item_id": "hedge",
        "score": 1.9976,
        "snippet": "[Hedge] slower, cheaper Wall faster, dearer",
        "status": "open",
        "title": "Hedge or wall?"
      },
      {
        "date": "2026-01-01T00:00:02.348Z",
        "doc_type": "item",
        "id": "hedge",
        "item_id": "hedge",
        "score": 1.9797,
        "snippet": "decision open",
        "status": "open",
        "title": "Hedge or wall on the north side"
      },
      {
        "date": "2026-01-01T00:00:02.348Z",
        "doc_type": "decision",
        "id": "hedge:15",
        "item_id": "hedge",
        "score": 1.9334,
        "snippet": "no quote on file Robin garden",
        "status": "open",
        "title": "A hedge on the north side"
      }
    ],
    "filters": {},
    "limit": 50,
    "query": "hedge",
    "ranker": "bm25",
    "refreshed": false,
    "truncated": false
  },
  "error": null,
  "ok": true
}
`

// `verify`.
export const LEDGER_0_7_0_VERIFY_STDOUT = `{
  "data": {
    "events": 27
  },
  "error": null,
  "ok": true
}
`

// `query` with a filter that matches nothing: a refusal with the code `empty`, which is an answer.
export const LEDGER_0_7_0_EMPTY_STDOUT = `{
  "data": null,
  "error": {
    "code": "empty",
    "message": "no matching rows"
  },
  "ok": false
}
`

// `card` of an id the ledger does not hold.
export const LEDGER_0_7_0_CARD_NONE_STDOUT = `{
  "data": null,
  "error": {
    "code": "not_found",
    "message": "item not found: nothing-here"
  },
  "ok": false
}
`

// `doctor` naming a database file that is not there.
export const LEDGER_0_7_0_MISSING_DOCTOR_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `query` naming a database file that is not there.
export const LEDGER_0_7_0_MISSING_QUERY_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `ready` naming a database file that is not there.
export const LEDGER_0_7_0_MISSING_READY_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `decisions` naming a database file that is not there.
export const LEDGER_0_7_0_MISSING_DECISIONS_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`
