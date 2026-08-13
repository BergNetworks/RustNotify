use std::path::{Path, PathBuf};

use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

#[derive(thiserror::Error, Debug)]
pub enum GameFilesError {
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("image error: {0}")]
    Image(#[from] image::ImageError),
}

const SENTINEL_ICON: &str = "wood.png";

pub fn is_valid_rust_folder(path: &Path) -> bool {
    path.join("Bundles").join("items").join(SENTINEL_ICON).is_file()
}

fn find_steam_install_path() -> Option<PathBuf> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    if let Ok(key) = hklm.open_subkey("SOFTWARE\\WOW6432Node\\Valve\\Steam") {
        if let Ok(path) = key.get_value::<String, _>("InstallPath") {
            return Some(PathBuf::from(path));
        }
    }

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(key) = hkcu.open_subkey("Software\\Valve\\Steam") {
        if let Ok(path) = key.get_value::<String, _>("SteamPath") {
            return Some(PathBuf::from(path));
        }
    }

    None
}

fn parse_library_paths(vdf_content: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for line in vdf_content.lines() {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("\"path\"") else {
            continue;
        };
        let Some(start) = rest.find('"') else { continue };
        let after_quote = &rest[start + 1..];
        let Some(end) = after_quote.find('"') else {
            continue;
        };
        let raw = &after_quote[..end];
        paths.push(PathBuf::from(raw.replace("\\\\", "\\")));
    }
    paths
}

pub fn detect_rust_install() -> Option<PathBuf> {
    let steam_path = find_steam_install_path()?;

    let mut library_paths = vec![steam_path.clone()];
    let vdf_path = steam_path.join("steamapps").join("libraryfolders.vdf");
    if let Ok(content) = std::fs::read_to_string(&vdf_path) {
        library_paths.extend(parse_library_paths(&content));
    }

    library_paths
        .into_iter()
        .map(|lib| lib.join("steamapps").join("common").join("Rust"))
        .find(|candidate| is_valid_rust_folder(candidate))
}

pub fn is_safe_shortname(shortname: &str) -> bool {
    !shortname.is_empty()
        && shortname.len() <= 128
        && !shortname.starts_with('.')
        && shortname
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
}

fn resolve_icon_source(rust_path: &Path, shortname: &str) -> Option<PathBuf> {
    let candidate = rust_path
        .join("Bundles")
        .join("items")
        .join(format!("{shortname}.png"));
    candidate.is_file().then_some(candidate)
}

pub fn get_or_cache_icon_base64(
    cache_dir: &Path,
    rust_path: &Path,
    shortname: &str,
) -> Result<Option<String>, GameFilesError> {
    if !is_safe_shortname(shortname) {
        return Ok(None);
    }

    std::fs::create_dir_all(cache_dir)?;
    let cache_path = cache_dir.join(format!("{shortname}.png"));

    if !cache_path.is_file() {
        let Some(source) = resolve_icon_source(rust_path, shortname) else {
            return Ok(None);
        };
        let img = image::open(&source)?;
        let resized = img.resize(96, 96, image::imageops::FilterType::Lanczos3);
        resized.save(&cache_path)?;
    }

    let bytes = std::fs::read(&cache_path)?;
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(Some(format!("data:image/png;base64,{encoded}")))
}
