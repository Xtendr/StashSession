//! Sessions: the first scan of a tab is its starting point, later scans move "now".

use crate::maps::Run;
use crate::prices::Prices;
use crate::reader::{Scan, State};
use crate::strategy::Strategy;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Count {
    /// None: the slot has something in it but the number couldn't be read.
    pub n: Option<u32>,
    #[serde(default)]
    pub check: bool,
    /// The game shows 10,000 and up rounded, like 13.2K.
    #[serde(default)]
    pub rounded: bool,
    /// What the app had read before you confirmed or corrected it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read: Option<u32>,
}

/// Stands for a number that couldn't be read at all.
const UNREADABLE: u32 = u32::MAX;

impl Count {
    pub fn new(n: Option<u32>) -> Self {
        Count { n, check: false, rounded: false, read: None }
    }

    /// The number you say it is, remembering what the app made of it.
    fn fixed(old: Option<&Count>, n: u32) -> Self {
        let read = old.map(|c| c.read.unwrap_or(c.n.unwrap_or(UNREADABLE)));
        Count { read, ..Count::new(Some(n)) }
    }

    /// Reads the same as when you last confirmed or corrected it? Then your number is a better guess.
    fn recall(&mut self, before: &Count) {
        let read = self.n.unwrap_or(UNREADABLE);
        if before.read != Some(read) || before.n.is_none() || read == 0 {
            return;
        }
        // the reading was right, or only rounded: no need to ask again
        self.check = before.n != self.n && !self.rounded;
        self.n = before.n;
        self.read = before.read;
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TabScan {
    pub first_at: u64,
    pub last_at: u64,
    pub scans: u32,
    pub start: BTreeMap<String, Count>,
    pub now: BTreeMap<String, Count>,
    /// Earlier scans between the first and the latest, to tell what each part of the session earned.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<Step>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Step {
    pub at: u64,
    /// Only the items whose number had changed since the start.
    pub counts: BTreeMap<String, u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Session {
    /// Milliseconds since 1970. Zero until the first scan.
    pub started: u64,
    pub last: u64,
    /// Time between finishing and continuing, which isn't playing time.
    #[serde(default)]
    pub breaks: u64,
    /// Long gaps you said you were playing in.
    #[serde(default, skip_serializing_if = "is_none")]
    pub kept: u64,
    pub tabs: BTreeMap<String, TabScan>,
    pub excluded: BTreeSet<String>,
    /// Maps entered since the first scan, if you let the app count them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub maps: Vec<Run>,
    /// What was farmed, if you said so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strategy: Option<Strategy>,
    /// What you paid for each map, in Divine. Kept so past sessions don't change value.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub map_cost: f64,
    /// Missing in sessions from before 0.11.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub league: Option<String>,
    /// Prices used for this session, kept so past sessions don't change value.
    pub prices: Prices,
}

/// This long without a scan or a map, and you probably weren't playing.
pub const AWAY: u64 = 3 * 3_600_000;
/// Nobody needs longer for one map. A longer one was left standing.
const LONGEST_MAP: u64 = 3_600_000;

/// A long time without a scan or a map, until you say what it was. It counts as a break meanwhile.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Gap {
    pub from: u64,
    pub to: u64,
    /// The session as it was, without prices, and only the scans since. For telling them apart again.
    before: Session,
    since: Session,
}

/// What a tab held at its latest scan, kept across sessions to value the whole stash.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Held {
    pub at: u64,
    pub counts: BTreeMap<String, Count>,
}
pub type Stash = BTreeMap<String, Held>;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Which {
    Start,
    Now,
}

fn is_zero(n: &f64) -> bool {
    *n == 0.0
}

fn is_none(ms: &u64) -> bool {
    *ms == 0
}

/// Not in any slot on one side means there were none.
fn fill(a: &mut BTreeMap<String, Count>, b: &mut BTreeMap<String, Count>) {
    for c in a.keys().chain(b.keys()).cloned().collect::<Vec<_>>() {
        a.entry(c.clone()).or_insert(Count::new(Some(0)));
        b.entry(c).or_insert(Count::new(Some(0)));
    }
}

/// The long stretches between `from` and `to` in which nothing happened.
fn holes(mut busy: Vec<(u64, u64)>, from: u64, to: u64) -> Vec<(u64, u64)> {
    busy.push((to, to));
    busy.sort();
    let mut reach = from;
    let mut out = vec![];
    for (a, b) in busy {
        let a = a.min(to);
        if a.saturating_sub(reach) >= AWAY {
            out.push((reach, a));
        }
        reach = reach.max(b);
    }
    out
}

impl Gap {
    /// Two sessions out of one: up to the gap, and from the first scan after it.
    /// What that scan found belongs to the first, because it's from before the second began.
    fn split(self, both: &Session) -> (Session, Session) {
        let Gap { from, to, before: mut old, since: mut new } = self;
        for (id, t) in &mut new.tabs {
            // `both` has the numbers you corrected
            if let Some(b) = both.tabs.get(id) {
                t.now = b.now.clone();
            }
            if t.scans == 1 {
                t.start = t.now.clone();
            }
            fill(&mut t.start, &mut t.now);
        }
        for (id, t) in &mut old.tabs {
            let Some(b) = both.tabs.get(id) else { continue };
            t.start = b.start.clone();
            t.now = match new.tabs.get(id) {
                Some(n) => {
                    t.scans = t.scans.max(2);
                    n.start.clone()
                }
                None => b.now.clone(),
            };
            fill(&mut t.start, &mut t.now);
        }
        old.last = old.last.max(from);
        old.maps = both.maps.iter().filter(|r| r.at < to).cloned().collect();
        old.excluded = both.excluded.clone();
        new.maps = both.maps.iter().filter(|r| r.at >= new.started).cloned().collect();
        for s in [&mut old, &mut new] {
            s.prices = both.prices.clone();
            s.strategy = both.strategy.clone();
            s.map_cost = both.map_cost;
            s.league = both.league.clone();
        }
        (old, new)
    }
}

impl Session {
    /// Returns true when this was the tab's first scan.
    /// `before` is what the tab held at its previous scan, in any session.
    pub fn add(&mut self, scan: &Scan, at: u64, before: Option<&BTreeMap<String, Count>>) -> bool {
        let mut counts: BTreeMap<String, Count> = BTreeMap::new();
        for s in scan.slots.iter().filter(|s| !s.code.is_empty()) {
            // the same item can also lie in a slot for anything, like a full stack of Exalted Orbs
            let c = counts.entry(s.code.clone()).or_insert(Count::new(Some(0)));
            c.n = c.n.zip(s.count).map(|(a, b)| a + b);
            c.check |= s.state == State::Check;
            c.rounded |= s.rounded;
        }
        for (code, c) in &mut counts {
            if let Some(b) = before.and_then(|b| b.get(code)) {
                c.recall(b);
            }
        }
        if self.started == 0 {
            self.started = at;
        }
        self.last = at;
        match self.tabs.get_mut(&scan.tab) {
            Some(t) => {
                if t.scans > 1 {
                    let old = |c: &String| t.start.get(c).and_then(|s| s.n);
                    let counts = t.now.iter().filter(|(c, v)| v.n != old(c)).filter_map(|(c, v)| Some((c.clone(), v.n?))).collect();
                    t.steps.push(Step { at: t.last_at, counts });
                }
                t.now = counts;
                fill(&mut t.start, &mut t.now);
                t.last_at = at;
                t.scans += 1;
                false
            }
            None => {
                let t = TabScan { first_at: at, last_at: at, scans: 1, start: counts.clone(), now: counts, steps: vec![] };
                self.tabs.insert(scan.tab.clone(), t);
                true
            }
        }
    }

