# Tiny Axe code quality review

Reviewed commit `96833c1` on December 25, 2026. The review focused on the iPhone session screen, the Elixir bridge’s session lifecycle, SQLite persistence, and the switch between local and relay connections.

**All six findings are fixed**, each with a test that failed on the reviewed code. See `bridge_ex/test/conversation_test.exs`, `bridge_ex/test/relay_test.exs`, `tests/ui.spec.ts`, `tests/transcript.test.ts` and `tests/route.test.ts`. Line numbers below refer to the reviewed commit.

## High priority

### 1. A failed follow-up can disappear when you leave the chat

The bridge saves the prompt while the agent works, then clears it on failure or recovery from an interruption. Only successful turns enter the transcript. The phone offers to restore the failed prompt from a React ref that starts empty each time the chat opens. In a test session, reopening after a failed follow-up returned the earlier successful turn, an error, and no copy of the follow-up. This affects the ordinary workflow of sending a task and leaving while the agent works. [Bridge failure handling](../bridge_ex/lib/tiny_axe/session.ex#L226) · [Restart recovery](../bridge_ex/lib/tiny_axe/session.ex#L50) · [Phone draft recovery](../src/Session.tsx#L114)

**Fix and test.** Persist the failed prompt with the session and use it to populate an empty composer. Exercise both an agent failure and a bridge restart after the phone leaves the chat. On reopening, verify the exact prompt is available to edit or resend and that an existing draft takes precedence.

### 2. A database failure can turn a completed task into a request to run it again

On success, the bridge inserts the turn, then saves the final state and the agent’s resume ID in a separate database operation. I forced the second write to fail in a disposable database. After recovery, the first turn contained the finished answer, the session was marked failed, and its resume ID was empty. The phone can tell the user to resend work the agent has already performed. [Completion path](../bridge_ex/lib/tiny_axe/session.ex#L209) · [SQLite turn writes](../bridge_ex/lib/tiny_axe/store.ex#L133)

**Fix and test.** Commit the turn, history trimming, resume ID, and final state in one SQLite transaction. Publish completion after commit. Keep a test that interrupts the final update, reopens the database, and checks that the turn and its completion metadata agree.

## Medium priority

### 3. Switching networks can erase an error before the phone displays it

The phone treats a session fetch as safe to retry. Reading a failed session changes it to idle and clears its error on the bridge. If Wi-Fi delivers the request but drops the reply, the relay retry gets idle. I confirmed the two successive states on a test bridge. A separate routing check that simulated the lost reply delivered only idle to the caller. [Phone retry policy](../src/route.ts#L23) · [Bridge read behavior](../bridge_ex/lib/tiny_axe/session.ex#L70)

**Fix and test.** Make fetching a session side-effect free. Have the phone acknowledge the specific result after receiving it, so a delayed acknowledgement cannot clear a newer result. Test a lost response followed by a relay retry and verify the user can still see the original failure.

### 4. Long conversations can become unreadable away from home

Every session poll sends the entire transcript with the current status and approval request. The relay accepts frames of about 8 MB. A sizing check with 200 turns and 20,000 ASCII bytes per answer yielded 8,013,628 bytes after hex encoding, before the reply envelope. That history fits the bridge’s turn limit, but its status and approval request can no longer reach the phone through the relay in one frame. [Session response](../bridge_ex/lib/tiny_axe/router.ex#L223) · [Relay frame limit](../relay/lib/tiny_axe_relay/router.ex#L34) · [Default answer budget](../relay/lib/tiny_axe_relay/limits.ex#L12)

**Fix and test.** Give status and approvals a small response of their own. Page older turns within an encoded byte budget. Exercise a large transcript through a local relay and verify the user can still answer an approval and read older turns.

### 5. A temporary folder lookup failure silently starts a folderless chat

The app fetches agent availability and project folders together. It converts every folder error to the same value used for older bridges that lack folder support. If the agent list succeeds, tapping an agent skips the folder picker. The user can send a coding task without realizing the agent has no project files. This finding follows from the two UI branches. [Folder loading](../App.tsx#L139) · [Agent selection](../src/Home.tsx#L144)

**Fix and test.** Use the bridge’s advertised capabilities to recognize older versions. For a bridge that supports folders, offer a retry on lookup failure and keep “just chat” an explicit choice. Test a successful agent lookup alongside a timed-out folder lookup.

### 6. Reopening from History bypasses the 50-session limit

Creating a session enforces the cap. Reopening one clears its archive timestamp directly. I created 51 sessions on an in-memory bridge and observed 50 open and one archived. Restoring the archived session left all 51 open. Manual archiving likewise skips the 200-entry History check. [Capacity enforcement](../bridge_ex/lib/tiny_axe/sessions.ex#L128) · [Archive and restore dispatch](../bridge_ex/lib/tiny_axe/router.ex#L88)

**Fix and test.** Route creation, archiving, and reopening through the session manager so it enforces both limits on each transition. Test reopening at 50 open sessions and manually archiving at 200 history entries. Verify a running session stays open.

## Verification

TypeScript passed. All 114 automated tests passed on the reviewed checkout: 24 Node tests, 69 Elixir bridge tests, 5 relay tests, and 16 Playwright browser tests. The focused checks above used test agents, isolated databases, and a simulated network handoff. Native iPhone behavior and live provider accounts were outside this review.
