//! Every stack count in the six reference pictures, checked against numbers written down by eye.
//! A slot's own digit samples are hidden from the reader, so it can't simply recognise itself.
use image::{imageops, Rgb, RgbImage};
use std::collections::HashMap;
use stash_session_lib::reader::*;

fn truth() -> HashMap<String, Vec<String>> {
    serde_json::from_str(include_str!("fixtures/truth.json")).unwrap()
}
fn picture(t: &str) -> RgbImage {
    image::open(format!("{}/tests/fixtures/{t}.png", env!("CARGO_MANIFEST_DIR"))).unwrap().to_rgb8()
}
/// Put the stash picture on a fake screen at some size and position.
fn screen(t: &str, s: f64, at: (i64, i64), size: (u32, u32)) -> RgbImage {
    let p = picture(t);
    let p = if s == 1.0 { p } else {
        imageops::resize(&p, (p.width() as f64 * s) as u32, (p.height() as f64 * s) as u32, imageops::FilterType::CatmullRom)
    };
    let mut o = RgbImage::from_pixel(size.0, size.1, Rgb([14, 17, 20]));
    imageops::replace(&mut o, &p, at.0, at.1);
    o
}
/// (right, silently wrong, flagged, list). A right number that asks to be checked counts as flagged.
fn check(t: &str, scan: &Scan) -> (usize, usize, usize, Vec<String>) {
    let truth = &truth()[t];
    let (mut ok, mut wrong, mut flag, mut list) = (0, 0, 0, vec![]);
    assert_eq!(scan.tab, t);
    // slots for anything: the item itself has to be recognised
    let free: HashMap<String, String> = serde_json::from_str(include_str!("fixtures/free.json")).unwrap();
    if t == "currency" {
        let found = scan.slots.iter().filter(|s| s.reference.is_some_and(|r| r >= 37)).collect::<Vec<_>>();
        assert_eq!(found.len(), free.len());
        for s in found {
            assert_eq!(s.code, free[&s.reference.unwrap().to_string()], "free slot {:?}", s.reference);
        }
    }
    assert!(scan.slots.iter().all(|s| !s.code.is_empty()), "{t}: an item wasn't recognised");
    for s in &scan.slots {
        let want = s.reference.map(|r| truth[r as usize].as_str()).unwrap_or("");
        if s.text == want && s.state == (if want.is_empty() { State::Empty } else { State::Ok }) { ok += 1 }
        else {
            if s.state == State::Check { flag += 1 } else { wrong += 1 }
            list.push(format!("{t} {:?}: true '{want}' read '{}' {:?}", s.reference, s.text, s.state));
        }
    }
    (ok, wrong, flag, list)
}
fn run(name: &str, cases: Vec<(&str, f64, (f64, f64, f64, f64))>, max_flagged: usize) {
    let (mut ok, mut wrong, mut flag, mut all) = (0, 0, 0, vec![]);
    let mut ms = 0;
    for (t, s, slop) in cases {
        let img = screen(t, s, (30, 20), ((900.0 * s) as u32 + 60, (900.0 * s) as u32 + 40));
        let (w, h) = (660.0 * s, 862.0 * s);
        let area = (30.0 - slop.0, 20.0 - slop.1, w + slop.0 + slop.2, h + slop.1 + slop.3);
        let (score, place) = snap_box(&img, area).unwrap_or_else(|| panic!("{name}: no stash found in {t} at {s}"));
        // without a slot's own samples, and the way the app does it
        for hide in [true, false] {
            let t0 = std::time::Instant::now();
            let scan = scan_with(&img, &place, hide).unwrap_or_else(|e| panic!("{name} {t} x{s}: {e:?} (header {score}, {place:?})"));
            ms = ms.max(t0.elapsed().as_millis());
            let (a, b, c, l) = check(t, &scan);
            ok += a; wrong += b; flag += c; all.extend(l);
        }
    }
    println!("{name}: right {ok}, silently wrong {wrong}, flagged {flag}, slowest tab {ms} ms {all:?}");
    assert_eq!(wrong, 0, "{all:?}");
    assert!(flag <= max_flagged, "{all:?}");
}
const T: [&str; 6] = ["currency", "abyss", "essence", "expedition", "liquid", "rituals"];

