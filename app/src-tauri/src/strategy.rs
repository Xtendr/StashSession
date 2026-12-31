//! What you're farming.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Strategy {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Strategies(pub Vec<Strategy>);

impl Default for Strategies {
    /// The usual ones, so there's something to pick from.
    fn default() -> Self {
        let one = |name: &str| Strategy { id: name.to_lowercase(), name: name.into() };
        Strategies(["Abyss", "Breach", "Delirium", "Expedition", "Ritual"].map(one).into())
    }
}

const LONGEST: usize = 24;

impl Strategies {
    pub fn get(&self, id: &str) -> Option<Strategy> {
        self.0.iter().find(|s| s.id == id).cloned()
    }

    /// Adds it, or replaces the one with the same id.
    pub fn put(&mut self, mut new: Strategy) -> Result<(), String> {
        new.name = new.name.trim().into();
        if new.name.is_empty() {
            return Err("Give it a name first".into());
        }
        if new.name.chars().count() > LONGEST {
            return Err(format!("Use a name of up to {LONGEST} letters"));
        }
        if self.0.iter().any(|s| s.id != new.id && s.name.to_lowercase() == new.name.to_lowercase()) {
            return Err(format!("You already have {}", new.name));
        }
        match self.0.iter_mut().find(|s| s.id == new.id) {
            Some(s) => *s = new,
            None => self.0.push(new),
        }
        self.0.sort_by_key(|s| s.name.to_lowercase());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_there_once() {
        let mut all = Strategies::default();
        let new = |id: &str, name: &str| Strategy { id: id.into(), name: name.into() };
        assert!(all.put(new("x", "  ")).is_err());
        assert!(all.put(new("x", "breach")).is_err());
        assert!(all.put(new("x", &"a".repeat(25))).is_err());
        assert_eq!(all.0.len(), 5);
        all.put(new("x", " Bosses ")).unwrap();
        all.put(new("breach", "Breach maps")).unwrap();
        assert_eq!(all.0.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Abyss", "Bosses", "Breach maps", "Delirium", "Expedition", "Ritual"]);
    }

    #[test]
    fn reads_the_ones_with_costs() {
        let old: Strategy = serde_json::from_str(r#"{"id":"breach","name":"Breach","waystone":0.1,"tablets":0,"exalted":true}"#).unwrap();
        assert_eq!(old.name, "Breach");
    }
}
