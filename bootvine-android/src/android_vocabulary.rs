use bootvine_screen::boot_model::ManagerVocabulary;

pub const EARLY_MOUNT_TARGET: &str = "early-mount.target";
pub const POST_FS_DATA_TARGET: &str = "post-fs-data.target";
pub const KSU_MODULES_TARGET: &str = "ksu-modules.target";
pub const NATIVE_CORE_TARGET: &str = "native-core.target";

pub const PHASE_100_TARGET: &str = "phase-100.target";
pub const PHASE_200_TARGET: &str = "phase-200.target";
pub const PHASE_500_TARGET: &str = "phase-500.target";
pub const PHASE_550_TARGET: &str = "phase-550.target";
pub const PHASE_600_TARGET: &str = "phase-600.target";
pub const PHASE_1000_TARGET: &str = "boot-done.target";

pub const STAGE_ONE_MILESTONES: [(&str, &str); 4] = [
    (EARLY_MOUNT_TARGET, "Early Mount & Kernel Modules"),
    (POST_FS_DATA_TARGET, "Data Decryption & Restorecon"),
    (KSU_MODULES_TARGET, "Root Hooks & Module Scripts"),
    (NATIVE_CORE_TARGET, "SurfaceFlinger & Zygote"),
];

pub const STAGE_TWO_MILESTONES: [(&str, &str); 6] = [
    (PHASE_100_TARGET, "Bootstrap & Package Manager"),
    (PHASE_200_TARGET, "Core & System Services"),
    (PHASE_500_TARGET, "System & Window Manager Ready"),
    (PHASE_550_TARGET, "Activity Manager & Network Ready"),
    (PHASE_600_TARGET, "Persistent Apps & Launcher"),
    (PHASE_1000_TARGET, "Android Boot Completed"),
];

#[must_use]
pub fn android_vocabulary() -> ManagerVocabulary {
    let host_milestones = STAGE_ONE_MILESTONES
        .into_iter()
        .chain(STAGE_TWO_MILESTONES)
        .map(|(name, _)| name.to_owned())
        .collect();
    ManagerVocabulary {
        host_milestones,
        shutdown_milestones: vec!["shutdown.target".to_owned()],
        handoff_unit: "surfaceflinger.service".to_owned(),
        shell_units: Vec::new(),
        shutdown_successor: "reboot".to_owned(),
    }
}

const STRIPPED_UNIT_SUFFIXES: [&str; 5] = [".service", ".mount", ".target", ".socket", ".apex"];

#[must_use]
pub fn clean_android_service_label(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('.');
    let without_unit = STRIPPED_UNIT_SUFFIXES
        .iter()
        .find_map(|suffix| trimmed.strip_suffix(suffix))
        .unwrap_or(trimmed)
        .trim_end_matches('.');
    let without_lifecycle = without_unit
        .strip_suffix("$Lifecycle")
        .or_else(|| without_unit.strip_suffix("$LifeCycle"))
        .unwrap_or(without_unit);
    let base = without_lifecycle
        .rsplit_once('.')
        .filter(|(_, class_name)| !class_name.is_empty())
        .map_or(without_lifecycle, |(_, class_name)| class_name);
    let stripped = base
        .strip_prefix("Start")
        .or_else(|| base.strip_prefix("start"))
        .filter(|rest| rest.chars().next().is_some_and(char::is_uppercase))
        .unwrap_or(base);
    stripped.to_owned()
}

#[must_use]
pub fn target_for_boot_phase(phase_number: u32) -> &'static str {
    match phase_number {
        0..=199 => PHASE_100_TARGET,
        200..=479 => PHASE_200_TARGET,
        480..=549 => PHASE_500_TARGET,
        550..=599 => PHASE_550_TARGET,
        600..=999 => PHASE_600_TARGET,
        1000.. => PHASE_1000_TARGET,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn java_class_names_and_timing_tags_shorten_cleanly() {
        assert_eq!(
            clean_android_service_label("com.android.server.am.ActivityManagerService$Lifecycle"),
            "ActivityManagerService"
        );
        assert_eq!(
            clean_android_service_label("StartPackageManagerService"),
            "PackageManagerService"
        );
        assert_eq!(
            clean_android_service_label("MakeWindowManagerServiceReady"),
            "MakeWindowManagerServiceReady"
        );
        assert_eq!(
            clean_android_service_label("system_server.service"),
            "system_server"
        );
        assert_eq!(clean_android_service_label("foo."), "foo");
        assert_eq!(
            clean_android_service_label("fstab-mountall.mount"),
            "fstab-mountall"
        );
        assert_eq!(clean_android_service_label("com.android.art.apex"), "art");
    }

    #[test]
    fn boot_phase_numbers_map_to_expected_targets() {
        assert_eq!(target_for_boot_phase(100), PHASE_100_TARGET);
        assert_eq!(target_for_boot_phase(200), PHASE_200_TARGET);
        assert_eq!(target_for_boot_phase(480), PHASE_500_TARGET);
        assert_eq!(target_for_boot_phase(520), PHASE_500_TARGET);
        assert_eq!(target_for_boot_phase(550), PHASE_550_TARGET);
        assert_eq!(target_for_boot_phase(600), PHASE_600_TARGET);
        assert_eq!(target_for_boot_phase(1000), PHASE_1000_TARGET);
    }
}
