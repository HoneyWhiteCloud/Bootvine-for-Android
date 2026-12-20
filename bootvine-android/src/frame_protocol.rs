use std::str::from_utf8;

use ratatui_core::{
    buffer::{Buffer, Cell, CellDiffOption, CellWidth},
    style::{Color, Modifier},
};

pub const FRAME_MAGIC: [u8; 4] = *b"BVF1";
pub const MAX_GRID_CELLS: usize = 131_072;
pub const CELL_FLAG_BOLD: u8 = 0x01;
pub const CELL_FLAG_WIDE_LEAD: u8 = 0x02;
pub const CELL_FLAG_SKIP_TRAIL: u8 = 0x04;

const DEFAULT_FG_RGB: [u8; 3] = [0xc0, 0xca, 0xf5];
const PURE_BLACK_RGB: [u8; 3] = [0x00, 0x00, 0x00];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DirtyCell {
    pub col: u16,
    pub row: u16,
    pub fg_rgb: [u8; 3],
    pub bg_rgb: [u8; 3],
    pub bold: bool,
    pub wide_lead: bool,
    pub skip_trail: bool,
    pub symbol: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodedFrame {
    pub cols: u16,
    pub rows: u16,
    pub full_clear: bool,
    pub cells: Vec<DirtyCell>,
}

#[must_use]
pub fn color_to_rgb(color: Color, default_rgb: [u8; 3]) -> [u8; 3] {
    match color {
        Color::Reset => default_rgb,
        Color::Black => [0x00, 0x00, 0x00],
        Color::Red => [0xf7, 0x76, 0x8e],
        Color::Green => [0x9e, 0xce, 0x6a],
        Color::Yellow => [0xe0, 0xaf, 0x68],
        Color::Blue => [0x7a, 0xa2, 0xf7],
        Color::Magenta => [0xbb, 0x9a, 0xf7],
        Color::Cyan => [0x7d, 0xcf, 0xff],
        Color::Gray => [0xa9, 0xb1, 0xd6],
        Color::DarkGray => [0x56, 0x5f, 0x89],
        Color::LightRed => [0xff, 0x7a, 0x93],
        Color::LightGreen => [0xb9, 0xf2, 0x7c],
        Color::LightYellow => [0xff, 0x9e, 0x64],
        Color::LightBlue => [0x7d, 0xa6, 0xff],
        Color::LightMagenta => [0xd2, 0xb8, 0xff],
        Color::LightCyan => [0x0d, 0xb9, 0xd7],
        Color::White => [0xc0, 0xca, 0xf5],
        Color::Rgb(r, g, b) => [r, g, b],
        Color::Indexed(index) => indexed_to_rgb(index),
    }
}

fn indexed_to_rgb(index: u8) -> [u8; 3] {
    match index {
        0 => [0x00, 0x00, 0x00],
        1 => [0xf7, 0x76, 0x8e],
        2 => [0x9e, 0xce, 0x6a],
        3 => [0xe0, 0xaf, 0x68],
        4 => [0x7a, 0xa2, 0xf7],
        5 => [0xbb, 0x9a, 0xf7],
        6 => [0x7d, 0xcf, 0xff],
        7 => [0xa9, 0xb1, 0xd6],
        8 => [0x56, 0x5f, 0x89],
        9 => [0xff, 0x7a, 0x93],
        10 => [0xb9, 0xf2, 0x7c],
        11 => [0xff, 0x9e, 0x64],
        12 => [0x7d, 0xa6, 0xff],
        13 => [0xd2, 0xb8, 0xff],
        14 => [0x0d, 0xb9, 0xd7],
        15 => [0xc0, 0xca, 0xf5],
        cube @ 16..=231 => {
            let offset = cube - 16;
            let r = (offset / 36) % 6;
            let g = (offset / 6) % 6;
            let b = offset % 6;
            let channel = |v: u8| if v == 0 { 0 } else { 55 + v * 40 };
            [channel(r), channel(g), channel(b)]
        }
        gray @ 232..=255 => {
            let level = 8 + (gray - 232) * 10;
            [level, level, level]
        }
    }
}

fn cell_visually_equal(left: &Cell, right: &Cell) -> bool {
    left.diff_option == right.diff_option
        && left.symbol() == right.symbol()
        && left.fg == right.fg
        && left.bg == right.bg
        && left.modifier.contains(Modifier::BOLD) == right.modifier.contains(Modifier::BOLD)
}

fn is_skip_cell(cell: &Cell) -> bool {
    cell.diff_option == CellDiffOption::Skip
}

fn fill_dirty_mask(
    previous: Option<&Buffer>,
    current: &Buffer,
    full_clear: bool,
    base_dirty: &mut Vec<bool>,
    expanded: &mut Vec<bool>,
) -> usize {
    let total = current.content.len();
    if full_clear {
        expanded.clear();
        expanded.resize(total, true);
        return total;
    }
    let Some(prev) = previous else {
        expanded.clear();
        expanded.resize(total, true);
        return total;
    };
    base_dirty.clear();
    base_dirty.resize(total, false);
    let mut any_dirty = false;
    for (index, cell) in current.content.iter().enumerate() {
        let unchanged = prev
            .content
            .get(index)
            .is_some_and(|prev_cell| cell_visually_equal(prev_cell, cell));
        base_dirty[index] = !unchanged;
        any_dirty |= !unchanged;
    }
    if !any_dirty {
        // Idle frame: nothing to expand for wide/skip neighbours.
        expanded.clear();
        return 0;
    }
    expanded.clear();
    expanded.extend_from_slice(base_dirty);
    let width = usize::from(current.area.width);
    if width > 0 {
        for (index, &is_dirty) in base_dirty.iter().enumerate() {
            if !is_dirty {
                continue;
            }
            let col_offset = index % width;
            let curr = &current.content[index];
            let prev_cell = prev.content.get(index);
            if col_offset > 0 {
                let left_wide = current.content[index - 1].cell_width() > 1
                    || prev
                        .content
                        .get(index - 1)
                        .is_some_and(|c| c.cell_width() > 1);
                let self_skip = is_skip_cell(curr) || prev_cell.is_some_and(is_skip_cell);
                if self_skip || left_wide {
                    expanded[index - 1] = true;
                }
            }
            if col_offset + 1 < width {
                let self_wide =
                    curr.cell_width() > 1 || prev_cell.is_some_and(|c| c.cell_width() > 1);
                let next_skip = current.content.get(index + 1).is_some_and(is_skip_cell)
                    || prev.content.get(index + 1).is_some_and(is_skip_cell);
                if self_wide || next_skip {
                    expanded[index + 1] = true;
                }
            }
        }
    }
    expanded.iter().filter(|&&dirty| dirty).count()
}

pub fn encode_unchanged_header_into(cols: u16, rows: u16, out: &mut Vec<u8>) {
    out.clear();
    out.reserve(13);
    out.extend_from_slice(&FRAME_MAGIC);
    out.extend_from_slice(&cols.to_be_bytes());
    out.extend_from_slice(&rows.to_be_bytes());
    out.push(0);
    out.extend_from_slice(&0_u32.to_be_bytes());
}

pub fn encode_frame_diff_into(
    previous: Option<&Buffer>,
    current: &Buffer,
    base_dirty: &mut Vec<bool>,
    expanded: &mut Vec<bool>,
    out: &mut Vec<u8>,
) {
    let cols = current.area.width;
    let rows = current.area.height;
    let full_clear = previous.is_none_or(|prev| prev.area != current.area);
    let estimated_dirty = fill_dirty_mask(previous, current, full_clear, base_dirty, expanded);

    out.clear();
    let reserve_bytes = estimated_dirty
        .checked_mul(14)
        .and_then(|n| n.checked_add(13))
        .unwrap_or(13);
    out.reserve(reserve_bytes);
    out.extend_from_slice(&FRAME_MAGIC);
    out.extend_from_slice(&cols.to_be_bytes());
    out.extend_from_slice(&rows.to_be_bytes());
    out.push(u8::from(full_clear));
    out.extend_from_slice(&0_u32.to_be_bytes());

    if estimated_dirty == 0 {
        return;
    }

    let mut count = 0_u32;
    for (index, cell) in current.content.iter().enumerate() {
        if !expanded[index] {
            continue;
        }
        let (col, row) = current.pos_of(index);
        let fg_rgb = color_to_rgb(cell.fg, DEFAULT_FG_RGB);
        let bg_rgb = color_to_rgb(cell.bg, PURE_BLACK_RGB);
        let is_wide_continuation = col > current.area.x
            && current.content[index - 1].cell_width() > 1
            && !is_skip_cell(&current.content[index - 1])
            && matches!(cell.symbol(), "" | " ");
        let skip_trail = is_skip_cell(cell) || is_wide_continuation;
        let wide_lead = !skip_trail && cell.cell_width() > 1;
        let bold = !skip_trail && cell.modifier.contains(Modifier::BOLD);
        let mut flags = 0_u8;
        if bold {
            flags |= CELL_FLAG_BOLD;
        }
        if wide_lead {
            flags |= CELL_FLAG_WIDE_LEAD;
        }
        if skip_trail {
            flags |= CELL_FLAG_SKIP_TRAIL;
        }
        let (sym_bytes, len_byte) = if skip_trail {
            (&[][..], 0_u8)
        } else {
            let symbol = cell.symbol();
            let clipped_len = symbol.floor_char_boundary(usize::from(u8::MAX));
            let len_byte = u8::try_from(clipped_len).expect("clipped length fits in u8");
            (&symbol.as_bytes()[..clipped_len], len_byte)
        };

        out.extend_from_slice(&col.to_be_bytes());
        out.extend_from_slice(&row.to_be_bytes());
        out.extend_from_slice(&fg_rgb);
        out.extend_from_slice(&bg_rgb);
        out.push(flags);
        out.push(len_byte);
        out.extend_from_slice(sym_bytes);
        count = count.checked_add(1).expect("frame cell count fits in u32");
    }
    out[9..13].copy_from_slice(&count.to_be_bytes());
}

#[must_use]
pub fn encode_frame_diff(previous: Option<&Buffer>, current: &Buffer) -> Vec<u8> {
    let mut base_dirty = Vec::new();
    let mut expanded = Vec::new();
    let mut out = Vec::new();
    encode_frame_diff_into(previous, current, &mut base_dirty, &mut expanded, &mut out);
    out
}

#[must_use]
pub fn decode_frame_packet(packet: &[u8]) -> Option<DecodedFrame> {
    if packet.len() < 13 || packet[..4] != FRAME_MAGIC {
        return None;
    }
    let cols = u16::from_be_bytes([packet[4], packet[5]]);
    let rows = u16::from_be_bytes([packet[6], packet[7]]);
    if cols == 0 || rows == 0 {
        return None;
    }
    let full_clear = packet[8] != 0;
    let count = usize::try_from(u32::from_be_bytes([
        packet[9], packet[10], packet[11], packet[12],
    ]))
    .inspect_err(|_| ())
    .ok()?;
    let max_cells = usize::from(cols).checked_mul(usize::from(rows))?;
    if max_cells > MAX_GRID_CELLS || count > max_cells {
        return None;
    }
    let mut cursor = 13usize;
    let initial_cap = packet
        .len()
        .checked_sub(13)
        .map_or(0, |rem| (rem / 12).min(count));
    let mut cells = Vec::with_capacity(initial_cap);
    for _ in 0..count {
        let next_header = cursor.checked_add(12)?;
        if next_header > packet.len() {
            return None;
        }
        let col = u16::from_be_bytes([packet[cursor], packet[cursor + 1]]);
        let row = u16::from_be_bytes([packet[cursor + 2], packet[cursor + 3]]);
        if col >= cols || row >= rows {
            return None;
        }
        let fg_rgb = [packet[cursor + 4], packet[cursor + 5], packet[cursor + 6]];
        let bg_rgb = [packet[cursor + 7], packet[cursor + 8], packet[cursor + 9]];
        let flags = packet[cursor + 10];
        let bold = (flags & CELL_FLAG_BOLD) != 0;
        let wide_lead = (flags & CELL_FLAG_WIDE_LEAD) != 0;
        let skip_trail = (flags & CELL_FLAG_SKIP_TRAIL) != 0;
        let sym_len = usize::from(packet[cursor + 11]);
        let sym_end = next_header.checked_add(sym_len)?;
        if sym_end > packet.len() {
            return None;
        }
        let symbol = from_utf8(&packet[next_header..sym_end])
            .inspect_err(|_| ())
            .ok()?
            .to_owned();
        cells.push(DirtyCell {
            col,
            row,
            fg_rgb,
            bg_rgb,
            bold,
            wide_lead,
            skip_trail,
            symbol,
        });
        cursor = sym_end;
    }
    if cursor != packet.len() {
        return None;
    }
    Some(DecodedFrame {
        cols,
        rows,
        full_clear,
        cells,
    })
}

#[cfg(test)]
mod tests {
    use ratatui_core::{layout::Rect, style::Style};

    use super::*;

    #[test]
    fn encodes_full_frame_then_only_changed_cells_with_pure_black_background() {
        let area = Rect::new(0, 0, 4, 2);
        let mut first = Buffer::empty(area);
        first.set_string(0, 0, "◆ ok", Style::new().fg(Color::Green).bold());

        let first_packet = encode_frame_diff(None, &first);
        let decoded_first = decode_frame_packet(&first_packet).expect("valid first packet");
        assert!(decoded_first.full_clear);
        assert_eq!(decoded_first.cols, 4);
        assert_eq!(decoded_first.rows, 2);
        assert_eq!(decoded_first.cells.len(), 8);
        assert_eq!(decoded_first.cells[0].symbol, "◆");
        assert_eq!(decoded_first.cells[0].bg_rgb, [0, 0, 0]);
        assert!(decoded_first.cells[0].bold);

        let mut second = first.clone();
        second.set_string(2, 0, "go", Style::new().fg(Color::Yellow));
        let second_packet = encode_frame_diff(Some(&first), &second);
        let decoded_second = decode_frame_packet(&second_packet).expect("valid diff packet");
        assert!(!decoded_second.full_clear);
        assert_eq!(decoded_second.cells.len(), 2);
        assert_eq!(decoded_second.cells[0].col, 2);
        assert_eq!(decoded_second.cells[0].symbol, "g");
        assert_eq!(decoded_second.cells[1].col, 3);
        assert_eq!(decoded_second.cells[1].symbol, "o");
    }

    #[test]
    fn decode_rejects_excessive_count_and_encode_clips_utf8_on_char_boundary() {
        let mut bogus_over_grid = Vec::new();
        bogus_over_grid.extend_from_slice(&FRAME_MAGIC);
        bogus_over_grid.extend_from_slice(&4u16.to_be_bytes());
        bogus_over_grid.extend_from_slice(&2u16.to_be_bytes());
        bogus_over_grid.push(0);
        bogus_over_grid.extend_from_slice(&9u32.to_be_bytes());
        assert_eq!(decode_frame_packet(&bogus_over_grid), None);

        let mut bogus_huge = Vec::new();
        bogus_huge.extend_from_slice(&FRAME_MAGIC);
        bogus_huge.extend_from_slice(&100u16.to_be_bytes());
        bogus_huge.extend_from_slice(&100u16.to_be_bytes());
        bogus_huge.push(0);
        bogus_huge.extend_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(decode_frame_packet(&bogus_huge), None);

        // Zero or oversized grids (> MAX_GRID_CELLS) must be rejected even with count == 0.
        for (bad_cols, bad_rows) in [
            (0_u16, 10_u16),
            (10_u16, 0_u16),
            (513_u16, 256_u16),
            (u16::MAX, u16::MAX),
        ] {
            let mut bad_hdr = Vec::new();
            encode_unchanged_header_into(bad_cols, bad_rows, &mut bad_hdr);
            assert_eq!(decode_frame_packet(&bad_hdr), None);
        }
        let mut max_ok_hdr = Vec::new();
        encode_unchanged_header_into(512, 256, &mut max_ok_hdr);
        assert!(decode_frame_packet(&max_ok_hdr).is_some());

        let mut long_buf = Buffer::empty(Rect::new(0, 0, 1, 1));
        let mut overlong = String::from("a");
        overlong.push_str(&"中".repeat(100));
        long_buf[(0, 0)].set_symbol(&overlong);
        let packet = encode_frame_diff(None, &long_buf);
        let decoded = decode_frame_packet(&packet).expect("valid clipped utf8 packet");
        assert_eq!(decoded.cells.len(), 1);
        assert_eq!(decoded.cells[0].symbol.len(), 253);
        assert!(decoded.cells[0].symbol.starts_with("a中"));
    }

    #[test]
    fn dirty_diff_expands_wide_glyph_lead_and_trail_cells_without_duplicates() {
        let area = Rect::new(0, 0, 4, 1);
        let mut first = Buffer::empty(area);
        first.set_string(0, 0, "中文", Style::new().fg(Color::White));
        assert_eq!(first[(0, 0)].cell_width(), 2);
        assert_eq!(first[(2, 0)].cell_width(), 2);

        // Overwriting only the trail cell (1, 0) must also emit lead cell (0, 0).
        let mut trail_overwritten = first.clone();
        trail_overwritten[(1, 0)].set_symbol("x");
        let packet_a = encode_frame_diff(Some(&first), &trail_overwritten);
        let decoded_a = decode_frame_packet(&packet_a).expect("valid trail diff");
        let cols_a: Vec<u16> = decoded_a.cells.iter().map(|c| c.col).collect();
        assert_eq!(cols_a, [0, 1]);

        // Overwriting only the lead cell (0, 0) must also emit its trail cell (1, 0).
        let mut lead_overwritten = first.clone();
        lead_overwritten[(0, 0)].set_symbol("a");
        let packet_b = encode_frame_diff(Some(&first), &lead_overwritten);
        let decoded_b = decode_frame_packet(&packet_b).expect("valid lead diff");
        let cols_b: Vec<u16> = decoded_b.cells.iter().map(|c| c.col).collect();
        assert_eq!(cols_b, [0, 1]);

        // Explicit CellDiffOption::Skip changes are detected and expand to the lead cell.
        let narrow = Buffer::empty(area);
        let mut with_skip = narrow.clone();
        with_skip[(1, 0)].set_diff_option(CellDiffOption::Skip);
        let packet_c = encode_frame_diff(Some(&narrow), &with_skip);
        let decoded_c = decode_frame_packet(&packet_c).expect("valid skip diff");
        let cols_c: Vec<u16> = decoded_c.cells.iter().map(|c| c.col).collect();
        assert_eq!(cols_c, [0, 1]);
        assert!(decoded_c.cells[1].skip_trail);
        assert!(decoded_c.cells[1].symbol.is_empty());
    }

    #[test]
    fn encodes_authoritative_width_and_skip_flags_for_symbols_cjk_flags_and_skip() {
        let area = Rect::new(0, 0, 8, 1);
        let mut buf = Buffer::empty(area);
        // 1-col symbol '🛡' followed immediately by 'o', then 2-col CJK '中', then 2-col flag '🇨🇳'.
        buf.set_string(0, 0, "🛡o中🇨🇳", Style::new().fg(Color::White).bold());
        buf[(7, 0)].set_diff_option(CellDiffOption::Skip);

        let packet = encode_frame_diff(None, &buf);
        let decoded = decode_frame_packet(&packet).expect("valid packet with flags");
        assert_eq!(decoded.cells.len(), 8);

        // Col 0: 1-col symbol '🛡' must NOT be marked wide_lead.
        assert_eq!(decoded.cells[0].symbol, "🛡");
        assert!(decoded.cells[0].bold);
        assert!(!decoded.cells[0].wide_lead);
        assert!(!decoded.cells[0].skip_trail);

        // Col 1: 'o' immediately follows 1-col symbol without skip_trail.
        assert_eq!(decoded.cells[1].symbol, "o");
        assert!(!decoded.cells[1].wide_lead);
        assert!(!decoded.cells[1].skip_trail);

        // Col 2..3: 2-col CJK '中' lead + skip_trail continuation (0 symbol bytes).
        assert_eq!(decoded.cells[2].symbol, "中");
        assert!(decoded.cells[2].bold);
        assert!(decoded.cells[2].wide_lead);
        assert!(!decoded.cells[2].skip_trail);
        assert!(decoded.cells[3].skip_trail);
        assert!(!decoded.cells[3].wide_lead);
        assert!(decoded.cells[3].symbol.is_empty());

        // Col 4..5: 2-col regional indicator '🇨🇳' lead + skip_trail continuation.
        assert_eq!(decoded.cells[4].symbol, "🇨🇳");
        assert!(decoded.cells[4].wide_lead);
        assert!(!decoded.cells[4].skip_trail);
        assert!(decoded.cells[5].skip_trail);
        assert!(!decoded.cells[5].wide_lead);
        assert!(decoded.cells[5].symbol.is_empty());

        // Col 7: explicit CellDiffOption::Skip emits CELL_FLAG_SKIP_TRAIL with sym_len == 0.
        assert!(decoded.cells[7].skip_trail);
        assert!(!decoded.cells[7].wide_lead);
        assert!(!decoded.cells[7].bold);
        assert!(decoded.cells[7].symbol.is_empty());
    }

    #[test]
    fn identical_frames_encode_header_only_diff() {
        let mut buf = Buffer::empty(Rect::new(0, 0, 6, 2));
        buf.set_string(0, 0, "中a", Style::new().fg(Color::Green));
        let packet = encode_frame_diff(Some(&buf), &buf.clone());
        assert_eq!(packet.len(), 13);
        let decoded = decode_frame_packet(&packet).expect("valid idle diff");
        assert!(!decoded.full_clear);
        assert!(decoded.cells.is_empty());
    }

    #[test]
    fn decode_rejects_out_of_bounds_cells_and_trailing_garbage() {
        let mut valid_buf = Buffer::empty(Rect::new(0, 0, 2, 2));
        valid_buf.set_string(0, 0, "a", Style::new());
        let mut with_trailing = encode_frame_diff(None, &valid_buf);
        with_trailing.push(0xFF);
        assert_eq!(decode_frame_packet(&with_trailing), None);

        // Out-of-bounds col (col == cols == 2).
        let mut oob_col = Vec::new();
        oob_col.extend_from_slice(&FRAME_MAGIC);
        oob_col.extend_from_slice(&2u16.to_be_bytes());
        oob_col.extend_from_slice(&2u16.to_be_bytes());
        oob_col.push(0);
        oob_col.extend_from_slice(&1u32.to_be_bytes());
        oob_col.extend_from_slice(&2u16.to_be_bytes()); // col == cols
        oob_col.extend_from_slice(&0u16.to_be_bytes()); // row == 0
        oob_col.extend_from_slice(&[0xff, 0xff, 0xff]);
        oob_col.extend_from_slice(&[0x00, 0x00, 0x00]);
        oob_col.push(0);
        oob_col.push(1);
        oob_col.push(b'x');
        assert_eq!(decode_frame_packet(&oob_col), None);

        // Out-of-bounds row (row == rows == 2).
        let mut oob_row = oob_col;
        oob_row[13..15].copy_from_slice(&0u16.to_be_bytes()); // col == 0
        oob_row[15..17].copy_from_slice(&2u16.to_be_bytes()); // row == rows
        assert_eq!(decode_frame_packet(&oob_row), None);
    }

    #[test]
    fn encode_frame_diff_into_matches_wrapper_and_reuses_buffers() {
        let area = Rect::new(0, 0, 6, 2);
        let mut first = Buffer::empty(area);
        first.set_string(0, 0, "中a", Style::new().fg(Color::Green).bold());

        let mut base_dirty = Vec::new();
        let mut expanded = Vec::new();
        let mut out = Vec::new();

        encode_frame_diff_into(None, &first, &mut base_dirty, &mut expanded, &mut out);
        assert_eq!(out, encode_frame_diff(None, &first));
        let cap_after_first = out.capacity();
        let dirty_cap = expanded.capacity();

        let mut second = first.clone();
        second.set_string(2, 0, "bc", Style::new().fg(Color::Yellow));
        encode_frame_diff_into(
            Some(&first),
            &second,
            &mut base_dirty,
            &mut expanded,
            &mut out,
        );
        assert_eq!(out, encode_frame_diff(Some(&first), &second));
        assert_eq!(out.capacity(), cap_after_first);
        assert_eq!(expanded.capacity(), dirty_cap);

        encode_frame_diff_into(
            Some(&second),
            &second,
            &mut base_dirty,
            &mut expanded,
            &mut out,
        );
        assert_eq!(out.len(), 13);
        assert_eq!(out, encode_frame_diff(Some(&second), &second));

        let mut unchanged_header = Vec::new();
        encode_unchanged_header_into(6, 2, &mut unchanged_header);
        assert_eq!(out, unchanged_header);
    }
}
