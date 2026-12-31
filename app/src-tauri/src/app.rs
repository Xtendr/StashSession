//! The Windows side: hotkeys, one screen picture per press, the overlay window and saved data.

use crate::helper::{self, Helper};
use crate::maps::{self, Log};
use crate::prices::{Market, Prices, EXALTED};
use crate::reader::{self, Place, Scan, ScanError, State as Slot, ITEMS, TABS};
use crate::session::{Count, Gap, Held, Session, Stash, Which};
use crate::strategy::{Strategies, Strategy};
use crate::time::day;
use base64::Engine;
use image::RgbImage;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

/// Exiled Exchange 2's default keys.
const TAKEN: [&str; 5] = ["Shift+Space", "F5", "F9", "Ctrl+D", "Ctrl+E"];
const OVERLAY_SIZE: (f64, f64) = (300.0, 380.0);

/// Which screen the stash is on, and where.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Spot {
    screen: (i32, i32, u32, u32),
    place: Place,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    scan_key: String,
    overlay_key: String,
    overlay_on: bool,
    overlay_corner: String,
    league: Option<String>,
    spot: Option<Spot>,
    /// Open when the game starts.
    with_game: bool,
    /// The question about it was answered, here or in Settings.
    with_game_asked: bool,
    /// Read the game's log to count maps.
    count_maps: bool,
    count_maps_asked: bool,
    /// The log, if you had to point it out yourself.
    log_file: Option<PathBuf>,
    /// What you pay is taken off your profit for each map.
    buy_maps: bool,
    /// In Divine.
    map_cost: f64,
}

impl Settings {
    fn cost(&self) -> f64 {
        if self.buy_maps { self.map_cost } else { 0.0 }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            scan_key: "F6".into(),
            overlay_key: "F7".into(),
            overlay_on: true,
            overlay_corner: "top-right".into(),
            league: None,
            spot: None,
            with_game: false,
            with_game_asked: false,
            count_maps: false,
            count_maps_asked: false,
            log_file: None,
            buy_maps: false,
            map_cost: 0.0,
        }
    }
}

/// The stash "tab" for items you add yourself.
const BY_HAND: &str = "manual";

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    settings: Settings,
    session: Session,
    /// Were you playing all that time? Asked until you answer.
    gap: Option<Gap>,
    past: Vec<Session>,
    strategies: Strategies,
    stash: Stash,
    /// What the stash was worth at the end of each day with a scan, for each league.
    worth: BTreeMap<String, Vec<Day>>,
    /// The league at the last start with prices, so it's known without them too.
    last_league: Option<String>,
    /// Counts from before this belong to another league.
    league_since: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct Day {
    at: u64,
    div: f64,
}

impl Saved {
    /// A new league, by your choice or because it just started: what was scanned before isn't from there.
    fn now_in(&mut self, league: Option<String>, now: u64) {
        if league.is_some() && league != self.last_league {
            if self.last_league.is_some() {
                self.league_since = now;
            }
            self.last_league = league;
        }
    }

    /// Keeps today's worth up to date, once something was scanned today.
    fn mark_worth(&mut self, league: Option<&str>, now: u64) {
        let (Some(league), true) = (league, self.session.prices.contains_key(EXALTED)) else { return };
        let today = day(now);
        if !self.stash.values().any(|h| h.at > self.league_since && day(h.at) == today) {
            return;
        }
        let counts = self.stash.values().flat_map(|h| &h.counts);
        let div = counts.filter_map(|(code, c)| Some(c.n? as f64 * self.session.prices.get(code)?.div)).sum();
        let days = self.worth.entry(league.into()).or_default();
        if days.last().is_some_and(|d| day(d.at) == today) {
            days.pop();
        }
        days.push(Day { at: now, div });
    }
}

#[derive(Default)]
struct Live {
    saved: Saved,
    prices: Prices,
    leagues: Vec<String>,
    price_time: Option<u64>,
    price_error: Option<String>,
    key_errors: Vec<String>,
    setup: bool,
    /// The game's log, if it was found.
    log_file: Option<PathBuf>,
    /// Emptied by a scan: stepping back past one would lose it.
    undo: Vec<Undo>,
    /// Goes up when a past session changes, so History loads them again.
    past_turn: u32,
}

/// How things were before something you did, so it can be taken back.
struct Undo {
    kind: &'static str,
    code: Option<String>,
    at: u64,
    session: Session,
    gap: Option<Gap>,
    stash: Stash,
    past: usize,
    /// The past session that changed, by its start, and the breaks it had.
    breaks: Option<(u64, u64)>,
}

impl Live {
    fn league(&self) -> Option<String> {
        self.saved.settings.league.clone().or_else(|| self.leagues.first().cloned()).or_else(|| self.saved.last_league.clone())
    }

    /// Call before changing anything the user might want back.
    fn remember(&mut self, kind: &'static str, code: Option<&str>, at: u64) {
        // both numbers of a row are saved together: one step back
        if self.undo.last().is_some_and(|u| u.kind == kind && u.code.as_deref() == code && kind == "change" && at.saturating_sub(u.at) < 500) {
            return;
        }
        if self.undo.len() == 20 {
            self.undo.remove(0);
        }
        let Saved { session, gap, stash, past, .. } = &self.saved;
        self.undo.push(Undo { kind, code: code.map(Into::into), at, session: session.clone(), gap: gap.clone(), stash: stash.clone(), past: past.len(), breaks: None });
    }

