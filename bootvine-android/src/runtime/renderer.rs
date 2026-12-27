use std::{mem::swap, rc::Rc, thread, time::Duration};

use bootvine_android::{
    android_config::{
        DisplayConfig, DisplayStyle, FullAndroidConfig, ThemePreset, probe_system_monet_rgb,
    },
    frame_protocol::{encode_frame_diff_into, encode_unchanged_header_into},
    monotonic_clock::monotonic_now,
};
use bootvine_screen::{
    boot_model::{
        BootJobs,
        boot_origin::{BootOrigin, SystemName},
    },
    boot_view::{BootView, ScreenLook, ShownPrompt, project_boot},
    screen_glyphs::Glyphs,
    screen_settings::color_scheme::Colors,
};
use ratatui_core::{buffer::Buffer, layout::Rect, widgets::Widget};

use super::{live_boot::LiveLoopContext, log_live_milestone, surface_host::SurfaceSession};

const IDLE_KEEPALIVE_INTERVAL: Duration = Duration::from_millis(300);

fn fit_origin_for_columns(origin: &BootOrigin, cols: u16) -> BootOrigin {
    if cols >= 84 {
        return origin.clone();
    }
    let shorten_parens = |s: &str| -> String {
        s.split_once(" (")
            .or_else(|| s.split_once('('))
            .map_or_else(|| s.to_owned(), |(head, _)| head.trim().to_owned())
    };
    let budget = usize::from(cols.checked_sub(14).unwrap_or(36));
    let mut host = origin.host.clone();
    let mut system = origin.system.clone();
    let mut kernel = origin.kernel.clone();

    let total_len = |h: &str, sys: &SystemName, k: &str| -> usize {
        let system_width = match sys {
            SystemName::OsRelease { pretty_name } => pretty_name.chars().count(),
            SystemName::NixOs { version } => "NixOS ".len() + version.chars().count(),
            SystemName::Unknown => 0,
        };
        h.chars().count() + system_width + k.chars().count() + 12
    };

    if total_len(&host, &system, &kernel) > budget {
        host = shorten_parens(&host);
        if let SystemName::OsRelease { pretty_name } = &mut system {
            *pretty_name = shorten_parens(pretty_name);
        }
    }
    if total_len(&host, &system, &kernel) > budget
        && let Some(short_k) = kernel.split('-').next()
    {
        kernel = short_k.trim().to_owned();
    }
    BootOrigin {
        host,
        system,
        generation: origin.generation.clone(),
        kernel,
    }
}

pub(super) fn resolve_runtime_colors(cfg: &FullAndroidConfig, allow_settings_cmd: bool) -> Colors {
    let detected_monet = (cfg.display.theme == ThemePreset::Monet)
        .then(|| probe_system_monet_rgb(allow_settings_cmd))
        .flatten();
    cfg.resolved_colors_with_monet(detected_monet)
}

fn render_frame_into_buffer(
    state: &BootJobs,
    fitted_origin: &BootOrigin,
    cfg: &FullAndroidConfig,
    colors: Colors,
    glyphs: &Rc<Glyphs>,
    drawn_at: Duration,
    buffer: &mut Buffer,
) {
    buffer.reset();
    let area = buffer.area;
    let projection = project_boot(state, &cfg.screen.timing, drawn_at);
    let compact_cols = cfg.display.column_layout.use_compact_for_width(area.width);
    let view = BootView {
        boot_jobs: state,
        boot_projection: &projection,
        screen_look: ScreenLook {
            screen_colors: colors,
            glyph_table: Rc::clone(glyphs),
        },
        screen_timing: &cfg.screen.timing,
        drawn_at,
        boot_origin: fitted_origin,
        password_prompt: ShownPrompt::Hidden,
        panels: cfg.panels.to_panel_options(compact_cols),
    };
    view.render(area, buffer);
}

