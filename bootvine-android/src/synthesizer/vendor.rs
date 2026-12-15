use std::time::Duration;

use bootvine_screen::boot_model::{BootChange, JobResult};

use super::{AndroidBootSynthesizer, NodeMeta, SynthStage, UnitAnnotation};
use crate::{
    android_vocabulary::{
        EARLY_MOUNT_TARGET, NATIVE_CORE_TARGET, PHASE_100_TARGET, PHASE_550_TARGET,
        PHASE_600_TARGET, POST_FS_DATA_TARGET,
    },
    boot_events::VendorMilestone,
    boot_report::{TimeConfidence, TimeSource},
};

impl AndroidBootSynthesizer {
    pub(super) fn handle_phoenix_stage(&mut self, stage: &str, at: Duration) -> Vec<BootChange> {
        let mapped = match stage {
            "STAGE_NATIVE_INIT_DO_MOUNTALL_START" => Some(VendorMilestone::MountAllStart),
            "STAGE_NATIVE_INIT_DO_MOUNTALL_END" => Some(VendorMilestone::MountAllEnd),
            "STAGE_NATIVE_FSMGR_CHECKFS_START" => Some(VendorMilestone::FsCheckStart),
            "STAGE_NATIVE_FSMGR_CHECKFS_END" => Some(VendorMilestone::FsCheckEnd),
            "STAGE_NATIVE_INIT_COMMAND_RESTORECON_DATA_START" => {
                Some(VendorMilestone::RestoreconDataStart)
            }
            "STAGE_NATIVE_INIT_COMMAND_RESTORECON_DATA_END" => {
                Some(VendorMilestone::RestoreconDataEnd)
            }
            "STAGE_NATIVE_INIT_TRIGGER_POST_FS_DATA" => Some(VendorMilestone::PostFsDataTriggered),
            "STAGE_ANDROID_ZYGOTE_PRELOAD_START" => Some(VendorMilestone::ZygotePreloadStart),
            "STAGE_ANDROID_ZYGOTE_PRELOAD_END" => Some(VendorMilestone::ZygotePreloadEnd),
            "STAGE_ANDROID_ZYGOTE_GC_INIT_START" => Some(VendorMilestone::ZygoteGcInitStart),
            "STAGE_ANDROID_ZYGOTE_GC_INIT_END" => Some(VendorMilestone::ZygoteGcInitEnd),
            "STAGE_ANDROID_SYSTEMSERVER_INIT_START" => Some(VendorMilestone::SystemServerStart),
            "STAGE_ANDROID_PMS_SCAN_START" => Some(VendorMilestone::PmsSystemScanStart),
            "STAGE_ANDROID_PMS_SCAN_END" | "STAGE_ANDROID_PMS_READY" => {
                Some(VendorMilestone::PmsScanEnd)
            }
            "STAGE_ANDROID_AMS_READY" => Some(VendorMilestone::AmsReady),
            "STAGE_ANDROID_AMS_ENABLE_SCREEN" => Some(VendorMilestone::EnableScreen),
            _ => None,
        };
        mapped.map_or_else(Vec::new, |milestone| {
            self.handle_vendor_milestone(milestone, at, TimeSource::Phoenix)
        })
    }