    /// Adds a scan and asks about the time before it if that was long. `gap` is the question, if there is one.
    pub fn scanned(&mut self, scan: &Scan, at: u64, before: Option<&BTreeMap<String, Count>>, gap: &mut Option<Gap>) -> bool {
        if let Some((from, to)) = self.away(at) {
            // an older question nobody answered stays a break
            let before = Session { prices: Prices::default(), ..self.clone() };
            *gap = Some(Gap { from, to, before, since: Session::default() });
            self.breaks += to - from;
        }
        if let Some(g) = gap {
            g.since.add(scan, at, before);
        }
        self.add(scan, at, before)
    }

    /// The longest time without a scan or a map since the latest scan, if it's long enough to ask about.
    fn away(&self, now: u64) -> Option<(u64, u64)> {
        if self.started == 0 {
            return None;
        }
        holes(self.playing(), self.last, now).into_iter().max_by_key(|(a, b)| b - a)
    }

    /// When something happened, from and to.
    fn playing(&self) -> Vec<(u64, u64)> {
        let scans = self.tabs.values().flat_map(|t| [t.first_at, t.last_at].into_iter().chain(t.steps.iter().map(|s| s.at)));
        scans.map(|at| (at, at)).chain(self.maps.iter().map(|r| (r.at, r.at + r.ms.min(LONGEST_MAP)))).collect()
    }

