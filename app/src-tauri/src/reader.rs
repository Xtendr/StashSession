//! Reads stack counts from one picture of the stash.
//!
//! 1. `snap` finds the stash title bar inside a rough box and works out exact position and scale.
//! 2. `scan` resizes the stash to the size the reference pictures were taken at, recognises
//!    which tab is open from its slot frames, and matches the game's own digits in each slot.
//! 3. Slots that can hold anything (`code` is empty in the layout) are matched with item pictures.

use fast_image_resize as fr;
use image::{Rgb, RgbImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::LazyLock;

/// Margin around the title bar's top-left corner on the normalised picture.
const PAD: i32 = 12;
const CANVAS_W: u32 = 676;
const CANVAS_H: u32 = 780;
/// Width of the stash window in the reference pictures. A drawn box is compared with this.
const REF_W: f64 = 660.0;
const SLOT: i32 = 57;
/// 90th percentile brightness: owned items measured 72+, empty (dimmed) slots 54 or less.
const FILLED: f32 = 63.0;
/// A digit counts from this score up.
const DIGIT: f32 = 0.62;
/// Below this score, or this close to another reading, the number is shown as "check".
const SURE: f32 = 0.70;
const LEAD: f32 = 0.05;
/// Something this much like a digit right after the last one also makes it a "check".
const TAIL: f32 = 0.54;
/// Numbers always start near the slot's left edge. Further in, it's the digit after a thin 1.
const START: f32 = 10.0;
const MISSED: f32 = 0.66;
const CLEAR: f32 = 0.85;
/// Digits fall between the reference's pixels on other screen sizes, so half steps are tried too.
const STEPS: [(f64, f64); 4] = [(0.0, 0.0), (0.5, 0.0), (0.0, 0.5), (0.5, 0.5)];
/// Item pictures are matched at half size.
const ART: usize = 28;
/// Measured: right matches score 0.86 or more and lead by 0.03 or more, empty slots score 0.4 or less.
const ART_SURE: f32 = 0.70;
const ART_LEAD: f32 = 0.025;

#[derive(Deserialize)]
pub struct Slot {
    x: i32,
    y: i32,
    /// None: this slot can hold any item.
    pub code: Option<String>,
    pub name: Option<String>,
    /// Index in the reference picture, used only by the tests.
    #[serde(rename = "src")]
    pub reference: Option<u32>,
}

#[derive(Deserialize)]
pub struct Tab {
    pub id: String,
    pub label: String,
    pub slots: Vec<Slot>,
}

#[derive(Deserialize)]
struct Digit {
    ch: char,
    tab: String,
    slot: u32,
    w: usize,
    h: usize,
    px: Vec<f32>,
    #[serde(skip)]
    norm: f32,
}

pub static TABS: LazyLock<Vec<Tab>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/layout.json")).unwrap());

static DIGITS: LazyLock<Vec<Digit>> = LazyLock::new(|| {
    let mut all: Vec<Digit> = serde_json::from_str(include_str!("../assets/digits.json")).unwrap();
    for d in &mut all {
        d.norm = centre(&mut d.px);
    }
    all
});

#[derive(Deserialize)]
pub struct Item {
    pub code: String,
    pub name: String,
}

/// Items by picture. The three grades of an orb share one: normal, Greater, Perfect.
pub static ITEMS: LazyLock<Vec<Vec<Item>>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/icons.json")).unwrap());
static ART_PX: &[u8] = include_bytes!("../assets/icons.bin");
/// The darkest channel of the pictures at full size, rows 8 to 36: what lies behind the number.
static ART_TOP: &[u8] = include_bytes!("../assets/icons_top.bin");
const TOP: usize = 28;

static HEADER: LazyLock<Plane> = LazyLock::new(|| {
    let img = image::load_from_memory(include_bytes!("../assets/header.png")).unwrap().to_luma8();
    Plane { w: img.width() as usize, h: img.height() as usize, px: img.iter().map(|&v| v as f32).collect() }
});

/// Where the stash is on screen. `x`/`y` is the title bar's reference corner in monitor pixels.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Ok,
    Empty,
    /// Something is there but the number is missing or doubtful.
    Check,
}

