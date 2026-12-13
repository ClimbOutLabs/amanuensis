# Panel rounds 12 and 13 consolidation (coordinator record, final)

Round 12 candidate: `cd25ea139` (feature PASS, horizontal timeout at 2400s,
vertical PASS). Round 13 candidate: `1079b0872` (all three lenses PASS,
bounded). Reviewer: `opencode/subq-savant-1.4-free` at the owner's
direction, confined read-only sessions. Candidate-changed-files was empty
after every completed run. Session-export identity for the round 13 runs
was verified by the coordinator from the runner databases: completed
sessions ran as agent `spec-reviewer`, providerID `opencode`, model
`subq-savant-1.4-free`. The author model shares the opencode provider ID;
the owner directed this reviewer after GPT quota exhaustion and muse
unavailability, recorded in the proposal. Strict different-provider
separation is not met and remains a recorded qualification.

The exact candidate reviewed in round 13 is `1079b0872`. Its code tree is
identical to code commit `14f9cadef` plus documentation commits. This
record is committed on top as documentation only and changes no code.

## Round 12 findings and dispositions

- Feature PASS: F-02 dialog desired-status capture and F-03 whole-save
  friction were the remaining items. Desired statuses are now captured
  when the dialog opens. Whole-save refusal on a bundled grant-plus-
  revocation save is the owner-approved CTX-02 exception (DEC-26).
- Vertical PASS: V12-01 record pinning (closed by this file and the
  verification pin), V12-02 exact-candidate evidence (coordinator-recorded
  runner hashes), V12-04 restamp CAS conflict masking (P3, pre-existing,
  referred below).

## Round 13 findings and dispositions

- Feature PASS: F-01 record correction closed by this file. F-02 to F-04
  P3 items recorded below.
- Horizontal PASS: HZ-01 import-to-dispatch composed test absent (P2
  follow-up, deferred by coordinator disposition: the round-trip test and
  the dispatch-guard unit tests cover the two halves, and a composed
  import-then-turn test is listed as follow-up work). HZ-02 same-owner
  filter parity with boot stamping differs for renamed or deleted
  personas (P2 follow-up, bounded by DEC-28 single-user shape). HZ-03
  CTX-08 dispatch wording (P2, accepted residual recorded in design).
  HZ-04 unclassifiable-source move disclosure gap (P2, accepted residual
  recorded in design row 32, referred). HZ-05 to HZ-08 P3 record items
  accepted as follow-ups.
- Vertical PASS: V13 items are P3 freshness and record items already
  dispositioned in earlier rounds.

## Accepted residuals carried forward (not new questions for the owner)

- Pre-existing final-send defects: a source denied after assembly is not
  refused at send, vault stamps are not rechecked at send, and auxiliary
  or unattended dispatch lacks the persona stamp check. Separate changes.
- Cross-process sharing-file serialization (DEC-28 bounds the supported
  shape to single-process write serving).
- Disclosure revision does not bind the proposed grant set. Persona PUT
  dialog sections derive from the list snapshot.
- Classification before the disclosure lock, with fail-closed dispatch.
- Persona PUT restamp CAS conflict can return a 500 after the model change
  committed (distinct from staleness on retry, referred).
- Memory Sharing panel stale indication and the fingerprint-only fetch
  optimization remain follow-ups.
- Archived `authorization_revision` is not preserved verbatim on import
  (the row lands at revision 1). No user-visible consequence was found.
- The PATCH disclosure-revision recheck can surface a store error as 500
  in a narrow race. No write occurs.

## Gate state

Feature, horizontal, and vertical lenses PASS bounded on candidate
`1079b0872`. The UI lens is blocked because the `ui-reviewer` agent does
not exist on `main`. Provider separation is owner-directed and recorded.
Full suites, packaged consumers, the built-app journey, and a live
post-deploy re-test remain unverified per `verification.md`. Merge remains
subject to the factory gate and owner sign-off. This record does not
certify the implementation beyond the reviewed scope.

Postscript (same day): at the owner's direction, a stricter
different-provider pass was retried on the final candidate `4e85b6cff`
with `openai/gpt-6.2-sol` and `openai/gpt-6.3-astra`. Both feature-lens
probes exited 1 within seconds with "ChatGPT usage limit reached". The
account quota blocks every OpenAI model tried. The SubQ PASSes above
therefore remain the panel evidence of record, with the provider overlap
qualification unchanged. A second retry later the same day against
`gpt-6.2-sol` on candidate `5ec932308` failed identically within seconds.
A DeepSeek probe (`opencode/deepseek-v4.1-flash-free`, feature lens,
candidate `92a4045ad`) also failed within seconds with the free-tier usage
limit reached. No additional reviewer model was available at that point,
so the SubQ passes remain the evidence of record. Later probes of
`opencode/nemotron-3.5-super-vl-free` and `opencode/big-pickle` (feature
lens, candidate `8b74277c2`) failed identically within seconds with the
free-tier usage limit reached. A later probe of
`opencode/nemotron-3.5-lightning-free` (candidate `3602d1c84`) failed the
same way after its first read.
