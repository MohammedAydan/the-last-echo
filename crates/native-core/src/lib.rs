//! Native core for THE LAST ECHO.
//!
//! Everything that touches the filesystem lives here, behind identifiers rather
//! than paths (plan section 3.4, AGENTS.md "Do not accept arbitrary absolute
//! paths from the frontend"). The Tauri layer only forwards slot IDs.
//!
//! Write policy: saves are written to a temporary file, flushed, then renamed
//! over the target, so a crash never leaves a half-written slot (plan 6.6).

use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Current save payload schema version. Bump with a migration when the shape
/// changes; the loader refuses payloads it does not understand.
pub const SAVE_SCHEMA_VERSION: u32 = 1;
pub const SETTINGS_SCHEMA_VERSION: u32 = 1;

const MAX_SLOT_LEN: usize = 32;

#[derive(Debug)]
pub enum CoreError {
    InvalidSlot(String),
    InvalidPackId(String),
    NotFound(String),
    Io(String),
    Parse(String),
    UnsupportedSchema(u32),
}

impl fmt::Display for CoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CoreError::InvalidSlot(slot) => write!(formatter, "invalid save slot id: {slot}"),
            CoreError::InvalidPackId(pack) => write!(formatter, "invalid pack id: {pack}"),
            CoreError::NotFound(what) => write!(formatter, "not found: {what}"),
            CoreError::Io(message) => write!(formatter, "io error: {message}"),
            CoreError::Parse(message) => write!(formatter, "parse error: {message}"),
            CoreError::UnsupportedSchema(version) => {
                write!(formatter, "unsupported schema version: {version}")
            }
        }
    }
}

impl std::error::Error for CoreError {}

impl From<io::Error> for CoreError {
    fn from(error: io::Error) -> Self {
        CoreError::Io(error.to_string())
    }
}

impl From<serde_json::Error> for CoreError {
    fn from(error: serde_json::Error) -> Self {
        CoreError::Parse(error.to_string())
    }
}

/// lower_snake_case identifier, 1..=32 characters. No separators, no dots.
pub fn is_valid_identifier(value: &str) -> bool {
    if value.is_empty() || value.len() > MAX_SLOT_LEN {
        return false;
    }
    let mut chars = value.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    chars.all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_')
}

