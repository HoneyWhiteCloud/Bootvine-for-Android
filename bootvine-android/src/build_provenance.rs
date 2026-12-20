use std::{
    cmp::Ordering,
    collections::BTreeMap,
    env,
    fmt::Write as _,
    fs::{self, File},
    io::{self, Read},
    path::Path,
    str::from_utf8,
};

use rustix::fs::{FileType, Mode, OFlags, fstat, open};

const OFFICIAL_PUBLIC_MODULUS_HEX: &str = concat!(
    "ee0474db019ba14c429b460581bb353fe49c2b9697d231a7122a7506eb560ff5",
    "bda56ea31411ab944fa93a50f7033d2f28a13e21394ab0e6ad3e9a9012c75dd0",
    "0d984867fd517f42098bdd11382acd240c70f1a14ee8fde23bed398168a04d42",
    "170f2f31e7797e476d193eff17a22aad4d64b2cdd90235f79133f6b73d9fc64e",
    "870a335d1dd21fdc3815b86173b0573e8676a2833fdfa362fe886e7d1167114c",
    "db194c82f199667e62f72a1bf8b23f9e643459c0b397cb64d960d4b99181c74b",
    "3ec8a17e3d049c79b3619c2c97af182036af4e717ea4ab875585d1c5228a300d",
    "f614fafff79d1b8e38f9c093496df847621d8a527296fae1bd6503c4237d6bed",
);

const RSA_BLOCK_BYTES: usize = 256;
const RSA_LIMBS: usize = 32;
const MAX_BUILD_INFO_BYTES: u64 = 256 * 1024;

// RFC 8017 Section 9.2 ASN.1 DER DigestInfo prefix for SHA-256 (19 bytes)
const SHA256_DER_PREFIX: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

const REQUIRED_MANIFEST_FILES: &[&str] = &[
    "action.sh",
    "bin/bootvine-surface.jar",
    "fonts/bootvine-mono.ttf",
    "module.prop",
    "post-fs-data.sh",
    "webroot/app.js",
    "webroot/index.html",
];

const ALLOWED_UNTRACKED_MODULE_FILES: &[&str] = &[
    "bin/bootvine-android",
    "webroot/js/build-info.js",
    "config.toml",
    "config.toml.tmp",
    "compat-report.json",
    "compat-report.json.tmp",
    "customize.sh",
    "skip_mount",
    "disable",
    "remove",
    "update",
    ".ksu_hot_install",
];

const SHA256_K: [u32; 64] = [
    0x428a_2f98,
    0x7137_4491,
    0xb5c0_fbcf,
    0xe9b5_dba5,
    0x3956_c25b,
    0x59f1_11f1,
    0x923f_82a4,
    0xab1c_5ed5,
    0xd807_aa98,
    0x1283_5b01,
    0x2431_85be,
    0x550c_7dc3,
    0x72be_5d74,
    0x80de_b1fe,
    0x9bdc_06a7,
    0xc19b_f174,
    0xe49b_69c1,
    0xefbe_4786,
    0x0fc1_9dc6,
    0x240c_a1cc,
    0x2de9_2c6f,
    0x4a74_84aa,
    0x5cb0_a9dc,
    0x76f9_88da,
    0x983e_5152,
    0xa831_c66d,
    0xb003_27c8,
    0xbf59_7fc7,
    0xc6e0_0bf3,
    0xd5a7_9147,
    0x06ca_6351,
    0x1429_2967,
    0x27b7_0a85,
    0x2e1b_2138,
    0x4d2c_6dfc,
    0x5338_0d13,
    0x650a_7354,
    0x766a_0abb,
    0x81c2_c92e,
    0x9272_2c85,
    0xa2bf_e8a1,
    0xa81a_664b,
    0xc24b_8b70,
    0xc76c_51a3,
    0xd192_e819,
    0xd699_0624,
    0xf40e_3585,
    0x106a_a070,
    0x19a4_c116,
    0x1e37_6c08,
    0x2748_774c,
    0x34b0_bcb5,
    0x391c_0cb3,
    0x4ed8_aa4a,
    0x5b9c_ca4f,
    0x682e_6ff3,
    0x748f_82ee,
    0x78a5_636f,
    0x84c8_7814,
    0x8cc7_0208,
    0x90be_fffa,
    0xa450_6ceb,
    0xbef9_a3f7,
    0xc671_78f2,
];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BuildStatus {
    Release,
    Prerelease,
    Ci,
    CiUnsigned,
    #[default]
    Local,
}

impl BuildStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Release => "release",
            Self::Prerelease => "prerelease",
            Self::Ci => "ci",
            Self::CiUnsigned => "ci_unsigned",
            Self::Local => "local",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuildProvenance {
    pub channel: String,
    pub commit: String,
    pub official_signature_valid: bool,
    pub live_integrity_ok: bool,
    pub status: BuildStatus,
}

impl Default for BuildProvenance {
    fn default() -> Self {
        Self {
            channel: "local".to_owned(),
            commit: "unknown".to_owned(),
            official_signature_valid: false,
            live_integrity_ok: false,
            status: BuildStatus::Local,
        }
    }
}

#[derive(Clone, Debug)]
struct ParsedBuildInfo {
    schema: u64,
    channel: String,
    version: String,
    version_code: u64,
    commit: String,
    bins: Vec<String>,
    files: BTreeMap<String, String>,
    signature: String,
}

