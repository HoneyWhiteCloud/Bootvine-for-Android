use std::str::from_utf8;

use ratatui_core::{
    buffer::{Buffer, Cell},
    style::{Color, Modifier},
};

pub const FRAME_MAGIC: [u8; 4] = *b"BVF1";

const DEFAULT_FG_RGB: [u8; 3] = [0xc0, 0xca, 0xf5];
const PURE_BLACK_RGB: [u8; 3] = [0x00, 0x00, 0x00];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DirtyCell {
    pub col: u16,
    pub row: u16,
    pub fg_rgb: [u8; 3],
    pub bg_rgb: [u8; 3],
    pub bold: bool,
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
    left.symbol() == right.symbol()
        && left.fg == right.fg
        && left.bg == right.bg
        && left.modifier.contains(Modifier::BOLD) == right.modifier.contains(Modifier::BOLD)
}

#[must_use]
pub fn encode_frame_diff(previous: Option<&Buffer>, current: &Buffer) -> Vec<u8> {
    let cols = current.area.width;
    let rows = current.area.height;
    let full_clear = previous.is_none_or(|prev| prev.area != current.area);
    let mut dirty_cells = Vec::new();

    for (index, cell) in current.content.iter().enumerate() {
        let unchanged = !full_clear
            && previous
                .and_then(|prev| prev.content.get(index))
                .is_some_and(|prev_cell| cell_visually_equal(prev_cell, cell));
        if unchanged {
            continue;
        }
        let (col, row) = current.pos_of(index);
        dirty_cells.push(DirtyCell {
            col,
            row,
            fg_rgb: color_to_rgb(cell.fg, DEFAULT_FG_RGB),
            bg_rgb: color_to_rgb(cell.bg, PURE_BLACK_RGB),
            bold: cell.modifier.contains(Modifier::BOLD),
            symbol: cell.symbol().to_owned(),
        });
    }

    let mut out = Vec::with_capacity(13 + dirty_cells.len() * 14);
    out.extend_from_slice(&FRAME_MAGIC);
    out.extend_from_slice(&cols.to_be_bytes());
    out.extend_from_slice(&rows.to_be_bytes());
    out.push(u8::from(full_clear));
    let count = u32::try_from(dirty_cells.len()).expect("frame cell count fits in u32");
    out.extend_from_slice(&count.to_be_bytes());

    for cell in dirty_cells {
        out.extend_from_slice(&cell.col.to_be_bytes());
        out.extend_from_slice(&cell.row.to_be_bytes());
        out.extend_from_slice(&cell.fg_rgb);
        out.extend_from_slice(&cell.bg_rgb);
        out.push(u8::from(cell.bold));
        let bytes = cell.symbol.as_bytes();
        let clipped_len = bytes.len().min(usize::from(u8::MAX));
        let len_byte = u8::try_from(clipped_len).expect("clipped length fits in u8");
        out.push(len_byte);
        out.extend_from_slice(&bytes[..clipped_len]);
    }
    out
}

#[must_use]
pub fn decode_frame_packet(packet: &[u8]) -> Option<DecodedFrame> {
    if packet.len() < 13 || packet[..4] != FRAME_MAGIC {
        return None;
    }
    let cols = u16::from_be_bytes([packet[4], packet[5]]);
    let rows = u16::from_be_bytes([packet[6], packet[7]]);
    let full_clear = packet[8] != 0;
    let count = usize::try_from(u32::from_be_bytes([
        packet[9], packet[10], packet[11], packet[12],
    ]))
    .inspect_err(|_| ())
    .ok()?;
    let mut cursor = 13usize;
    let mut cells = Vec::with_capacity(count);
    for _ in 0..count {
        let next_header = cursor.checked_add(12)?;
        if next_header > packet.len() {
            return None;
        }
        let col = u16::from_be_bytes([packet[cursor], packet[cursor + 1]]);
        let row = u16::from_be_bytes([packet[cursor + 2], packet[cursor + 3]]);
        let fg_rgb = [packet[cursor + 4], packet[cursor + 5], packet[cursor + 6]];
        let bg_rgb = [packet[cursor + 7], packet[cursor + 8], packet[cursor + 9]];
        let bold = packet[cursor + 10] != 0;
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
            symbol,
        });
        cursor = sym_end;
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
}