#[test]
fn native_size() { run("native", T.iter().map(|t| (*t, 1.0, (0.0, 0.0, 0.0, 0.0))).collect(), 0) }
#[test]
fn sloppy_box() { run("sloppy box", T.iter().enumerate().map(|(i, t)| (*t, 1.0, [(20.0, 12.0, 25.0, 30.0), (-6.0, -5.0, -8.0, 0.0), (28.0, 18.0, 0.0, 9.0)][i % 3])).collect(), 0) }
#[test]
fn size_1440p() { run("x1.333", T.iter().map(|t| (*t, 4.0 / 3.0, (18.0, 10.0, 12.0, 20.0))).collect(), 2) }
#[test]
fn size_4k() { run("x2", T.iter().map(|t| (*t, 2.0, (28.0, 18.0, 40.0, 9.0))).collect(), 0) }
#[test]
fn size_ultrawide_1600() { run("x1.481", T.iter().map(|t| (*t, 1600.0 / 1080.0, (9.0, 18.0, 31.0, 9.0))).collect(), 2) }
#[test]
fn size_900p() { run("x0.833", T.iter().map(|t| (*t, 900.0 / 1080.0, (9.0, 8.0, 11.0, 9.0))).collect(), 2) }
#[test]
fn found_without_a_box() {
    for (s, w, h) in [(1.0, 1920, 1080), (4.0 / 3.0, 2560, 1440), (2.0, 3840, 2160)] {
        let img = screen("currency", s, (0, 0), (w, h));
        let t0 = std::time::Instant::now();
        let (score, p) = snap_auto(&img).expect("auto");
        println!("auto {w}x{h}: {score:.2} {p:?} in {} ms", t0.elapsed().as_millis());
        assert!((p.scale / s - 1.0).abs() < 0.002);
    }
}
/// A real 3440x1440 stash with other items in the free slots, from a small, compressed picture
/// without its top. The title bar comes from the reference.
/// The two pictures are someone else's stash, so they aren't in the repository.
fn has(file: &str) -> bool {
    let there = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("tests/fixtures/{file}.png")).exists();
    if !there { println!("skipped: {file}.png isn't here") }
    there
}
fn friend(file: &str, z: f64, at: (f64, f64), left: i64, truth: &str) -> Scan {
    let corner = |v: f64| (v - 8.0 * z).round() as i64;
    let mut img = screen("currency", z, (corner(at.0), corner(at.1)), (1000, 900));
    imageops::replace(&mut img, &picture(file), left, 200);
    let truth: Vec<&str> = truth.split(' ').collect();
    // lined up exactly, and up to half a pixel off
    let mut all = vec![];
    for (dx, dy) in [(0.0, 0.0), (0.5, 0.0), (-0.5, 0.0), (0.0, 0.5), (0.0, -0.5), (0.4, 0.4), (-0.4, 0.4), (0.4, -0.4), (-0.4, -0.4)] {
        let s = scan(&img, &Place { x: at.0 + dx, y: at.1 + dy, scale: z }).unwrap();
        let (mut wrong, mut flagged) = (vec![], vec![]);
        for q in &s.slots {
            let Some(want) = q.reference.and_then(|r| truth.get(r as usize)) else { continue };
            let right = q.text == want.trim_matches('-');
            if q.state == State::Check {
                flagged.push(format!("{want}{}{}", if right { "=" } else { ">" }, q.text));
            } else if !right {
                wrong.push(format!("{want}>{}", q.text));
            }
        }
        println!("{file} {dx} {dy}: wrong {wrong:?}, flagged {flagged:?}");
        all.push((wrong.len(), flagged.len(), s));
    }
    assert!(all.iter().all(|a| a.0 == 0) && all[0].1 <= 9);
    all.swap_remove(0).2
}
#[test]
fn friend_ultrawide() {
    if !has("friend") { return }
    let truth = "151 145 9 141 273 15 337 39 4 4998 23 2 233 8 - 309 142 11 10 2 112 - - 54 41 4 54 46 28 88 12 74 5 4 9 1 6 4 3 11 3 2 1421";
    let s = friend("friend", 1.133, (5.0, 63.0), 0, truth);
    let name = |r: u32| {
        let q = s.slots.iter().find(|q| q.reference == Some(r)).unwrap();
        ITEMS.iter().flatten().find(|i| i.code == q.code).map_or("?", |i| i.name.as_str())
    };
    let free: Vec<&str> = (37..43).map(name).collect();
    assert_eq!(free, ["Sanguar Resin", "Vermilion Gold", "Crimson Iron", "Sanguine Iron", "Vaal Armourer's Infuser", "Exalted Orb"]);
}
/// Taken after a few maps. The 12 Orbs of Annulment are white on white.
#[test]
fn friend_ultrawide_later() {
    if !has("friend2") { return }
    let truth = "153 145 9 141 276 15 338 39 5 4998 23 2 235 8 - 310 145 12 10 2 112 - - 54 41 4 53 46 15 90 12 75 5 4 9 1 6 4 3 11 3 2 1422";
    friend("friend2", 1.034, (7.5, 108.5), 10, truth);
}
/// The same stash at many odd sizes: digits land differently between the pixels each time.
#[test]
fn many_sizes() {
    use rayon::prelude::*;
    let r: Vec<_> = (0..72usize)
        .into_par_iter()
        .map(|i| {
            let (t, s, hide) = (T[i % 6], 0.95 + 0.0237 * (i % 36) as f64, i < 36);
            let img = screen(t, s, (3, 5), ((700.0 * s) as u32, (900.0 * s) as u32));
            let p = Place { x: 3.0 + 8.0 * s, y: 5.0 + 8.0 * s, scale: s };
            let (ok, wrong, flag, l) = check(t, &scan_with(&img, &p, hide).unwrap());
            (ok, wrong, flag, format!("{s:.3} hide {hide} {l:?}"))
        })
        .collect();
    let sum = |f: fn(&(usize, usize, usize, String)) -> usize| r.iter().map(f).sum::<usize>();
    println!("many sizes: right {}, silently wrong {}, flagged {}", sum(|x| x.0), sum(|x| x.1), sum(|x| x.2));
    r.iter().filter(|x| x.1 + x.2 > 0).for_each(|x| println!("  {}", x.3));
    assert!(sum(|x| x.1) == 0 && sum(|x| x.2) <= 25);
}
/// Screens nobody has tried yet, mostly laptops: the stash is found, and no number is silently wrong.
#[test]
fn laptop_screens() {
    let mut all = vec![];
    for (w, h) in [(1366, 768), (1600, 900), (1920, 1200), (2560, 1600), (2880, 1800), (3440, 1440)] {
        let img = screen("currency", h as f64 / 1080.0, (0, 0), (w, h));
        let Some((_, place)) = snap_auto(&img) else { all.push(format!("{w}x{h}: not found")); continue };
        for hide in [true, false] {
            match scan_with(&img, &place, hide) {
                Ok(s) => { let (ok, wrong, flag, l) = check("currency", &s); all.push(format!("{w}x{h}: right {ok}, silently wrong {wrong}, flagged {flag} {l:?}")) }
                Err(e) => all.push(format!("{w}x{h}: {e:?}")),
            }
        }
    }
    println!("{all:#?}");
    assert!(all.iter().all(|a| a.contains("silently wrong 0,")), "{all:#?}");
}
#[test]
fn no_stash_is_refused() {
    let img = RgbImage::from_fn(1920, 1080, |x, y| Rgb([(x * 7 % 90) as u8, (y * 3 % 70) as u8, ((x ^ y) % 60) as u8]));
    assert!(snap_auto(&img).is_none());
    let p = Place { x: 8.0, y: 8.0, scale: 1.0 };
    assert_eq!(scan(&img, &p).unwrap_err(), ScanError::NoStash);
}