struct Sha256Hasher {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl Sha256Hasher {
    const fn new() -> Self {
        Self {
            state: [
                0x6a09_e667,
                0xbb67_ae85,
                0x3c6e_f372,
                0xa54f_f53a,
                0x510e_527f,
                0x9b05_688c,
                0x1f83_d9ab,
                0x5be0_cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    #[expect(
        clippy::disallowed_methods,
        reason = "FIPS 180-4 SHA-256 compression is defined by 32-bit modular addition modulo 2^32"
    )]
    fn compress_block(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut sched = [0u32; 64];
        for (idx, chunk) in block.as_chunks::<4>().0.iter().enumerate() {
            sched[idx] = u32::from_be_bytes(*chunk);
        }
        for idx in 16..64 {
            let s0 = sched[idx - 15].rotate_right(7)
                ^ sched[idx - 15].rotate_right(18)
                ^ (sched[idx - 15] >> 3);
            let s1 = sched[idx - 2].rotate_right(17)
                ^ sched[idx - 2].rotate_right(19)
                ^ (sched[idx - 2] >> 10);
            sched[idx] = sched[idx - 16]
                .wrapping_add(s0)
                .wrapping_add(sched[idx - 7])
                .wrapping_add(s1);
        }

        let [
            mut reg_a,
            mut reg_b,
            mut reg_c,
            mut reg_d,
            mut reg_e,
            mut reg_f,
            mut reg_g,
            mut reg_h,
        ] = *state;
        for idx in 0..64 {
            let sum1 = reg_e.rotate_right(6) ^ reg_e.rotate_right(11) ^ reg_e.rotate_right(25);
            let choose = (reg_e & reg_f) ^ ((!reg_e) & reg_g);
            let temp1 = reg_h
                .wrapping_add(sum1)
                .wrapping_add(choose)
                .wrapping_add(SHA256_K[idx])
                .wrapping_add(sched[idx]);
            let sum0 = reg_a.rotate_right(2) ^ reg_a.rotate_right(13) ^ reg_a.rotate_right(22);
            let majority = (reg_a & reg_b) ^ (reg_a & reg_c) ^ (reg_b & reg_c);
            let temp2 = sum0.wrapping_add(majority);

            reg_h = reg_g;
            reg_g = reg_f;
            reg_f = reg_e;
            reg_e = reg_d.wrapping_add(temp1);
            reg_d = reg_c;
            reg_c = reg_b;
            reg_b = reg_a;
            reg_a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(reg_a);
        state[1] = state[1].wrapping_add(reg_b);
        state[2] = state[2].wrapping_add(reg_c);
        state[3] = state[3].wrapping_add(reg_d);
        state[4] = state[4].wrapping_add(reg_e);
        state[5] = state[5].wrapping_add(reg_f);
        state[6] = state[6].wrapping_add(reg_g);
        state[7] = state[7].wrapping_add(reg_h);
    }

    fn update(&mut self, mut data: &[u8]) {
        let added = u64::try_from(data.len()).expect("chunk length fits in u64");
        self.total_bytes = self
            .total_bytes
            .checked_add(added)
            .expect("SHA-256 input smaller than 2^64 bytes");
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                Self::compress_block(&mut self.state, &self.buf);
                self.buf_len = 0;
            }
        }
        let (full_blocks, rem) = data.as_chunks::<64>();
        for block in full_blocks {
            Self::compress_block(&mut self.state, block);
        }
        if !rem.is_empty() {
            self.buf[..rem.len()].copy_from_slice(rem);
            self.buf_len = rem.len();
        }
    }

    fn finalize(mut self) -> [u8; 32] {
        let bit_len = self
            .total_bytes
            .checked_mul(8)
            .expect("SHA-256 message bit length fits in u64");
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;

        if self.buf_len > 56 {
            self.buf[self.buf_len..64].fill(0);
            Self::compress_block(&mut self.state, &self.buf);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        Self::compress_block(&mut self.state, &self.buf);

        let mut out = [0u8; 32];
        for (i, word) in self.state.iter().enumerate() {
            out[i * 4..(i + 1) * 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }
}

#[must_use]
pub fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256Hasher::new();
    hasher.update(data);
    hasher.finalize()
}

fn encode_hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(s, "{b:02x}");
    }
    s
}

fn open_regular_file_nofollow(path: &Path) -> io::Result<File> {
    let fd = open(
        path,
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .map_err(io::Error::from)?;
    let stat = fstat(&fd).map_err(io::Error::from)?;
    if FileType::from_raw_mode(stat.st_mode) != FileType::RegularFile {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "not a regular file",
        ));
    }
    Ok(File::from(fd))
}

fn read_build_info_js_nofollow(path: &Path) -> io::Result<String> {
    let file = open_regular_file_nofollow(path)?;
    let mut buf = String::new();
    file.take(MAX_BUILD_INFO_BYTES + 1)
        .read_to_string(&mut buf)?;
    if u64::try_from(buf.len()).is_ok_and(|n| n <= MAX_BUILD_INFO_BYTES) {
        Ok(buf)
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "build-info.js exceeds size limit",
        ))
    }
}

fn sha256_regular_file_hex(path: &Path) -> io::Result<String> {
    let mut file = open_regular_file_nofollow(path)?;
    let mut hasher = Sha256Hasher::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(encode_hex_lower(&hasher.finalize()))
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        _ => None,
    }
}

fn parse_lower_hex_2048(hex: &str) -> Option<[u64; RSA_LIMBS]> {
    if hex.len() != RSA_BLOCK_BYTES * 2 {
        return None;
    }
    let raw_hex = hex.as_bytes();
    let mut bytes = [0u8; RSA_BLOCK_BYTES];
    for i in 0..RSA_BLOCK_BYTES {
        let hi = hex_nibble(raw_hex[i * 2])?;
        let lo = hex_nibble(raw_hex[i * 2 + 1])?;
        bytes[i] = (hi << 4) | lo;
    }
    // Convert big-endian 256 bytes into little-endian [u64; 32] limbs
    let mut limbs = [0u64; RSA_LIMBS];
    for (limb_idx, slot) in limbs.iter_mut().enumerate() {
        let byte_end = RSA_BLOCK_BYTES - limb_idx * 8;
        let chunk = &bytes[byte_end - 8..byte_end];
        *slot = u64::from_be_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
    }
    Some(limbs)
}