pub(super) fn render_frame_buffer(
    state: &BootJobs,
    origin: &BootOrigin,
    cfg: &FullAndroidConfig,
    colors: Colors,
    glyphs: &Rc<Glyphs>,
    now: Duration,
    (cols, rows): (u16, u16),
) -> Buffer {
    let mut buffer = Buffer::empty(Rect::new(0, 0, cols, rows));
    let fitted_origin = fit_origin_for_columns(origin, cols);
    render_frame_into_buffer(
        state,
        &fitted_origin,
        cfg,
        colors,
        glyphs,
        state.screen_clock(now),
        &mut buffer,
    );
    buffer
}

pub(super) struct CachedRenderState {
    cols: u16,
    rows: u16,
    nerd_icons: bool,
    glyphs: Rc<Glyphs>,
    fitted_origin: BootOrigin,
    current_buffer: Buffer,
    previous_buffer: Buffer,
    base_dirty: Vec<bool>,
    expanded: Vec<bool>,
    packet_buf: Vec<u8>,
    last_rendered_gen: Option<u64>,
    last_rendered_bucket: Option<u128>,
    last_frame_rendered: bool,
    pending_gen: u64,
    pending_bucket: u128,
    pub(super) has_previous: bool,
}

impl CachedRenderState {
    pub(super) fn new(
        origin: &BootOrigin,
        style: DisplayStyle,
        cols: u16,
        rows: u16,
        nerd_icons: bool,
    ) -> Self {
        let area = Rect::new(0, 0, cols, rows);
        Self {
            cols,
            rows,
            nerd_icons,
            glyphs: glyphs_for(style, nerd_icons),
            fitted_origin: fit_origin_for_columns(origin, cols),
            current_buffer: Buffer::empty(area),
            previous_buffer: Buffer::empty(area),
            base_dirty: Vec::new(),
            expanded: Vec::new(),
            packet_buf: Vec::new(),
            last_rendered_gen: None,
            last_rendered_bucket: None,
            last_frame_rendered: false,
            pending_gen: 0,
            pending_bucket: 0,
            has_previous: false,
        }
    }

    pub(super) fn ensure_matching(
        &mut self,
        origin: &BootOrigin,
        style: DisplayStyle,
        cols: u16,
        rows: u16,
        nerd_icons: bool,
    ) {
        if self.cols != cols || self.nerd_icons != nerd_icons {
            self.glyphs = glyphs_for(style, nerd_icons);
            self.fitted_origin = fit_origin_for_columns(origin, cols);
            self.nerd_icons = nerd_icons;
            self.last_rendered_gen = None;
            self.last_rendered_bucket = None;
            self.last_frame_rendered = false;
        }
        if self.cols != cols || self.rows != rows {
            let area = Rect::new(0, 0, cols, rows);
            self.current_buffer = Buffer::empty(area);
            self.previous_buffer = Buffer::empty(area);
            self.cols = cols;
            self.rows = rows;
            self.has_previous = false;
            self.last_rendered_gen = None;
            self.last_rendered_bucket = None;
            self.last_frame_rendered = false;
        }
    }

    pub(super) fn render_diff_for(
        &mut self,
        state: &BootJobs,
        cfg: &FullAndroidConfig,
        colors: Colors,
        now: Duration,
        state_generation: u64,
    ) -> bool {
        // A synthetic completion (e.g. ro.boottime + 320 ms) can lead the frame clock.
        // Use the same clock for cache expiry, tree projection and elapsed-time labels.
        let drawn_at = state.screen_clock(now);
        let time_bucket = drawn_at.as_millis() / 100;
        if self.has_previous
            && self.last_rendered_gen == Some(state_generation)
            && self.last_rendered_bucket == Some(time_bucket)
        {
            encode_unchanged_header_into(self.cols, self.rows, &mut self.packet_buf);
            self.last_frame_rendered = false;
            return false;
        }

        render_frame_into_buffer(
            state,
            &self.fitted_origin,
            cfg,
            colors,
            &self.glyphs,
            drawn_at,
            &mut self.current_buffer,
        );
        let prev_ref = self.has_previous.then_some(&self.previous_buffer);
        encode_frame_diff_into(
            prev_ref,
            &self.current_buffer,
            &mut self.base_dirty,
            &mut self.expanded,
            &mut self.packet_buf,
        );
        self.last_frame_rendered = true;
        self.pending_gen = state_generation;
        self.pending_bucket = time_bucket;
        if self.has_previous && self.packet_buf.len() == 13 && self.packet_buf.get(8) == Some(&0) {
            self.last_rendered_gen = Some(state_generation);
            self.last_rendered_bucket = Some(time_bucket);
        }
        true
    }

