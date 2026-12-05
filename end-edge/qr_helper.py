# qr_helper.py
# Self-contained pure-Python QR Code generator (Versions 1-7, Byte Mode, ECC Level M)
from PIL import Image

# (total_codewords, data_codewords, num_blocks, alignment_coords) for ECC Level M
_VERSION_SPECS = {
    1: (26,  16, 1, []),
    2: (44,  28, 1, [6, 18]),
    3: (70,  44, 1, [6, 22]),
    4: (100, 64, 2, [6, 26]),
    5: (134, 86, 2, [6, 30]),
    6: (172, 108, 4, [6, 34]),
    7: (196, 124, 4, [6, 22, 38]),
}

# Galois Field GF(256) lookup tables (primitive poly 0x11d)
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a, b):
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_ec_bytes(data, ec_len):
    gen = [1]
    for i in range(ec_len):
        nxt = [0] * (len(gen) + 1)
        factor = _GF_EXP[i]
        for j, g in enumerate(gen):
            nxt[j] ^= g
            nxt[j + 1] ^= _gf_mul(g, factor)
        gen = nxt

    rem = [0] * ec_len
    for b in data:
        lead = b ^ rem[0]
        rem = rem[1:] + [0]
        for j in range(ec_len):
            rem[j] ^= _gf_mul(gen[j + 1], lead)
    return rem


def _encode_data(raw_bytes):
    # Choose smallest QR version (1-7) that fits raw_bytes in Byte Mode (Level M)
    version = None
    for v, (_, data_cw, _, _) in _VERSION_SPECS.items():
        if len(raw_bytes) <= data_cw - 2:
            version = v
            break
    if version is None:
        raise ValueError("QR payload too long for Versions 1-7")

    total_cw, data_cw, num_blocks, align_coords = _VERSION_SPECS[version]

    # Build bit stream: Mode (0100) + 8-bit length + payload bytes + terminator + padding
    bits = [0, 1, 0, 0]
    length = len(raw_bytes)
    for shift in range(7, -1, -1):
        bits.append((length >> shift) & 1)
    for b in raw_bytes:
        for shift in range(7, -1, -1):
            bits.append((b >> shift) & 1)

    cap_bits = data_cw * 8
    bits.extend([0] * min(4, cap_bits - len(bits)))
    while len(bits) % 8 != 0:
        bits.append(0)

    codewords = []
    for i in range(0, len(bits), 8):
        val = 0
        for bit in bits[i : i + 8]:
            val = (val << 1) | bit
        codewords.append(val)

    pad_bytes = (0xEC, 0x11)
    pad_idx = 0
    while len(codewords) < data_cw:
        codewords.append(pad_bytes[pad_idx])
        pad_idx ^= 1

    # Split into RS blocks and interleave
    blk_data_len = data_cw // num_blocks
    blk_ec_len = (total_cw - data_cw) // num_blocks
    data_blocks = []
    ec_blocks = []
    for b in range(num_blocks):
        chunk = codewords[b * blk_data_len : (b + 1) * blk_data_len]
        data_blocks.append(chunk)
        ec_blocks.append(_rs_ec_bytes(chunk, blk_ec_len))

    interleaved = []
    for i in range(blk_data_len):
        for blk in data_blocks:
            interleaved.append(blk[i])
    for i in range(blk_ec_len):
        for blk in ec_blocks:
            interleaved.append(blk[i])

    all_bits = []
    for cw in interleaved:
        for shift in range(7, -1, -1):
            all_bits.append((cw >> shift) & 1)

    return version, align_coords, all_bits


