package com.manao.poc4.run;

import static org.assertj.core.api.Assertions.assertThat;

import com.manao.poc4.kubernetes.JobCoordinator;
import com.manao.poc4.persistence.RunState;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

class RunStateReducerTest {
    @Test
    void startingProgressesToRunningAndTerminalStates() {
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.JOB_STARTED))
            .contains(new RunStateReducer.Outcome(RunState.RUNNING, null));
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.START_FAILED))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "START_FAILED"));
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.USER_STOP_REQUESTED))
            .contains(new RunStateReducer.Outcome(RunState.STOPPING, null));
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.RECOVERY_ENTERED))
            .contains(new RunStateReducer.Outcome(RunState.RECOVERING, null));
    }

    @Test
    void runningSettlesToEveryTerminalState() {
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.JOB_SUCCEEDED))
            .contains(new RunStateReducer.Outcome(RunState.SUCCEEDED, "BUILD_SUCCEEDED"));
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.JOB_FAILED))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "BUILD_FAILED"));
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.JOB_DEADLINE_EXCEEDED))
            .contains(new RunStateReducer.Outcome(RunState.TIMED_OUT, "TIME_LIMIT_EXCEEDED"));
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.USER_STOP_REQUESTED))
            .contains(new RunStateReducer.Outcome(RunState.STOPPING, null));
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.RECOVERY_ENTERED))
            .contains(new RunStateReducer.Outcome(RunState.RECOVERING, null));
    }

    @Test
    void stoppingConfirmsAsCancelledAndStaysLockedUntilConfirmation() {
        assertThat(RunStateReducer.reduce(RunState.STOPPING, RunStateReducer.Event.STOP_CONFIRMED))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "USER_STOPPED"));
        assertThat(RunStateReducer.reduce(RunState.STOPPING, RunStateReducer.Event.RECOVERY_ENTERED))
            .contains(new RunStateReducer.Outcome(RunState.RECOVERING, null));
        assertThat(RunStateReducer.reduce(RunState.STOPPING, RunStateReducer.Event.JOB_SUCCEEDED)).isEmpty();
    }

    @Test
    void recoveringSettlesFromJobFactsOrFailClosed() {
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.JOB_STARTED))
            .contains(new RunStateReducer.Outcome(RunState.RUNNING, null));
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.JOB_SUCCEEDED))
            .contains(new RunStateReducer.Outcome(RunState.SUCCEEDED, "BUILD_SUCCEEDED"));
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.JOB_FAILED))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "BUILD_FAILED"));
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.JOB_DEADLINE_EXCEEDED))
            .contains(new RunStateReducer.Outcome(RunState.TIMED_OUT, "TIME_LIMIT_EXCEEDED"));
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.STOP_CONFIRMED))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "USER_STOPPED"));
        assertThat(RunStateReducer.reduce(RunState.RECOVERING, RunStateReducer.Event.RECOVERY_FAILED_MISMATCH))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "RECOVERY_FAILED"));
    }

    @Test
    void terminalStatesNeverTransition() {
        for (RunState terminal : java.util.List.of(RunState.SUCCEEDED, RunState.FAILED,
            RunState.CANCELLED, RunState.TIMED_OUT)) {
            for (RunStateReducer.Event event : RunStateReducer.Event.values()) {
                assertThat(RunStateReducer.reduce(terminal, event)).isEmpty();
            }
        }
    }

    @Test
    void lockingStatesRejectPrematureSettlement() {
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.JOB_SUCCEEDED)).isEmpty();
        assertThat(RunStateReducer.reduce(RunState.STARTING, RunStateReducer.Event.JOB_FAILED)).isEmpty();
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.START_FAILED)).isEmpty();
        assertThat(RunStateReducer.reduce(RunState.RUNNING, RunStateReducer.Event.STOP_CONFIRMED)).isEmpty();
    }

    @Test
    void reasonMatchesStateContract() {
        for (RunStateReducer.Event event : RunStateReducer.Event.values()) {
            Optional<RunStateReducer.Outcome> outcome = RunStateReducer.reduce(RunState.RUNNING, event);
            outcome.ifPresent(value -> {
                if (RunStateReducer.isTerminal(value.state())) {
                    assertThat(value.terminationReason()).isNotNull();
                } else {
                    assertThat(value.terminationReason()).isNull();
                }
            });
        }
    }

    @Test
    void aTerminatedServiceRunWithOnlyAStaleReadyReceiptHonorsTheStopIntent() {
        com.manao.poc4.kubernetes.JobCoordinator.JobFacts terminated =
            new com.manao.poc4.kubernetes.JobCoordinator.JobFacts(false, false, false, false, 143,
                "pod-1", "uid-1", false, true);
        // The supervisor never wrote EXITED (hard kill): a stale READY receipt is all that exists.
        RunExecutionReceipt staleReady = RunExecutionReceipt.parse(
            "protocol=1\nprojectId=p1\nrunId=r1\npodUid=uid-1\nstate=READY\n"
                + "firstReadyAt=2026-09-21T10:05:00Z\nexpiresAt=2026-09-21T12:05:00Z\nreason=\n");
        // With a persisted stop intent the run is a user stop, not an unexpected application exit.
        assertThat(RunStateReducer.settleOutcome(true, true, true, terminated, staleReady))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "USER_STOPPED"));
        // Without one it stays an unexpected exit.
        assertThat(RunStateReducer.settleOutcome(true, false, true, terminated, staleReady))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "APPLICATION_EXITED"));
    }

    @ParameterizedTest
    @EnumSource(value = RunState.class, names = {"STOPPING", "RECOVERING"})
    void stopConfirmationUsesThePersistedTeamIntent(RunState state) {
        assertThat(RunStateReducer.reduce(state, RunStateReducer.Event.STOP_CONFIRMED, "TEAM_DISBANDED"))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "TEAM_DISBANDED"));
    }

    @Test
    void missingJobHonorsThePersistedTeamIntent() {
        assertThat(RunStateReducer.settleOutcome(false, true, "TEAM_DISBANDED", false, null, null))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "TEAM_DISBANDED"));
    }

    @Test
    void terminatedServiceWithoutAReceiptHonorsThePersistedTeamIntent() {
        JobCoordinator.JobFacts terminated =
            new JobCoordinator.JobFacts(false, false, false, false, 143, "pod-1", "uid-1", false, true);
        assertThat(RunStateReducer.settleOutcome(true, true, "TEAM_DISBANDED", false, terminated, null))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "TEAM_DISBANDED"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"READY", "CLAIMED"})
    void staleReceiptAndTerminatedServiceHonorThePersistedTeamIntent(String state) {
        JobCoordinator.JobFacts terminated =
            new JobCoordinator.JobFacts(false, false, false, false, 143, "pod-1", "uid-1", false, true);
        String lifetime = state.equals("READY")
            ? "firstReadyAt=2026-09-21T10:05:00Z\nexpiresAt=2026-09-21T12:05:00Z\n" : "";
        RunExecutionReceipt stale = RunExecutionReceipt.parse(
            "protocol=1\nprojectId=p1\nrunId=r1\npodUid=uid-1\nstate=" + state + "\n" + lifetime + "reason=\n");

        assertThat(RunStateReducer.settleOutcome(true, true, "TEAM_DISBANDED", false, terminated, stale))
            .contains(new RunStateReducer.Outcome(RunState.CANCELLED, "TEAM_DISBANDED"));
    }

    @Test
    void anUnexpectedExitReceiptStillFailsAfterATeamStopIsRequested() {
        JobCoordinator.JobFacts terminated =
            new JobCoordinator.JobFacts(false, false, true, false, 1, "pod-1", "uid-1", false, true);
        RunExecutionReceipt exited = RunExecutionReceipt.parse(
            "protocol=1\nprojectId=p1\nrunId=r1\npodUid=uid-1\nstate=EXITED\nreason=APPLICATION_EXITED\n");

        assertThat(RunStateReducer.settleOutcome(true, true, "TEAM_DISBANDED", false, terminated, exited))
            .contains(new RunStateReducer.Outcome(RunState.FAILED, "APPLICATION_EXITED"));
    }
}
