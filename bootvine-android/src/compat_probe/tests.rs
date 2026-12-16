use super::*;

#[test]
fn resolves_sdk_preferring_supported_levels_over_masked_fallbacks() {
    for (installer, build_prop, system, build, dump, level, source) in [
        ("37", "37", "21", "21", "21", 37, "installer_api"),
        ("38", "38", "21", "21", "21", 38, "installer_api"),
        ("21", "37", "21", "21", "21", 37, "system_build_prop"),
        ("21", "38", "21", "21", "21", 38, "system_build_prop"),
        ("", "", "37", "21", "21", 37, "ro.system.build.version.sdk"),
        ("", "", "38", "21", "21", 38, "ro.system.build.version.sdk"),
        ("invalid", "", "0", "29\n", "21", 29, "ro.build.version.sdk"),
        ("", "", "", "", "29", 29, "getprop_dump_sdk"),
        ("28", "28", "28", "28", "28", 28, "installer_api"),
        ("", "27", "", "27", "", 27, "system_build_prop"),
        ("0", "", "", "bad", "", 0, "unknown"),
    ] {
        let (sdk, log) = resolve_sdk(&SdkReadings {
            installer: Some(installer),
            build_prop: Some(build_prop),
            system: Some(system),
            build: Some(build),
            dump: Some(dump),
        });
        assert_eq!(sdk, level);
        assert!(log.ends_with(&format!("source={source}")));
    }
}

#[test]
fn maps_locale_tags_to_simplified_traditional_and_english() {
    assert_eq!(UiLang::from_locale_tag("zh-CN"), UiLang::ZhCn);
    assert_eq!(UiLang::from_locale_tag("zh-Hans-CN"), UiLang::ZhCn);
    assert_eq!(UiLang::from_locale_tag("zh-TW"), UiLang::ZhTw);
    assert_eq!(UiLang::from_locale_tag("zh-Hant-HK"), UiLang::ZhTw);
    assert_eq!(UiLang::from_locale_tag("zh_MO"), UiLang::ZhTw);
    assert_eq!(UiLang::from_locale_tag("en-US"), UiLang::En);
    assert_eq!(UiLang::from_locale_tag("ja-JP"), UiLang::En);
}

#[test]
fn evaluates_full_advanced_and_basic_tiers_accurately() {
    let cfg = FullAndroidConfig::default();

    let (hw, _, eff, _) = evaluate_tiers(
        CoreCapabilities {
            hard_requirements_met: true,
            kmsg_with_timestamps: true,
            framework_logcat_ok: true,
        },
        ProbeCapabilities {
            vendor_kernel_probe: false,
            aosp_event_probe: true,
            ksu_hooks_present: false,
        },
        &cfg,
    );
    assert_eq!(hw, BootvineTier::Full);
    assert_eq!(eff, BootvineTier::Full);

    let (hw_adv, _, eff_adv, _) = evaluate_tiers(
        CoreCapabilities {
            hard_requirements_met: true,
            kmsg_with_timestamps: false,
            framework_logcat_ok: true,
        },
        ProbeCapabilities::default(),
        &cfg,
    );
    assert_eq!(hw_adv, BootvineTier::Advanced);
    assert_eq!(eff_adv, BootvineTier::Advanced);

    let (hw_basic, _, eff_basic, _) = evaluate_tiers(
        CoreCapabilities {
            hard_requirements_met: true,
            kmsg_with_timestamps: false,
            framework_logcat_ok: false,
        },
        ProbeCapabilities::default(),
        &cfg,
    );
    assert_eq!(hw_basic, BootvineTier::Basic);
    assert_eq!(eff_basic, BootvineTier::Basic);

    let forced_basic = FullAndroidConfig::parse_toml_str("[android]\nedition-mode = \"basic\"\n");
    let (hw2, _, eff2, _) = evaluate_tiers(
        CoreCapabilities {
            hard_requirements_met: true,
            kmsg_with_timestamps: true,
            framework_logcat_ok: true,
        },
        ProbeCapabilities {
            vendor_kernel_probe: true,
            aosp_event_probe: true,
            ksu_hooks_present: true,
        },
        &forced_basic,
    );
    assert_eq!(hw2, BootvineTier::Full);
    assert_eq!(eff2, BootvineTier::Basic);
}

#[test]
fn recognizes_mainstream_android_cpu_architectures() {
    for supported in [
        "aarch64", "arm64", "armv7l", "armv8l", "x86_64", "i686", "x86",
    ] {
        assert!(
            is_supported_android_arch(supported),
            "{supported} should be supported"
        );
    }
    assert!(!is_supported_android_arch("mips"));
}