    fn step_back(&mut self) {
        let Some(u) = self.undo.pop() else { return };
        let gone = self.saved.past.split_off(u.past.min(self.saved.past.len()));
        let now = std::mem::replace(&mut self.saved.session, u.session);
        self.saved.stash = u.stash;
        self.saved.gap = u.gap;
        if let Some((started, breaks)) = u.breaks {
            if let Some(s) = self.saved.past.iter_mut().find(|s| s.started == started) {
                s.breaks = breaks;
            }
            self.past_turn += 1;
        }
        // what you farm and pay isn't part of a step, so a choice made since then stays
        if let Some(same) = gone.into_iter().chain([now]).find(|s| s.started == self.saved.session.started) {
            self.saved.session.strategy = same.strategy;
            self.saved.session.map_cost = same.map_cost;
        }
        self.saved.session.prices.extend(self.prices.clone());
        // the one before it had its moment on screen already
        if let Some(u) = self.undo.last_mut() {
            u.at = 0;
        }
    }

    /// What the long gap was.
    fn answer(&mut self, was: Was, now: u64) {
        if self.saved.gap.is_none() {
            return;
        }
        self.remember(match was { Was::New => "split", Was::Away => "away", Was::Playing => "played" }, None, now);
        let Some(gap) = self.saved.gap.take() else { return };
        match was {
            Was::Away => {} // it's a break already
            Was::Playing => self.saved.session.keep(gap),
            Was::New => {
                let old = self.saved.session.split(gap);
                if old.finished() {
                    self.saved.past.push(old);
                } else if let Some(u) = self.undo.last_mut() {
                    u.kind = "restart";
                }
            }
        }
    }

    /// Takes the long gaps out of a session that was never asked about them.
    fn leave_out(&mut self, started: u64, now: u64) {
        self.remember("away", None, now);
        let Saved { session, past, .. } = &mut self.saved;
        if let Some(s) = past.iter_mut().find(|s| s.started == started) {
            if let Some(u) = self.undo.last_mut() {
                u.breaks = Some((started, s.breaks));
            }
            s.breaks += s.long_breaks();
        } else if session.started == started {
            session.breaks += session.long_breaks();
        }
        self.past_turn += 1;
    }
}

/// The answers about a long gap.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Was {
    New,
    Away,
    Playing,
}

struct Shot {
    screen: (i32, i32, u32, u32),
    img: RgbImage,
    found: Option<Place>,
}

#[derive(Default)]
struct Core {
    live: Mutex<Live>,
    market: Mutex<Market>,
    shot: Mutex<Option<Shot>>,
    /// The log being followed, and the session start it was opened for.
    log: Mutex<Option<(Log, u64)>>,
    busy: AtomicBool,
    peek: AtomicU64,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

fn data_file(app: &AppHandle) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("STASH_SESSION_DATA") {
        return Some(p.into());
    }
    Some(app.path().app_data_dir().ok()?.join("data.json"))
}

fn save(app: &AppHandle, saved: &Saved) {
    let Some(file) = data_file(app) else { return };
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(file.parent().unwrap())?;
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(saved)?)?;
        std::fs::rename(&tmp, &file)
    };
    if let Err(e) = write() {
        notice(app, "warn", &format!("Couldn't save: {e}"));
    }
}

fn load(app: &AppHandle) -> Saved {
    let Some(file) = data_file(app) else { return Saved::default() };
    let Ok(raw) = std::fs::read(&file) else { return Saved::default() };
    serde_json::from_slice(&raw).unwrap_or_else(|_| {
        // keep an unreadable file instead of overwriting someone's history
        let _ = std::fs::rename(&file, file.with_extension("broken.json"));
        Saved::default()
    })
}

fn view(l: &Live) -> Value {
    json!({
        "settings": {
            "scanKey": l.saved.settings.scan_key,
            "overlayKey": l.saved.settings.overlay_key,
            "overlayOn": l.saved.settings.overlay_on,
            "overlayCorner": l.saved.settings.overlay_corner,
            "league": l.league(),
            "withGame": l.saved.settings.with_game,
            "askWithGame": !l.saved.settings.with_game_asked,
            "countMaps": l.saved.settings.count_maps,
            "buyMaps": l.saved.settings.buy_maps,
            "mapCost": l.saved.settings.map_cost,
            "askCountMaps": !l.saved.settings.count_maps_asked && l.log_file.is_some(),
        },
        "ready": l.saved.settings.spot.is_some(),
        "setup": l.setup,
        "session": l.saved.session,
        "gap": l.saved.gap.as_ref().map(|g| g.to - g.from),
        "stash": l.saved.stash,
        "strategies": l.saved.strategies,
        "leagueSince": l.saved.league_since,
        "worth": l.league().and_then(|x| l.saved.worth.get(&x)),
        "leagues": l.leagues,
        "priceTime": l.price_time,
        "priceError": l.price_error,
        "keyErrors": l.key_errors,
        "pastCount": l.saved.past.len(),
        "pastTurn": l.past_turn,
        "undo": l.undo.last().map(|u| json!({ "kind": u.kind, "code": u.code, "at": u.at })),
        "version": env!("CARGO_PKG_VERSION"),
    })
}

/// Change something, save it and tell both windows.
fn change<R>(app: &AppHandle, f: impl FnOnce(&mut Live) -> R) -> R {
    let core = app.state::<Core>();
    let mut l = core.live.lock().unwrap();
    let r = f(&mut l);
    let league = l.league();
    l.saved.now_in(league.clone(), now_ms());
    l.saved.mark_worth(league.as_deref(), now_ms());
    save(app, &l.saved);
    let v = view(&l);
    drop(l);
    let _ = app.emit("state", v);
    r
}

/// Short message in both windows. A hidden overlay shows itself briefly so a scan is never silent.
fn notice(app: &AppHandle, kind: &str, text: &str) {
    tell(app, json!({ "kind": kind, "text": text }));
}

