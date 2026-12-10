//! The link to SignForge on the internet: the Pi asks for jobs sent to it from
//! the Design Studio and reports what happened to them.
//!
//! The Pi holds only its own cutter key (made in SignForge Settings, Cutters)
//! plus the project's public URL and publishable key. It calls three database
//! functions: `cutter_hello`, `cutter_pull` and `cutter_report`. Nothing on the
//! internet can make the Pi cut: jobs still need the operator's approval here.

use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::time::Duration;

pub struct Cloud {
    pub url: String,
    key: String,
    cutter_key: String,
}

const SETTINGS: [&str; 3] = ["cloud_url", "cloud_publishable_key", "cutter_key"];

impl Cloud {
    pub fn new(url: &str, key: &str, cutter_key: &str) -> Result<Self> {
        let url = url.trim().trim_end_matches('/').to_string();
        if !(url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost")) {
            bail!("The SignForge address should start with https:// (copy the whole line from Settings, Cutters).");
        }
        if !cutter_key.starts_with("sfc_") {
            bail!("That does not look like a cutter key (it starts with sfc_). Copy the whole line from Settings, Cutters.");
        }
        Ok(Self { url, key: key.trim().to_string(), cutter_key: cutter_key.trim().to_string() })
    }

    pub fn load(connection: &Connection) -> Result<Option<Self>> {
        let get = |name: &str| -> Result<Option<String>> {
            Ok(connection
                .query_row("SELECT setting_value FROM settings WHERE setting_key = ?1", params![name], |row| row.get(0))
                .optional()?)
        };
        match (get(SETTINGS[0])?, get(SETTINGS[1])?, get(SETTINGS[2])?) {
            (Some(url), Some(key), Some(cutter_key)) => Ok(Some(Self { url, key, cutter_key })),
            _ => Ok(None),
        }
    }

    pub fn save(&self, connection: &Connection) -> Result<()> {
        for (name, value) in SETTINGS.iter().zip([&self.url, &self.key, &self.cutter_key]) {
            connection.execute(
                "INSERT INTO settings (setting_key, setting_value) VALUES (?1, ?2)
                 ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value",
                params![name, value],
            )?;
        }
        Ok(())
    }

    pub fn forget(connection: &Connection) -> Result<()> {
        for name in SETTINGS {
            connection.execute("DELETE FROM settings WHERE setting_key = ?1", params![name])?;
        }
        Ok(())
    }

    fn rpc(&self, function: &str, body: Value) -> Result<Value> {
        let response = ureq::post(&format!("{}/rest/v1/rpc/{function}", self.url))
            .set("apikey", &self.key)
            .set("Authorization", &format!("Bearer {}", self.key))
            .timeout(Duration::from_secs(30))
            .send_json(body);
        match response {
            Ok(response) => response.into_json().context("SignForge sent an answer the engine could not read"),
            Err(ureq::Error::Status(code, response)) => {
                let text = response.into_string().unwrap_or_default();
                let message = serde_json::from_str::<Value>(&text)
                    .ok()
                    .and_then(|v| v.get("message").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or(text);
                if message.contains("cutter_pull") || message.contains("Could not find the function") {
                    bail!("SignForge's database needs the 2026-12-15 update (cutter queue). ({code})");
                }
                bail!("{message}");
            }
            Err(error) => bail!("Could not reach SignForge ({}): {error}. Check the Pi's internet connection.", self.url),
        }
    }

    /// Which shop and cutter this key belongs to.
    pub fn hello(&self) -> Result<(String, String)> {
        let rows = self.rpc("cutter_hello", json!({ "p_key": self.cutter_key }))?;
        let row = rows.get(0).context("SignForge did not recognise this cutter")?;
        Ok((
            row["shop_name"].as_str().unwrap_or("your shop").to_string(),
            row["cutter_name"].as_str().unwrap_or("this cutter").to_string(),
        ))
    }

    /// Jobs sent to this cutter and not picked up yet: (job code, job document).
    pub fn pull(&self) -> Result<Vec<(String, Value)>> {
        let rows = self.rpc("cutter_pull", json!({ "p_key": self.cutter_key }))?;
        Ok(rows
            .as_array()
            .map(|rows| {
                rows.iter()
                    .filter_map(|row| Some((row["job_code"].as_str()?.to_string(), row["job"].clone())))
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Tells SignForge what happened to a job. False when SignForge does not know the job.
    pub fn report(&self, job_code: &str, status: &str, note: &str) -> Result<bool> {
        let answer = self.rpc(
            "cutter_report",
            json!({ "p_key": self.cutter_key, "p_job_code": job_code, "p_status": status, "p_note": note }),
        )?;
        Ok(answer.as_bool().unwrap_or(false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_and_forgets_the_connection() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch("CREATE TABLE settings (setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL);").unwrap();
        assert!(Cloud::load(&connection).unwrap().is_none());
        let key = format!("sfc_{}", "a".repeat(64));
        Cloud::new("https://example.supabase.co/", "sb_publishable_x", &key).unwrap().save(&connection).unwrap();
        let loaded = Cloud::load(&connection).unwrap().unwrap();
        assert_eq!(loaded.url, "https://example.supabase.co");
        Cloud::forget(&connection).unwrap();
        assert!(Cloud::load(&connection).unwrap().is_none());
    }

    #[test]
    fn rejects_lines_that_are_not_from_settings() {
        assert!(Cloud::new("example.supabase.co", "k", "sfc_x").is_err());
        assert!(Cloud::new("https://example.supabase.co", "k", "not-a-key").is_err());
    }
}