def _build_matrix(version, align_coords, data_bits):
    size = 17 + 4 * version
    modules = [[0] * size for _ in range(size)]
    is_func = [[False] * size for _ in range(size)]

    def set_func(r, c, val):
        if 0 <= r < size and 0 <= c < size:
            modules[r][c] = val
            is_func[r][c] = True

    # Finder patterns + 1-module white separators
    for fr, fc in ((0, 0), (0, size - 7), (size - 7, 0)):
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                in_finder = 0 <= dr <= 6 and 0 <= dc <= 6
                is_dark = in_finder and (
                    dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4)
                )
                set_func(fr + dr, fc + dc, 1 if is_dark else 0)

    # Alignment patterns
    if len(align_coords) > 1:
        corners = {
            (align_coords[0], align_coords[0]),
            (align_coords[0], align_coords[-1]),
            (align_coords[-1], align_coords[0]),
        }
        for ar in align_coords:
            for ac in align_coords:
                if (ar, ac) in corners:
                    continue
                for dr in range(-2, 3):
                    for dc in range(-2, 3):
                        is_dark = abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)
                        set_func(ar + dr, ac + dc, 1 if is_dark else 0)

    # Timing patterns + dark module
    for i in range(8, size - 8):
        bit = 1 if i % 2 == 0 else 0
        set_func(6, i, bit)
        set_func(i, 6, bit)
    set_func(size - 8, 8, 1)

    # Reserve format info areas
    fmt_coords_1 = [
        (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
        (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
    ]
    fmt_coords_2 = [
        (size - 1, 8), (size - 2, 8), (size - 3, 8), (size - 4, 8),
        (size - 5, 8), (size - 6, 8), (size - 7, 8), (8, size - 8),
        (8, size - 7), (8, size - 6), (8, size - 5), (8, size - 4),
        (8, size - 3), (8, size - 2), (8, size - 1),
    ]
    for r, c in fmt_coords_1 + fmt_coords_2:
        is_func[r][c] = True

    # Version 7 version-info blocks (BCH(18,6) for version 7 = 0x07C94)
    if version >= 7:
        v_bits = 0x07C94
        for i in range(18):
            bit = (v_bits >> i) & 1
            r_bl = size - 11 + (i % 3)
            c_bl = i // 3
            set_func(r_bl, c_bl, bit)
            set_func(c_bl, r_bl, bit)

    # Zigzag data placement
    bit_idx = 0
    upward = True
    right = size - 1
    while right >= 1:
        if right == 6:
            right -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for c in (right, right - 1):
                if not is_func[r][c]:
                    modules[r][c] = data_bits[bit_idx] if bit_idx < len(data_bits) else 0
                    bit_idx += 1
        upward = not upward
        right -= 2

    # Evaluate masks 0..7 and select lowest penalty
    mask_fns = (
        lambda r, c: (r + c) % 2 == 0,
        lambda r, c: r % 2 == 0,
        lambda r, c: c % 3 == 0,
        lambda r, c: (r + c) % 3 == 0,
        lambda r, c: (r // 2 + c // 3) % 2 == 0,
        lambda r, c: ((r * c) % 2 + (r * c) % 3) == 0,
        lambda r, c: (((r * c) % 2 + (r * c) % 3) % 2) == 0,
        lambda r, c: (((r + c) % 2 + (r * c) % 3) % 2) == 0,
    )

    best_grid = None
    best_penalty = float("inf")

    for mask_id, fn in enumerate(mask_fns):
        grid = [row[:] for row in modules]
        for r in range(size):
            for c in range(size):
                if not is_func[r][c] and fn(r, c):
                    grid[r][c] ^= 1

        # Compute 15-bit format info for Level M (00) + mask_id
        data = mask_id  # (00 << 3) | mask_id
        rem = data << 10
        for shift in range(4, -1, -1):
            if rem & (1 << (shift + 10)):
                rem ^= 0x537 << shift
        fmt = ((data << 10) | rem) ^ 0x5412

        for i in range(15):
            bit = (fmt >> (14 - i)) & 1
            r1, c1 = fmt_coords_1[i]
            r2, c2 = fmt_coords_2[i]
            grid[r1][c1] = bit
            grid[r2][c2] = bit

        penalty = _calc_penalty(grid, size)
        if penalty < best_penalty:
            best_penalty = penalty
            best_grid = grid

    return best_grid


def _calc_penalty(grid, size):
    penalty = 0
    # N1: 5+ consecutive same-color modules in rows/cols
    for r in range(size):
        run = 1
        for c in range(1, size):
            if grid[r][c] == grid[r][c - 1]:
                run += 1
                if run == 5:
                    penalty += 3
                elif run > 5:
                    penalty += 1
            else:
                run = 1
    for c in range(size):
        run = 1
        for r in range(1, size):
            if grid[r][c] == grid[r - 1][c]:
                run += 1
                if run == 5:
                    penalty += 3
                elif run > 5:
                    penalty += 1
            else:
                run = 1
    # N2: 2x2 same-color blocks
    for r in range(size - 1):
        for c in range(size - 1):
            v = grid[r][c]
            if v == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]:
                penalty += 3
    # N4: Dark/light balance
    dark = sum(sum(row) for row in grid)
    total = size * size
    k = abs(dark * 20 - total * 10) // total
    penalty += k * 10
    return penalty


def make_qr_pil_image(text, box_size=10, border=4):
    """Encodes UTF-8/ASCII text into a high-contrast RGB PIL Image QR code."""
    version, align_coords, data_bits = _encode_data(text.encode("utf-8"))
    grid = _build_matrix(version, align_coords, data_bits)
    mod_size = len(grid)
    full_size = mod_size + border * 2

    img = Image.new("L", (full_size, full_size), 255)
    pixels = img.load()
    for r in range(mod_size):
        for c in range(mod_size):
            if grid[r][c]:
                pixels[c + border, r + border] = 0

    px_dim = full_size * box_size
    return img.resize((px_dim, px_dim), Image.Resampling.NEAREST).convert("RGB")