#[test]
fn collects_only_current_device_aspect_matched_display_modes() {
    let wm = "Physical size: 1440x3168\nOverride size: 1080x2376\n";
    let dumpsys = concat!(
        "  DisplayModeRecord{mMode=Mode{id=1, width=1080, height=2376, fps=120.0}}\n",
        "  DisplayModeRecord{mMode=Mode{id=2, width=1440, height=3168, fps=120.0}}\n",
        "  DisplayModeRecord{mMode=Mode{id=3, width=1920, height=1080, fps=60.0}}\n",
    );
    let modes = collect_device_display_modes(Some(wm), &[], Some(dumpsys));
    assert_eq!(modes, vec!["1080x2376", "1440x3168"]);
}

#[test]
fn collects_single_resolution_when_device_has_no_switchable_modes() {
    let wm = "Physical size: 1080x2400\n";
    let drm = vec!["1080x2400".to_owned()];
    let modes = collect_device_display_modes(Some(wm), &drm, None);
    assert_eq!(modes, vec!["1080x2400"]);
}

#[test]
fn probe_json_preserves_user_source_toggles_under_basic_edition() {
    let cfg = FullAndroidConfig::parse_toml_str(
        "[android]\nedition-mode = \"basic\"\nenable-kmsg = true\nenable-logcat = true\nenable-vendor-probe = true\n",
    );
    let core = CoreCapabilities {
        hard_requirements_met: true,
        kmsg_with_timestamps: true,
        framework_logcat_ok: true,
    };
    let probes = ProbeCapabilities {
        vendor_kernel_probe: true,
        aosp_event_probe: true,
        ksu_hooks_present: true,
    };
    let (hw, hw_sum, eff, eff_sum) = evaluate_tiers(core, probes, &cfg);
    assert_eq!(eff, BootvineTier::Basic);

    let report = CompatReport {
        lang: UiLang::En,
        meta: SystemMetadata::default(),
        core,
        probes,
        checks: Vec::new(),
        hardware_tier: hw,
        hardware_summary: hw_sum,
        effective_tier: eff,
        effective_summary: eff_sum,
    };
    let json = format_json_report(&report, &cfg);
    assert!(json.contains("\"effective_tier\": \"basic\""));
    assert!(json.contains("\"enable_kmsg\": true"));
    assert!(json.contains("\"enable_logcat\": true"));
    assert!(json.contains("\"enable_vendor_probe\": true"));
    assert!(json.contains("\"pin_timeline\": true"));
}

#[test]
fn blast_layer_threshold_starts_at_android_12_sdk_31() {
    assert_eq!(graphics_layer_tag(29), "Legacy");
    assert_eq!(graphics_layer_tag(30), "Legacy");
    assert_eq!(graphics_layer_tag(31), "BLAST");
    assert_eq!(graphics_layer_tag(33), "BLAST");
    assert_eq!(graphics_layer_tag(36), "BLAST");
    assert_eq!(graphics_layer_tag(37), "BLAST");
    assert_eq!(graphics_layer_tag(38), "BLAST");
}

