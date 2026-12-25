# Signed distribution and updates

The user runs Firefox on Linux and Windows. The repository and binary downloads are public. Use the [release procedure](../docs/github-releases.md) for operational steps. A spec change or merge alone must never sign or publish a release.

## REL-001 Candidate

For a new release, use a unique increasing `vX.Y.Z` on the current `master` commit. Preserve `usable-multi-account-containers@goldrobot`. Inject the version and GitHub update URL into the staged manifest. Package only the approved extension files. Leave the development manifest and package version alone.

**Given** a newer tag, **when** building the release candidate twice from the same commit, **then** the contents must agree and the development sources must be unchanged.

Checks · [test_numeric_version_order](../tests/release/test_release.py) · [test_reject_ambiguous_tags](../tests/release/test_release.py) · [test_release_build_preserves_development_files](../tests/release/test_release.py)

## REL-002 Signing and publication

Verify the candidate on Linux and Windows. Isolate Mozilla unlisted signing credentials in the protected signing job. Check the signed payload against the reviewed candidate, allowing equivalent manifest serialization and the signature files. Require Firefox signed install, file upgrade and Firefox priority checks before publication. Publish the signed XPI and `updates.json` together. Verify the public downloads.

**Given** a signed package whose extension code changed after verification, **when** preparing the update feed, **then** reject it before publication.

Checks · [test_unsigned_or_changed_payload_cannot_create_a_feed](../tests/release/test_release.py) · [test_manifest_reserialization_keeps_equivalent_json_only](../tests/release/test_release.py) · [check_install](../tests/browser/signed_install.py) · [run](../tests/browser/firefox_priority.py)

## REL-003 Automatic updates

The public feed must identify the signed version, version-specific HTTPS asset and SHA-256. Firefox must update from the preceding signed release on both operating systems without a sync service. Exercise enabled and inactive assignments separately in disposable profiles and verify persistence after restart.

**Given** a previous installation with a saved rule, **when** Firefox checks the public feed, **then** the installed, active add-on matches the published bytes and version and the rule retains its target and state after restart.

**Given** one limited and one unrestricted container on 0.2.7, **when** Firefox updates to 0.2.8 and restarts, **then** the checkbox values stay attached to their original containers. For an unmatched site the offline tester keeps the unrestricted source and sends the limited source to No Container.

**Given** existing container limits in 0.2.8, **when** Firefox updates to 0.2.9 and restarts, **then** the actual toolbar must list each available identity with its stored limit and a working new-tab control. Verify both enabled and inactive assignment cases.

Checks · [test_feed_uses_versioned_link_and_download_digest](../tests/release/test_release.py) · [background_update](../tests/browser/upgrade.py) · [check_package](../tests/browser/upgrade.py) · [check_limits](../tests/browser/signed_install.py) · [toolbar_limits](../tests/browser/signed_install.py) · [container_actions](../tests/browser/popup_loading.py)

The [release workflow](../.github/workflows/firefox-release.yml) uses the [upgrade workflow](../.github/workflows/firefox-upgrade.yml) after publication. A failing live check leaves the release available. Report that state and investigate before taking further release action. Clicking a web link to an XPI exercises [tab behavior](tabs.md), a separate test from installing an update.

## REL-004 Firefox trial evidence

Run the immediate and ready-source priority cases in separate disposable profiles on both systems. Retain the nine-second tab deadline, the independent document and foreground checks, the observation interval and the network audit. A recognized Firefox cancellation permits the trial to continue collecting evidence. Any other navigation error fails immediately.

**Given** a fresh launch, replacement or restart, **when** starting Firefox on Windows, **then** use separate temporary files outside the profile for the child's standard output and error. Disable extra Firefox logging in the child. Close the parent handles immediately after spawning, remove the files after exit or failed launch and never publish their contents. Preserve the launcher's sanitized diagnostics. Linux continues to use the null device.

**Given** a Firefox launch, **when** the WebDriver port appears, **then** wait two seconds once before connecting on Windows, including replacements and restarts. Connect immediately on Linux. For fresh profiles require a readable, complete blank document and the same first tab ID before setup. Never substitute another tab.

**Given** an empty tree or a null first ID on a fresh Windows launch, **when** the ID remains unavailable after a half-second confirmation window, **then** require a clean exit before relaunching and allow at most five processes in total. Record the initial and final states, sample count, attempt, elapsed time and outcome on standard error. Fail on exhaustion. Malformed replies, command errors, unreadable documents, changed tabs and functional failures cannot trigger a relaunch.

**Given** a restart check, **when** Windows is slow to expose its first ID, **then** keep the same session, process and profile for the existing 15-second wait. Verify a readable, complete document without navigating away from a restored page. Linux and restart checks always use a single launch.

**Given** a confirmed missing first ID, **when** inspecting the browser window, **then** retain only fixed boolean or unknown values for frame and document attachment, content process and related signals. The observation cannot supply a tab or change the readiness decision. A lost connection or socket timeout fails the trial.