#[derive(Clone, Debug)]
pub struct SlotRead {
    /// Empty when the item in a slot for anything wasn't recognised.
    pub code: String,
    pub count: Option<u32>,
    pub rounded: bool,
    pub state: State,
    /// Slot rectangle in monitor pixels: x, y, size.
    pub rect: (f64, f64, f64),
    pub reference: Option<u32>,
    pub text: String,
}

#[derive(Clone, Debug)]
pub struct Scan {
    pub tab: String,
    pub label: String,
    pub slots: Vec<SlotRead>,
}

#[derive(Debug, PartialEq)]
pub enum ScanError {
    NoStash,
    UnknownTab,
}

/// A single-channel float picture.
struct Plane {
    w: usize,
    h: usize,
    px: Vec<f32>,
}

fn centre(px: &mut [f32]) -> f32 {
    let mean = px.iter().sum::<f32>() / px.len() as f32;
    px.iter_mut().for_each(|v| *v -= mean);
    px.iter().map(|v| v * v).sum::<f32>().sqrt()
}

impl Plane {
    fn from_rgb(img: &RgbImage, f: impl Fn(&Rgb<u8>) -> f32) -> Self {
        Plane { w: img.width() as usize, h: img.height() as usize, px: img.pixels().map(f).collect() }
    }

    /// Normalised correlation of a centred template with its top-left at (x, y).
    fn ncc(&self, x: usize, y: usize, t: &[f32], tw: usize, th: usize, tnorm: f32) -> f32 {
        let (mut sum, mut sq, mut dot) = (0f32, 0f32, 0f32);
        for r in 0..th {
            let row = &self.px[(y + r) * self.w + x..][..tw];
            let tr = &t[r * tw..][..tw];
            let (mut s, mut q, mut d) = (0f32, 0f32, 0f32);
            for (p, t) in row.iter().zip(tr) {
                s += p;
                q += p * p;
                d += p * t;
            }
            sum += s;
            sq += q;
            dot += d;
        }
        let var = sq - sum * sum / (tw * th) as f32;
        if var < 1.0 { 0.0 } else { dot / (var.sqrt() * tnorm) }
    }
}

fn luma(p: &Rgb<u8>) -> f32 {
    0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32
}

/// Cut a (possibly fractional) rectangle out of `img` and resize it. Parts outside are black.
fn cut(img: &RgbImage, x: f64, y: f64, w: f64, h: f64, out_w: u32, out_h: u32) -> RgbImage {
    let (iw, ih) = (img.width() as f64, img.height() as f64);
    let (x0, y0) = (x.max(0.0), y.max(0.0));
    let (x1, y1) = ((x + w).min(iw), (y + h).min(ih));
    let mut out = RgbImage::new(out_w, out_h);
    if x1 - x0 < 2.0 || y1 - y0 < 2.0 {
        return out;
    }
    let (sx, sy) = (out_w as f64 / w, out_h as f64 / h);
    let (dx, dy) = (((x0 - x) * sx).round() as u32, ((y0 - y) * sy).round() as u32);
    let dw = (((x1 - x0) * sx).round() as u32).clamp(1, out_w - dx.min(out_w - 1));
    let dh = (((y1 - y0) * sy).round() as u32).clamp(1, out_h - dy.min(out_h - 1));
    let src = fr::images::ImageRef::new(img.width(), img.height(), img.as_raw(), fr::PixelType::U8x3).unwrap();
    let mut dst = fr::images::Image::new(dw, dh, fr::PixelType::U8x3);
    let opt = fr::ResizeOptions::new()
        .crop(x0, y0, x1 - x0, y1 - y0)
        .resize_alg(fr::ResizeAlg::Convolution(fr::FilterType::CatmullRom));
    fr::Resizer::new().resize(&src, &mut dst, &opt).unwrap();
    let part = RgbImage::from_raw(dw, dh, dst.into_vec()).unwrap();
    image::imageops::replace(&mut out, &part, dx as i64, dy as i64);
    out
}