    /// Long gaps still counted as playing time, like a night after forgetting to finish. Zero for none.
    pub fn long_breaks(&self) -> u64 {
        let all: u64 = holes(self.playing(), self.started, self.last).iter().map(|(a, b)| b - a).sum();
        Some(all.saturating_sub(self.breaks + self.kept)).filter(|ms| *ms >= AWAY).unwrap_or(0)
    }

    /// You were playing after all.
    pub fn keep(&mut self, gap: Gap) {
        self.breaks = self.breaks.saturating_sub(gap.to - gap.from);
        self.kept += gap.to - gap.from;
    }

    /// Becomes the session since the gap, and returns the one before it.
    pub fn split(&mut self, gap: Gap) -> Session {
        let (old, new) = gap.split(self);
        *self = new;
        old
    }

    pub fn correct(&mut self, tab: &str, code: &str, which: Which, n: u32) {
        if let Some(t) = self.tabs.get_mut(tab).filter(|t| t.now.contains_key(code)) {
            // before the second scan both sides are the same picture
            if which == Which::Start || t.scans == 1 {
                t.start.insert(code.into(), Count::fixed(t.start.get(code), n));
            }
            if which == Which::Now || t.scans == 1 {
                t.now.insert(code.into(), Count::fixed(t.now.get(code), n));
            }
        }
    }

    /// Corrects a number in the stash, and in this session if it comes from the same scan.
    pub fn correct_stash(&mut self, stash: &mut Stash, tab: &str, code: &str, n: u32) {
        let Some(h) = stash.get_mut(tab) else { return };
        h.counts.insert(code.into(), Count::fixed(h.counts.get(code), n));
        if self.tabs.get(tab).is_some_and(|t| t.last_at == h.at) {
            self.correct(tab, code, Which::Now, n);
        }
    }

    /// Passes one corrected number on to the stash.
    pub fn share(&self, stash: &mut Stash, tab: &str, code: &str) {
        if let (Some(t), Some(h)) = (self.tabs.get(tab), stash.get_mut(tab)) {
            if let Some(c) = t.now.get(code).filter(|_| h.at == t.last_at) {
                h.counts.insert(code.into(), c.clone());
            }
        }
    }

    /// Copies this session's counts to the stash where they are newer.
    pub fn update_stash(&self, stash: &mut Stash) {
        for (id, t) in &self.tabs {
            if stash.get(id).is_none_or(|h| h.at < t.last_at) {
                stash.insert(id.clone(), Held { at: t.last_at, counts: t.now.clone() });
            }
        }
    }

    /// Takes over what the log says from `from` on. Anything older than the log knows about stays.
    /// Returns true when something changed.
    pub fn set_maps(&mut self, runs: Vec<Run>, from: u64) -> bool {
        let mut all: Vec<Run> = self.maps.iter().filter(|r| r.at < from).cloned().collect();
        all.extend(runs);
        let new = all != self.maps;
        self.maps = all;
        new
    }

    pub fn toggle(&mut self, code: &str) {
        if !self.excluded.remove(code) {
            self.excluded.insert(code.into());
        }
    }

    /// Picks a finished session up again at `at`. Tabs only scanned since then join it;
    /// for the others the older starting counts stay.
    pub fn resume(&mut self, since: Session, at: u64) {
        self.breaks += at.saturating_sub(self.last);
        self.last = self.last.max(at);
        for (id, t) in since.tabs {
            self.tabs.entry(id).or_insert(t);
        }
    }