**Given** a completed startup attempt or failure, **when** reporting reliability, **then** count each session once. Separate first-launch failures, actual replacement processes, recoveries, connection errors, exhausted recovery and terminal failures. Count fresh sessions and restarts separately.

**Given** a manual request to compare Windows startup delays, **when** running the [diagnostic](../.github/workflows/firefox-startup.yml), **then** compare zero and two seconds with balanced order, disposable profiles and the same launcher. Retain all errors. Keep the experiment out of routine CI and publication.

**Given** a failed browser trial, **when** CI reports the failure, **then** identify the phase and last command and retain bounded, sanitized trial evidence. Keep the failing result even if the observer is unavailable. Omit raw addresses, headers, credentials, cookies and profile data.

**Given** a real assigned redirect, **when** the final page appears, **then** require the original GET, the expected Firefox 302 and the landing GET in their respective containers with the correct proxy responses. Reject missing, extra or reversed hops.

**Given** the Sync download trial, **when** Firefox completes a download, **then** read the same passive observer immediately and poll only missing evidence at 10 ms intervals for at most one second per download, including WebDriver reads. Register before the positive control and require that control before applying the incoming revision. Reject malformed, duplicate, wrong-tab or wrong-store records and command errors immediately. An unrelated URL cannot satisfy either check. Report the phase, outcome, read count and elapsed time without request details. Never replay a download or revision.

Checks · [test_only_known_navigation_aborts](../tests/browser/test_trials.py) · [test_unrelated_driver_errors_fail_immediately](../tests/browser/test_trials.py) · [test_ready_source_and_immediate_navigation](../tests/browser/test_trials.py) · [test_native_variants_check_both_destinations](../tests/browser/test_trials.py) · [test_failure_evidence_is_bounded_and_redacted](../tests/browser/test_trials.py) · [test_tab_failure_keeps_evidence_and_deadline](../tests/browser/test_trials.py) · [test_startup_setup_and_navigation_are_distinct](../tests/browser/test_trials.py) · [test_ci_keeps_a_failed_trial_and_runs_the_rest_once](../tests/browser/test_trials.py) · [test_interrupted_account_source_needs_independent_proof](../tests/browser/test_trials.py) · [test_delayed_abort_is_observed_without_resending_navigation](../tests/browser/test_trials.py) · [test_redirect_milestones](../tests/browser/test_trials.py) · [check_redirect](../tests/browser/scenarios.py) · [test_fresh_launch_checks_document_without_fixed_delay](../tests/browser/test_startup.py) · [test_transient_empty_and_null_are_distinct](../tests/browser/test_startup.py) · [test_persistent_miss_recovers_before_setup_once](../tests/browser/test_startup.py) · [test_five_misses_stop_the_trial](../tests/browser/test_startup.py) · [test_restart_waits_without_relaunching](../tests/browser/test_startup.py) · [test_document_must_be_readable_and_stable](../tests/browser/test_startup.py) · [test_invalid_replies_and_command_errors_never_relaunch](../tests/browser/test_startup.py) · [test_failure_after_setup_never_relaunches](../tests/browser/test_startup.py) · [test_bad_exit_never_starts_another_process](../tests/browser/test_startup.py) · [test_session_failure_keeps_startup_evidence](../tests/browser/test_startup.py) · [test_windows_output_is_disposable_per_process](../tests/browser/test_startup.py) · [test_windows_output_cleanup_on_error](../tests/browser/test_startup.py) · [test_linux_keeps_null_output](../tests/browser/test_startup.py) · [test_windows_pause_follows_port_and_precedes_each_connection](../tests/browser/test_startup.py) · [test_only_confirmed_misses_collect_sanitized_window_state](../tests/browser/test_startup.py) · [test_unavailable_observer_never_supplies_a_tab](../tests/browser/test_startup.py) · [test_connection_errors_are_terminal_and_separate](../tests/browser/test_startup.py) · [test_spawn_failure_does_not_count_an_unstarted_replacement](../tests/browser/test_startup.py) · [test_reliability_counts_sessions_replacements_and_exhaustion](../tests/browser/test_startup.py) · [test_comparison_is_manual_read_only_and_bounded](../tests/browser/test_startup_comparison.py) · [test_order_is_balanced_in_every_block](../tests/browser/test_startup_comparison.py) · [test_comparison_applies_one_pause_and_restores_the_launcher](../tests/browser/test_startup_comparison.py) · [test_comparison_retains_errors_and_finishes_the_pair](../tests/browser/test_startup_comparison.py) · [test_control_needs_its_own_callback](../tests/browser/test_sync_download.py) · [test_missing_or_unrelated_expires](../tests/browser/test_sync_download.py) · [test_invalid_evidence_fails_immediately](../tests/browser/test_sync_download.py) · [test_each_download_has_its_own_deadline](../tests/browser/test_sync_download.py) · [test_late_reply_cannot_extend_deadline](../tests/browser/test_sync_download.py) · [test_command_failure_is_terminal](../tests/browser/test_sync_download.py)
