#![forbid(unsafe_code)]

mod runtime;

use std::{
    env,
    io::{self, Write},
    path::{Path, PathBuf},
    process::ExitCode,
};

use bootvine_android::{
    android_config::FullAndroidConfig,
    compat_probe::{
        BootvineTier, UiLang, format_human_report, format_json_report,
        probe_live_compatibility_with_lang,
    },
};
use clap::{Parser, ValueEnum};

use self::runtime::{dump_text_snapshot, emit_boot_report_json, run_live_boot, run_preview};

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
enum RunMode {
    Live,
    Preview,
    DumpText,
    Probe,
    ProbeJson,
    ReportJson,
}

#[derive(Debug, Parser)]
struct Cli {
    #[arg(long, value_enum, default_value_t = RunMode::Live)]
    mode: RunMode,

    #[arg(long)]
    module_dir: Option<PathBuf>,

    #[arg(long)]
    config: Option<PathBuf>,

    #[arg(long, default_value = "/")]
    root_prefix: PathBuf,

    #[arg(long)]
    lang: Option<String>,

    #[arg(long)]
    reconstruct: bool,
}

fn resolve_module_dir(explicit: Option<PathBuf>) -> PathBuf {
    if let Some(dir) = explicit {
        return dir;
    }
    if let Ok(exe) = env::current_exe()
        && let Some(bin_dir) = exe.parent()
        && let Some(mod_dir) = bin_dir.parent()
    {
        return mod_dir.to_path_buf();
    }
    PathBuf::from("/data/adb/modules/bootvine")
}

fn load_config(module_dir: &Path, explicit: Option<PathBuf>) -> FullAndroidConfig {
    let candidate = explicit.unwrap_or_else(|| module_dir.join("config.toml"));
    FullAndroidConfig::load_from_path(&candidate)
}

fn parse_cli_lang(raw: Option<&str>) -> Option<UiLang> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        None
    } else {
        Some(UiLang::from_locale_tag(trimmed))
    }
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let module_dir = resolve_module_dir(cli.module_dir);
    let config = load_config(&module_dir, cli.config);
    let explicit_lang = parse_cli_lang(cli.lang.as_deref());
    match cli.mode {
        RunMode::Live => {
            run_live_boot(&module_dir, &config);
            ExitCode::SUCCESS
        }
        RunMode::Preview => match run_preview(&module_dir, &cli.root_prefix, &config) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[bootvine] preview error: {err}");
                ExitCode::FAILURE
            }
        },
        RunMode::DumpText => match dump_text_snapshot(&cli.root_prefix, &config) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[bootvine] dump-text error: {err}");
                ExitCode::FAILURE
            }
        },
        RunMode::Probe => {
            let report = probe_live_compatibility_with_lang(&module_dir, &config, explicit_lang);
            let mut stdout = io::stdout();
            let _ = write!(stdout, "{}", format_human_report(&report));
            if report.hardware_tier == BootvineTier::Unsupported {
                ExitCode::from(2)
            } else {
                ExitCode::SUCCESS
            }
        }
        RunMode::ProbeJson => {
            let report = probe_live_compatibility_with_lang(&module_dir, &config, explicit_lang);
            let mut stdout = io::stdout();
            let output = format_json_report(&report, &config);
            match stdout
                .write_all(output.as_bytes())
                .and_then(|()| stdout.flush())
            {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[bootvine] probe-json: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        RunMode::ReportJson => {
            match emit_boot_report_json(&cli.root_prefix, &config, cli.reconstruct) {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[bootvine] report-json: {err}");
                    ExitCode::FAILURE
                }
            }
        }
    }
}