fn tell(app: &AppHandle, message: Value) {
    let _ = app.emit("notice", message);
    let core = app.state::<Core>();
    let turn = core.peek.fetch_add(1, Ordering::SeqCst) + 1;
    let Some(w) = app.get_webview_window("overlay") else { return };
    let _ = w.show();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        let core = app.state::<Core>();
        let keep = core.live.lock().unwrap().saved.settings.overlay_on;
        if !keep && core.peek.load(Ordering::SeqCst) == turn {
            let _ = w.hide();
        }
    });
}

// ---------- screen ----------

/// Take one picture of one screen. Only ever called from a key press.
fn capture(app: &AppHandle, spot: Option<&Spot>) -> Result<((i32, i32, u32, u32), RgbImage), String> {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("STASH_SESSION_SHOT") {
        // tests put a file name in this file
        let name = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
        let img = image::open(name.trim()).map_err(|e| e.to_string())?.to_rgb8();
        return Ok(((0, 0, img.width(), img.height()), img));
    }
    let err = |e: xcap::XCapError| format!("Couldn't read the screen: {e}");
    let cursor = app.cursor_position().map(|p| (p.x as i32, p.y as i32)).unwrap_or_default();
    let mut pick = None;
    for m in xcap::Monitor::all().map_err(err)? {
        let r = (m.x().map_err(err)?, m.y().map_err(err)?, m.width().map_err(err)?, m.height().map_err(err)?);
        let hit = match spot {
            Some(s) => s.screen == r,
            None => cursor.0 >= r.0 && cursor.1 >= r.1 && cursor.0 < r.0 + r.2 as i32 && cursor.1 < r.1 + r.3 as i32,
        };
        if hit {
            pick = Some((r, m));
        }
    }
    let (r, m) = pick.ok_or("Your screen size changed. Open Settings and set up the stash again.")?;
    let shot = m.capture_image().map_err(err)?;
    let (w, h) = (shot.width(), shot.height());
    let rgb = shot.into_raw().chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
    Ok((r, RgbImage::from_raw(w, h, rgb).ok_or("Couldn't read the screen")?))
}

fn pressed_scan(app: &AppHandle) {
    let core = app.state::<Core>();
    if core.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = do_scan(&app) {
            // every way a scan can fail has the same answers in Help
            tell(&app, json!({ "kind": "warn", "text": e, "help": "stash" }));
        }
        app.state::<Core>().busy.store(false, Ordering::SeqCst);
    });
}