#[test]
fn parses_drm_mode_suffixes_and_deduplicates_rotated_physical_sizes() {
    assert_eq!(parse_res_pair("1080x2400p60"), Some((1080, 2400)));
    assert_eq!(parse_res_pair("1920x1080i"), Some((1920, 1080)));
    assert_eq!(parse_res_pair("1440x3168@120"), Some((1440, 3168)));
    assert_eq!(parse_res_pair("1080x2400-60"), Some((1080, 2400)));
    assert_eq!(parse_res_pair("1080x2400bogus"), None);

    let rotated_wm = "Physical size: 1600x2560\nOverride size: 2560x1600\n";
    let modes = collect_device_display_modes(Some(rotated_wm), &[], None);
    assert_eq!(modes, vec!["2560x1600"]);

    let drm_with_suffixes = vec!["1080x2400p60".to_owned(), "1440x3200-120".to_owned()];
    let modes2 = collect_device_display_modes(None, &drm_with_suffixes, None);
    assert_eq!(modes2, vec!["1080x2400", "1440x3200"]);

    // Rotated portrait DSI panel on landscape tablet must not emit fake "(native 1600x2560)"
    assert_eq!(
        detect_display_resolution_with_orientation(UiLang::En, Some(rotated_wm), &[], None, false),
        "2560x1600"
    );

    // True resolution scaling override keeps native physical tag
    let scaled_wm = "Physical size: 1440x3168\nOverride size: 1080x2376\n";
    assert_eq!(
        detect_display_resolution_with_orientation(UiLang::En, Some(scaled_wm), &[], None, false),
        "1080x2376 (native 1440x3168)"
    );

    // Portrait DSI tablet detected via ro.surface_flinger.primary_display_orientation=ORIENTATION_90
    let tablet_props = "[ro.surface_flinger.primary_display_orientation]: [ORIENTATION_90]\n";
    assert!(has_installed_quarter_turn(tablet_props));
    let tablet_drm = vec!["1600x2560p120".to_owned(), "1200x1920p60".to_owned()];
    assert_eq!(
        detect_display_resolution_with_orientation(UiLang::ZhCn, None, &tablet_drm, None, true),
        "2560x1600"
    );
    assert_eq!(
        collect_device_display_modes_with_orientation(None, &tablet_drm, None, true),
        vec!["2560x1600", "1920x1200"]
    );

    // Live dumpsys display logical viewport overrides unrotated Physical size on rotated tablets/phones
    let live_dumpsys = concat!(
        "  LogicalDisplay: id=0\n",
        "    mBaseDisplayInfo=DisplayInfo{\"Built-in Screen\", displayId 0, real 1600 x 2560, rotation 0}\n",
        "    mOverrideDisplayInfo=DisplayInfo{\"Built-in Screen\", displayId 0, real 2560 x 1600, rotation 1}\n",
        "  LogicalDisplay: id=2\n",
        "    mOverrideDisplayInfo=DisplayInfo{\"External\", displayId 2, type EXTERNAL, real 3840 x 2160}\n",
    );
    let unrotated_tablet_wm = "Physical size: 1600x2560\n";
    assert_eq!(
        detect_display_resolution_with_orientation(
            UiLang::En,
            Some(unrotated_tablet_wm),
            &tablet_drm,
            Some(live_dumpsys),
            false
        ),
        "2560x1600"
    );
    assert_eq!(
        collect_device_display_modes_with_orientation(
            Some(unrotated_tablet_wm),
            &tablet_drm,
            Some(live_dumpsys),
            false
        ),
        vec!["2560x1600", "1920x1200"]
    );
}

#[test]
fn skips_disconnected_drm_connectors_and_scans_200_dmesg_lines() {
    use std::process::id as current_pid;

    let temp_root = env::temp_dir().join(format!("bootvine-drm-test-{}", current_pid()));
    let _ = fs::remove_dir_all(&temp_root);
    let disc = temp_root.join("card0-HDMI-A-1");
    let conn = temp_root.join("card0-DSI-1");
    fs::create_dir_all(&disc).expect("create disconnected dir");
    fs::create_dir_all(&conn).expect("create connected dir");
    fs::write(disc.join("status"), "disconnected\n").expect("write status");
    fs::write(disc.join("modes"), "1920x1080p60\n").expect("write modes");
    fs::write(conn.join("status"), "connected\n").expect("write status");
    fs::write(conn.join("modes"), "1080x2400p120\n").expect("write modes");

    let lines = collect_drm_modes_lines_from(&temp_root);
    let _ = fs::remove_dir_all(&temp_root);
    assert_eq!(lines, vec!["1080x2400p120"]);

    let mut dmesg = String::new();
    for idx in 0..40 {
        let _ = writeln!(dmesg, "header line {idx} without timestamp");
    }
    dmesg.push_str("<6>[    1.234567] init: init first stage started!\n");
    assert!(has_printk_timestamps(&dmesg, false));
}

#[test]
fn android_release_anti_spoofing_rejects_masked_6_0_1_on_modern_sdk() {
    let masked_props = "[ro.build.version.release]: [6.0.1]\n";
    let resolved = resolve_android_release(masked_props, 35, |key| {
        if key == "ro.system.build.version.release" {
            Some("15\n".to_owned())
        } else {
            Some("6.0.1\n".to_owned())
        }
    });
    assert_eq!(resolved, "15");

    let legacy_resolved = resolve_android_release(masked_props, 23, |_| None);
    assert_eq!(legacy_resolved, "6.0.1");
}

