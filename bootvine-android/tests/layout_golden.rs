#![forbid(unsafe_code)]

use std::{env, fmt::Write as _, fs, path::Path};

use bootvine_android::android_config::compute_effective_columns;
use bootvine_screen::layout_parity::{
    FailureWidthInput, classify_journal_line, compute_failure_column_widths, compute_heights_share,
    compute_time_axis,
};

fn write_json_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn append_heights_share(out: &mut String) {
    let cases: &[(u16, u16, u16, u16, bool)] = &[
        (30, 10, 4, 8, false),
        (30, 10, 4, 8, true),
        (24, 20, 6, 8, false),
        (24, 20, 6, 8, true),
        (16, 15, 8, 8, true),
        (12, 10, 5, 5, false),
        (12, 10, 5, 5, true),
        (8, 20, 5, 5, false),
        (8, 20, 5, 5, true),
        (6, 10, 3, 4, true),
        (3, 10, 3, 4, true),
        (20, 5, 0, 10, false),
        (20, 5, 0, 10, true),
    ];
    out.push_str("  \"heights_share\": [\n");
    for (idx, &(free, tree_need, failures_need, timeline_need, pin_timeline)) in
        cases.iter().enumerate()
    {
        let got =
            compute_heights_share(free, tree_need, failures_need, timeline_need, pin_timeline);
        let comma = if idx + 1 < cases.len() { "," } else { "" };
        let _ = writeln!(
            out,
            "    {{\"input\":{{\"free\":{free},\"tree_need\":{tree_need},\"failures_need\":{failures_need},\"timeline_need\":{timeline_need},\"pin_timeline\":{pin_timeline}}},\"expected\":{{\"tree\":{},\"failures\":{},\"timeline\":{}}}}}{comma}",
            got.tree, got.failures, got.timeline
        );
    }
    out.push_str("  ],\n");
}

fn append_time_axis(out: &mut String) {
    let cases: &[(u64, u16)] = &[
        (0, 45),
        (5, 45),
        (18, 45),
        (25, 27),
        (45, 45),
        (95, 45),
        (180, 45),
        (420, 45),
        (900, 45),
        (2400, 45),
        (5000, 45),
        (15000, 36),
        (40000, 18),
        (72, 9),
        (72, 90),
    ];
    out.push_str("  \"time_axis\": [\n");
    for (idx, &(now_secs, bar_cols)) in cases.iter().enumerate() {
        let got = compute_time_axis(now_secs, bar_cols);
        let comma = if idx + 1 < cases.len() { "," } else { "" };
        let _ = writeln!(
            out,
            "    {{\"input\":{{\"now_secs\":{now_secs},\"bar_cols\":{bar_cols}}},\"expected\":{{\"step_secs\":{},\"span_secs\":{}}}}}{comma}",
            got.step_secs, got.span_secs
        );
    }
    out.push_str("  ],\n");
}

fn append_journal_classification(out: &mut String) {
    let cases: &[(&str, &str)] = &[
        ("ERROR! Failed to mount /vendor", "other"),
        ("[WARN] thermal zone degraded", "other"),
        ("<CRIT> watchdog tripped", "other"),
        ("error: missing property", "warning"),
        ("WARN retrying in 5s", "other"),
        ("warn lower-case needs delimiter", "other"),
        ("FATAL:", "warning"),
        ("   ERROR: trailing content missing no", "other"),
        ("plain daemon message", "error"),
        ("plain daemon message", "warning"),
        ("plain daemon message", "other"),
    ];
    out.push_str("  \"journal_classification\": [\n");
    for (idx, &(text, reported)) in cases.iter().enumerate() {
        let got = classify_journal_line(text, reported);
        let comma = if idx + 1 < cases.len() { "," } else { "" };
        out.push_str("    {\"input\":{\"text\":");
        write_json_str(out, text);
        out.push_str(",\"reported\":");
        write_json_str(out, reported);
        out.push_str("},\"expected\":{\"severity\":");
        write_json_str(out, got.severity);
        out.push_str(",\"text\":");
        write_json_str(out, &got.text);
        let _ = writeln!(out, "}}}}{comma}");
    }
    out.push_str("  ],\n");
}

