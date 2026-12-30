//! Maps from the game's own log. Only the lines about entering an area are used; chat and everything else is skipped.

use crate::helper;
use crate::time::from_local;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Reading back never goes further than this, which is weeks of play.
const MOST: u64 = 64 << 20;
/// Endgame areas start here. The campaign has versions of some of them at lower levels.
const ENDGAME: u32 = 65;

/// One map, however often you went in and out of it.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Run {
    /// When you first entered it, milliseconds since 1970.
    pub at: u64,
    pub name: String,
    /// Time spent inside, so far if you're still in there.
    pub ms: u64,
}

#[derive(Clone, Debug)]
struct Visit {
    at: u64,
    end: Option<u64>,
    code: String,
    seed: String,
    name: Option<String>,
    /// Entered straight from a map, like the Abyssal Depths.
    side: bool,
}

/// Follows the log from some moment on.
pub struct Log {
    path: PathBuf,
    pos: u64,
    /// The end of the file can be half a line.
    rest: Vec<u8>,
    visits: Vec<Visit>,
    /// In a map or somewhere below it, right now.
    inside: bool,
    /// Time of the latest line, as written.
    stamp: Option<[u8; 19]>,
    /// Nothing is known from before this. An empty log knows nothing at all.
    pub from: u64,
}

fn kind(code: &str, level: u32) -> Kind {
    let story = {
        let b = code.as_bytes();
        b.len() > 1 && matches!(b[0], b'G' | b'P' | b'C') && b[1].is_ascii_digit()
    };
    // the Simulacrum
    if code == "Delirium_Act1Town" && level >= ENDGAME {
        return Kind::Map;
    }
    let town = code.starts_with("Hideout")
        || ["Town", "town", "Hub"].iter().any(|t| code.contains(t))
        || ["PlayerAtlasHideout", "Map_HildaCampsite", "ChayulaLeague"].contains(&code);
    if story || town || level < ENDGAME { Kind::Other } else { Kind::Map }
}

#[derive(PartialEq)]
enum Kind {
    Map,
    Other,
}