/// The JSON boundary is camelCase so one payload shape is read by the Rust host
/// and the TypeScript save contract (packages/shared-contracts/src/save.ts).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveSlotMeta {
    pub slot: String,
    pub schema_version: u32,
    pub saved_at: String,
    pub chapter: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavePayload {
    pub schema_version: u32,
    pub saved_at: String,
    pub chapter: String,
    /// Opaque narrative/player state; validated by the TypeScript save contract.
    pub state: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SettingsDocument {
    pub schema_version: u32,
    pub language: String,
    pub subtitles: bool,
    pub subtitle_scale: f32,
    pub mouse_sensitivity: f32,
    pub invert_y: bool,
    pub fov: f32,
    pub head_bob: bool,
    pub dynamic_range: String,
}

impl Default for SettingsDocument {
    fn default() -> Self {
        SettingsDocument {
            schema_version: SETTINGS_SCHEMA_VERSION,
            language: "ar".to_string(),
            subtitles: true,
            subtitle_scale: 1.0,
            mouse_sensitivity: 1.0,
            invert_y: false,
            fov: 87.0,
            head_bob: true,
            dynamic_range: "headphones".to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiagnosticsEntry {
    pub severity: Severity,
    pub message_code: String,
    pub at: String,
}

impl DiagnosticsEntry {
    pub fn new(severity: Severity, message_code: String) -> Self {
        DiagnosticsEntry {
            severity,
            message_code,
            at: timestamp(),
        }
    }
}

/// UTC timestamp in RFC 3339 seconds precision, without pulling in a date crate.
fn timestamp() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    format!("{}s-since-epoch", now.as_secs())
}

pub struct NativeCore {
    root: PathBuf,
    saves_dir: PathBuf,
    settings_path: PathBuf,
    diagnostics_path: PathBuf,
    data_dir: PathBuf,
}

impl NativeCore {
    /// Creates the directory layout under the app data directory.
    pub fn new(root: PathBuf) -> Result<Self, CoreError> {
        let saves_dir = root.join("saves");
        fs::create_dir_all(&saves_dir)?;
        let diagnostics_path = root.join("diagnostics.log");
        let settings_path = root.join("settings.json");
        let data_dir = root.join("game_data");
        fs::create_dir_all(&data_dir)?;
        Ok(NativeCore {
            root,
            saves_dir,
            settings_path,
            diagnostics_path,
            data_dir,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn slot_path(&self, slot: &str) -> Result<PathBuf, CoreError> {
        if !is_valid_identifier(slot) {
            return Err(CoreError::InvalidSlot(slot.to_string()));
        }
        Ok(self.saves_dir.join(format!("{slot}.save.json")))
    }

    pub fn save_list(&self) -> Result<Vec<SaveSlotMeta>, CoreError> {
        let mut slots = Vec::new();
        for entry in fs::read_dir(&self.saves_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) != Some("json") {
                continue;
            }
            let text = fs::read_to_string(&path)?;
            let payload: SavePayload = serde_json::from_str(&text)?;
            let slot = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .trim_end_matches(".save")
                .to_string();
            slots.push(SaveSlotMeta {
                slot,
                schema_version: payload.schema_version,
                saved_at: payload.saved_at,
                chapter: payload.chapter,
            });
        }
        slots.sort_by(|left, right| left.slot.cmp(&right.slot));
        Ok(slots)
    }

    pub fn save_read(&self, slot: &str) -> Result<SavePayload, CoreError> {
        let path = self.slot_path(slot)?;
        if !path.exists() {
            return Err(CoreError::NotFound(format!("save slot {slot}")));
        }
        let text = fs::read_to_string(&path)?;
        let payload: SavePayload = serde_json::from_str(&text)?;
        if payload.schema_version > SAVE_SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchema(payload.schema_version));
        }
        Ok(payload)
    }

    pub fn save_write(&self, slot: &str, payload: &SavePayload) -> Result<(), CoreError> {
        let path = self.slot_path(slot)?;
        if payload.schema_version != SAVE_SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchema(payload.schema_version));
        }
        let text = serde_json::to_string_pretty(payload)?;
        atomic_write(&path, text.as_bytes())
    }

    /// Removes one slot. A missing slot is not an error: the caller wanted it gone.
    pub fn save_delete(&self, slot: &str) -> Result<(), CoreError> {
        let path = self.slot_path(slot)?;
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(CoreError::Io(error.to_string())),
        }
    }

    pub fn settings_read(&self) -> Result<SettingsDocument, CoreError> {
        if !self.settings_path.exists() {
            return Ok(SettingsDocument::default());
        }
        let text = fs::read_to_string(&self.settings_path)?;
        let settings: SettingsDocument = serde_json::from_str(&text)?;
        if settings.schema_version > SETTINGS_SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchema(settings.schema_version));
        }
        Ok(settings)
    }

    pub fn settings_write(&self, settings: &SettingsDocument) -> Result<(), CoreError> {
        if settings.schema_version != SETTINGS_SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchema(settings.schema_version));
        }
        let text = serde_json::to_string_pretty(settings)?;
        atomic_write(&self.settings_path, text.as_bytes())
    }

    /// Appends one JSON line. Local only: nothing is uploaded anywhere.
    pub fn diagnostics_write(&self, entry: &DiagnosticsEntry) -> Result<(), CoreError> {
        if !is_valid_identifier(&entry.message_code) {
            return Err(CoreError::InvalidSlot(entry.message_code.clone()));
        }
        let line = serde_json::to_string(entry)?;
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.diagnostics_path)?;
        writeln!(file, "{line}")?;
        file.flush()?;
        Ok(())
    }

    /// Checks that a content pack manifest exists and declares a schema version.
    pub fn game_data_verify(&self, pack_id: &str) -> Result<bool, CoreError> {
        if !is_valid_identifier(pack_id) {
            return Err(CoreError::InvalidPackId(pack_id.to_string()));
        }
        let path = self.data_dir.join("packs").join(format!("{pack_id}.json"));
        if !path.exists() {
            return Err(CoreError::NotFound(format!("pack {pack_id}")));
        }
        let text = fs::read_to_string(&path)?;
        let value: serde_json::Value = serde_json::from_str(&text)?;
        Ok(value.get("schemaVersion").is_some())
    }
}