fn do_scan(app: &AppHandle) -> Result<(), String> {
    let core = app.state::<Core>();
    let (setup, spot) = {
        let l = core.live.lock().unwrap();
        (l.setup || l.saved.settings.spot.is_none(), l.saved.settings.spot.clone())
    };
    let (screen, img) = capture(app, spot.as_ref().filter(|_| !setup))?;
    if setup {
        let found = reader::snap_auto(&img).map(|f| f.1);
        *core.shot.lock().unwrap() = Some(Shot { screen, img, found });
        change(app, |l| l.setup = true);
        let _ = app.emit("shot", ());
        if let Some(w) = app.get_webview_window("main").filter(|_| !testing()) {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
        return Ok(());
    }
    let scan = reader::scan(&img, &spot.unwrap().place).map_err(|e| match e {
        ScanError::NoStash => "Stash not found. Open it and press the key again.".to_string(),
        ScanError::UnknownTab => "This tab isn't supported. Open a currency, essence or similar tab.".to_string(),
    })?;
    record(app, &scan);
    Ok(())
}

fn record(app: &AppHandle, scan: &Scan) {
    // the maps played up to this scan, before it's counted
    sync_maps(app);
    let unknown = scan.slots.iter().filter(|s| s.code.is_empty()).count();
    let (first, unsure) = change(app, |l| {
        l.undo.clear();
        let Saved { session, gap, stash, .. } = &mut l.saved;
        let first = session.scanned(scan, now_ms(), stash.get(&scan.tab).map(|h| &h.counts), gap);
        l.saved.session.league = l.league();
        let unsure = l.saved.session.tabs[&scan.tab].now.values().filter(|c| c.check).count();
        l.saved.session.update_stash(&mut l.saved.stash);
        let p = l.prices.clone();
        l.saved.session.prices.extend(p);
        (first, unsure)
    });
    let mut text = format!("{} {}.", scan.label, if first { "saved" } else { "scanned" });
    if unsure > 0 {
        text += &format!(" {unsure} {} checking.", if unsure == 1 { "number needs" } else { "numbers need" });
    }
    if unknown > 0 {
        text += &format!(" {unknown} {} recognised and not counted.", if unknown == 1 { "item wasn't" } else { "items weren't" });
    }
    let kind = if unsure + unknown > 0 { "warn" } else { "ok" };
    tell(app, json!({ "kind": kind, "text": text, "tab": scan.tab, "unknown": unknown }));
}

// ---------- overlay ----------

/// Automatic tests (debug builds only) must not take focus or draw over whatever is on screen.
fn testing() -> bool {
    cfg!(debug_assertions) && std::env::var_os("STASH_SESSION_SHOT").is_some()
}

fn place_overlay(app: &AppHandle) {
    let Some(w) = app.get_webview_window("overlay") else { return };
    let core = app.state::<Core>();
    let (corner, spot) = {
        let l = core.live.lock().unwrap();
        (l.saved.settings.overlay_corner.clone(), l.saved.settings.spot.clone())
    };
    let all = app.available_monitors().unwrap_or_default();
    let m = spot
        .and_then(|s| all.iter().find(|m| (m.position().x, m.position().y) == (s.screen.0, s.screen.1)))
        .cloned()
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = m else { return };
    let f = m.scale_factor();
    let (ww, wh) = ((OVERLAY_SIZE.0 * f) as i32, (OVERLAY_SIZE.1 * f) as i32);
    let (p, s) = (m.position(), m.size());
    let x = if corner.ends_with("center") { p.x + (s.width as i32 - ww) / 2 } else { p.x + s.width as i32 - ww };
    let y = if corner.starts_with("top") { p.y } else { p.y + s.height as i32 - wh };
    let x = if testing() { -20000 } else { x };
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.set_size(PhysicalSize::new(ww, wh));
}

fn set_overlay(app: &AppHandle, on: bool) {
    change(app, |l| l.saved.settings.overlay_on = on);
    if let Some(w) = app.get_webview_window("overlay") {
        place_overlay(app);
        let _ = if on { w.show().and_then(|_| w.set_always_on_top(true)) } else { w.hide() };
    }
}

// ---------- hotkeys ----------

fn parse_key(key: &str) -> Result<Shortcut, String> {
    Shortcut::from_str(key).map_err(|_| format!("{key} can't be used as a hotkey"))
}

fn allowed(key: &str) -> Result<Shortcut, String> {
    let s = parse_key(key)?;
    if TAKEN.iter().any(|t| parse_key(t).is_ok_and(|t| t == s)) {
        return Err(format!("{key} is used by Exiled Exchange 2"));
    }
    let function_key = format!("{:?}", s.key).strip_prefix('F').is_some_and(|n| n.parse::<u8>().is_ok());
    if s.mods.is_empty() && !function_key {
        return Err("Use an F key, or add Ctrl, Alt or Shift".into());
    }
    if s.key == Code::F4 && !s.mods.is_empty() {
        return Err(format!("{key} is used by Windows"));
    }
    Ok(s)
}

fn register_all(app: &AppHandle) {
    let (a, b) = {
        let core = app.state::<Core>();
        let l = core.live.lock().unwrap();
        (l.saved.settings.scan_key.clone(), l.saved.settings.overlay_key.clone())
    };
    let _ = app.global_shortcut().unregister_all();
    let errors = [a, b]
        .into_iter()
        .filter(|k| parse_key(k).and_then(|s| app.global_shortcut().register(s).map_err(|e| e.to_string())).is_err())
        .collect();
    change(app, |l| l.key_errors = errors);
}

fn on_key(app: &AppHandle, key: &Shortcut) {
    let core = app.state::<Core>();
    let (scan, overlay, on) = {
        let l = core.live.lock().unwrap();
        let s = &l.saved.settings;
        (s.scan_key.clone(), s.overlay_key.clone(), s.overlay_on)
    };
    if parse_key(&scan).is_ok_and(|k| k == *key) {
        pressed_scan(app);
    } else if parse_key(&overlay).is_ok_and(|k| k == *key) {
        set_overlay(app, !on);
    }
}

// ---------- prices ----------

fn apply_prices(app: &AppHandle) {
    let core = app.state::<Core>();
    let market = core.market.lock().unwrap();
    let leagues = market.leagues();
    let time = market.latest();
    change(app, |l| {
        let league = l.saved.settings.league.clone().filter(|x| leagues.contains(x)).or_else(|| leagues.first().cloned());
        l.prices = market.prices(league.as_deref().unwrap_or_default());
        l.leagues = leagues;
        l.price_time = time;
        // the session being played follows current prices; past ones keep theirs
        for (k, v) in l.prices.clone() {
            l.saved.session.prices.insert(k, v);
        }
    });
}

fn refresh_prices(app: &AppHandle) {
    let core = app.state::<Core>();
    let (league, held) = {
        let l = core.live.lock().unwrap();
        let held: Vec<String> = l.saved.stash.values().flat_map(|h| h.counts.keys().cloned()).collect();
        (l.saved.settings.league.clone(), held)
    };
    let fixed = TABS.iter().flat_map(|t| &t.slots).filter_map(|s| s.code.as_deref());
    let wanted: Vec<&str> = fixed.chain(held.iter().map(String::as_str)).collect();
    let r = core.market.lock().unwrap().refresh(now_ms() / 1000, league.as_deref(), &wanted);
    if r.is_ok() {
        apply_prices(app);
    }
    change(app, |l| l.price_error = r.err());
}

// ---------- maps ----------

/// Brings the session's maps up to date with the game's log. Does nothing unless you turned it on.
fn sync_maps(app: &AppHandle) {
    let core = app.state::<Core>();
    let mut log = core.log.lock().unwrap();
    let (on, started, file) = {
        let l = core.live.lock().unwrap();
        (l.saved.settings.count_maps, l.saved.session.started, l.log_file.clone())
    };
    if !on || started == 0 {
        *log = None;
        return;
    }
    let Some(file) = file else { return };
    let going = match log.as_mut() {
        // opened for a later start: a session was continued
        Some((l, asked)) if l.path() == file && (l.from <= started || *asked == started) => l.follow().is_ok(),
        _ => {
            *log = Log::open(&file, started).ok().map(|l| (l, started));
            log.is_some()
        }
    };
    let Some((l, _)) = log.as_ref().filter(|_| going) else { return };
    let (runs, from) = (l.runs(started), l.from);
    let new = {
        let mut live = core.live.lock().unwrap();
        live.saved.session.started == started && live.saved.session.set_maps(runs, from)
    };
    if new {
        change(app, |_| ());
    }
}

fn find_log(settings: &Settings) -> Option<PathBuf> {
    settings.log_file.clone().filter(|f| f.is_file()).or_else(maps::find)
}

#[tauri::command(async)]
fn set_count_maps(app: AppHandle, on: bool) -> Result<(), String> {
    let settings = app.state::<Core>().live.lock().unwrap().saved.settings.clone();
    let file = find_log(&settings);
    if on && file.is_none() {
        return Err("The game's log file wasn't found. Choose it yourself: it's called Client.txt and lies in the game's logs folder.".into());
    }
    change(&app, |l| {
        l.log_file = file;
        l.saved.settings.count_maps = on;
        l.saved.settings.count_maps_asked = true;
    });
    sync_maps(&app);
    Ok(())
}

/// For a game installed somewhere unusual.
#[tauri::command(async)]
fn choose_log(app: AppHandle) -> Result<(), String> {
    let owner = app.get_webview_window("main").and_then(|w| w.hwnd().ok()).map_or(std::ptr::null_mut(), |h| h.0);
    let Some(file) = helper::pick_file(owner, "Choose Client.txt in the game's logs folder", "Client.txt") else { return Ok(()) };
    let name = file.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    let file = file.with_file_name("Client.txt");
    if !["client.txt", "latestclient.txt"].contains(&name.as_str()) || !Path::is_file(&file) {
        return Err("That isn't the game's log file. It's called Client.txt.".into());
    }
    change(&app, |l| l.saved.settings.log_file = Some(file));
    set_count_maps(app, true)
}

// ---------- commands from the windows ----------

#[tauri::command]
fn get_state(app: AppHandle) -> Value {
    view(&app.state::<Core>().live.lock().unwrap())
}

#[tauri::command]
fn layout() -> Value {
    TABS.iter()
        .map(|t| {
            let mut items: Vec<Value> =
                t.slots.iter().filter_map(|s| Some(json!({ "code": s.code.as_ref()?, "name": s.name }))).collect();
            if t.slots.iter().any(|s| s.code.is_none()) {
                // anything can turn up in the free slots
                let other = ITEMS.iter().flatten().filter(|i| t.slots.iter().all(|s| s.code.as_ref() != Some(&i.code)));
                items.extend(other.map(|i| json!({ "code": i.code, "name": i.name, "guest": true })));
            }
            json!({ "id": t.id, "label": t.label, "items": items })
        })
        .collect()
}

#[tauri::command]
fn past(app: AppHandle) -> Vec<Session> {
    app.state::<Core>().live.lock().unwrap().saved.past.iter().rev().cloned().collect()
}

#[tauri::command]
fn new_session(app: AppHandle) {
    sync_maps(&app);
    change(&app, |l| {
        l.remember(if l.saved.session.finished() { "finish" } else { "restart" }, None, now_ms());
        let old = std::mem::take(&mut l.saved.session);
        l.saved.gap = None;
        l.saved.session.prices = l.prices.clone();
        l.saved.session.map_cost = l.saved.settings.cost();
        // most likely the same again
        l.saved.session.strategy = old.strategy.as_ref().and_then(|s| l.saved.strategies.get(&s.id));
        if old.finished() {
            l.saved.past.push(old);
        }
    });
}

/// Only the latest session: continuing an older one could count the same loot twice.
#[tauri::command]
fn continue_session(app: AppHandle) {
    change(&app, |l| {
        if l.saved.session.finished() {
            return;
        }
        let Some(mut s) = l.saved.past.pop() else { return };
        l.undo.clear();
        l.saved.gap = None;
        s.resume(std::mem::take(&mut l.saved.session), now_ms());
        s.prices.extend(l.prices.clone());
        l.saved.session = s;
    });
    sync_maps(&app);
}

#[tauri::command]
fn answer_gap(app: AppHandle, was: Was) {
    change(&app, |l| l.answer(was, now_ms()));
    sync_maps(&app);
}

/// Milliseconds of long gaps that still count as playing time in the session that began at `started`.
#[tauri::command]
fn long_breaks(app: AppHandle, started: u64) -> u64 {
    let core = app.state::<Core>();
    let l = core.live.lock().unwrap();
    let ms = l.saved.past.iter().chain([&l.saved.session]).find(|s| s.started == started).map_or(0, Session::long_breaks);
    ms
}

#[tauri::command]
fn leave_out_breaks(app: AppHandle, started: u64) {
    change(&app, |l| l.leave_out(started, now_ms()));
}

#[tauri::command]
fn correct(app: AppHandle, tab: String, code: String, which: Which, n: u32) {
    change(&app, |l| {
        let old = l.saved.session.tabs.get(&tab).and_then(|t| if which == Which::Start { t.start.get(&code) } else { t.now.get(&code) });
        let same = old.is_some_and(|c| c.n == Some(n));
        l.remember(if same { "confirm" } else { "change" }, Some(&code), now_ms());
        l.saved.session.correct(&tab, &code, which, n);
        l.saved.session.share(&mut l.saved.stash, &tab, &code);
    });
}

/// Change a number on the stash page. Items added by hand live in their own tab.
#[tauri::command]
fn set_stash(app: AppHandle, tab: String, code: String, n: u32) {
    let priced = change(&app, |l| {
        let priced = l.prices.contains_key(&code);
        let old = l.saved.stash.get(&tab).and_then(|h| h.counts.get(&code));
        let kind = match old {
            _ if tab == BY_HAND && n == 0 => "remove",
            None => "add",
            Some(c) if c.n == Some(n) => "confirm",
            _ => "change",
        };
        l.remember(kind, Some(&code), now_ms());
        let Saved { session, stash, .. } = &mut l.saved;
        if tab != BY_HAND {
            session.correct_stash(stash, &tab, &code, n);
            return true;
        }
        let h = stash.entry(tab).or_insert(Held { at: 0, counts: Default::default() });
        h.at = now_ms();
        if n == 0 {
            h.counts.remove(&code);
        } else {
            h.counts.insert(code, Count::new(Some(n)));
        }
        priced || n == 0
    });
    if !priced {
        // rarely traded: look further back for a price
        std::thread::spawn(move || refresh_prices(&app));
    }
}

#[tauri::command]
fn toggle(app: AppHandle, code: String) {
    change(&app, |l| {
        l.remember(if l.saved.session.excluded.contains(&code) { "count" } else { "leave" }, Some(&code), now_ms());
        l.saved.session.toggle(&code);
    });
}

/// What was farmed in the session being played, or in the past one that began at `started`. No id for nothing.
#[tauri::command]
fn set_strategy(app: AppHandle, started: Option<u64>, id: Option<String>) {
    change(&app, |l| {
        let Saved { session, past, strategies, .. } = &mut l.saved;
        let s = match started {
            Some(at) if at != session.started => past.iter_mut().find(|s| s.started == at),
            _ => Some(session),
        };
        if let Some(s) = s {
            s.strategy = id.and_then(|id| strategies.get(&id));
        }
        l.past_turn += 1;
    });
}

/// A new one has no id yet. A new name goes for finished sessions too.
#[tauri::command]
fn save_strategy(app: AppHandle, mut strategy: Strategy) -> Result<String, String> {
    if strategy.id.is_empty() {
        strategy.id = format!("own-{}", now_ms());
    }
    let id = strategy.id.clone();
    change(&app, |l| {
        l.saved.strategies.put(strategy)?;
        let Saved { session, past, strategies, .. } = &mut l.saved;
        for s in past.iter_mut().chain([session]).filter_map(|s| s.strategy.as_mut()) {
            if let Some(new) = strategies.get(&id).filter(|_| s.id == id) {
                *s = new;
            }
        }
        l.past_turn += 1;
        Ok(id)
    })
}

#[tauri::command]
fn remove_strategy(app: AppHandle, id: String) {
    change(&app, |l| {
        l.saved.strategies.0.retain(|s| s.id != id);
        if l.saved.session.strategy.as_ref().is_some_and(|s| s.id == id) {
            l.saved.session.strategy = None;
        }
    });
}

/// Counts for the session being played and later ones, not for finished ones.
#[tauri::command]
fn set_map_cost(app: AppHandle, on: bool, cost: f64) -> Result<(), String> {
    if !cost.is_finite() || !(0.0..=100_000.0).contains(&cost) {
        return Err("The cost has to be a number".into());
    }
    change(&app, |l| {
        l.saved.settings.buy_maps = on;
        l.saved.settings.map_cost = cost;
        l.saved.session.map_cost = l.saved.settings.cost();
    });
    Ok(())
}

#[tauri::command]
fn undo(app: AppHandle) {
    change(&app, Live::step_back);
}

#[tauri::command]
fn set_key(app: AppHandle, which: String, key: String) -> Result<(), String> {
    let new = allowed(&key)?;
    let core = app.state::<Core>();
    let (scan, overlay) = {
        let l = core.live.lock().unwrap();
        (l.saved.settings.scan_key.clone(), l.saved.settings.overlay_key.clone())
    };
    let (old, other) = if which == "scan" { (scan, overlay) } else { (overlay, scan) };
    if parse_key(&other).is_ok_and(|k| k == new) {
        return Err(format!("{key} is already used for the other hotkey"));
    }
    if parse_key(&old).is_ok_and(|k| k == new) {
        return Ok(());
    }
    app.global_shortcut().register(new).map_err(|_| format!("{key} is already used by another program"))?;
    if let Ok(o) = parse_key(&old) {
        let _ = app.global_shortcut().unregister(o);
    }
    change(&app, |l| {
        l.key_errors.retain(|k| *k != old);
        if which == "scan" { l.saved.settings.scan_key = key } else { l.saved.settings.overlay_key = key }
    });
    Ok(())
}

#[tauri::command]
fn set_league(app: AppHandle, league: String) {
    change(&app, |l| {
        l.undo.clear(); // it holds the other league's prices
        l.saved.settings.league = Some(league.clone());
        l.saved.session.prices.clear();
        l.saved.session.league = Some(league);
    });
    std::thread::spawn(move || {
        apply_prices(&app);
        refresh_prices(&app); // may need older hours for a quiet league
    });
}

#[tauri::command]
fn set_corner(app: AppHandle, corner: String) {
    change(&app, |l| l.saved.settings.overlay_corner = corner);
    place_overlay(&app);
}

#[tauri::command]
fn show_overlay(app: AppHandle, on: bool) {
    set_overlay(&app, on);
}

fn helper(app: &AppHandle) -> Helper {
    let c = app.config();
    Helper { name: c.product_name.clone().unwrap_or_default(), id: c.identifier.clone() }
}

#[tauri::command(async)]
fn set_with_game(app: AppHandle, on: bool) -> Result<(), String> {
    if on {
        helper(&app).turn_on()?;
    } else {
        helper(&app).turn_off();
    }
    change(&app, |l| {
        l.saved.settings.with_game = on;
        l.saved.settings.with_game_asked = true;
    });
    Ok(())
}

/// "Report a problem" in Help. Always this one address.
#[tauri::command]
fn report() {
    helper::open_page("https://github.com/Xtendr/StashSession/issues/new");
}

#[tauri::command]
fn setup(app: AppHandle, on: bool) {
    *app.state::<Core>().shot.lock().unwrap() = None;
    change(&app, |l| l.setup = on);
}

fn found(img: &RgbImage, place: &Place) -> Value {
    let s = place.scale;
    let read = reader::scan(img, place).ok();
    let slots: Vec<Value> = read
        .iter()
        .flat_map(|r| &r.slots)
        .filter(|r| r.state != Slot::Empty)
        .map(|r| json!({ "x": r.rect.0, "y": r.rect.1, "size": r.rect.2, "text": r.text, "check": r.state == Slot::Check }))
        .collect();
    json!({
        "box": [place.x - 8.0 * s, place.y - 8.0 * s, 660.0 * s, 862.0 * s],
        "tab": read.as_ref().map(|r| r.label.clone()),
        "slots": slots,
    })
}

#[tauri::command(async)]
fn get_shot(app: AppHandle) -> Option<Value> {
    let core = app.state::<Core>();
    let shot = core.shot.lock().unwrap();
    let s = shot.as_ref()?;
    let mut jpg = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg, 85).encode_image(&s.img).ok()?;
    Some(json!({
        "w": s.img.width(),
        "h": s.img.height(),
        "image": format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpg)),
        "found": s.found.as_ref().map(|p| found(&s.img, p)),
    }))
}