/// "MapSunTemple" to "Sun Temple", for when the log doesn't say the name.
fn guess(code: &str) -> String {
    let mut out = String::new();
    for c in code.strip_prefix("Map").unwrap_or(code).chars() {
        if c == '_' || c.is_ascii_digit() {
            out.push(' ');
        } else {
            if c.is_uppercase() && !out.is_empty() {
                out.push(' ');
            }
            out.push(c);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn stamp_of(line: &[u8]) -> Option<[u8; 19]> {
    let s: [u8; 19] = line.get(..19)?.try_into().ok()?;
    s.iter().enumerate().all(|(i, c)| match i { 4 | 7 => *c == b'/', 10 => *c == b' ', 13 | 16 => *c == b':', _ => c.is_ascii_digit() }).then_some(s)
}

fn time_of(s: &[u8; 19]) -> Option<u64> {
    let n = |a: usize, b: usize| s[a..b].iter().fold(0u16, |t, c| t * 10 + (c - b'0') as u16);
    from_local([n(0, 4), n(5, 7), n(8, 10), n(11, 13), n(14, 16), n(17, 19)])
}

/// What the game itself wrote, after "[DEBUG Client 123] ". Chat follows the same bracket,
/// but always starts with a channel sign or a name and a colon.
fn message(line: &str) -> Option<&str> {
    let open = line.find(" Client ")?;
    let (_, text) = line[open..].split_once("] ")?;
    Some(text.trim_end())
}

impl Log {
    /// Start following at the end of the file, after reading back to `from`.
    pub fn open(path: &Path, from: u64) -> std::io::Result<Log> {
        let mut f = File::open(path)?;
        let len = f.metadata()?.len();
        let mut back = (4 << 20).min(len);
        loop {
            f.seek(SeekFrom::Start(len - back))?;
            let mut buf = Vec::with_capacity(back as usize);
            (&mut f).take(back).read_to_end(&mut buf)?;
            // the first line is probably cut off
            let start = if back == len { 0 } else { buf.iter().position(|c| *c == b'\n').map_or(buf.len(), |i| i + 1) };
            let first = buf[start..].split(|c| *c == b'\n').find_map(stamp_of).and_then(|s| time_of(&s));
            if back == len || back >= MOST || first.is_some_and(|t| t < from) {
                let mut log = Log {
                    path: path.into(),
                    pos: len - back + buf.len() as u64,
                    rest: vec![],
                    visits: vec![],
                    inside: false,
                    stamp: None,
                    from: first.unwrap_or(u64::MAX),
                };
                log.feed(&buf[start..]);
                return Ok(log);
            }
            back = (back * 4).min(len).min(MOST);
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Read what was added since the last time.
    pub fn follow(&mut self) -> std::io::Result<()> {
        let mut f = File::open(&self.path)?;
        let len = f.metadata()?.len();
        if len < self.pos {
            // emptied or replaced: what was in it is known already
            self.pos = 0;
            self.rest.clear();
        }
        if len > self.pos {
            f.seek(SeekFrom::Start(self.pos))?;
            let mut buf = vec![];
            self.pos += f.take(MOST).read_to_end(&mut buf)? as u64;
            self.feed(&buf);
        }
        Ok(())
    }

    fn feed(&mut self, new: &[u8]) {
        let mut all = std::mem::take(&mut self.rest);
        all.extend_from_slice(new);
        let whole = all.iter().rposition(|c| *c == b'\n').map_or(0, |i| i + 1);
        self.rest = all.split_off(whole);
        for line in all.split(|c| *c == b'\n') {
            self.line(line);
        }
    }

    fn line(&mut self, raw: &[u8]) {
        let Some(stamp) = stamp_of(raw) else { return };
        let before = self.stamp.replace(stamp);
        if self.from == u64::MAX {
            self.from = time_of(&stamp).unwrap_or(u64::MAX);
        }
        // cheap look first: nearly every line is about something else
        let has = |what: &[u8]| raw.windows(what.len()).any(|w| w == what);
        if !(has(b"] Generating level ") || has(b"] [SCENE] Set Source [") || has(b"] Connected to ") || has(b"LOG FILE OPENING")) {
            return;
        }
        let line = String::from_utf8_lossy(raw);
        if line[19..].trim_start().starts_with("***") {
            // the game was started again: whatever was open ended with the last line before that
            self.leave(before.unwrap_or(stamp));
            self.inside = false;
            return;
        }
        let Some(text) = message(&line) else { return };
        if let Some(name) = text.strip_prefix("[SCENE] Set Source [").and_then(|t| t.strip_suffix(']')) {
            if let Some(v) = self.visits.last_mut().filter(|v| v.end.is_none() && v.name.is_none() && !name.starts_with('(')) {
                v.name = Some(name.into());
            }
        } else if text.starts_with("Connected to ") && text.contains(".login.") {
            // back at the login screen
            self.leave(stamp);
            self.inside = false;
        } else if let Some((level, code, seed)) = area(text) {
            self.leave(stamp);
            let map = kind(code, level) == Kind::Map;
            if let Some(at) = time_of(&stamp).filter(|_| map) {
                self.visits.push(Visit { at, end: None, code: code.into(), seed: seed.into(), name: None, side: self.inside });
            }
            self.inside = map;
        }
    }

    fn leave(&mut self, when: [u8; 19]) {
        if let Some(v) = self.visits.last_mut().filter(|v| v.end.is_none()) {
            v.end = Some(time_of(&when).unwrap_or(v.at).max(v.at));
        }
    }

    /// The maps entered from `from` on, oldest first.
    pub fn runs(&self, from: u64) -> Vec<Run> {
        let latest = self.stamp.and_then(|s| time_of(&s)).unwrap_or(0);
        let mut runs: Vec<(Run, &Visit)> = vec![];
        // the log has whole seconds
        for v in self.visits.iter().filter(|v| v.at + 999 >= from) {
            // whole minutes while you're inside, so it doesn't change with every line of the log
            let ms = v.end.map_or(latest.saturating_sub(v.at) / 60_000 * 60_000, |e| e - v.at);
            let same = runs.iter().rposition(|(_, o)| o.code == v.code && o.seed == v.seed);
            match same.or(if v.side { runs.len().checked_sub(1) } else { None }) {
                Some(i) => runs[i].0.ms += ms,
                None => runs.push((Run { at: v.at, name: v.name.clone().unwrap_or_else(|| guess(&v.code)), ms }, v)),
            }
        }
        runs.into_iter().map(|r| r.0).collect()
    }
}

/// `Generating level 80 area "MapRiverside" with seed 123`
fn area(text: &str) -> Option<(u32, &str, &str)> {
    let (level, rest) = text.strip_prefix("Generating level ")?.split_once(" area \"")?;
    let (code, seed) = rest.split_once("\" with seed ")?;
    Some((level.parse().ok()?, code, seed))
}

// ---------- where the log is ----------

/// Steam lists its library folders in a small text file.
fn libraries(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|l| {
            let mut p = l.trim().split('"').filter(|s| !s.trim().is_empty());
            (p.next()? == "path").then(|| p.next().map(|p| PathBuf::from(p.replace("\\\\", "\\"))))?
        })
        .collect()
}

/// The log of Path of Exile 2, where Steam or the standalone version puts it. The one used last, if there are more.
pub fn find() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Ok(p) = std::env::var("STASH_SESSION_LOG") {
        return Some(PathBuf::from(p)).filter(|p| p.is_file());
    }
    let mut folders = vec![];
    if let Some(steam) = helper::read(r"Software\Valve\Steam", "SteamPath").map(PathBuf::from) {
        let list = std::fs::read_to_string(steam.join("steamapps/libraryfolders.vdf")).unwrap_or_default();
        folders.extend(libraries(&list).into_iter().chain([steam]).map(|l| l.join(r"steamapps\common\Path of Exile 2")));
    }
    folders.extend(helper::read(r"Software\GrindingGearGames\Path of Exile 2", "InstallLocation").map(PathBuf::from));
    folders.extend(["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(std::env::var_os).map(|p| PathBuf::from(p).join(r"Grinding Gear Games\Path of Exile 2")));
    folders.into_iter().map(|f| f.join(r"logs\Client.txt")).filter(|f| f.is_file()).max_by_key(|f| f.metadata().and_then(|m| m.modified()).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOG: &str = "\
2026/12/29 18:59:00 1 aa [DEBUG Client 1] Generating level 80 area \"MapOld\" with seed 1
2026/12/29 19:00:00 1 aa [DEBUG Client 1] Generating level 65 area \"HideoutFelled\" with seed 1
2026/12/29 19:03:00 1 aa [DEBUG Client 1] Generating level 80 area \"MapRiverside\" with seed 7
2026/12/29 19:03:01 1 aa [INFO Client 1] [SCENE] Set Source [(null)]
2026/12/29 19:03:02 1 aa [INFO Client 1] [SCENE] Set Source [Riverside]
2026/12/29 19:04:00 1 aa [INFO Client 1] #Someone: Generating level 80 area \"MapFake\" with seed 5
2026/12/29 19:04:01 1 aa [INFO Client 1] @From Ann: ] Generating level 80 area \"MapFake\" with seed 6
2026/12/29 19:05:00 1 aa [DEBUG Client 1] Generating level 80 area \"Abyss_Depths1\" with seed 8
2026/12/29 19:05:02 1 aa [INFO Client 1] [SCENE] Set Source [Abyssal Depths]
2026/12/29 19:07:00 1 aa [DEBUG Client 1] Generating level 80 area \"MapRiverside\" with seed 7
2026/12/29 19:08:00 1 aa [DEBUG Client 1] Generating level 65 area \"HideoutFelled\" with seed 1
2026/12/29 19:09:00 1 aa [DEBUG Client 1] Generating level 80 area \"MapRiverside\" with seed 7
2026/12/29 19:10:00 1 aa [DEBUG Client 1] Generating level 65 area \"HideoutFelled\" with seed 1
2026/12/29 19:12:00 1 aa [DEBUG Client 1] Generating level 81 area \"MapSunTemple\" with seed 9
2026/12/29 19:15:00 1 aa [INFO Client 1] [WINDOW] Lost focus
2026/12/29 21:00:00 ***** LOG FILE OPENING *****
2026/12/29 21:01:00 1 aa [DEBUG Client 1] Generating level 15 area \"G1_town\" with seed 1
2026/12/29 21:02:00 1 aa [DEBUG Client 1] Generating level 5 area \"G1_5\" with seed 1
2026/12/29 21:05:00 1 aa [DEBUG Client 1] Generating level 65 area \"HideoutFelled\" with seed 1
";

    fn at(h: u16, m: u16) -> u64 {
        from_local([2026, 12, 29, h, m, 0]).unwrap()
    }
    fn file(name: &str, text: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("stash-session-{name}-{}.txt", std::process::id()));
        std::fs::write(&p, text).unwrap();
        p
    }
    fn short(r: &[Run]) -> Vec<(&str, u64)> {
        r.iter().map(|r| (r.name.as_str(), r.ms / 60_000)).collect()
    }

    #[test]
    fn counts_each_map_once() {
        let p = file("maps", LOG);
        let log = Log::open(&p, at(19, 0)).unwrap();
        let runs = log.runs(at(19, 0));
        // in and out of Riverside, with the Abyss below it; the game closed during Sun Temple
        assert_eq!(short(&runs), [("Riverside", 6), ("Sun Temple", 3)]);
        assert_eq!(runs[0].at, at(19, 3));
        assert_eq!(log.runs(at(19, 11)).len(), 1);
        assert_eq!(log.runs(0).len(), 3);
        std::fs::remove_file(p).unwrap();
    }

    #[test]
    fn follows_what_is_added() {
        let cut = LOG.find("19:05:02").unwrap(); // in the middle of a line
        let p = file("follow", &LOG[..cut]);
        let mut log = Log::open(&p, at(19, 0)).unwrap();
        assert_eq!(short(&log.runs(at(19, 0))), [("Riverside", 2)]);
        std::fs::write(&p, LOG).unwrap();
        log.follow().unwrap();
        log.follow().unwrap();
        assert_eq!(short(&log.runs(at(19, 0))), [("Riverside", 6), ("Sun Temple", 3)]);
        // a new, shorter file
        std::fs::write(&p, "2026/12/29 22:00:00 1 aa [DEBUG Client 1] Generating level 79 area \"MapSlick\" with seed 3\n").unwrap();
        log.follow().unwrap();
        assert_eq!(log.runs(at(19, 0)).len(), 3);
        std::fs::remove_file(p).unwrap();
    }

    #[test]
    fn knows_a_map_from_a_town() {
        for (code, level, map) in [
            ("MapRiverside", 80, true), ("MapUberBoss_Ritual", 82, true), ("ExpeditionLogBook_Reef", 81, true), ("Delirium_Act1Town", 75, true),
            ("HideoutFelled", 65, false), ("G_Endgame_Town", 65, false), ("P3_Town", 65, false), ("P2_5", 66, false), ("G4_9", 65, false),
            ("IncursionHubEndgame", 75, false), ("Abyss_Hub", 75, false), ("Conquerors_Docks", 60, false), ("Conquerors_Docks_Endgame", 71, true),
        ] {
            assert_eq!(kind(code, level) == Kind::Map, map, "{code}");
        }
        assert_eq!(guess("MapUberBoss_Ritual"), "Uber Boss Ritual");
    }

    #[test]
    fn reads_steam_folders() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t\t\"label\"\t\t\"\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\Games\"\n\t}\n}";
        assert_eq!(libraries(vdf), [PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"D:\Games")]);
    }

    #[test]
    #[ignore = "uses the game on this computer"]
    fn real_log() {
        let p = find().expect("no log");
        let t = std::time::Instant::now();
        let week = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 - 7 * 86_400_000;
        let log = Log::open(&p, week).unwrap();
        let runs = log.runs(week);
        println!("{p:?} in {:?}, {} maps, average {} s", t.elapsed(), runs.len(), runs.iter().map(|r| r.ms).sum::<u64>() / 1000 / runs.len().max(1) as u64);
        for r in runs.iter().rev().take(25) {
            println!("{} {} s", r.name, r.ms / 1000);
        }
    }
}