    /// Worth keeping in the list of past sessions?
    pub fn finished(&self) -> bool {
        self.tabs.values().any(|t| t.scans > 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reader::SlotRead;

    fn scan(tab: &str, items: &[(&str, Option<u32>)]) -> Scan {
        let slots = items
            .iter()
            .map(|(c, n)| SlotRead {
                code: c.to_string(),
                count: *n,
                rounded: false,
                state: if n.is_none() { State::Check } else { State::Ok },
                rect: (0.0, 0.0, 0.0),
                reference: None,
                text: String::new(),
            })
            .collect();
        Scan { tab: tab.into(), label: tab.into(), slots }
    }
    fn n(m: &BTreeMap<String, Count>, c: &str) -> Option<u32> {
        m[c].n
    }

    #[test]
    fn first_scan_is_the_start_and_later_ones_update_now() {
        let mut s = Session::default();
        assert!(s.add(&scan("currency", &[("div", Some(3))]), 1000, None));
        assert!(!s.finished());
        assert!(!s.add(&scan("currency", &[("div", Some(5))]), 2000, None));
        assert!(s.add(&scan("abyss", &[("rib", Some(1))]), 2500, None));
        assert!(!s.add(&scan("currency", &[("div", Some(9))]), 3000, None));
        let t = &s.tabs["currency"];
        assert_eq!((n(&t.start, "div"), n(&t.now, "div")), (Some(3), Some(9)));
        assert_eq!((s.started, s.last), (1000, 3000));
        assert!(s.finished());
    }

    #[test]
    fn remembers_the_scans_in_between() {
        let mut s = Session::default();
        s.add(&scan("currency", &[("div", Some(3)), ("ex", Some(9))]), 1000, None);
        s.add(&scan("currency", &[("div", Some(5)), ("ex", Some(9))]), 2000, None);
        assert!(s.tabs["currency"].steps.is_empty());
        s.correct("currency", "div", Which::Now, 6);
        s.add(&scan("currency", &[("div", Some(8)), ("ex", Some(1))]), 3000, None);
        s.add(&scan("currency", &[("div", Some(3)), ("ex", Some(1))]), 4000, None);
        let steps: Vec<_> = s.tabs["currency"].steps.iter().map(|x| (x.at, x.counts.clone())).collect();
        let m = |v: &[(&str, u32)]| v.iter().map(|(c, n)| (c.to_string(), *n)).collect::<BTreeMap<_, _>>();
        assert_eq!(steps, [(2000, m(&[("div", 6)])), (3000, m(&[("div", 8), ("ex", 1)]))]);
    }

    #[test]
    fn maps_older_than_the_log_stay() {
        let run = |at| Run { at, name: "Riverside".into(), ms: 5 };
        let mut s = Session { maps: vec![run(10), run(20)], ..Session::default() };
        assert!(s.set_maps(vec![run(30)], 15));
        assert_eq!(s.maps, [run(10), run(30)]);
        assert!(!s.set_maps(vec![run(30)], 15));
    }

    #[test]
    fn continuing_keeps_the_start_and_skips_the_break() {
        let mut s = Session::default();
        s.add(&scan("currency", &[("div", Some(3))]), 1000, None);
        s.add(&scan("currency", &[("div", Some(5))]), 3000, None);
        let mut since = Session::default();
        since.add(&scan("currency", &[("div", Some(5))]), 8000, None);
        since.add(&scan("abyss", &[("rib", Some(2))]), 8500, None);
        s.resume(since, 9000);
        assert_eq!(s.last - s.started - s.breaks, 2000);
        s.add(&scan("currency", &[("div", Some(9))]), 10000, None);
        s.add(&scan("abyss", &[("rib", Some(6))]), 10000, None);
        assert_eq!(s.last - s.started - s.breaks, 3000);
        assert_eq!((n(&s.tabs["currency"].start, "div"), n(&s.tabs["currency"].now, "div")), (Some(3), Some(9)));
        assert_eq!((n(&s.tabs["abyss"].start, "rib"), n(&s.tabs["abyss"].now, "rib")), (Some(2), Some(6)));
        // a second break adds up
        s.resume(Session::default(), 15000);
        assert_eq!(s.last - s.started - s.breaks, 3000);
    }

    const HOUR: u64 = 3_600_000;

    /// Three in the evening become five, and nine the next day after a forgotten finish.
    fn forgotten() -> (Session, Option<Gap>) {
        let (mut s, mut gap) = (Session::default(), None);
        s.scanned(&scan("currency", &[("div", Some(3))]), HOUR, None, &mut gap);
        s.scanned(&scan("currency", &[("div", Some(5))]), 3 * HOUR, None, &mut gap);
        assert!(gap.is_none());
        s.scanned(&scan("currency", &[("div", Some(6)), ("ex", Some(1))]), 17 * HOUR, None, &mut gap);
        s.scanned(&scan("abyss", &[("rib", Some(2))]), 17 * HOUR + 5, None, &mut gap);
        (s, gap)
    }

    #[test]
    fn a_night_is_a_break_until_you_answer() {
        let (mut s, gap) = forgotten();
        let gap = gap.unwrap();
        assert_eq!((gap.from, gap.to, s.breaks), (3 * HOUR, 17 * HOUR, 14 * HOUR));
        assert_eq!(s.long_breaks(), 0);
        s.keep(gap);
        assert_eq!((s.breaks, s.long_breaks()), (0, 0), "played, so it isn't offered in History either");
    }

    #[test]
    fn a_new_session_begins_with_the_scan_after_the_gap() {
        let (mut s, mut gap) = forgotten();
        s.scanned(&scan("currency", &[("div", Some(9))]), 18 * HOUR, None, &mut gap);
        s.correct("currency", "div", Which::Start, 2);
        s.correct("currency", "div", Which::Now, 10);
        let old = s.split(gap.unwrap());
        assert_eq!((old.started, old.last, old.breaks, old.tabs.len()), (HOUR, 3 * HOUR, 0, 1));
        let t = &old.tabs["currency"];
        assert_eq!((n(&t.start, "div"), n(&t.now, "div"), n(&t.start, "ex"), n(&t.now, "ex")), (Some(2), Some(6), Some(0), Some(1)));
        assert_eq!((s.started, s.last, s.breaks, s.tabs.len()), (17 * HOUR, 18 * HOUR, 0, 2));
        let t = &s.tabs["currency"];
        assert_eq!((n(&t.start, "div"), n(&t.now, "div"), n(&t.start, "ex"), n(&t.now, "ex")), (Some(6), Some(10), Some(1), Some(0)));
    }

    #[test]
    fn only_starting_counts_before_the_gap_still_make_a_session() {
        let (mut s, mut gap) = (Session::default(), None);
        s.scanned(&scan("currency", &[("div", Some(3))]), HOUR, None, &mut gap);
        s.scanned(&scan("currency", &[("div", Some(7))]), 15 * HOUR, None, &mut gap);
        s.correct("currency", "div", Which::Now, 8);
        let old = s.split(gap.unwrap());
        assert!(old.finished() && !s.finished());
        assert_eq!((n(&old.tabs["currency"].now, "div"), n(&s.tabs["currency"].start, "div")), (Some(8), Some(8)));
    }

    #[test]
    fn maps_show_that_you_were_playing() {
        let run = |at, ms| Run { at, name: "Riverside".into(), ms };
        let mut s = Session::default();
        s.add(&scan("currency", &[]), HOUR, None);
        s.maps = vec![run(3 * HOUR, HOUR / 2), run(5 * HOUR, HOUR / 2)];
        assert_eq!(s.away(6 * HOUR), None);
        // played on until half past, and in the morning before the scan
        s.maps.push(run(20 * HOUR, HOUR / 2));
        assert_eq!(s.away(21 * HOUR), Some((5 * HOUR + HOUR / 2, 20 * HOUR)));
        // left standing in a map overnight
        s.maps = vec![run(2 * HOUR, 14 * HOUR)];
        assert_eq!(s.away(17 * HOUR), Some((3 * HOUR, 17 * HOUR)));
        let mut gap = None;
        s.scanned(&scan("currency", &[]), 17 * HOUR, None, &mut gap);
        let old = s.split(gap.unwrap());
        assert_eq!((old.last, old.maps.len(), s.maps.len()), (3 * HOUR, 1, 0));
    }

    #[test]
    fn older_sessions_can_lose_their_night() {
        let mut s = Session::default();
        for at in [1, 3, 17, 18] {
            s.add(&scan("currency", &[]), at * HOUR, None);
        }
        assert_eq!(s.long_breaks(), 14 * HOUR);
        s.breaks += s.long_breaks();
        assert_eq!((s.long_breaks(), s.last - s.started - s.breaks), (0, 3 * HOUR));
        // finished and continued: that break is out already
        let mut s = Session::default();
        s.add(&scan("currency", &[]), HOUR, None);
        s.resume(Session::default(), 12 * HOUR);
        s.add(&scan("currency", &[]), 13 * HOUR, None);
        assert_eq!(s.long_breaks(), 0);
    }

    #[test]
    fn sessions_saved_before_breaks_existed_still_load() {
        let s: Session = serde_json::from_str(r#"{"started":5,"last":9,"tabs":{},"excluded":[],"prices":{}}"#).unwrap();
        assert_eq!((s.started, s.last, s.breaks), (5, 9, 0));
    }

    #[test]
    fn the_stash_keeps_the_latest_scan_of_each_tab() {
        let (mut old, mut new, mut stash) = (Session::default(), Session::default(), Stash::new());
        old.add(&scan("currency", &[("div", Some(3))]), 1000, None);
        old.add(&scan("abyss", &[("rib", Some(2))]), 1000, None);
        new.add(&scan("currency", &[("div", Some(8))]), 5000, None);
        new.update_stash(&mut stash);
        old.update_stash(&mut stash);
        assert_eq!((n(&stash["currency"].counts, "div"), n(&stash["abyss"].counts, "rib")), (Some(8), Some(2)));
        new.correct("currency", "div", Which::Now, 6);
        new.share(&mut stash, "currency", "div");
        assert_eq!(n(&stash["currency"].counts, "div"), Some(6));
        // and the other way round, which a later start of the app must not undo
        new.correct_stash(&mut stash, "currency", "div", 7);
        old.correct_stash(&mut stash, "abyss", "rib", 4);
        new.update_stash(&mut stash);
        assert_eq!((n(&stash["currency"].counts, "div"), n(&new.tabs["currency"].now, "div")), (Some(7), Some(7)));
        assert_eq!((n(&stash["abyss"].counts, "rib"), n(&old.tabs["abyss"].now, "rib")), (Some(4), Some(4)));
    }

    #[test]
    fn items_in_free_slots_add_up_and_can_come_and_go() {
        let mut s = Session::default();
        s.add(&scan("currency", &[("ex", Some(4998)), ("ex", Some(1421)), ("iron", Some(3)), ("", Some(9))]), 1000, None);
        assert_eq!(n(&s.tabs["currency"].now, "ex"), Some(6419));
        assert!(!s.tabs["currency"].now.contains_key(""));
        s.add(&scan("currency", &[("ex", Some(4998)), ("ex", None), ("gold", Some(2))]), 2000, None);
        let t = &s.tabs["currency"];
        assert_eq!((n(&t.now, "ex"), t.now["ex"].check), (None, true));
        assert_eq!((n(&t.start, "gold"), n(&t.now, "gold")), (Some(0), Some(2)));
        assert_eq!((n(&t.start, "iron"), n(&t.now, "iron")), (Some(3), Some(0)));
    }

    #[test]
    fn remembers_what_you_said_about_a_reading() {
        let mut s = Session::default();
        let unsure = |v: Option<u32>| {
            let mut x = scan("currency", &[("annul", v)]);
            x.slots[0].state = State::Check;
            x
        };
        let mut before = None;
        let mut go = |s: &mut Session, x: Scan, at: u64, say: Option<u32>| {
            s.add(&x, at, before.as_ref());
            let c = s.tabs["currency"].now["annul"].clone();
            if let Some(v) = say {
                s.correct("currency", "annul", Which::Now, v);
            }
            before = Some(s.tabs["currency"].now.clone());
            (c.n, c.check)
        };
        assert_eq!(go(&mut s, unsure(Some(1)), 1000, Some(12)), (Some(1), true));
        // same reading: suggest your number, but ask
        assert_eq!(go(&mut s, unsure(Some(1)), 2000, Some(12)), (Some(12), true));
        assert_eq!(go(&mut s, scan("currency", &[("annul", Some(1))]), 3000, None), (Some(12), true));
        // another reading stands on its own
        assert_eq!(go(&mut s, unsure(Some(45)), 4000, Some(45)), (Some(45), true));
        // confirmed as it was read: don't ask again
        assert_eq!(go(&mut s, unsure(Some(45)), 5000, None), (Some(45), false));
        assert_eq!(go(&mut s, unsure(None), 6000, Some(8)), (None, true));
        assert_eq!(go(&mut s, unsure(None), 7000, None), (Some(8), true));
        assert_eq!(go(&mut s, scan("currency", &[("annul", Some(0))]), 8000, None), (Some(0), false));
    }

    #[test]
    fn corrections() {
        let mut s = Session::default();
        s.add(&scan("currency", &[("div", None)]), 1, None);
        s.correct("currency", "div", Which::Now, 4); // one scan so far: fixes both sides
        assert_eq!(n(&s.tabs["currency"].start, "div"), Some(4));
        s.add(&scan("currency", &[("div", Some(70))]), 2, None);
        s.correct("currency", "div", Which::Now, 7);
        let t = &s.tabs["currency"];
        assert_eq!((n(&t.start, "div"), n(&t.now, "div")), (Some(4), Some(7)));
        s.toggle("div");
        assert!(s.excluded.contains("div"));
        s.toggle("div");
        assert!(s.excluded.is_empty());
    }
}