/// The user drew a box around the stash.
#[tauri::command(async)]
fn draw_box(app: AppHandle, x: f64, y: f64, w: f64, h: f64) -> Result<Value, String> {
    let core = app.state::<Core>();
    let mut shot = core.shot.lock().unwrap();
    let s = shot.as_mut().ok_or("Take a picture first")?;
    s.found = reader::snap_box(&s.img, (x, y, w, h)).map(|f| f.1);
    match &s.found {
        Some(p) => Ok(found(&s.img, p)),
        None => Err("Couldn't find the stash in that box. Draw it around the whole stash window, from the STASH title down.".into()),
    }
}

#[tauri::command]
fn finish_setup(app: AppHandle) -> Result<(), String> {
    let core = app.state::<Core>();
    let shot = core.shot.lock().unwrap().take().ok_or("Take a picture first")?;
    let place = shot.found.ok_or("Draw a box around the stash first")?;
    change(&app, |l| {
        l.saved.settings.spot = Some(Spot { screen: shot.screen, place });
        l.setup = false;
    });
    place_overlay(&app);
    Ok(())
}

/// Stands in for the scan key in automated tests, so they never send real key presses.
#[cfg(debug_assertions)]
#[tauri::command]
fn test_press(app: AppHandle, key: String) {
    on_key(&app, &parse_key(&key).unwrap());
}
#[cfg(not(debug_assertions))]
#[tauri::command]
fn test_press() {}

