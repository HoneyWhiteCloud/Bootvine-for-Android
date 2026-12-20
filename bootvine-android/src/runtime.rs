mod live_boot;
mod renderer;
mod replay;
mod surface_host;
#[cfg(test)]
mod tests;
mod watchers;

use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

use bootvine_android::{
    android_config::{
        DEFAULT_CMD_TIMEOUT, FullAndroidConfig, decode_utf8_lenient, run_command_with_timeout,
    },
    boot_events::{
        decode_utf8_lines, extract_boot_origin_with_options, supplement_props_from_partitions,
    },
    monotonic_clock::monotonic_now,
    synthesizer::SynthesizerOptions,
};
use bootvine_screen::boot_model::{BootChange, BootState, boot_origin::BootOrigin};

pub(super) use self::{
    live_boot::run_live_boot,
    replay::{dump_text_snapshot, emit_boot_report_json, run_preview},
};
#[cfg(test)]
use self::{
    live_boot::{
        StageTwoPropPollMode, SurfaceWait, decide_stage_two_prop_poll, is_bootanim_exited_in_props,
        is_bootanim_started_or_finished_in_props, is_sys_boot_completed_in_props,
        is_zygote_running_in_props, should_exit_after_boot_finished,
        should_exit_live_loop_after_render, should_persist_live_report,
        wait_for_surfaceflinger_ready_with,
    },
    renderer::{
        CachedRenderState, advance_frame_deadline, glyphs_for, render_frame_buffer,
        should_send_frame_packet,
    },
    replay::{
        build_reconstructed_report_json, collect_recorded_boot_events, preview_wall_clock_limit,
        pump_preview_events, resolve_dump_text_dimensions,
    },
    surface_host::{
        SurfaceBootState, SurfaceHostProcess, ZygoteRuntimeEnv, await_surface_handshake,
        build_surface_host_command, is_matching_running_zygote, parse_grid_handshake,
        parse_init_environ_exports, parse_state_line, parse_zygote_rc_setenv,
        sanitize_preload_entries, set_fd_nonblocking, spawn_surface_stdout_reader,
    },
    watchers::{
        MAX_STREAM_LINE_BYTES, SingleInstanceGuard, VendorProbeCursor, bounded_live_event_channel,
        poll_incremental_file, read_bounded_line, read_logcat_stream_with_clock,
    },
};

const LIVE_REPORT_PATH: &str = "/dev/bootvine-report.json";
const INSTANCE_LOCK_PATH: &str = "/dev/.bootvine.flock";
const INSTANCE_PID_PATH: &str = "/dev/bootvine.pid";

pub(super) fn apply_state_change(
    state: &mut BootState,
    state_generation: &mut u64,
    change: BootChange,
) {
    state.apply(change);
    *state_generation = state_generation.checked_add(1).unwrap_or(1);
}

fn build_synth_options(cfg: &FullAndroidConfig) -> SynthesizerOptions {
    let mut opts = SynthesizerOptions {
        show_root_modules: cfg.android.origin.show_root_modules,
        ..SynthesizerOptions::default()
    };
    opts.extra_daemons = cfg
        .android
        .extra_daemons
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    opts.ignored_failures = cfg
        .android
        .ignored_failures
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    opts
}

const fn boot_event_window(cfg: &FullAndroidConfig) -> Duration {
    Duration::from_secs(cfg.android.max_live_seconds)
}

fn read_text_lenient(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| decode_utf8_lenient(&bytes))
}

fn read_recorded_log_text(path: &Path, is_live_root: bool) -> Option<String> {
    read_text_lenient(path).filter(|s| !is_live_root || !s.trim().is_empty())
}

fn run_command_stdout(program: &str, args: &[&str]) -> String {
    run_command_with_timeout(program, args, DEFAULT_CMD_TIMEOUT)
        .map_or_else(String::new, |out| decode_utf8_lines(&out.stdout))
}

fn log_live_milestone(message: &str) {
    let now = monotonic_now();
    let secs = now.as_secs();
    let millis = now.subsec_millis();
    eprintln!("[bootvine {secs}.{millis:03}s] {message}");
}

fn read_origin_from_system(props_text: &str, cfg: &FullAndroidConfig) -> BootOrigin {
    let uname = run_command_stdout("/system/bin/uname", &["-r"]);
    let effective_props = supplement_props_from_partitions(props_text);
    extract_boot_origin_with_options(&effective_props, uname.trim(), &cfg.android.origin)
}

fn is_sys_boot_completed() -> bool {
    if run_command_stdout("/system/bin/getprop", &["sys.boot_completed"]).trim() == "1" {
        return true;
    }
    run_command_stdout("/system/bin/getprop", &["dev.bootcomplete"]).trim() == "1"
        && run_command_stdout("/system/bin/getprop", &["service.bootanim.exit"]).trim() == "1"
}

fn read_kernel_boot_id_for(root_prefix: &Path) -> String {
    let path = if root_prefix == Path::new("/") {
        PathBuf::from("/proc/sys/kernel/random/boot_id")
    } else {
        root_prefix.join("proc/sys/kernel/random/boot_id")
    };
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_owned())
}