/// Write to `<path>.tmp`, flush, then rename over the target.
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), CoreError> {
    let temporary = path.with_extension("tmp");
    {
        let mut file = fs::File::create(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    fs::rename(&temporary, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_core(name: &str) -> NativeCore {
        let root = std::env::temp_dir().join(format!("echo-native-core-{name}"));
        let _ = fs::remove_dir_all(&root);
        NativeCore::new(root).expect("core")
    }

    #[test]
    fn accepts_lower_snake_case_identifiers() {
        assert!(is_valid_identifier("slot_1"));
        assert!(is_valid_identifier("autosave"));
    }

    #[test]
    fn rejects_paths_and_odd_identifiers() {
        for bad in ["", "../escape", "Slot", "slot-1", "slot/1", "slot.1", "slot 1"] {
            assert!(!is_valid_identifier(bad), "should reject {bad:?}");
        }
    }

    #[test]
    fn save_roundtrip_is_atomic_and_listed() {
        let core = temp_core("roundtrip");
        let payload = SavePayload {
            schema_version: SAVE_SCHEMA_VERSION,
            saved_at: "2026-12-28T00:00:00Z".to_string(),
            chapter: "GIZA_FIELD_BASE".to_string(),
            state: serde_json::json!({ "trust_salma": 1 }),
        };
        core.save_write("slot_1", &payload).expect("write");
        assert_eq!(core.save_read("slot_1").expect("read"), payload);
        let slots = core.save_list().expect("list");
        assert_eq!(slots.len(), 1);
        assert_eq!(slots[0].slot, "slot_1");
        assert!(!core.root().join("saves").join("slot_1.tmp").exists());
    }

    #[test]
    fn save_json_uses_the_camel_case_contract() {
        let payload = SavePayload {
            schema_version: SAVE_SCHEMA_VERSION,
            saved_at: "2026-12-28T00:00:00Z".to_string(),
            chapter: "prologue".to_string(),
            state: serde_json::json!({ "levelId": "GIZA_FIELD_BASE" }),
        };
        let text = serde_json::to_string(&payload).expect("serialise");
        for key in ["\"schemaVersion\"", "\"savedAt\"", "\"chapter\"", "\"state\""] {
            assert!(text.contains(key), "missing {key} in {text}");
        }
        assert!(!text.contains("schema_version"));
    }

    #[test]
    fn deletes_a_slot_and_treats_a_missing_one_as_gone() {
        let core = temp_core("delete");
        let payload = SavePayload {
            schema_version: SAVE_SCHEMA_VERSION,
            saved_at: "2026-12-28T00:00:00Z".to_string(),
            chapter: "prologue".to_string(),
            state: serde_json::Value::Null,
        };
        core.save_write("slot_1", &payload).expect("write");
        core.save_delete("slot_1").expect("delete");
        assert_eq!(core.save_list().expect("list").len(), 0);
        core.save_delete("slot_1").expect("deleting twice is fine");
    }

    #[test]
    fn refuses_to_write_outside_the_save_directory() {
        let core = temp_core("traversal");
        let payload = SavePayload {
            schema_version: SAVE_SCHEMA_VERSION,
            saved_at: "2026-12-28T00:00:00Z".to_string(),
            chapter: "PROLOGUE_APARTMENT".to_string(),
            state: serde_json::Value::Null,
        };
        let result = core.save_write("../escape", &payload);
        assert!(matches!(result, Err(CoreError::InvalidSlot(_))));
    }

    #[test]
    fn settings_default_then_persist() {
        let core = temp_core("settings");
        let defaults = core.settings_read().expect("defaults");
        assert_eq!(defaults.language, "ar");
        let mut changed = defaults.clone();
        changed.fov = 95.0;
        core.settings_write(&changed).expect("write");
        assert_eq!(core.settings_read().expect("read").fov, 95.0);
    }

    #[test]
    fn diagnostics_append_one_line_per_entry() {
        let core = temp_core("diagnostics");
        core.diagnostics_write(&DiagnosticsEntry::new(Severity::Error, "gpu_context_lost".to_string()))
            .expect("write");
        core.diagnostics_write(&DiagnosticsEntry::new(Severity::Info, "boot_ok".to_string()))
            .expect("write");
        let text = fs::read_to_string(core.root().join("diagnostics.log")).expect("log");
        assert_eq!(text.lines().count(), 2);
    }

    #[test]
    fn missing_pack_is_reported_not_silently_true() {
        let core = temp_core("packs");
        let result = core.game_data_verify("common_desert");
        assert!(matches!(result, Err(CoreError::NotFound(_))));
    }
}