#[test]
fn android_release_resolves_android_17_and_18_with_and_without_masking() {
    let direct_17 = "[ro.system.build.version.release]: [17]\n";
    assert_eq!(resolve_android_release(direct_17, 37, |_| None), "17");

    let direct_18 = "[ro.system.build.version.release]: [18]\n";
    assert_eq!(resolve_android_release(direct_18, 38, |_| None), "18");

    let masked_props =
        "[ro.system.build.version.release]: [6.0.1]\n[ro.build.version.release]: [6.0.1]\n";
    for (sdk, rel) in [(37_u32, "17"), (38_u32, "18")] {
        let resolved = resolve_android_release(masked_props, sdk, |key| {
            if key == "ro.system.build.version.release" {
                Some(format!("{rel}\n"))
            } else {
                Some("6.0.1\n".to_owned())
            }
        });
        assert_eq!(resolved, rel);
    }

    let partial_masked =
        "[ro.system.build.version.release]: [6.0.1]\n[ro.build.version.release]: [18]\n";
    assert_eq!(resolve_android_release(partial_masked, 38, |_| None), "18");

    let both_masked =
        "[ro.system.build.version.release]: [6.0.1]\n[ro.build.version.release]: [6.0.1]\n";
    assert_eq!(
        resolve_android_release(both_masked, 38, |_| Some("6.0.1\n".to_owned())),
        "unknown"
    );
}

#[test]
fn json_report_sanitizes_non_finite_preview_speed_and_parses_combined_uname() {
    let mut cfg = FullAndroidConfig::default();
    cfg.android.preview_speed = f64::NAN;
    let report = CompatReport {
        lang: UiLang::En,
        meta: SystemMetadata::default(),
        core: CoreCapabilities::default(),
        probes: ProbeCapabilities::default(),
        checks: Vec::new(),
        hardware_tier: BootvineTier::Basic,
        hardware_summary: String::new(),
        effective_tier: BootvineTier::Basic,
        effective_summary: String::new(),
    };
    let json = format_json_report(&report, &cfg);
    assert!(json.contains("\"preview_speed\": 2.50"));
    assert!(!json.contains("\"preview_speed\": NaN"));

    cfg.android.preview_speed = f64::INFINITY;
    let json_inf = format_json_report(&report, &cfg);
    assert!(json_inf.contains("\"preview_speed\": 2.50"));
    assert!(!json_inf.contains("\"preview_speed\": inf"));

    cfg.android.preview_speed = f64::NEG_INFINITY;
    let json_neg_inf = format_json_report(&report, &cfg);
    assert!(json_neg_inf.contains("\"preview_speed\": 2.50"));
    assert!(!json_neg_inf.contains("\"preview_speed\": -inf"));

    assert_eq!(
        parse_uname_rm(Some("6.6.30-android15-8-g1234 aarch64\n")),
        ("aarch64".to_owned(), "6.6.30-android15-8-g1234".to_owned())
    );
}

#[test]
fn empty_dmesg_log_falls_back_to_live_dmesg_command() {
    use std::process::id as current_pid;

    let temp_path = env::temp_dir().join(format!("bootvine-empty-dmesg-{}.log", current_pid()));
    fs::write(&temp_path, b"   \n").expect("write empty dmesg log");
    let sample = load_dmesg_sample(&temp_path, || {
        Some("<6>[    1.234567] init: init first stage started!\n".to_owned())
    });
    let _ = fs::remove_file(&temp_path);
    assert!(sample.contains("init first stage started"));

    let mut cfg = FullAndroidConfig::default();
    cfg.screen.timing.keep_final_frame_for = Duration::from_mins(25);
    let report = CompatReport {
        lang: UiLang::En,
        meta: SystemMetadata::default(),
        core: CoreCapabilities::default(),
        probes: ProbeCapabilities::default(),
        checks: Vec::new(),
        hardware_tier: BootvineTier::Basic,
        hardware_summary: String::new(),
        effective_tier: BootvineTier::Basic,
        effective_summary: String::new(),
    };
    let json = format_json_report(&report, &cfg);
    assert!(json.contains("\"keep_final_ms\": 60000"));
    assert!(json.contains("\"module_version\": \"unknown\","));
    assert_eq!(
        parse_module_prop_version("id=bootvine\nversion=v0.2.7\nversionCode=270\n"),
        Some("v0.2.7".to_owned())
    );
    assert_eq!(
        parse_module_prop_version("# comment\nversion = 0.2.8 \n"),
        Some("v0.2.8".to_owned())
    );
}

#[test]
fn logcat_banner_only_samples_are_not_treated_as_live_entries() {
    assert!(!has_logcat_entries(""));
    assert!(!has_logcat_entries("   \n"));
    assert!(!has_logcat_entries("--------- beginning of events\n"));
    assert!(!has_logcat_entries(
        "--------- beginning of system\n--------- beginning of main\n"
    ));
    assert!(has_logcat_entries(
        "--------- beginning of events\n    5.964  1000  1985  1985 I boot_progress_preload_start: 5964\n"
    ));
}