pub fn run() {
    let mut context = tauri::generate_context!();
    let asked = |what: &str| std::env::args().any(|a| a == what);
    if asked(helper::HELPER) {
        let c = context.config();
        return Helper { name: c.product_name.clone().unwrap_or_default(), id: c.identifier.clone() }.run();
    }
    let with_game = asked(helper::WITH_GAME);
    if with_game {
        // shown further down, behind the game
        for w in &mut context.config_mut().app.windows {
            w.visible = false;
            w.focus = false;
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|a| a == helper::WITH_GAME) {
                return; // already open, and the game is starting: stay out of the way
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, key, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_key(app, key);
                    }
                })
                .build(),
        )
        .manage(Core::default())
        .invoke_handler(tauri::generate_handler![
            get_state, layout, past, new_session, continue_session, answer_gap, long_breaks, leave_out_breaks, correct, set_stash, toggle, set_strategy, save_strategy, remove_strategy, undo, set_key, set_league, set_corner, show_overlay, set_with_game, set_count_maps, set_map_cost, choose_log, report, setup,
            get_shot, draw_box, finish_setup, test_press
        ])
        .on_window_event(|w, e| {
            if w.label() == "main" && matches!(e, WindowEvent::Destroyed) {
                w.app_handle().exit(0);
            }
        })
        .setup(move |app| {
            let h = app.handle().clone();
            if let Some(w) = app.get_webview_window("main").filter(|_| with_game) {
                helper::show_behind(w.hwnd()?.0);
            }
            {
                let core = h.state::<Core>();
                let mut l = core.live.lock().unwrap();
                l.saved = load(&h);
                // sessions from before the stash page, or from an older version run in between
                let Saved { session, past, stash, .. } = &mut l.saved;
                past.iter().chain([&*session]).for_each(|s| s.update_stash(stash));
                l.prices = l.saved.session.prices.clone();
                l.log_file = find_log(&l.saved.settings);
            }
            // Click-through and never focused, so it can't get in the way of the game.
            let w = WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("index.html".into()))
                .title("Stash Session overlay")
                .inner_size(OVERLAY_SIZE.0, OVERLAY_SIZE.1)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focusable(false)
                .focused(false)
                .visible(false)
                .build()?;
            w.set_ignore_cursor_events(true)?;
            place_overlay(&h);
            if h.state::<Core>().live.lock().unwrap().saved.settings.overlay_on {
                w.show()?;
            }
            register_all(&h);
            let follow = h.clone();
            std::thread::spawn(move || loop {
                sync_maps(&follow);
                std::thread::sleep(Duration::from_secs(3));
            });
            std::thread::spawn(move || {
                let on = h.state::<Core>().live.lock().unwrap().saved.settings.with_game;
                if on && !helper(&h).keep() {
                    change(&h, |l| l.saved.settings.with_game = false);
                }
                loop {
                    refresh_prices(&h);
                    // look again a few minutes into the next hour, sooner after an error
                    let failed = h.state::<Core>().live.lock().unwrap().price_error.is_some();
                    let to_next = 3600 - (now_ms() / 1000) % 3600 + 240;
                    std::thread::sleep(Duration::from_secs(if failed { 300 } else { to_next }));
                }
            });
            Ok(())
        })
        .run(context)
        .expect("error while running the app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn undo_takes_back_one_thing_at_a_time() {
        let mut l = Live::default();
        l.saved.session.started = 5;
        l.remember("leave", Some("div"), 1000);
        l.saved.session.toggle("div");
        l.remember("finish", None, 2000);
        let old = std::mem::take(&mut l.saved.session);
        l.saved.past.push(old);
        l.step_back();
        assert_eq!((l.saved.past.len(), l.saved.session.started), (0, 5));
        assert!(l.saved.session.excluded.contains("div"));
        l.step_back();
        assert!(l.saved.session.excluded.is_empty());
        l.step_back(); // nothing left
        assert_eq!(l.saved.session.started, 5);
    }

    #[test]
    fn undo_keeps_what_you_farm() {
        let farm = |id: &str| Some(Strategy { id: id.into(), ..Default::default() });
        let mut l = Live::default();
        l.saved.session.started = 5;
        l.saved.session.strategy = farm("ritual");
        l.remember("leave", Some("div"), 1000);
        l.saved.session.strategy = farm("breach");
        l.step_back();
        assert_eq!(l.saved.session.strategy, farm("breach"));
        // changed in History after finishing
        l.remember("finish", None, 2000);
        let old = std::mem::take(&mut l.saved.session);
        l.saved.past.push(old);
        l.saved.past[0].strategy = farm("abyss");
        l.saved.session.strategy = farm("breach");
        l.step_back();
        assert_eq!((l.saved.session.started, l.saved.session.strategy.clone()), (5, farm("abyss")));
    }

    #[test]
    fn undo_keeps_what_you_pay() {
        let mut l = Live::default();
        l.saved.session.started = 5;
        l.remember("leave", Some("div"), 1000);
        l.saved.session.map_cost = 0.25;
        l.step_back();
        assert_eq!(l.saved.session.map_cost, 0.25);
        assert_eq!(l.saved.settings.cost(), 0.0);
        l.saved.settings.map_cost = 0.5;
        assert_eq!(l.saved.settings.cost(), 0.0, "only when it's on");
    }

    #[test]
    fn an_answer_about_a_gap_can_be_taken_back() {
        const HOUR: u64 = 3_600_000;
        let scan = Scan { tab: "currency".into(), label: "Currency".into(), slots: vec![] };
        let mut l = Live::default();
        for at in [1, 2, 16] {
            let Saved { session, gap, .. } = &mut l.saved;
            session.scanned(&scan, at * HOUR, None, gap);
        }
        // it has to survive closing the app
        l.saved = serde_json::from_slice(&serde_json::to_vec(&l.saved).unwrap()).unwrap();
        l.answer(Was::New, 0);
        assert_eq!((l.saved.past.len(), l.saved.session.started, l.saved.gap.is_none()), (1, 16 * HOUR, true));
        l.step_back();
        assert_eq!((l.saved.past.len(), l.saved.session.started, l.saved.gap.is_some()), (0, HOUR, true));
        l.answer(Was::Playing, 0);
        assert_eq!(l.saved.session.breaks, 0);
        l.step_back();
        l.answer(Was::Away, 0);
        assert_eq!(l.saved.session.breaks, 14 * HOUR);
        // one from before the question existed
        l.saved.session.breaks = 0;
        let old = std::mem::take(&mut l.saved.session);
        l.saved.past.push(old);
        l.leave_out(HOUR, 0);
        assert_eq!(l.saved.past[0].breaks, 14 * HOUR);
        l.step_back();
        assert_eq!(l.saved.past[0].breaks, 0);
    }

    #[test]
    fn older_files_get_the_usual_strategies() {
        let old: Saved = serde_json::from_str(r#"{"past":[{"started":1,"last":2,"tabs":{},"excluded":[],"prices":{}}]}"#).unwrap();
        assert_eq!((old.strategies.0.len(), old.past[0].strategy.is_none()), (5, true));
        // removing them all is a choice too
        let none: Saved = serde_json::from_str(r#"{"strategies":[]}"#).unwrap();
        assert!(none.strategies.0.is_empty());
    }

    #[test]
    fn worth_has_one_number_for_each_day_with_a_scan() {
        use crate::prices::Price;
        const HOUR: u64 = 3_600_000;
        let noon = crate::time::from_local([2026, 12, 28, 12, 0, 0]).unwrap();
        let price = |div| Price { div, at: 0, old: false };
        let mut s = Saved::default();
        let scan = |s: &mut Saved, at, n| s.stash.insert("currency".into(), Held { at, counts: [("div".to_string(), Count::new(Some(n))), ("odd".into(), Count::new(None))].into() });
        scan(&mut s, noon, 5);
        s.mark_worth(Some("A"), noon);
        assert!(s.worth.is_empty()); // no prices yet
        s.session.prices = [("div".into(), price(1.0)), (EXALTED.into(), price(0.01))].into();
        s.mark_worth(Some("A"), noon);
        scan(&mut s, noon + HOUR, 8);
        s.mark_worth(Some("A"), noon + HOUR);
        s.mark_worth(Some("A"), noon + 24 * HOUR); // the next day, nothing scanned yet
        assert_eq!(s.worth["A"], [Day { at: noon + HOUR, div: 8.0 }]);
        scan(&mut s, noon + 25 * HOUR, 9);
        s.mark_worth(Some("A"), noon + 25 * HOUR);
        assert_eq!(s.worth["A"].len(), 2);
        // another league: these counts aren't from there
        s.now_in(Some("A".into()), noon);
        assert_eq!(s.league_since, 0);
        s.now_in(None, noon); // prices didn't load
        s.now_in(Some("B".into()), noon + 26 * HOUR);
        s.mark_worth(Some("B"), noon + 26 * HOUR);
        assert!(!s.worth.contains_key("B"));
    }

    #[test]
    fn both_numbers_of_a_row_are_one_step() {
        let mut l = Live::default();
        l.remember("change", Some("div"), 1000);
        l.remember("change", Some("div"), 1020);
        assert_eq!(l.undo.len(), 1);
        l.remember("change", Some("ex"), 1040);
        l.remember("change", Some("ex"), 9000);
        assert_eq!(l.undo.len(), 3);
    }
}
