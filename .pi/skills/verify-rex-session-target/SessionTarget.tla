--------------------------- MODULE SessionTarget ---------------------------
\* Which session a block-scoped Rex codemode tool puts on the wire.
\*
\* Code this models, all in pi/rex-tool-operations.ts:
\*   :185  const blockTarget = { sessionId: SessionId, blockId: BlockId }
\*   :398  name: "terminals_writeLine" ... run: rex.terminals.writeLine(target, text, options)
\*   :1203 run: (rex, { blockId }, options) => rex.targets.sessionForBlock(blockId, options)
\*
\* One block-scoped call is in flight. The tool resolves a `block:` reference to the
\* session that holds the block (target.resolve), then sends the call with that session.
\* The block may be closed at any point, so every order of Resolve, Close and Send is
\* explored. `Fallback` is the modeling switch for the bug this property guards: using
\* the process's ambient session when the block resolves to nothing.
EXTENDS Naturals, Sequences, TLC

CONSTANTS Blocks, Fallback

None == "none"

VARIABLES owner, carried, sent

vars == <<owner, carried, sent>>

\* The session that holds each block. A block never moves between sessions.
Home == [b \in Blocks |-> "s" \o b]

\* The session this process runs in: s1. The target block lives in s2, so any use of the
\* ambient session for this call is a wrong-session dispatch.
Ambient == "s1"

Target == "2"

Init ==
    /\ owner = Home
    /\ carried = None
    /\ sent = FALSE

\* Resolve the reference. A `block:` ref goes through target.resolve; a block that is
\* already gone yields nothing to send.
Resolve ==
    /\ carried = None
    /\ carried' = IF owner[Target] = None
                    THEN IF Fallback THEN Ambient ELSE None
                    ELSE owner[Target]
    /\ UNCHANGED <<owner, sent>>

\* The block closes between resolve and send.
Close ==
    /\ owner[Target] # None
    /\ owner' = [owner EXCEPT ![Target] = None]
    /\ UNCHANGED <<carried, sent>>

\* The call reaches the wire carrying whatever session was resolved.
Send ==
    /\ carried # None
    /\ ~sent
    /\ sent' = TRUE
    /\ UNCHANGED <<owner, carried>>

Next == Resolve \/ Close \/ Send

Spec == Init /\ [][Next]_vars

\* Nothing is typed anywhere except the session that held the target block.
NeverWrongSession == sent => carried = Home[Target]

=============================================================================