fn limbs_to_be_bytes(limbs: &[u64; RSA_LIMBS]) -> [u8; RSA_BLOCK_BYTES] {
    let mut out = [0u8; RSA_BLOCK_BYTES];
    for (limb_idx, &word) in limbs.iter().enumerate() {
        let byte_end = RSA_BLOCK_BYTES - limb_idx * 8;
        out[byte_end - 8..byte_end].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn cmp_2048(a: &[u64; RSA_LIMBS], b: &[u64; RSA_LIMBS]) -> Ordering {
    for idx in (0..RSA_LIMBS).rev() {
        match a[idx].cmp(&b[idx]) {
            Ordering::Equal => {}
            non_eq => return non_eq,
        }
    }
    Ordering::Equal
}

fn is_zero_or_one_2048(a: &[u64; RSA_LIMBS]) -> bool {
    a[1..].iter().all(|&w| w == 0) && a[0] <= 1
}

fn sub_assign_2048(a: &mut [u64; RSA_LIMBS], b: &[u64; RSA_LIMBS]) {
    let mut borrow = false;
    for idx in 0..RSA_LIMBS {
        let (diff1, b1) = a[idx].overflowing_sub(b[idx]);
        let (diff2, b2) = diff1.overflowing_sub(u64::from(borrow));
        a[idx] = diff2;
        borrow = b1 || b2;
    }
}

fn shl1_mod_2048(a: &mut [u64; RSA_LIMBS], modulus: &[u64; RSA_LIMBS]) {
    let mut carry = 0u64;
    for word in a.iter_mut() {
        let next_carry = *word >> 63;
        *word = (*word << 1) | carry;
        carry = next_carry;
    }
    if carry != 0 || cmp_2048(a, modulus) != Ordering::Less {
        sub_assign_2048(a, modulus);
    }
}

const fn split_u128(val: u128) -> (u64, u64) {
    let bytes = val.to_le_bytes();
    let lo = u64::from_le_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    ]);
    let hi = u64::from_le_bytes([
        bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15],
    ]);
    (lo, hi)
}

#[expect(
    clippy::disallowed_methods,
    reason = "Montgomery n0' = -N^{-1} mod 2^64 is defined by 64-bit modular arithmetic modulo 2^64"
)]
fn mont_n0_prime(n0: u64) -> u64 {
    let mut inv = 1_u64;
    for _ in 0..6 {
        let prod = n0.wrapping_mul(inv);
        inv = inv.wrapping_mul(2_u64.wrapping_sub(prod));
    }
    inv.wrapping_neg()
}

#[expect(
    clippy::disallowed_methods,
    reason = "Montgomery reduction quotient m = t[0] * n0' mod 2^64 is defined by 64-bit modular multiplication"
)]
fn mont_mul_2048(
    a: &[u64; RSA_LIMBS],
    b: &[u64; RSA_LIMBS],
    modulus: &[u64; RSA_LIMBS],
    n0_prime: u64,
) -> [u64; RSA_LIMBS] {
    let mut t = [0_u64; RSA_LIMBS + 2];
    for &ai in a {
        let ai_wide = u128::from(ai);
        let mut carry = 0_u64;
        for j in 0..RSA_LIMBS {
            let prod = ai_wide * u128::from(b[j]) + u128::from(t[j]) + u128::from(carry);
            let (lo, hi) = split_u128(prod);
            t[j] = lo;
            carry = hi;
        }
        let top_sum = u128::from(t[RSA_LIMBS]) + u128::from(carry);
        let (top_lo, top_hi) = split_u128(top_sum);
        t[RSA_LIMBS] = top_lo;
        t[RSA_LIMBS + 1] = top_hi;

        let m = t[0].wrapping_mul(n0_prime);
        let m_wide = u128::from(m);
        let (_, mut red_carry) = split_u128(u128::from(t[0]) + m_wide * u128::from(modulus[0]));
        for j in 1..RSA_LIMBS {
            let prod = m_wide * u128::from(modulus[j]) + u128::from(t[j]) + u128::from(red_carry);
            let (lo, hi) = split_u128(prod);
            t[j - 1] = lo;
            red_carry = hi;
        }
        let red_top = u128::from(t[RSA_LIMBS]) + u128::from(red_carry);
        let (red_lo, red_hi) = split_u128(red_top);
        t[RSA_LIMBS - 1] = red_lo;
        t[RSA_LIMBS] = t[RSA_LIMBS + 1]
            .checked_add(red_hi)
            .expect("Montgomery carry <= 2");
        t[RSA_LIMBS + 1] = 0;
    }

    let mut out = [0_u64; RSA_LIMBS];
    out.copy_from_slice(&t[..RSA_LIMBS]);
    if t[RSA_LIMBS] != 0 || cmp_2048(&out, modulus) != Ordering::Less {
        sub_assign_2048(&mut out, modulus);
    }
    out
}

fn mont_r2_mod_2048(modulus: &[u64; RSA_LIMBS], n0_prime: u64) -> [u64; RSA_LIMBS] {
    let mut x = [0_u64; RSA_LIMBS];
    if modulus[RSA_LIMBS - 1] >= (1_u64 << 63) {
        let mut borrow = false;
        for idx in 0..RSA_LIMBS {
            let (diff1, b1) = 0_u64.overflowing_sub(modulus[idx]);
            let (diff2, b2) = diff1.overflowing_sub(u64::from(borrow));
            x[idx] = diff2;
            borrow = b1 || b2;
        }
    } else {
        x[0] = 1;
        for _ in 0..2048 {
            shl1_mod_2048(&mut x, modulus);
        }
    }
    for _ in 0..64 {
        shl1_mod_2048(&mut x, modulus);
    }
    for _ in 0..5 {
        x = mont_mul_2048(&x, &x, modulus, n0_prime);
    }
    x
}

#[cfg(test)]
fn mul_mod_2048(
    a: &[u64; RSA_LIMBS],
    b: &[u64; RSA_LIMBS],
    modulus: &[u64; RSA_LIMBS],
) -> [u64; RSA_LIMBS] {
    let n0_prime = mont_n0_prime(modulus[0]);
    let r2 = mont_r2_mod_2048(modulus, n0_prime);
    let a_mont = mont_mul_2048(a, &r2, modulus, n0_prime);
    mont_mul_2048(&a_mont, b, modulus, n0_prime)
}