    pub(super) fn packet(&self) -> &[u8] {
        &self.packet_buf
    }

    pub(super) fn commit_sent(&mut self) {
        if self.last_frame_rendered {
            swap(&mut self.current_buffer, &mut self.previous_buffer);
            self.has_previous = true;
            self.last_rendered_gen = Some(self.pending_gen);
            self.last_rendered_bucket = Some(self.pending_bucket);
            self.last_frame_rendered = false;
        }
    }

    pub(super) fn reset_diff(&mut self) {
        self.has_previous = false;
        self.last_rendered_gen = None;
        self.last_rendered_bucket = None;
        self.last_frame_rendered = false;
    }
}

pub(super) fn glyphs_for(style: DisplayStyle, nerd_icons: bool) -> Rc<Glyphs> {
    Rc::new(style.glyphs(nerd_icons))
}

pub(super) fn should_send_frame_packet(
    has_previous_buffer: bool,
    packet: &[u8],
    now: Duration,
    last_sent_at: Option<Duration>,
) -> bool {
    let is_unchanged_diff = has_previous_buffer && packet.len() == 13 && packet.get(8) == Some(&0);
    if !is_unchanged_diff {
        return true;
    }
    last_sent_at.is_none_or(|prev| {
        now.checked_sub(prev).unwrap_or(Duration::ZERO) >= IDLE_KEEPALIVE_INTERVAL
    })
}

pub(super) fn advance_frame_deadline(
    next_frame_at: Duration,
    now: Duration,
    frame_interval: Duration,
) -> (Duration, Duration) {
    if let Some(sleep_dur) = next_frame_at.checked_sub(now)
        && !sleep_dur.is_zero()
    {
        let next = next_frame_at
            .checked_add(frame_interval)
            .unwrap_or(Duration::MAX);
        (sleep_dur, next)
    } else {
        let next = now.checked_add(frame_interval).unwrap_or(Duration::MAX);
        (Duration::ZERO, next)
    }
}

pub(super) fn sleep_until_next_frame(next_frame_at: &mut Duration, frame_interval: Duration) {
    let (sleep_dur, updated_next) =
        advance_frame_deadline(*next_frame_at, monotonic_now(), frame_interval);
    *next_frame_at = updated_next;
    if !sleep_dur.is_zero() {
        thread::sleep(sleep_dur);
    }
}

pub(super) fn sync_render_cache(
    render_state: &mut Option<CachedRenderState>,
    ctx: &LiveLoopContext<'_>,
    session: &SurfaceSession,
) {
    match render_state.as_mut() {
        Some(cache) => {
            cache.ensure_matching(
                ctx.origin,
                ctx.cfg.display.style,
                session.cols,
                session.rows,
                session.nerd_icons,
            );
            cache.reset_diff();
        }
        None => {
            *render_state = Some(CachedRenderState::new(
                ctx.origin,
                ctx.cfg.display.style,
                session.cols,
                session.rows,
                session.nerd_icons,
            ));
        }
    }
}

pub(super) fn apply_polled_grid_resize(
    session: &mut SurfaceSession,
    cache: &mut CachedRenderState,
    origin: &BootOrigin,
    display: &DisplayConfig,
    last_frame_sent: &mut Option<Duration>,
    log_resize: bool,
) -> bool {
    if session.poll_grid_resize(display.nerd_icons) {
        if log_resize {
            log_live_milestone(&format!(
                "SurfaceHost grid resized -> {}x{} (nerd={})",
                session.cols, session.rows, session.nerd_icons
            ));
        }
        cache.ensure_matching(
            origin,
            display.style,
            session.cols,
            session.rows,
            session.nerd_icons,
        );
        *last_frame_sent = None;
        return true;
    }
    false
}
