use std::{fmt::Write as _, time::Duration};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StageId {
    Stage1,
    Stage2,
}

impl StageId {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Stage1 => "stage1",
            Self::Stage2 => "stage2",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureMode {
    LiveTmpfs,
    Reconstructed,
}

impl CaptureMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::LiveTmpfs => "live-tmpfs",
            Self::Reconstructed => "reconstructed",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeSource {
    Kmsg,
    KsudHook,
    Phoenix,
    Bootprof,
    BootKpi,
    EventLog,
    Logcat,
    BoottimeProp,
    Fallback,
}

impl TimeSource {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Kmsg => "kmsg",
            Self::KsudHook => "ksud-kmsg",
            Self::Phoenix => "phoenix",
            Self::Bootprof => "bootprof",
            Self::BootKpi => "boot-kpi",
            Self::EventLog => "boot-progress",
            Self::Logcat => "logcat",
            Self::BoottimeProp => "boottime-prop",
            Self::Fallback => "fallback",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeConfidence {
    Exact,
    Inferred,
    SharedWindow,
    Synthetic,
}

impl TimeConfidence {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Exact => "exact",
            Self::Inferred => "inferred",
            Self::SharedWindow => "shared-window",
            Self::Synthetic => "synthetic",
        }
    }

    #[must_use]
    pub const fn is_reliable_for_ranking(self) -> bool {
        matches!(self, Self::Exact | Self::Inferred)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MilestoneEntry {
    pub id: &'static str,
    pub at_ms: u64,
    pub source: TimeSource,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FailureEntry {
    pub unit: String,
    pub label: String,
    pub stage: StageId,
    pub at_ms: u64,
    pub reason: String,
    pub log_line: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NodeEntry {
    pub unit: String,
    pub label: String,
    pub stage: StageId,
    pub parent: String,
    pub is_root_module: bool,
    pub failed: bool,
    pub started_ms: u64,
    pub finished_ms: u64,
    pub duration_ms: u64,
    pub source: TimeSource,
    pub confidence: TimeConfidence,
    pub failure_reason: Option<String>,
    pub evidence: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub schema_version: u32,
    pub boot_id: String,
    pub capture_mode: CaptureMode,
    pub host: String,
    pub system: String,
    pub kernel: String,
    pub total_ms: u64,
    pub stage1_ms: u64,
    pub stage2_ms: u64,
    pub stage1_units: usize,
    pub stage2_units: usize,
    pub milestones: Vec<MilestoneEntry>,
    pub first_failure: Option<FailureEntry>,
    pub failure_count: usize,
    pub slow_tasks: Vec<NodeEntry>,
    pub nodes: Vec<NodeEntry>,
}

#[must_use]
pub fn duration_to_ms(dur: Duration) -> u64 {
    dur.as_secs()
        .checked_mul(1000)
        .and_then(|s| s.checked_add(u64::from(dur.subsec_millis())))
        .unwrap_or(u64::MAX)
}

#[must_use]
pub fn select_slow_tasks(
    nodes: &[NodeEntry],
    min_duration_ms: u64,
    limit: usize,
) -> Vec<NodeEntry> {
    let mut ranked: Vec<&NodeEntry> = nodes
        .iter()
        .filter(|node| {
            node.confidence.is_reliable_for_ranking() && node.duration_ms >= min_duration_ms
        })
        .collect();
    ranked.sort_by(|left, right| {
        right
            .duration_ms
            .cmp(&left.duration_ms)
            .then_with(|| left.started_ms.cmp(&right.started_ms))
            .then_with(|| left.unit.cmp(&right.unit))
    });
    ranked.truncate(limit);
    ranked.into_iter().cloned().collect()
}

fn push_json_escaped(out: &mut String, input: &str) {
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => {
                let _ = write!(out, "\\u{:04x}", u32::from(c));
            }
            c => out.push(c),
        }
    }
}

fn write_json_string_field(
    out: &mut String,
    indent: &str,
    key: &str,
    value: &str,
    trailing_comma: bool,
) {
    out.push_str(indent);
    out.push('"');
    out.push_str(key);
    out.push_str("\": \"");
    push_json_escaped(out, value);
    out.push('"');
    if trailing_comma {
        out.push(',');
    }
    out.push('\n');
}

fn write_node_json(out: &mut String, node: &NodeEntry) {
    out.push_str("    {\n");
    write_json_string_field(out, "      ", "unit", &node.unit, true);
    write_json_string_field(out, "      ", "label", &node.label, true);
    let _ = writeln!(out, "      \"stage\": \"{}\",", node.stage.as_str());
    write_json_string_field(out, "      ", "parent", &node.parent, true);
    let _ = writeln!(out, "      \"is_root_module\": {},", node.is_root_module);
    let _ = writeln!(out, "      \"failed\": {},", node.failed);
    let _ = writeln!(out, "      \"started_ms\": {},", node.started_ms);
    let _ = writeln!(out, "      \"finished_ms\": {},", node.finished_ms);
    let _ = writeln!(out, "      \"duration_ms\": {},", node.duration_ms);
    let _ = writeln!(out, "      \"source\": \"{}\",", node.source.as_str());
    let _ = writeln!(
        out,
        "      \"confidence\": \"{}\",",
        node.confidence.as_str()
    );
    if let Some(reason) = &node.failure_reason {
        write_json_string_field(out, "      ", "failure_reason", reason, true);
    } else {
        out.push_str("      \"failure_reason\": null,\n");
    }
    write_json_string_field(out, "      ", "evidence", &node.evidence, false);
    out.push_str("    }");
}

fn write_milestones_json(out: &mut String, milestones: &[MilestoneEntry]) {
    out.push_str("  \"milestones\": [");
    if milestones.is_empty() {
        out.push_str("],\n");
        return;
    }
    out.push('\n');
    for (idx, ms) in milestones.iter().enumerate() {
        let comma = if idx + 1 < milestones.len() { "," } else { "" };
        out.push_str("    {\"id\": \"");
        push_json_escaped(out, ms.id);
        let _ = writeln!(
            out,
            "\", \"at_ms\": {}, \"source\": \"{}\"}}{comma}",
            ms.at_ms,
            ms.source.as_str()
        );
    }
    out.push_str("  ],\n");
}

fn write_first_failure_json(out: &mut String, first_failure: Option<&FailureEntry>) {
    let Some(fail) = first_failure else {
        out.push_str("  \"first_failure\": null,\n");
        return;
    };
    out.push_str("  \"first_failure\": {\n");
    write_json_string_field(out, "    ", "unit", &fail.unit, true);
    write_json_string_field(out, "    ", "label", &fail.label, true);
    let _ = writeln!(out, "    \"stage\": \"{}\",", fail.stage.as_str());
    let _ = writeln!(out, "    \"at_ms\": {},", fail.at_ms);
    write_json_string_field(out, "    ", "reason", &fail.reason, true);
    write_json_string_field(out, "    ", "log_line", &fail.log_line, false);
    out.push_str("  },\n");
}

fn write_node_array_json(out: &mut String, key: &str, items: &[NodeEntry], trailing_comma: bool) {
    let _ = write!(out, "  \"{key}\": [");
    if items.is_empty() {
        out.push(']');
        if trailing_comma {
            out.push(',');
        }
        out.push('\n');
        return;
    }
    out.push('\n');
    for (idx, node) in items.iter().enumerate() {
        write_node_json(out, node);
        if idx + 1 < items.len() {
            out.push(',');
        }
        out.push('\n');
    }
    out.push_str("  ]");
    if trailing_comma {
        out.push(',');
    }
    out.push('\n');
}

#[must_use]
pub fn format_snapshot_json(snap: &Snapshot) -> String {
    let extra_bytes = snap
        .nodes
        .len()
        .checked_add(snap.slow_tasks.len())
        .and_then(|count| count.checked_mul(320))
        .unwrap_or(0);
    let mut out = String::with_capacity(4096_usize.checked_add(extra_bytes).unwrap_or(4096));
    out.push_str("{\n");
    let _ = writeln!(out, "  \"schema_version\": {},", snap.schema_version);
    write_json_string_field(&mut out, "  ", "boot_id", &snap.boot_id, true);
    let _ = writeln!(
        out,
        "  \"capture_mode\": \"{}\",",
        snap.capture_mode.as_str()
    );
    write_json_string_field(&mut out, "  ", "host", &snap.host, true);
    write_json_string_field(&mut out, "  ", "system", &snap.system, true);
    write_json_string_field(&mut out, "  ", "kernel", &snap.kernel, true);
    let _ = writeln!(out, "  \"total_ms\": {},", snap.total_ms);
    let _ = writeln!(out, "  \"stage1_ms\": {},", snap.stage1_ms);
    let _ = writeln!(out, "  \"stage2_ms\": {},", snap.stage2_ms);
    let _ = writeln!(out, "  \"stage1_units\": {},", snap.stage1_units);
    let _ = writeln!(out, "  \"stage2_units\": {},", snap.stage2_units);
    write_milestones_json(&mut out, &snap.milestones);
    write_first_failure_json(&mut out, snap.first_failure.as_ref());
    let _ = writeln!(out, "  \"failure_count\": {},", snap.failure_count);
    write_node_array_json(&mut out, "slow_tasks", &snap.slow_tasks, true);
    write_node_array_json(&mut out, "nodes", &snap.nodes, false);
    out.push_str("}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_node(unit: &str, duration_ms: u64, confidence: TimeConfidence) -> NodeEntry {
        NodeEntry {
            unit: unit.to_owned(),
            label: unit.to_owned(),
            stage: StageId::Stage2,
            parent: "phase-100.target".to_owned(),
            is_root_module: confidence == TimeConfidence::SharedWindow,
            failed: false,
            started_ms: 1000,
            finished_ms: 1000 + duration_ms,
            duration_ms,
            source: TimeSource::Logcat,
            confidence,
            failure_reason: None,
            evidence: "sample \"quoted\"\nline".to_owned(),
        }
    }

    #[test]
    fn converts_durations_and_filters_reliable_slow_tasks() {
        assert_eq!(duration_to_ms(Duration::from_millis(12_345)), 12_345);
        assert_eq!(duration_to_ms(Duration::from_secs(0)), 0);

        let nodes = vec![
            sample_node("exact-long.service", 1400, TimeConfidence::Exact),
            sample_node("inferred-mid.service", 650, TimeConfidence::Inferred),
            sample_node("shared-mod.service", 2500, TimeConfidence::SharedWindow),
            sample_node("synthetic-pad.service", 3200, TimeConfidence::Synthetic),
            sample_node("too-short.service", 180, TimeConfidence::Exact),
        ];

        let slow = select_slow_tasks(&nodes, 250, 8);
        let units: Vec<&str> = slow.iter().map(|n| n.unit.as_str()).collect();
        assert_eq!(units, ["exact-long.service", "inferred-mid.service"]);
    }

    #[test]
    fn serializes_snapshot_json_with_escaped_strings() {
        let node = sample_node("pms.service", 1450, TimeConfidence::Exact);
        let snap = Snapshot {
            schema_version: 1,
            boot_id: "boot-123".to_owned(),
            capture_mode: CaptureMode::LiveTmpfs,
            host: "OnePlus 13".to_owned(),
            system: "ColorOS 16".to_owned(),
            kernel: "Linux 6.6".to_owned(),
            total_ms: 17_927,
            stage1_ms: 9_395,
            stage2_ms: 8_532,
            stage1_units: 12,
            stage2_units: 24,
            milestones: vec![MilestoneEntry {
                id: "switch_root",
                at_ms: 9_395,
                source: TimeSource::Phoenix,
            }],
            first_failure: Some(FailureEntry {
                unit: "hal.service".to_owned(),
                label: "hal".to_owned(),
                stage: StageId::Stage1,
                at_ms: 4_100,
                reason: "exited with \"1\"".to_owned(),
                log_line: "line1\nline2".to_owned(),
            }),
            failure_count: 1,
            slow_tasks: vec![node.clone()],
            nodes: vec![node],
        };

        let json = format_snapshot_json(&snap);
        assert!(json.contains("\"schema_version\": 1,"));
        assert!(json.contains("\"capture_mode\": \"live-tmpfs\","));
        assert!(json.contains("\"evidence\": \"sample \\\"quoted\\\"\\nline\""));
        assert!(json.contains("\"reason\": \"exited with \\\"1\\\"\","));
        assert!(json.contains("\"log_line\": \"line1\\nline2\""));
    }
}