/// Best header match on a picture cut around a guess, searching `reach` normalised pixels each way.
fn header_near(img: &RgbImage, p: &Place, reach: u32) -> (f32, Place) {
    let h = &*HEADER;
    let (w, ht) = (h.w as u32 + 2 * reach, h.h as u32 + 2 * reach);
    let r = reach as f64;
    let g = Plane::from_rgb(
        &cut(img, p.x - r * p.scale, p.y - r * p.scale, w as f64 * p.scale, ht as f64 * p.scale, w, ht),
        luma,
    );
    let mut t = h.px.clone();
    let n = centre(&mut t);
    let mut best = (-1f32, 0usize, 0usize);
    for y in 0..=2 * reach as usize {
        for x in 0..=2 * reach as usize {
            let v = g.ncc(x, y, &t, h.w, h.h, n);
            if v > best.0 {
                best = (v, x, y);
            }
        }
    }
    let place = Place {
        x: p.x + (best.1 as f64 - r) * p.scale,
        y: p.y + (best.2 as f64 - r) * p.scale,
        scale: p.scale,
    };
    (best.0, place)
}

/// Find the stash title bar inside `area` (x, y, w, h in monitor pixels), given a rough scale.
pub fn snap(img: &RgbImage, area: (f64, f64, f64, f64), guess: f64) -> Option<(f32, Place)> {
    // Coarse: quarter size, every position in the upper part of the area.
    const Q: f64 = 4.0;
    let (tw, th) = (HEADER.w / 4, HEADER.h / 4);
    let head = RgbImage::from_fn(HEADER.w as u32, HEADER.h as u32, |x, y| {
        let v = HEADER.px[y as usize * HEADER.w + x as usize] as u8;
        Rgb([v, v, v])
    });
    let mut t = Plane::from_rgb(&cut(&head, 0.0, 0.0, head.width() as f64, head.height() as f64, tw as u32, th as u32), luma).px;
    let n = centre(&mut t);
    let (ax, ay, aw, ah) = area;
    let ah = (ah * 0.35).max(140.0 * guess);
    let (bs, bx, by, _) = (0..57)
        .into_par_iter()
        .filter_map(|i| {
            let s = guess * (0.86 + 0.28 * i as f64 / 56.0);
            // a little slack so a box drawn exactly on the edge still works
            let m = 16.0 * s;
            let (w, h) = ((aw + 2.0 * m) / (s * Q), (ah + 2.0 * m) / (s * Q));
            let (gw, gh) = (w.round() as usize, h.round() as usize);
            if gw < tw || gh < th {
                return None;
            }
            let g = Plane::from_rgb(&cut(img, ax - m, ay - m, aw + 2.0 * m, ah + 2.0 * m, gw as u32, gh as u32), luma);
            let mut best = (s, 0.0, 0.0, -1f32);
            for y in 0..=gh - th {
                for x in 0..=gw - tw {
                    let v = g.ncc(x, y, &t, tw, th, n);
                    if v > best.3 {
                        best = (s, ax - m + x as f64 * Q * s, ay - m + y as f64 * Q * s, v);
                    }
                }
            }
            Some(best)
        })
        .max_by(|a, b| a.3.total_cmp(&b.3))?;

    // Fine: full size, small neighbourhood, two rounds of smaller scale steps.
    let mut best = (-1f32, Place { x: bx, y: by, scale: bs });
    for (span, steps, reach) in [(0.018, 37, 14), (0.001, 9, 3)] {
        let from = best.1.clone();
        best = (0..steps)
            .into_par_iter()
            .map(|i| {
                let f = 1.0 - span + 2.0 * span * i as f64 / (steps - 1) as f64;
                // keep the header centre fixed while the scale changes
                let c = HEADER.w as f64 / 2.0;
                let p = Place { x: from.x + c * from.scale * (1.0 - f), y: from.y, scale: from.scale * f };
                header_near(img, &p, reach)
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
            .unwrap();
    }
    // Native size: avoid resampling the picture at all.
    if (best.1.scale - 1.0).abs() < 0.0016 {
        let p = Place { x: best.1.x.round(), y: best.1.y.round(), scale: 1.0 };
        let exact = header_near(img, &p, 2);
        if exact.0 >= best.0 - 0.02 {
            best = exact;
        }
    }
    (best.0 > 0.75).then_some(best)
}

/// Turn a drawn box into an exact place.
pub fn snap_box(img: &RgbImage, area: (f64, f64, f64, f64)) -> Option<(f32, Place)> {
    // The box may have been drawn around the tab area only or the whole panel, both are about as wide.
    snap(img, area, area.2 / REF_W)
}

/// Try to find the stash without a box. The game scales its panels with screen height.
pub fn snap_auto(img: &RgbImage) -> Option<(f32, Place)> {
    let (w, h) = (img.width() as f64, img.height() as f64);
    snap(img, (0.0, 0.0, w * 0.55, h * 0.45), h / 1080.0).filter(|b| b.0 > 0.85)
}

fn percentile(v: &mut [f32], p: f32) -> f32 {
    let i = ((v.len() - 1) as f32 * p) as usize;
    *v.select_nth_unstable_by(i, f32::total_cmp).1
}

/// Is there a slot frame here? Bright line with a darker band just inside, on the top and left.
fn framed(max: &Plane, x: i32, y: i32) -> bool {
    let mean = |x0: i32, x1: i32, y0: i32, y1: i32| {
        let mut s = 0.0;
        for yy in y0..y1 {
            for xx in x0..x1 {
                s += max.px[yy as usize * max.w + xx as usize];
            }
        }
        s / ((x1 - x0) * (y1 - y0)) as f32
    };
    (-2..=2).any(|d| {
        let top = mean(x + 12, x + 44, y + d, y + d + 2) - mean(x + 12, x + 44, y + d + 4, y + d + 6);
        let left = mean(x + d, x + d + 2, y + 28, y + 44) - mean(x + d + 4, x + d + 6, y + 28, y + 44);
        top.min(left) > 12.0
    })
}

#[derive(Clone, Copy)]
struct Hit {
    score: f32,
    ch: char,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

/// Read the number in the top-left of a slot, and whether it is certain. `mins` is the stash at
/// each of `STEPS`. `skip` hides one slot's own samples (tests only).
fn read_digits(mins: &[Plane], x: i32, y: i32, skip: Option<(&str, u32)>) -> (String, bool, f32) {
    const W: usize = 50;
    const H: usize = 26;
    let mut hits: Vec<Hit> = vec![];
    let mut plain = None;
    for (min, (dx, dy)) in mins.iter().zip(STEPS) {
        let mut c = Plane { w: W, h: H, px: Vec::with_capacity(W * H) };
        for r in 0..H {
            c.px.extend_from_slice(&min.px[(y as usize + r) * min.w + x as usize..][..W]);
        }
        // is there enough bright ink for a digit of this size here?
        let mut inked: HashMap<(usize, usize), Vec<bool>> = HashMap::new();
        for d in DIGITS.iter() {
            // K has a single sample, so it can't be hidden from itself
            if d.ch != 'K' && skip == Some((d.tab.as_str(), d.slot)) {
                continue;
            }
            let (w, h) = (d.w - 2, d.h - 2);
            let bottom = 10usize.min(H - d.h);
            let ink = inked.entry((w, h)).or_insert_with(|| {
                let need = w * h - ((w * h - 1) as f32 * 0.9) as usize;
                (2..=bottom)
                    .flat_map(|yy| (0..=W - d.w).map(move |xx| (xx, yy)))
                    .map(|(xx, yy)| (0..h).flat_map(|r| &c.px[(yy + 1 + r) * W + xx + 1..][..w]).filter(|v| **v >= 130.0).count() >= need)
                    .collect()
            });
            for yy in 2..=bottom {
                for xx in 0..=W - d.w {
                    if !ink[(yy - 2) * (W - d.w + 1) + xx] {
                        continue;
                    }
                    let score = c.ncc(xx, yy, &d.px, d.w, d.h, d.norm);
                    if score > 0.5 {
                        let (x, y) = (xx as f32 + 1.0 + dx as f32, yy as f32 + 1.0 + dy as f32);
                        hits.push(Hit { score, ch: d.ch, x, y, w: w as f32, h: h as f32 });
                    }
                }
            }
        }
        plain.get_or_insert(c);
    }
    let best = |f: &dyn Fn(&&Hit) -> bool| hits.iter().filter(f).copied().max_by(|a, b| a.score.total_cmp(&b.score));
    let Some(first) = best(&|h| h.x <= START && h.score >= DIGIT) else { return (String::new(), true, 0.0) };
    let foot = first.y + first.h;
    let mut line = vec![first];
    let mut sure = true;
    let level = |h: &&Hit| (h.y + h.h - foot).abs() <= 2.0;
    // the next digit always starts right after the last one, so look only there
    while let Some(next) = {
        let end = line[line.len() - 1].x + line[line.len() - 1].w;
        best(&|h| level(h) && (-2.0..=4.0).contains(&(h.x - end)))
    } {
        if next.score < DIGIT {
            // next to digits this clear, another one would be clear too
            sure &= next.score < TAIL || line.iter().all(|l| l.score >= CLEAR);
            break;
        }
        line.push(next);
    }
    // a clear digit further along means one in between was missed
    let end = line[line.len() - 1].x + line[line.len() - 1].w;
    sure &= best(&|h| level(h) && h.x > end + 4.0 && h.x < end + 15.0).is_none_or(|h| h.score < MISSED);
    for l in &line {
        let mid = l.x + l.w / 2.0;
        let other = best(&|h| h.ch != l.ch && (h.x + h.w / 2.0 - mid).abs() <= 2.5).map_or(0.5, |h| h.score);
        sure &= l.score >= SURE && l.score - other >= LEAD;
    }
    let mut text: String = line.iter().map(|k| k.ch).collect();
    if line.len() >= 3 && text.ends_with('K') {
        // the dot sits on the baseline between the last two digits
        let (a, b, k) = (&line[line.len() - 3], &line[line.len() - 2], &line[line.len() - 1]);
        let (foot, c) = ((k.y + k.h) as usize, plain.unwrap());
        let dot = (foot - 2..foot).any(|yy| ((a.x + a.w) as usize - 1..=b.x as usize).any(|xx| c.px[yy * W + xx] > 150.0));
        if dot {
            text.insert(text.len() - 2, '.');
        }
    }
    // where the next digit would start; a 1 leaves more room
    (text, sure, end + if line[line.len() - 1].ch == '1' { 3.0 } else { 1.0 })
}

/// White digits hardly show on a white picture like the Orb of Annulment, but their dark outline
/// covers it. True if something darker than the clean picture lies where the next digit would be.
fn hidden_digit(min: &Plane, x: i32, y: i32, code: &str, next: f32) -> bool {
    let Some(i) = ITEMS.iter().position(|k| k.iter().any(|i| i.code == code)) else { return false };
    let w = SLOT as usize;
    let art = &ART_TOP[i * TOP * w..][..TOP * w];
    let at = |dx: i32, dy: i32, r: usize, c: usize| min.px[(y + dy) as usize * min.w + (r + 8) * min.w + (x + dx) as usize + c];
    // line the picture up on the part just below the number
    let mut best = (f32::MAX, 0.0, 0, 0);
    for dy in -1..=1 {
        for dx in -1..=1 {
            let part = || (14..TOP).flat_map(|r| (8..50).map(move |c| (r, c))).map(|(r, c)| (art[r * w + c] as f32, at(dx, dy, r, c)));
            let gain = part().map(|(a, s)| a * s).sum::<f32>() / part().map(|(a, _)| a * a).sum::<f32>().max(1.0);
            let miss = part().map(|(a, s)| (s - gain * a).powi(2)).sum::<f32>();
            if miss < best.0 {
                best = (miss, gain, dx, dy);
            }
        }
    }
    let (_, gain, dx, dy) = best;
    let from = next as usize;
    let (mut dark, mut n) = (0.0, 0);
    for r in 0..13 {
        for c in from..(from + 8).min(w) {
            let clean = art[r * w + c] as f32 * gain;
            if clean > 110.0 {
                dark += (clean - at(dx, dy, r, c)).max(0.0);
                n += 1;
            }
        }
    }
    // measured: 31 at most with nothing there, 37 or more for a digit on the Annulment
    n > 35 && dark / n as f32 > 31.0
}

/// The game marks Greater and Perfect orbs with II and III in the bottom-right corner.
fn grade(min: &Plane, x: i32, y: i32) -> usize {
    let (mut bars, mut before) = (0, false);
    for xx in x + 34..x + 55 {
        let (mut run, mut longest) = (0, 0);
        for yy in y + 36..y + 54 {
            run = if min.px[yy as usize * min.w + xx as usize] > 140.0 { run + 1 } else { 0 };
            longest = longest.max(run);
        }
        let bar = longest >= 8;
        bars += (bar && !before) as usize;
        before = bar;
    }
    bars
}

/// Which item is in this slot? The number (`digits` long) and the grade mark hide part of it.
fn recognise(norm: &RgbImage, min: &Plane, x: i32, y: i32, digits: usize) -> Option<&'static Item> {
    let bars = grade(min, x, y);
    let marked = bars == 2 || bars == 3;
    let seen: Vec<usize> = (2..26)
        .flat_map(|r| (2..26).map(move |c| (r, c)))
        .filter(|&(r, c)| !(r < 11 && digits > 0 && c < 5 + 4 * digits) && !(marked && r >= 18 && c >= 17))
        .flat_map(|(r, c)| (0..3).map(move |k| (r * ART + c) * 3 + k))
        .collect();
    let unit = |v: &mut Vec<f32>| {
        let n = centre(v).max(1e-6);
        v.iter_mut().for_each(|p| *p /= n);
    };
    let views: Vec<Vec<f32>> = (-2..=2)
        .flat_map(|dy| (-2..=2).map(move |dx| (dx, dy)))
        .map(|(dx, dy)| {
            let mut half = vec![0f32; ART * ART * 3];
            for r in 0..ART * 2 {
                for c in 0..ART * 2 {
                    let p = norm.get_pixel((x + dx) as u32 + c as u32, (y + dy) as u32 + r as u32);
                    for k in 0..3 {
                        half[(r / 2 * ART + c / 2) * 3 + k] += p[k] as f32 / 4.0;
                    }
                }
            }
            let mut v = seen.iter().map(|&i| half[i]).collect();
            unit(&mut v);
            v
        })
        .collect();
    let (mut first, mut second) = ((0f32, 0), 0f32);
    for (i, art) in ART_PX.chunks_exact(ART * ART * 3).enumerate() {
        let mut t: Vec<f32> = seen.iter().map(|&i| art[i] as f32).collect();
        unit(&mut t);
        let s = views.iter().map(|v| v.iter().zip(&t).map(|(a, b)| a * b).sum::<f32>()).fold(0.0, f32::max);
        if s > first.0 {
            second = first.0;
            first = (s, i);
        } else {
            second = second.max(s);
        }
    }
    let kinds = &ITEMS[first.1];
    // essences differ too little from each other to tell apart safely
    if first.0 < ART_SURE || first.0 - second < ART_LEAD || kinds[0].name.contains("Essence of") {
        return None;
    }
    kinds.get(if kinds.len() > 1 && marked { bars - 1 } else { 0 })
}

/// "13.2K" -> (13200, true)
fn parse(text: &str) -> Option<(u32, bool)> {
    match text.strip_suffix('K') {
        Some(n) => n.parse::<f64>().ok().map(|v| ((v * 1000.0).round() as u32, true)),
        None => text.parse().ok().map(|v| (v, false)),
    }
}

pub fn scan(img: &RgbImage, place: &Place) -> Result<Scan, ScanError> {
    scan_with(img, place, false)
}

pub fn scan_with(img: &RgbImage, place: &Place, hide_own_samples: bool) -> Result<Scan, ScanError> {
    // the window may sit a pixel or two off; anything else means the stash isn't open here
    let (score, place) = header_near(img, place, 4);
    if score < 0.7 {
        return Err(ScanError::NoStash);
    }
    let s = place.scale;
    let m = PAD as f64 * s;
    let norm = cut(img, place.x - m, place.y - m, CANVAS_W as f64 * s, CANVAS_H as f64 * s, CANVAS_W, CANVAS_H);
    let min = |p: &Rgb<u8>| p[0].min(p[1]).min(p[2]) as f32;
    let mins: Vec<Plane> = STEPS
        .par_iter()
        .map(|&(dx, dy)| match (dx, dy) {
            (0.0, 0.0) => Plane::from_rgb(&norm, min),
            _ => {
                let (x, y) = (place.x - m + dx * s, place.y - m + dy * s);
                Plane::from_rgb(&cut(img, x, y, CANVAS_W as f64 * s, CANVAS_H as f64 * s, CANVAS_W, CANVAS_H), min)
            }
        })
        .collect();
    let max = Plane::from_rgb(&norm, |p| p[0].max(p[1]).max(p[2]) as f32);

    let mut fits: Vec<(&Tab, f32)> = TABS
        .iter()
        .map(|t| {
            let n = t.slots.iter().filter(|q| framed(&max, q.x + PAD, q.y + PAD)).count();
            (t, n as f32 / t.slots.len() as f32)
        })
        .collect();
    fits.sort_by(|a, b| b.1.total_cmp(&a.1));
    let (tab, fit) = fits[0];
    // measured: the right tab scores 0.5 to 1.0, the runner-up 0.02 to 0.26
    if fit < 0.4 || fits[1].1 > fit * 0.5 {
        return Err(ScanError::UnknownTab);
    }

    let slots = tab
        .slots
        .par_iter()
        .filter_map(|q| {
            let (x, y) = (q.x + PAD, q.y + PAD);
            let skip = q.reference.filter(|_| hide_own_samples).map(|r| (tab.id.as_str(), r));
            let (text, sure, next) = read_digits(&mins, x, y, skip);
            let mut body: Vec<f32> = (y + 10..y + 46)
                .flat_map(|yy| max.px[yy as usize * max.w + x as usize + 8..][..38].to_vec())
                .collect();
            let filled = percentile(&mut body, 0.9) > FILLED;
            let (count, rounded, state) = match parse(&text) {
                Some((n, r)) if n > 0 => (Some(n), r, if sure { State::Ok } else { State::Check }),
                _ if filled => (None, false, State::Check),
                _ => (Some(0), false, State::Empty),
            };
            let code = match &q.code {
                Some(c) => c.clone(),
                None if filled => recognise(&norm, &mins[0], x, y, text.len()).map(|i| i.code.clone()).unwrap_or_default(),
                None => return None,
            };
            let state = if state == State::Ok && hidden_digit(&mins[0], x, y, &code, next) { State::Check } else { state };
            Some(SlotRead {
                code,
                count,
                rounded,
                state,
                rect: (place.x + q.x as f64 * s, place.y + q.y as f64 * s, SLOT as f64 * s),
                reference: q.reference,
                text,
            })
        })
        .collect();
    Ok(Scan { tab: tab.id.clone(), label: tab.label.clone(), slots })
}
