// Answers ledger 0.9.0 printed with `--json`: the command of the source tree tagged v0.9.0, run against a new database
// that the command itself filled with the same made-up items as ledger-0.7.0.ts. Only these values are replaced: every
// timestamp is moved by one and the same span, so the first event falls on 2026-01-01T00:00:00Z and every distance
// between two stamps is the ledger's own (an event hash therefore no longer matches its row); each generated idempotency
// key, with `key-N`; and the folder of the database, with /data. Every other value is the ledger's own (keys sorted,
// indented).

// `doctor`: one lease has ended (pond), no claim is stale.
export const LEDGER_0_9_0_DOCTOR_STDOUT = `{
  "data": {
    "expired_claims": {
      "items": [
        {
          "age_seconds": 3,
          "claim_event_id": 20,
          "claimed_at": "2026-01-01T00:00:03.545Z",
          "expired_for_seconds": 2,
          "expires_at": "2026-01-01T00:00:04.543Z",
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
      "last_event_at": "2026-01-01T00:00:04.857Z",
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
// recorded status and the old holder beside it. Only beds has a spec.
export const LEDGER_0_9_0_QUERY_STDOUT = `{
  "data": {
    "items": [
      {
        "children_open": 0,
        "claim": "seat-a",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.182Z",
        "created_event_id": 2,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "beds",
        "owner": "seat-a",
        "parent_id": "garden",
        "recorded_status": "claimed",
        "revision": 27,
        "spec_version": 1,
        "stale_claim": false,
        "state_event_id": 16,
        "status": "claimed",
        "title": "Build the raised beds",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:02.794Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:01.650Z",
        "created_event_id": 10,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "fence",
        "owner": null,
        "parent_id": null,
        "recorded_status": "blocked",
        "revision": 12,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": 12,
        "status": "blocked",
        "title": "Mend the fence",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:02.031Z"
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
        "spec_version": null,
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
        "created_at": "2026-01-01T00:00:02.224Z",
        "created_event_id": 13,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "hedge",
        "owner": null,
        "parent_id": null,
        "recorded_status": "open",
        "revision": 15,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": null,
        "status": "open",
        "title": "Hedge or wall on the north side",
        "type": "decision",
        "updated_at": "2026-01-01T00:00:02.224Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.919Z",
        "created_event_id": 6,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "paths",
        "owner": null,
        "parent_id": "garden",
        "recorded_status": "closed",
        "revision": 9,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": 9,
        "status": "closed",
        "title": "Lay the paths",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:01.466Z"
      },
      {
        "children_open": 0,
        "claim": "seat-c",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:03.358Z",
        "created_event_id": 19,
        "expired_holder": "seat-c",
        "expires_at": "2026-01-01T00:00:04.543Z",
        "item_id": "pond",
        "owner": "seat-c",
        "parent_id": null,
        "recorded_status": "claimed",
        "revision": 20,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": 20,
        "status": "open",
        "title": "Dig the pond",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.545Z"
      },
      {
        "children_open": 0,
        "claim": null,
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:00.547Z",
        "created_event_id": 4,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "seeds",
        "owner": null,
        "parent_id": "garden",
        "recorded_status": "closed",
        "revision": 8,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": 8,
        "status": "closed",
        "title": "Order the seeds",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:01.283Z"
      },
      {
        "children_open": 0,
        "claim": "seat-b",
        "claim_age_seconds": null,
        "created_at": "2026-01-01T00:00:02.987Z",
        "created_event_id": 17,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "shed",
        "owner": "lead",
        "parent_id": null,
        "recorded_status": "claimed",
        "revision": 18,
        "spec_version": null,
        "stale_claim": false,
        "state_event_id": 18,
        "status": "claimed",
        "title": "Paint the shed",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.173Z"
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
export const LEDGER_0_9_0_READY_STDOUT = `{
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
        "spec_version": null,
        "state_event_id": null,
        "status": "open",
        "title": "Plan the garden",
        "type": "initiative",
        "updated_at": "2026-01-01T00:00:00.000Z"
      },
      {
        "claim": null,
        "created_at": "2026-01-01T00:00:02.224Z",
        "created_event_id": 13,
        "expired_holder": null,
        "expires_at": null,
        "item_id": "hedge",
        "owner": null,
        "recorded_status": "open",
        "spec_version": null,
        "state_event_id": null,
        "status": "open",
        "title": "Hedge or wall on the north side",
        "type": "decision",
        "updated_at": "2026-01-01T00:00:02.224Z"
      },
      {
        "claim": "seat-c",
        "created_at": "2026-01-01T00:00:03.358Z",
        "created_event_id": 19,
        "expired_holder": "seat-c",
        "expires_at": "2026-01-01T00:00:04.543Z",
        "item_id": "pond",
        "owner": "seat-c",
        "recorded_status": "claimed",
        "spec_version": null,
        "state_event_id": 20,
        "status": "open",
        "title": "Dig the pond",
        "type": "ticket",
        "updated_at": "2026-01-01T00:00:03.545Z"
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
export const LEDGER_0_9_0_DECISIONS_STDOUT = `{
  "data": {
    "decisions": [
      {
        "decision_event_id": 15,
        "effect": "A hedge on the north side",
        "evidence": null,
        "item_id": "hedge",
        "phase": "plan",
        "recorded_at": "2026-01-01T00:00:02.599Z",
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
export const LEDGER_0_9_0_CARD_HEDGE_STDOUT = `{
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
    "footer": "This card is a projection; the events are the authority (ledger --db /data/home.db export-item -- hedge)",
    "hand_off": null,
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
      "hash": "b20572b831efe6261105bbb8b31d737b77fdf8a6e4cdaed36afb75357a4a874a",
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
export const LEDGER_0_9_0_CARD_POND_STDOUT = `{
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
    "expires_at": "2026-01-01T00:00:04.543Z",
    "footer": "This card is a projection; the events are the authority (ledger --db /data/home.db export-item -- pond)",
    "hand_off": null,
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
      "hash": "b20572b831efe6261105bbb8b31d737b77fdf8a6e4cdaed36afb75357a4a874a",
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
export const LEDGER_0_9_0_EXPORT_BEDS_STDOUT = `{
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
        "hash": "fe52f9e630ab312746295519a63229d34a4c0ffae4c48fa41a5134a5e52e5389",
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
        "prev_hash": "99ccaf24dd08d9532808442bc79e46036ff4268a954edbfdbe9c15fc5bb67282",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:00.182Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "dc4b54f3f38811158068a6ab87144591c57aa337707d39d85c1b874d339d7af8",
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
        "prev_hash": "fe52f9e630ab312746295519a63229d34a4c0ffae4c48fa41a5134a5e52e5389",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:00.364Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "5f3717b55114b42110ff487bc11a92fe2f65c5dea56b321049235ec27129131c",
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
        "prev_hash": "9b9bcee338b33b176587bcdc2cdbbe609e4fc79d7603b96e7615e61d9abfba7c",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:01.836Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "6e5ef6b25a587d8ec784e864d1880ce8b12f9d417246c70fabd18eec278313a3",
        "id": 16,
        "idempotency_key": "key-4",
        "item_id": "beds",
        "kind": "item.state",
        "model": null,
        "payload": {
          "claim": "seat-a",
          "expires_at": "2026-01-11T00:00:02.791Z",
          "owner": "seat-a",
          "status": "claimed"
        },
        "payload_version": 1,
        "prev_hash": "d8cce529bde1af0c2d2bc7884db93a025a19bad16c8adc453e05e2f494621578",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:02.794Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "a319be29b541731fdb6a8b90b56e76d3968ca392a6139a02413e577e347fe477",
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
        "prev_hash": "87a79430c83e31c0c55abc026b78b52558404fc504d1f5bedd1d87b8b8d5ef3c",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.732Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "f96620e795367de9ed08edb69c96ebd9d10cadf87489449aef6c0bddb4836a03",
        "id": 22,
        "idempotency_key": "key-5",
        "item_id": "beds",
        "kind": "item.note",
        "model": null,
        "payload": {
          "text": "Oak boards, 2 m long."
        },
        "payload_version": 1,
        "prev_hash": "a319be29b541731fdb6a8b90b56e76d3968ca392a6139a02413e577e347fe477",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.921Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "8d92c05ce2f78e14e68b1c28f33025b756e6be45449999b9bd5c711ca8ccec9e",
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
        "prev_hash": "f96620e795367de9ed08edb69c96ebd9d10cadf87489449aef6c0bddb4836a03",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.108Z",
        "session": null
      },
      {
        "actor": "seat-b",
        "channel": null,
        "harness": "cli",
        "hash": "8072452c7d7712dec326038ecabcb2e12e817305d0a4176f2a4b19c565cb445c",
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
        "prev_hash": "8d92c05ce2f78e14e68b1c28f33025b756e6be45449999b9bd5c711ca8ccec9e",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.295Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "d163d79b5b0e6ad924ea33ad5ed7e6d089bb4c718578fb14d361ca6ff162bbab",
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
        "prev_hash": "8072452c7d7712dec326038ecabcb2e12e817305d0a4176f2a4b19c565cb445c",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.482Z",
        "session": null
      },
      {
        "actor": "seat-r",
        "channel": null,
        "harness": "cli",
        "hash": "a568e8c45ffdec5292f71c978b237f494bff786cf92d83f5234dd7d7c077a3d7",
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
        "prev_hash": "d163d79b5b0e6ad924ea33ad5ed7e6d089bb4c718578fb14d361ca6ff162bbab",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.668Z",
        "session": null
      },
      {
        "actor": "seat-a",
        "channel": null,
        "harness": "cli",
        "hash": "b20572b831efe6261105bbb8b31d737b77fdf8a6e4cdaed36afb75357a4a874a",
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
        "prev_hash": "a568e8c45ffdec5292f71c978b237f494bff786cf92d83f5234dd7d7c077a3d7",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:04.857Z",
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
export const LEDGER_0_9_0_EXPORT_POND_STDOUT = `{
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
        "hash": "c86322b91485d291ff3bfd4405d603315d8fd19021d638a8edfb69634bff04c4",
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
        "prev_hash": "c79811a3de6bcdc7c333e83cc2dba555896a55aa6bc2b68ef118ca087a10d017",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.358Z",
        "session": null
      },
      {
        "actor": "seat-c",
        "channel": null,
        "harness": "cli",
        "hash": "87a79430c83e31c0c55abc026b78b52558404fc504d1f5bedd1d87b8b8d5ef3c",
        "id": 20,
        "idempotency_key": "key-12",
        "item_id": "pond",
        "kind": "item.state",
        "model": null,
        "payload": {
          "claim": "seat-c",
          "expires_at": "2026-01-01T00:00:04.543Z",
          "owner": "seat-c",
          "status": "claimed"
        },
        "payload_version": 1,
        "prev_hash": "c86322b91485d291ff3bfd4405d603315d8fd19021d638a8edfb69634bff04c4",
        "provenance_class": null,
        "recorded_at": "2026-01-01T00:00:03.545Z",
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
export const LEDGER_0_9_0_SEARCH_STDOUT = `{
  "data": {
    "cards": [
      {
        "date": "2026-01-01T00:00:02.411Z",
        "doc_type": "decision",
        "id": "hedge:14",
        "item_id": "hedge",
        "score": 1.9976,
        "snippet": "[Hedge] slower, cheaper Wall faster, dearer",
        "status": "open",
        "title": "Hedge or wall?"
      },
      {
        "date": "2026-01-01T00:00:02.599Z",
        "doc_type": "item",
        "id": "hedge",
        "item_id": "hedge",
        "score": 1.9797,
        "snippet": "decision open",
        "status": "open",
        "title": "Hedge or wall on the north side"
      },
      {
        "date": "2026-01-01T00:00:02.599Z",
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
export const LEDGER_0_9_0_VERIFY_STDOUT = `{
  "data": {
    "events": 27
  },
  "error": null,
  "ok": true
}
`

// `query` with a filter that matches nothing: a refusal with the code `empty`, which is an answer.
export const LEDGER_0_9_0_EMPTY_STDOUT = `{
  "data": null,
  "error": {
    "code": "empty",
    "message": "no matching rows"
  },
  "ok": false
}
`

// `card` of an id the ledger does not hold.
export const LEDGER_0_9_0_CARD_NONE_STDOUT = `{
  "data": null,
  "error": {
    "code": "not_found",
    "message": "item not found: nothing-here"
  },
  "ok": false
}
`

// `doctor` naming a database file that is not there.
export const LEDGER_0_9_0_MISSING_DOCTOR_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `query` naming a database file that is not there.
export const LEDGER_0_9_0_MISSING_QUERY_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `ready` naming a database file that is not there.
export const LEDGER_0_9_0_MISSING_READY_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`

// `decisions` naming a database file that is not there.
export const LEDGER_0_9_0_MISSING_DECISIONS_STDOUT = `{
  "data": null,
  "error": {
    "code": "missing_db",
    "message": "database does not exist: /data/home.db"
  },
  "ok": false
}
`
