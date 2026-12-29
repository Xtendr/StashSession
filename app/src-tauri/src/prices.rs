//! Prices from GGG's public hourly currency exchange feed.
//! The feed only has finished hours, so prices are always at least a little behind.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

const FEED: &str = "https://web.poecdn.com/api/currency-exchange/poe2";
const AGENT: &str = concat!("stash-session/", env!("CARGO_PKG_VERSION"));
const HOUR: u64 = 3600;
/// Trades from this many recent hours are pooled. Older hours only fill gaps.
const POOLED: usize = 3;
const MAX_HOURS: usize = 12;

pub const DIVINE: &str = "Metadata/Items/Currency/CurrencyModValues";
pub const EXALTED: &str = "Metadata/Items/Currency/CurrencyAddModToRare";
pub const CHAOS: &str = "Metadata/Items/Currency/CurrencyRerollRare";

#[derive(Deserialize)]
struct Feed {
    next_change_id: u64,
    markets: Vec<RawMarket>,
}

#[derive(Deserialize)]
struct RawMarket {
    league: String,
    market_pair: Vec<String>,
    volume_traded: HashMap<String, u64>,
}

#[derive(Clone)]
pub struct Trade {
    pub league: String,
    pub a: String,
    pub b: String,
    pub va: f64,
    pub vb: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Price {
    /// Value of one item in Divine.
    pub div: f64,
    /// End of the hour the price comes from, seconds since 1970.
    pub at: u64,
    pub old: bool,
}

pub type Prices = HashMap<String, Price>;

#[derive(Default)]
pub struct Market {
    hours: BTreeMap<u64, Vec<Trade>>,
}

fn fetch(hour: u64) -> Result<(u64, Vec<Trade>), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .user_agent(AGENT)
        .build()
        .into();
    let feed: Feed = agent
        .get(format!("{FEED}/{hour}"))
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .with_config()
        .limit(64 << 20)
        .read_json()
        .map_err(|e| e.to_string())?;
    let trades = feed
        .markets
        .into_iter()
        .filter_map(|m| {
            let [a, b] = <[String; 2]>::try_from(m.market_pair).ok()?;
            let (va, vb) = (*m.volume_traded.get(&a)? as f64, *m.volume_traded.get(&b)? as f64);
            (va > 0.0 && vb > 0.0).then_some(Trade { league: m.league, a, b, va, vb })
        })
        .collect();
    Ok((feed.next_change_id, trades))
}

impl Market {
    pub fn latest(&self) -> Option<u64> {
        self.hours.keys().next_back().map(|h| h + HOUR)
    }