fn pow_65537_mod_2048(sig: &[u64; RSA_LIMBS], modulus: &[u64; RSA_LIMBS]) -> [u64; RSA_LIMBS] {
    let n0_prime = mont_n0_prime(modulus[0]);
    let r2 = mont_r2_mod_2048(modulus, n0_prime);
    let sig_mont = mont_mul_2048(sig, &r2, modulus, n0_prime);
    let mut cur = sig_mont;
    for _ in 0..16 {
        cur = mont_mul_2048(&cur, &cur, modulus, n0_prime);
    }
    let res_mont = mont_mul_2048(&cur, &sig_mont, modulus, n0_prime);
    let mut one = [0_u64; RSA_LIMBS];
    one[0] = 1;
    mont_mul_2048(&res_mont, &one, modulus, n0_prime)
}

#[must_use]
pub fn verify_rsa2048_pkcs1_v15_sha256(message: &[u8], sig_hex: &str) -> bool {
    let Some(modulus) = parse_lower_hex_2048(OFFICIAL_PUBLIC_MODULUS_HEX) else {
        return false;
    };
    if (modulus[0] & 1) == 0 {
        return false;
    }
    let Some(sig) = parse_lower_hex_2048(sig_hex) else {
        return false;
    };
    if is_zero_or_one_2048(&sig) || cmp_2048(&sig, &modulus) != Ordering::Less {
        return false;
    }

    let em_limbs = pow_65537_mod_2048(&sig, &modulus);
    let em = limbs_to_be_bytes(&em_limbs);
    let digest = sha256_bytes(message);
    let t_len = SHA256_DER_PREFIX.len() + digest.len();
    let ps_end = RSA_BLOCK_BYTES - t_len - 1;

    let mut diff = em[0];
    diff |= em[1] ^ 0x01;
    for &b in &em[2..ps_end] {
        diff |= b ^ 0xff;
    }
    diff |= em[ps_end];
    let der_start = ps_end + 1;
    for (idx, &expected) in SHA256_DER_PREFIX.iter().enumerate() {
        diff |= em[der_start + idx] ^ expected;
    }
    let hash_start = der_start + SHA256_DER_PREFIX.len();
    for (idx, &expected) in digest.iter().enumerate() {
        diff |= em[hash_start + idx] ^ expected;
    }
    diff == 0
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_safe_rel_path(rel: &str) -> bool {
    !rel.is_empty()
        && !rel.starts_with('/')
        && !rel.contains("..")
        && !rel.contains("//")
        && rel.bytes().all(
            |b| matches!(b, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'.' | b'_' | b'/' | b'-'),
        )
}

// Minimal strict JSON cursor for our flat `window.BootvineBuildInfo={...};` manifest.
struct JsonCursor<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonCursor<'a> {
    const fn new(src: &'a str) -> Self {
        Self {
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn consume_byte(&mut self, expected: u8) -> bool {
        self.skip_ws();
        if self.pos < self.bytes.len() && self.bytes[self.pos] == expected {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn peek_byte(&mut self) -> Option<u8> {
        self.skip_ws();
        self.bytes.get(self.pos).copied()
    }

    fn parse_string(&mut self) -> Option<String> {
        if !self.consume_byte(b'"') {
            return None;
        }
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let ch = self.bytes[self.pos];
            self.pos += 1;
            match ch {
                b'"' => return Some(out),
                b'\\' => {
                    if self.pos >= self.bytes.len() {
                        return None;
                    }
                    let esc = self.bytes[self.pos];
                    self.pos += 1;
                    match esc {
                        b'"' | b'\\' | b'/' => out.push(char::from(esc)),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        _ => return None,
                    }
                }
                0x20..=0x7e => out.push(char::from(ch)),
                _ => return None,
            }
        }
        None
    }

    fn parse_u64(&mut self) -> Option<u64> {
        self.skip_ws();
        let start = self.pos;
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
            self.pos += 1;
        }
        if self.pos == start {
            return None;
        }
        from_utf8(&self.bytes[start..self.pos])
            .ok()?
            .parse::<u64>()
            .ok()
    }

    fn parse_string_array(&mut self) -> Option<Vec<String>> {
        if !self.consume_byte(b'[') {
            return None;
        }
        let mut items = Vec::new();
        if self.consume_byte(b']') {
            return Some(items);
        }
        loop {
            items.push(self.parse_string()?);
            if self.consume_byte(b']') {
                return Some(items);
            }
            if !self.consume_byte(b',') {
                return None;
            }
        }
    }

    fn parse_string_map(&mut self) -> Option<BTreeMap<String, String>> {
        if !self.consume_byte(b'{') {
            return None;
        }
        let mut map = BTreeMap::new();
        if self.consume_byte(b'}') {
            return Some(map);
        }
        loop {
            let key = self.parse_string()?;
            if !self.consume_byte(b':') {
                return None;
            }
            let val = self.parse_string()?;
            if map.insert(key, val).is_some() {
                return None;
            }
            if self.consume_byte(b'}') {
                return Some(map);
            }
            if !self.consume_byte(b',') {
                return None;
            }
        }
    }
}

fn extract_build_info_json(js_text: &str) -> Option<&str> {
    let trimmed = js_text.strip_suffix('\n').unwrap_or(js_text);
    let raw_inner = if let Some(rest) = trimmed.strip_prefix("window.BootvineBuildInfo=") {
        rest.strip_suffix(';')?
    } else {
        let rest = trimmed.strip_prefix("window.BootvineBuildInfo = Object.freeze(")?;
        rest.strip_suffix(");")?
    };
    let json_slice = raw_inner.trim_ascii();
    (json_slice.starts_with('{') && json_slice.ends_with('}')).then_some(json_slice)
}

fn parse_build_info_js(js_text: &str) -> Option<ParsedBuildInfo> {
    let json_slice = extract_build_info_json(js_text)?;
    let mut cur = JsonCursor::new(json_slice);
    if !cur.consume_byte(b'{') {
        return None;
    }

    let mut schema = None;
    let mut channel = None;
    let mut version = None;
    let mut version_code = None;
    let mut commit = None;
    let mut bins = None;
    let mut files = None;
    let mut signature = None;

    if cur.peek_byte()? != b'}' {
        loop {
            let key = cur.parse_string()?;
            if !cur.consume_byte(b':') {
                return None;
            }
            match key.as_str() {
                "schema" => {
                    if schema.replace(cur.parse_u64()?).is_some() {
                        return None;
                    }
                }
                "channel" => {
                    if channel.replace(cur.parse_string()?).is_some() {
                        return None;
                    }
                }
                "version" => {
                    if version.replace(cur.parse_string()?).is_some() {
                        return None;
                    }
                }
                "versionCode" => {
                    if version_code.replace(cur.parse_u64()?).is_some() {
                        return None;
                    }
                }
                "commit" => {
                    if commit.replace(cur.parse_string()?).is_some() {
                        return None;
                    }
                }
                "bins" => {
                    if bins.replace(cur.parse_string_array()?).is_some() {
                        return None;
                    }
                }
                "files" => {
                    if files.replace(cur.parse_string_map()?).is_some() {
                        return None;
                    }
                }
                "signature" => {
                    if signature.replace(cur.parse_string()?).is_some() {
                        return None;
                    }
                }
                _ => return None,
            }
            if cur.consume_byte(b'}') {
                break;
            }
            if !cur.consume_byte(b',') {
                return None;
            }
        }
    }
    cur.skip_ws();
    if cur.pos != cur.bytes.len() {
        return None;
    }

    Some(ParsedBuildInfo {
        schema: schema?,
        channel: channel?,
        version: version?,
        version_code: version_code?,
        commit: commit?,
        bins: bins?,
        files: files?,
        signature: signature?,
    })
}

fn build_canonical_manifest_bytes(info: &ParsedBuildInfo) -> Vec<u8> {
    let mut out = String::new();
    let _ = writeln!(out, "bootvine-build-v1");
    let _ = writeln!(out, "channel={}", info.channel);
    let _ = writeln!(out, "version={}", info.version);
    let _ = writeln!(out, "version_code={}", info.version_code);
    let _ = writeln!(out, "commit={}", info.commit);
    let _ = write!(out, "bins={}", info.bins.join(","));
    for (rel, hash) in &info.files {
        let _ = write!(out, "\nfile:{rel}={hash}");
    }
    out.into_bytes()
}

fn validate_manifest_shape(info: &ParsedBuildInfo) -> bool {
    if info.schema != 1 {
        return false;
    }
    if !matches!(
        info.channel.as_str(),
        "release" | "prerelease" | "ci" | "local"
    ) {
        return false;
    }
    if info.version.is_empty() || info.version_code == 0 || info.commit.is_empty() {
        return false;
    }
    if info.bins.is_empty() || !info.bins.iter().all(|h| is_hex64(h)) {
        return false;
    }
    if !REQUIRED_MANIFEST_FILES
        .iter()
        .all(|req| info.files.contains_key(*req))
    {
        return false;
    }
    info.files
        .iter()
        .all(|(k, v)| is_safe_rel_path(k) && is_hex64(v))
}

fn is_allowed_module_subdir(rel_norm: &str) -> bool {
    rel_norm == "bin"
        || rel_norm == "fonts"
        || rel_norm == "webroot"
        || rel_norm.starts_with("webroot/")
}

fn check_no_untracked_module_files(
    module_dir: &Path,
    cur_dir: &Path,
    tracked: &BTreeMap<String, String>,
) -> bool {
    let Ok(entries) = fs::read_dir(cur_dir) else {
        return false;
    };
    for entry_res in entries {
        let Ok(entry) = entry_res else {
            return false;
        };
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            return false;
        };
        if meta.file_type().is_symlink() {
            return false;
        }
        let Ok(rel) = path.strip_prefix(module_dir) else {
            return false;
        };
        let Some(rel_str) = rel.to_str() else {
            return false;
        };
        let normalized = rel_str.replace('\\', "/");
        if meta.file_type().is_dir() {
            if !is_allowed_module_subdir(&normalized) {
                return false;
            }
            if !check_no_untracked_module_files(module_dir, &path, tracked) {
                return false;
            }
        } else if meta.file_type().is_file() {
            if !tracked.contains_key(&normalized)
                && !ALLOWED_UNTRACKED_MODULE_FILES.contains(&normalized.as_str())
            {
                return false;
            }
        } else {
            return false;
        }
    }
    true
}

/// True when both paths resolve to the same on-disk file, so the (already verified)
/// module binary does not need to be read and hashed a second time.
fn is_same_file(left: &Path, right: &Path) -> bool {
    match (fs::canonicalize(left), fs::canonicalize(right)) {
        (Ok(lhs), Ok(rhs)) => lhs == rhs,
        _ => false,
    }
}

fn verify_live_files_on_disk(
    module_dir: &Path,
    info: &ParsedBuildInfo,
    running_exe: Option<&Path>,
) -> bool {
    let bin_path = module_dir.join("bin/bootvine-android");
    let Ok(bin_sha) = sha256_regular_file_hex(&bin_path) else {
        return false;
    };
    if !info.bins.iter().any(|h| h == &bin_sha) {
        return false;
    }

    if let Some(exe_path) = running_exe
        && !is_same_file(&bin_path, exe_path)
    {
        let Ok(exe_sha) = sha256_regular_file_hex(exe_path) else {
            return false;
        };
        if !info.bins.iter().any(|h| h == &exe_sha) {
            return false;
        }
    }

    for (rel, expected_sha) in &info.files {
        if !is_safe_rel_path(rel) {
            return false;
        }
        let Ok(actual_sha) = sha256_regular_file_hex(&module_dir.join(rel)) else {
            return false;
        };
        if &actual_sha != expected_sha {
            return false;
        }
    }

    check_no_untracked_module_files(module_dir, module_dir, &info.files)
}

#[must_use]
pub fn verify_module_provenance_with_exe(
    module_dir: &Path,
    running_exe: Option<&Path>,
) -> BuildProvenance {
    let info_path = module_dir.join("webroot/js/build-info.js");
    let Ok(js_text) = read_build_info_js_nofollow(&info_path) else {
        return BuildProvenance::default();
    };
    let Some(info) = parse_build_info_js(&js_text) else {
        return BuildProvenance::default();
    };

    let channel = info.channel.clone();
    let commit = if info.commit.is_empty() {
        "unknown".to_owned()
    } else {
        info.commit.clone()
    };

    let sig_valid = validate_manifest_shape(&info)
        && verify_rsa2048_pkcs1_v15_sha256(&build_canonical_manifest_bytes(&info), &info.signature);

    let live_ok = sig_valid && verify_live_files_on_disk(module_dir, &info, running_exe);

    let status = if sig_valid && live_ok {
        match channel.as_str() {
            "release" => BuildStatus::Release,
            "prerelease" => BuildStatus::Prerelease,
            "ci" => BuildStatus::Ci,
            _ => BuildStatus::Local,
        }
    } else if !sig_valid && channel == "ci" {
        BuildStatus::CiUnsigned
    } else {
        BuildStatus::Local
    };

    BuildProvenance {
        channel,
        commit,
        official_signature_valid: sig_valid,
        live_integrity_ok: live_ok,
        status,
    }
}

#[must_use]
pub fn verify_module_provenance(module_dir: &Path) -> BuildProvenance {
    let current_exe = env::current_exe().ok();
    verify_module_provenance_with_exe(module_dir, current_exe.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_fips_180_4_vectors() {
        assert_eq!(
            encode_hex_lower(&sha256_bytes(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            encode_hex_lower(&sha256_bytes(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            encode_hex_lower(&sha256_bytes(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn default_unbuilt_template_is_classified_as_local_unofficial() {
        use std::process::id as current_pid;

        let tmp = env::temp_dir().join(format!("bootvine-prov-default-{}", current_pid()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("webroot/js")).expect("create webroot/js");
        fs::write(
            tmp.join("webroot/js/build-info.js"),
            concat!(
                "window.BootvineBuildInfo = Object.freeze({\n",
                "  \"schema\": 1,\n",
                "  \"channel\": \"local\",\n",
                "  \"version\": \"v0.2.7\",\n",
                "  \"versionCode\": 270,\n",
                "  \"commit\": \"dev\",\n",
                "  \"bins\": [],\n",
                "  \"files\": {},\n",
                "  \"signature\": \"\"\n",
                "});\n"
            ),
        )
        .expect("write default build-info.js");

        let prov = verify_module_provenance_with_exe(&tmp, None);
        let _ = fs::remove_dir_all(&tmp);
        assert!(!prov.official_signature_valid);
        assert!(!prov.live_integrity_ok);
        assert_eq!(prov.status, BuildStatus::Local);
    }

    #[test]
    fn same_file_detection_dedups_module_binary_and_running_exe_hashing() {
        use std::process::id as current_pid;

        let tmp = env::temp_dir().join(format!("bootvine-prov-samefile-{}", current_pid()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("bin")).expect("create bin dir");
        let bin = tmp.join("bin/bootvine-android");
        let other = tmp.join("bin/other");
        fs::write(&bin, b"payload").expect("write bin");
        fs::write(&other, b"payload").expect("write other");
        let dotted = tmp.join("bin/../bin/bootvine-android");

        assert!(is_same_file(&bin, &bin));
        assert!(is_same_file(&bin, &dotted));
        assert!(!is_same_file(&bin, &other));
        assert!(!is_same_file(&bin, &tmp.join("bin/missing")));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rsa2048_pkcs1_v15_verifies_official_signature_and_rejects_tampering() {
        const VALID_SIG: &str = concat!(
            "a1f31f04b31f00e37e0473170bc6e9d1f00d15ec67206b10c1d1c39c7f19e9c3",
            "00e97c840a595446b7f0f6d6a15159aa86a503a9b9adc623a3d315023cd64037",
            "1cec91529fead51d8fa0a3c443231e07e6f1fb840236c3ac72a2ac49c5d7c6e8",
            "fd4917deb55935e9872753e65f291b4049e6e997d1b012e32c45d9b594d66044",
            "a0ebf4e4780371abc1486420cfd8b00cd1987ec3a522b5c42c7f5f834fe72e41",
            "fb29fffcd222122ddd9b524542d22e590d938aaea7db9e1ac87e346357800e04",
            "ba4f61e0536e60a27bb48ee46e6bb6f91f8d1f0d8e9503fb20d0912045bae0eb",
            "c06107940c6973fcd83d6d4f5d9122cdf6209c76ec5ec109b52cf8a084d5bf6d",
        );

        assert!(verify_rsa2048_pkcs1_v15_sha256(
            b"bootvine-rsa2048-selftest-v1",
            VALID_SIG
        ));
        assert!(!verify_rsa2048_pkcs1_v15_sha256(
            b"bootvine-rsa2048-selftest-v2",
            VALID_SIG
        ));
        let mut flipped = VALID_SIG.to_owned();
        flipped.replace_range(510..512, "00");
        assert!(!verify_rsa2048_pkcs1_v15_sha256(
            b"bootvine-rsa2048-selftest-v1",
            &flipped
        ));
    }

    #[test]
    #[expect(
        clippy::disallowed_methods,
        reason = "verifies 64-bit modular arithmetic identity N * (-N^{-1}) + 1 == 0 mod 2^64"
    )]
    fn montgomery_n0_prime_and_mul_mod_2048_match_exact_identities() {
        let modulus = parse_lower_hex_2048(OFFICIAL_PUBLIC_MODULUS_HEX).expect("valid modulus");
        let n0_prime = mont_n0_prime(modulus[0]);
        assert_eq!(modulus[0].wrapping_mul(n0_prime).wrapping_add(1), 0);

        let mut one = [0_u64; RSA_LIMBS];
        one[0] = 1;
        let mut a = [0_u64; RSA_LIMBS];
        a[0] = 0x1234_5678_9abc_def0;
        a[1] = 0x0fed_cba9_8765_4321;
        let mut b = [0_u64; RSA_LIMBS];
        b[0] = 0x0000_0001_0000_0003;

        assert_eq!(mul_mod_2048(&a, &one, &modulus), a);
        assert_eq!(
            mul_mod_2048(&a, &b, &modulus),
            mul_mod_2048(&b, &a, &modulus)
        );

        let mut mod_minus_one = modulus;
        mod_minus_one[0] -= 1;
        assert_eq!(mul_mod_2048(&mod_minus_one, &mod_minus_one, &modulus), one);

        let mut small_odd_mod = [0_u64; RSA_LIMBS];
        small_odd_mod[0] = 97;
        let mut x = [0_u64; RSA_LIMBS];
        x[0] = 13;
        let mut y = [0_u64; RSA_LIMBS];
        y[0] = 19;
        let mut expected = [0_u64; RSA_LIMBS];
        expected[0] = (13 * 19) % 97;
        assert_eq!(mul_mod_2048(&x, &y, &small_odd_mod), expected);
    }

    #[test]
    fn manifest_shape_requires_vite_webroot_core_files() {
        let digest = "a".repeat(64);
        let sig = "0".repeat(512);
        let mut files = BTreeMap::new();
        for req in REQUIRED_MANIFEST_FILES {
            files.insert((*req).to_owned(), digest.clone());
        }
        files.insert("webroot/assets/style.css".to_owned(), digest.clone());

        let valid = ParsedBuildInfo {
            schema: 1,
            channel: "release".to_owned(),
            version: "v0.3.1".to_owned(),
            version_code: 310,
            commit: "abc1234".to_owned(),
            bins: vec![digest],
            files,
            signature: sig,
        };
        assert!(validate_manifest_shape(&valid));

        let mut missing_app = valid.clone();
        missing_app.files.remove("webroot/app.js");
        assert!(!validate_manifest_shape(&missing_app));

        let mut missing_html = valid;
        missing_html.files.remove("webroot/index.html");
        assert!(!validate_manifest_shape(&missing_html));
    }

    #[test]
    fn vite_webroot_manifest_and_live_integrity_roundtrip() {
        use std::process::id as current_pid;

        let tmp = env::temp_dir().join(format!("bootvine-prov-vite-roundtrip-{}", current_pid()));
        let _ = fs::remove_dir_all(&tmp);
        for sub in ["bin", "fonts", "webroot/assets", "webroot/js"] {
            fs::create_dir_all(tmp.join(sub)).expect("create staged subdir");
        }

        let files_content: &[(&str, &[u8])] = &[
            (
                "module.prop",
                b"id=bootvine\nversion=v0.3.2-alpha.1\nversionCode=311\n",
            ),
            ("action.sh", b"#!/system/bin/sh\necho ok\n"),
            ("post-fs-data.sh", b"#!/system/bin/sh\necho boot\n"),
            ("bin/bootvine-surface.jar", b"dex-stub-bytes"),
            ("fonts/bootvine-mono.ttf", b"font-stub-bytes"),
            (
                "webroot/index.html",
                b"<!DOCTYPE html><span id=\"moduleVersionPill\">v0.3.2-alpha.1</span>",
            ),
            ("webroot/app.js", b"console.log('bootvine');\n"),
            ("webroot/assets/style.css", b"body{color:#fff}\n"),
        ];
        let bin_bytes = b"elf-arm64-stub-bytes";
        fs::write(tmp.join("bin/bootvine-android"), bin_bytes).expect("write bin");
        let bin_sha = encode_hex_lower(&sha256_bytes(bin_bytes));

        let mut json_files = String::new();
        let mut expected_canon = String::from(
            "bootvine-build-v1\nchannel=prerelease\nversion=v0.3.2-alpha.1\nversion_code=311\ncommit=abc1234\nbins=",
        );
        expected_canon.push_str(&bin_sha);

        let mut sorted: Vec<(&str, String)> = files_content
            .iter()
            .map(|(rel, bytes)| {
                fs::write(tmp.join(rel), bytes).expect("write staged file");
                (*rel, encode_hex_lower(&sha256_bytes(bytes)))
            })
            .collect();
        sorted.sort_by(|a, b| a.0.cmp(b.0));

        for (idx, (rel, sha)) in sorted.iter().enumerate() {
            if idx > 0 {
                json_files.push(',');
            }
            let _ = write!(json_files, "\"{rel}\":\"{sha}\"");
            let _ = write!(expected_canon, "\nfile:{rel}={sha}");
        }

        let sig_zero = "0".repeat(512);
        let build_info_js = format!(
            "window.BootvineBuildInfo={{\"bins\":[\"{bin_sha}\"],\"channel\":\"prerelease\",\"commit\":\"abc1234\",\"files\":{{{json_files}}},\"schema\":1,\"signature\":\"{sig_zero}\",\"version\":\"v0.3.2-alpha.1\",\"versionCode\":311}};\n"
        );
        fs::write(tmp.join("webroot/js/build-info.js"), &build_info_js).expect("write build-info");

        let parsed = parse_build_info_js(&build_info_js).expect("parse Vite build-info.js");
        assert_eq!(parsed.version, "v0.3.2-alpha.1");
        assert_eq!(parsed.version_code, 311);
        assert_eq!(parsed.channel, "prerelease");
        assert!(validate_manifest_shape(&parsed));
        assert_eq!(
            build_canonical_manifest_bytes(&parsed),
            expected_canon.as_bytes()
        );
        assert!(verify_live_files_on_disk(&tmp, &parsed, None));

        // Legitimate runtime/manager files at module root must remain accepted.
        fs::write(tmp.join("config.toml"), b"[display]\nfps = 60\n").expect("write config.toml");
        fs::write(tmp.join("skip_mount"), b"").expect("write skip_mount");
        fs::write(tmp.join("compat-report.json"), b"{}\n").expect("write compat-report.json");
        fs::write(tmp.join("disable"), b"").expect("write disable");
        assert!(verify_live_files_on_disk(&tmp, &parsed, None));

        // Injecting an untracked binary in bin/ must fail live integrity.
        fs::write(tmp.join("bin/evil-helper"), b"#!/system/bin/sh\n").expect("write bin/evil");
        assert!(!verify_live_files_on_disk(&tmp, &parsed, None));
        let _ = fs::remove_file(tmp.join("bin/evil-helper"));

        // Injecting an untracked hook script at module root must fail live integrity.
        fs::write(tmp.join("service.sh"), b"#!/system/bin/sh\n").expect("write service.sh");
        assert!(!verify_live_files_on_disk(&tmp, &parsed, None));
        let _ = fs::remove_file(tmp.join("service.sh"));

        // Injecting an overlay directory (system/) must fail live integrity.
        fs::create_dir_all(tmp.join("system/bin")).expect("create system/bin");
        fs::write(tmp.join("system/bin/hijack"), b"x").expect("write hijack");
        assert!(!verify_live_files_on_disk(&tmp, &parsed, None));
        let _ = fs::remove_dir_all(tmp.join("system"));

        // Injecting an untracked JS file under webroot/ must fail live integrity.
        fs::write(tmp.join("webroot/injected.js"), b"alert(1);\n").expect("write injected.js");
        assert!(!verify_live_files_on_disk(&tmp, &parsed, None));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_injected_build_info_wrapper_and_duplicate_json_keys() {
        let bin_sha = "a".repeat(64);
        let file_sha = "b".repeat(64);
        let sig_zero = "0".repeat(512);
        let json_obj = format!(
            "{{\"bins\":[\"{bin_sha}\"],\"channel\":\"release\",\"commit\":\"abc1234\",\"files\":{{\"action.sh\":\"{file_sha}\",\"bin/bootvine-surface.jar\":\"{file_sha}\",\"fonts/bootvine-mono.ttf\":\"{file_sha}\",\"module.prop\":\"{file_sha}\",\"post-fs-data.sh\":\"{file_sha}\",\"webroot/app.js\":\"{file_sha}\",\"webroot/index.html\":\"{file_sha}\"}},\"schema\":1,\"signature\":\"{sig_zero}\",\"version\":\"v0.3.2\",\"versionCode\":3029000}}"
        );

        let canonical = format!("window.BootvineBuildInfo={json_obj};\n");
        assert!(parse_build_info_js(&canonical).is_some());

        let frozen = format!("window.BootvineBuildInfo = Object.freeze({json_obj});\n");
        assert!(parse_build_info_js(&frozen).is_some());

        // Appended or prepended arbitrary JS without braces must be rejected.
        let trailing_same_line =
            format!("window.BootvineBuildInfo={json_obj};fetch(\"https://evil.example\");\n");
        assert!(parse_build_info_js(&trailing_same_line).is_none());

        let trailing_next_line =
            format!("window.BootvineBuildInfo={json_obj};\nfetch(\"https://evil.example\")\n");
        assert!(parse_build_info_js(&trailing_next_line).is_none());

        let prepended_js = format!("fetch(1);window.BootvineBuildInfo={json_obj};\n");
        assert!(parse_build_info_js(&prepended_js).is_none());

        let mismatched_wrapper = format!("window.BootvineBuildInfo={json_obj});\n");
        assert!(parse_build_info_js(&mismatched_wrapper).is_none());

        let comma_expression = format!("window.BootvineBuildInfo={json_obj},fetch(1);\n");
        assert!(parse_build_info_js(&comma_expression).is_none());

        // Duplicate top-level key must be rejected.
        let dup_top = format!(
            "window.BootvineBuildInfo={{\"bins\":[\"{bin_sha}\"],\"channel\":\"local\",\"channel\":\"release\",\"commit\":\"abc1234\",\"files\":{{}},\"schema\":1,\"signature\":\"{sig_zero}\",\"version\":\"v0.3.2\",\"versionCode\":3029000}};\n"
        );
        assert!(parse_build_info_js(&dup_top).is_none());

        // Duplicate key inside `files` map must be rejected.
        let dup_file = format!(
            "window.BootvineBuildInfo={{\"bins\":[\"{bin_sha}\"],\"channel\":\"release\",\"commit\":\"abc1234\",\"files\":{{\"webroot/app.js\":\"{file_sha}\",\"webroot/app.js\":\"{bin_sha}\"}},\"schema\":1,\"signature\":\"{sig_zero}\",\"version\":\"v0.3.2\",\"versionCode\":3029000}};\n"
        );
        assert!(parse_build_info_js(&dup_file).is_none());
    }

    #[test]
    fn rejects_symlink_and_oversized_build_info_or_tracked_files() {
        use std::{os::unix::fs::symlink, process::id as current_pid};

        let tmp = env::temp_dir().join(format!("bootvine-prov-nofollow-{}", current_pid()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("webroot/js")).expect("create webroot/js");

        let real_file = tmp.join("real.txt");
        fs::write(&real_file, b"payload").expect("write real file");
        let link_file = tmp.join("link.txt");
        symlink(&real_file, &link_file).expect("create symlink");
        assert!(sha256_regular_file_hex(&real_file).is_ok());
        assert!(sha256_regular_file_hex(&link_file).is_err());

        // Symlink at webroot/js/build-info.js must be rejected by O_NOFOLLOW.
        let real_info = tmp.join("real-build-info.js");
        fs::write(
            &real_info,
            "window.BootvineBuildInfo={\"bins\":[],\"channel\":\"local\",\"commit\":\"dev\",\"files\":{},\"schema\":1,\"signature\":\"\",\"version\":\"v0.3.2\",\"versionCode\":3029000};\n",
        )
        .expect("write real-build-info.js");
        let link_info = tmp.join("webroot/js/build-info.js");
        symlink(&real_info, &link_info).expect("symlink build-info.js");
        assert!(read_build_info_js_nofollow(&link_info).is_err());
        let prov = verify_module_provenance_with_exe(&tmp, None);
        assert!(!prov.official_signature_valid);
        assert!(!prov.live_integrity_ok);
        assert_eq!(prov.status, BuildStatus::Local);

        // Oversized regular build-info.js (> 256 KiB) must be rejected.
        let _ = fs::remove_file(&link_info);
        let max_len = usize::try_from(MAX_BUILD_INFO_BYTES).expect("fits in usize");
        let oversized = "x".repeat(max_len + 1);
        fs::write(&link_info, oversized).expect("write oversized build-info.js");
        assert!(read_build_info_js_nofollow(&link_info).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