fn append_failure_column_widths(out: &mut String) {
    let logs_err: &[(&str, &str)] = &[
        ("starting daemon", "other"),
        ("WARN: slow init", "warning"),
        ("[ERROR] Failed to bind control socket", "other"),
    ];
    let logs_warn: &[(&str, &str)] = &[("WARN: retrying sensor probe", "other")];
    let item_explained_a = FailureWidthInput {
        label: "vendor.qti.media",
        reason: "exit code 1",
        journal_unreadable: false,
        logs: logs_err,
    };
    let item_explained_b = FailureWidthInput {
        label: "wifisar",
        reason: "timeout",
        journal_unreadable: false,
        logs: logs_warn,
    };
    let item_unreadable = FailureWidthInput {
        label: "keystore2",
        reason: "exit status 2",
        journal_unreadable: true,
        logs: &[],
    };
    let item_unexplained = FailureWidthInput {
        label: "very_long_daemon_name",
        reason: "",
        journal_unreadable: false,
        logs: &[],
    };
    let cases: &[(&str, &[FailureWidthInput<'_>], u16)] = &[
        (
            "wide_explained_with_reason",
            &[item_explained_a, item_explained_b],
            100,
        ),
        (
            "medium_explained_drops_reason",
            &[item_explained_a, item_explained_b],
            42,
        ),
        ("narrow_reserves_telling", &[item_explained_a], 24),
        ("very_narrow_label_only", &[item_explained_a], 10),
        ("tiny_marker_only", &[item_explained_a], 2),
        ("zero_width", &[item_explained_a], 0),
        ("unreadable_journal_wide", &[item_unreadable], 80),
        ("unexplained_no_telling", &[item_unexplained], 30),
    ];
    out.push_str("  \"failure_column_widths\": [\n");
    for (idx, &(case_name, items, width)) in cases.iter().enumerate() {
        let got = compute_failure_column_widths(items, width);
        let comma = if idx + 1 < cases.len() { "," } else { "" };
        out.push_str("    {\"case\":");
        write_json_str(out, case_name);
        let _ = write!(out, ",\"width\":{width},\"items\":[");
        for (item_idx, item) in items.iter().enumerate() {
            let item_comma = if item_idx + 1 < items.len() { "," } else { "" };
            out.push_str("{\"label\":");
            write_json_str(out, item.label);
            out.push_str(",\"reason\":");
            write_json_str(out, item.reason);
            let _ = write!(
                out,
                ",\"journal_unreadable\":{},\"logs\":[",
                item.journal_unreadable
            );
            for (log_idx, &(ltext, lsev)) in item.logs.iter().enumerate() {
                let log_comma = if log_idx + 1 < item.logs.len() {
                    ","
                } else {
                    ""
                };
                out.push_str("{\"text\":");
                write_json_str(out, ltext);
                out.push_str(",\"severity\":");
                write_json_str(out, lsev);
                let _ = write!(out, "}}{log_comma}");
            }
            let _ = write!(out, "]}}{item_comma}");
        }
        let _ = writeln!(
            out,
            "],\"expected\":{{\"marker\":{},\"label\":{},\"telling\":{},\"reason\":{}}}}}{comma}",
            got.marker, got.label, got.telling, got.reason
        );
    }
    out.push_str("  ],\n");
}

fn append_effective_columns(out: &mut String) {
    let cases: &[(u32, u32, u16)] = &[
        (1080, 2376, 68),
        (1440, 3168, 68),
        (1220, 2712, 72),
        (1800, 1920, 68),
        (2560, 1600, 68),
        (3008, 2128, 72),
        (2376, 1080, 68),
        (3168, 1440, 80),
        (1920, 1080, 128),
        (1080, 2376, 20),
        (1080, 2376, 200),
        (0, 0, 68),
    ];
    out.push_str("  \"effective_columns\": [\n");
    for (idx, &(width, height, target_cols)) in cases.iter().enumerate() {
        let got = compute_effective_columns(width, height, target_cols);
        let comma = if idx + 1 < cases.len() { "," } else { "" };
        let _ = writeln!(
            out,
            "    {{\"input\":{{\"width\":{width},\"height\":{height},\"target_cols\":{target_cols}}},\"expected\":{got}}}{comma}"
        );
    }
    out.push_str("  ]\n");
}

fn build_golden_json() -> String {
    let mut out = String::from("{\n  \"schema\": 1,\n");
    append_heights_share(&mut out);
    append_time_axis(&mut out);
    append_journal_classification(&mut out);
    append_failure_column_widths(&mut out);
    append_effective_columns(&mut out);
    out.push_str("}\n");
    out
}

#[test]
fn layout_algorithms_match_golden_json_fixture() {
    let generated = build_golden_json();

    if let Ok(export_path) = env::var("BOOTVINE_EXPORT_GOLDEN_JSON")
        && !export_path.trim().is_empty()
    {
        let p = Path::new(&export_path);
        if let Some(parent) = p.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).expect("create golden export parent directory");
        }
        fs::write(p, generated.as_bytes()).expect("write BOOTVINE_EXPORT_GOLDEN_JSON");
    }

    let fixture_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("workspace root")
        .join("scripts/fixtures/rust-layout-golden.json");

    if env::var("BOOTVINE_UPDATE_GOLDEN").as_deref() == Ok("1") {
        if let Some(parent) = fixture_path.parent() {
            fs::create_dir_all(parent).expect("create fixture parent directory");
        }
        fs::write(&fixture_path, generated.as_bytes()).expect("write rust-layout-golden.json");
        return;
    }

    let expected = fs::read_to_string(&fixture_path).expect(
        "scripts/fixtures/rust-layout-golden.json must exist; run BOOTVINE_UPDATE_GOLDEN=1 cargo test -p bootvine-android --test layout_golden",
    );
    assert_eq!(
        generated, expected,
        "Rust layout golden vectors drifted from scripts/fixtures/rust-layout-golden.json"
    );
}