    /// Fetch the newest finished hours, then older ones until `wanted` items all have a price.
    pub fn refresh(&mut self, now: u64, league: Option<&str>, wanted: &[&str]) -> Result<(), String> {
        let mut hour = now / HOUR * HOUR - HOUR;
        let mut tried = 0;
        while tried < MAX_HOURS {
            if !self.hours.contains_key(&hour) {
                let (next, trades) = fetch(hour)?;
                // same id back means that hour isn't published yet
                if next > hour && !trades.is_empty() {
                    self.hours.insert(hour, trades);
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            tried += 1;
            if self.hours.len() >= POOLED {
                let league = league.map(str::to_owned).or_else(|| self.leagues().into_iter().next());
                let p = self.prices(league.as_deref().unwrap_or_default());
                if wanted.iter().all(|w| p.contains_key(*w)) {
                    break;
                }
            }
            hour -= HOUR;
        }
        while self.hours.len() > MAX_HOURS {
            self.hours.pop_first();
        }
        if self.hours.is_empty() { Err("The price feed returned no data".into()) } else { Ok(()) }
    }

    /// Leagues in the feed, busiest first.
    pub fn leagues(&self) -> Vec<String> {
        let mut n: HashMap<&str, usize> = HashMap::new();
        for t in self.hours.values().flatten() {
            *n.entry(&t.league).or_default() += 1;
        }
        let mut v: Vec<_> = n.into_iter().filter(|x| x.1 > 20).collect();
        v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        v.into_iter().map(|x| x.0.to_owned()).collect()
    }

    pub fn prices(&self, league: &str) -> Prices {
        let mut out = Prices::new();
        let newest: Vec<(&u64, &Vec<Trade>)> = self.hours.iter().rev().collect();
        let mut groups = vec![];
        groups.push(&newest[..newest.len().min(POOLED)]);
        for i in POOLED..newest.len() {
            groups.push(&newest[i..=i]);
        }
        for (i, g) in groups.iter().enumerate() {
            let Some(at) = g.first().map(|h| h.0 + HOUR) else { continue };
            let trades = g.iter().flat_map(|h| h.1).filter(|t| t.league == league);
            for (code, div) in value(trades) {
                out.entry(code).or_insert(Price { div, at, old: i > 0 });
            }
        }
        out
    }
}

/// Value every item in Divine from traded volumes, using whichever of Divine, Exalted or Chaos
/// it was mostly traded against.
fn value<'a>(trades: impl Iterator<Item = &'a Trade>) -> HashMap<String, f64> {
    let mut vol: HashMap<(&str, &str), (f64, f64)> = HashMap::new();
    for t in trades {
        let e = vol.entry((&t.a, &t.b)).or_default();
        e.0 += t.va;
        e.1 += t.vb;
        let e = vol.entry((&t.b, &t.a)).or_default();
        e.0 += t.vb;
        e.1 += t.va;
    }
    let rate = |item: &str, quote: &str| vol.get(&(item, quote)).map(|v| v.1 / v.0);
    let mut quotes = vec![(DIVINE, 1.0)];
    if let Some(ex) = rate(EXALTED, DIVINE) {
        quotes.push((EXALTED, ex));
    }
    if let Some(ch) = rate(CHAOS, DIVINE) {
        quotes.push((CHAOS, ch));
    }
    let mut best: HashMap<String, (f64, f64)> = HashMap::new();
    for ((item, quote), (vi, vq)) in &vol {
        let Some(q) = quotes.iter().find(|q| q.0 == *quote) else { continue };
        let worth = vq * q.1;
        if best.get(*item).is_none_or(|b| worth > b.0) {
            best.insert((*item).to_owned(), (worth, worth / vi));
        }
    }
    let mut out: HashMap<String, f64> = best.into_iter().map(|(k, v)| (k, v.1)).collect();
    for (code, div) in quotes {
        out.insert(code.to_owned(), div);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(a: &str, va: f64, b: &str, vb: f64) -> Trade {
        Trade { league: "L".into(), a: a.into(), b: b.into(), va, vb }
    }

    #[test]
    fn values_items_through_the_busiest_market() {
        let m = Market {
            hours: BTreeMap::from([
                (0, vec![t("rare", 1.0, DIVINE, 5.0), t("x", 1.0, DIVINE, 99.0)]),
                (3600, vec![t(DIVINE, 10.0, EXALTED, 4000.0)]),
                (7200, vec![t(EXALTED, 4000.0, DIVINE, 10.0), t("x", 100.0, EXALTED, 800.0), t("x", 1.0, DIVINE, 1.0)]),
                (10800, vec![t("other", 3.0, "x", 1.0)]),
            ]),
        };
        let p = m.prices("L");
        assert_eq!(p[DIVINE].div, 1.0);
        assert!((p[EXALTED].div - 0.0025).abs() < 1e-9);
        assert!((p["x"].div - 0.02).abs() < 1e-9); // 800 ex beats a single 1 div trade
        assert!(p["rare"].old && !p["x"].old);
        assert!(!p.contains_key("other"));
        assert!(m.prices("nope").len() <= 1);
    }

    #[test]
    #[ignore = "uses the network"]
    fn live_feed() {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        let codes: Vec<&str> = crate::reader::TABS.iter().flat_map(|t| &t.slots).filter_map(|s| s.code.as_deref()).collect();
        let mut m = Market::default();
        m.refresh(now, None, &codes).unwrap();
        let l = m.leagues();
        let p = m.prices(&l[0]);
        let missing: Vec<_> = codes.iter().filter(|c| !p.contains_key(**c)).collect();
        println!("{l:?} hours {} behind {} min, priced {}/{}, missing {missing:?}", m.hours.len(), (now - m.latest().unwrap()) / 60, codes.len() - missing.len(), codes.len());
        println!("exalted {:?}\nchaos {:?}", p[EXALTED], p[CHAOS]);
        assert!(missing.len() < 15);
    }
}