    pub(super) fn handle_vendor_milestone(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Vec<BootChange> {
        if let Some(stage_one_changes) = self.handle_vendor_stage_one(milestone, at, source) {
            return stage_one_changes;
        }
        self.handle_vendor_stage_two(milestone, at, source)
    }

    fn handle_vendor_stage_one(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Option<Vec<BootChange>> {
        if self.stage != SynthStage::StageOneInit {
            return None;
        }
        let src_tag = source.as_str();
        match milestone {
            VendorMilestone::MountAllStart => Some(self.start_child_unit(
                "fstab-mountall.mount",
                "Mount Partitions (fstab)",
                UnitAnnotation::mount(),
                EARLY_MOUNT_TARGET,
                at,
                NodeMeta::new(source, format!("{src_tag}: mount_all start -> end")),
            )),
            VendorMilestone::MountAllEnd => Some(self.complete_exact("fstab-mountall.mount", at)),
            VendorMilestone::FsCheckStart => {
                let parent = if self.nodes.contains_key("fstab-mountall.mount") {
                    "fstab-mountall.mount"
                } else {
                    EARLY_MOUNT_TARGET
                };
                Some(self.start_child_unit(
                    "vold-checkfs.service",
                    "Filesystem Check (vold)",
                    UnitAnnotation::scope("Filesystem integrity check"),
                    parent,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: fsck start -> end")),
                ))
            }
            VendorMilestone::FsCheckEnd => Some(self.complete_exact("vold-checkfs.service", at)),
            VendorMilestone::RestoreconDataStart => {
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.start_child_unit(
                    "restorecon-data.service",
                    "SELinux restorecon /data",
                    UnitAnnotation::scope("SELinux /data context relabel"),
                    POST_FS_DATA_TARGET,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: restorecon start -> end")),
                ));
                Some(changes)
            }
            VendorMilestone::RestoreconDataEnd => {
                Some(self.complete_exact("restorecon-data.service", at))
            }
            VendorMilestone::PostFsDataTriggered => {
                self.record_milestone("post_fs_data", at, source);
                let mut changes = self.complete_target(EARLY_MOUNT_TARGET, at);
                changes.extend(self.complete_target(POST_FS_DATA_TARGET, at));
                Some(changes)
            }
            VendorMilestone::ZygotePreloadStart => {
                self.record_milestone("zygote_preload", at, source);
                let mut changes = self.emit_fallback_modules_if_needed(at);
                changes.extend(self.start_child_unit(
                    "zygote-preload.service",
                    "Zygote Class Preload",
                    UnitAnnotation::scope("Boot classpath & resource preload"),
                    NATIVE_CORE_TARGET,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: zygote preload start -> end")),
                ));
                Some(changes)
            }
            VendorMilestone::ZygotePreloadEnd => {
                Some(self.complete_exact("zygote-preload.service", at))
            }
            VendorMilestone::ZygoteGcInitStart => Some(self.start_child_unit(
                "zygote-gc.service",
                "ART Zygote GC Init",
                UnitAnnotation::scope("ART runtime heap & GC setup"),
                NATIVE_CORE_TARGET,
                at,
                NodeMeta::new(source, format!("{src_tag}: zygote gc start -> end")),
            )),
            VendorMilestone::ZygoteGcInitEnd => Some(self.complete_exact("zygote-gc.service", at)),
            _ => None,
        }
    }

    fn handle_vendor_stage_two(
        &mut self,
        milestone: VendorMilestone,
        at: Duration,
        source: TimeSource,
    ) -> Vec<BootChange> {
        let src_tag = source.as_str();
        match milestone {
            VendorMilestone::SystemServerStart => {
                if self.stage == SynthStage::StageTwoFramework {
                    if self.current_boot_phase > 100 && self.is_genuine_system_server_restart(at) {
                        self.handle_system_server_restart(
                            at,
                            source,
                            "system_server init started again",
                        )
                    } else {
                        Vec::new()
                    }
                } else {
                    self.enter_stage_two(at, source)
                }
            }
            VendorMilestone::PmsStart => {
                let mut changes = self.ensure_stage_two(at, source);
                let timing_pms =
                    self.stage_two_unit_name("timing-StartPackageManagerService.service");
                let ssm_pms = self.stage_two_unit_name("ssm-PackageManagerService.service");
                if !self.nodes.contains_key(&timing_pms) && !self.nodes.contains_key(&ssm_pms) {
                    changes.extend(self.start_child_unit(
                        &timing_pms,
                        "PackageManagerService",
                        UnitAnnotation::scope("SystemServer timed startup step"),
                        PHASE_100_TARGET,
                        at,
                        NodeMeta::new(source, format!("{src_tag}: pms start probe")),
                    ));
                }
                changes
            }
            VendorMilestone::PmsSystemScanStart | VendorMilestone::PmsDataScanStart => {
                let mut changes = self.ensure_stage_two(at, source);
                let parent = self.pms_parent_unit();
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                changes.extend(self.start_child_unit(
                    &scan_unit,
                    "APK & APEX Package Scan",
                    UnitAnnotation::scope("System & user package scanner"),
                    &parent,
                    at,
                    NodeMeta::new(source, format!("{src_tag}: pms scan start -> end")),
                ));
                changes
            }
            VendorMilestone::PmsScanEnd => {
                self.record_milestone("pms_scan_end", at, source);
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                self.complete_unit_with(
                    &scan_unit,
                    JobResult::Done,
                    at,
                    TimeConfidence::Exact,
                    None,
                )
            }
            VendorMilestone::AmsReady => {
                self.record_milestone("ams_ready", at, source);
                let mut changes = self.ensure_stage_two(at, source);
                let inferred_note = format!("{src_tag}: closed at AMS ready milestone");
                let scan_unit = self.stage_two_unit_name("pms-scan.service");
                let timing_pms =
                    self.stage_two_unit_name("timing-StartPackageManagerService.service");
                changes.extend(self.complete_unit_with(
                    &scan_unit,
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_unit_with(
                    &timing_pms,
                    JobResult::Done,
                    at,
                    TimeConfidence::Inferred,
                    Some(&inferred_note),
                ));
                changes.extend(self.complete_milestones_through(PHASE_550_TARGET, at));
                self.advance_boot_phase_watermark(600, at);
                changes
            }
            VendorMilestone::EnableScreen => {
                let mut changes = self.ensure_stage_two(at, source);
                changes.extend(self.complete_milestones_through(PHASE_600_TARGET, at));
                self.advance_boot_phase_watermark(1000, at);
                changes
            }
            _ => Vec::new(),
        }
    }
}
