//! OS Keychain secret storage (Windows Credential Manager, macOS Keychain, Linux Secret Service).
//! Restricts access to an explicit allowlist of InkFolio credential keys.

const KEYCHAIN_SERVICE: &str = "com.inkfolio.app";

const ALLOWED_KEYS: &[&str] = &[
    "github_token",
    "github_e2ee_passphrase",
    "webdav_password",
    "webdav_e2ee_passphrase",
];

pub(crate) fn validate_secret_key(key: &str) -> Result<&'static str, String> {
    ALLOWED_KEYS
        .iter()
        .copied()
        .find(|&allowed| allowed == key)
        .ok_or_else(|| format!("Khóa bảo mật không được phép: {key}"))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub fn is_keychain_available() -> bool {
    true
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub fn is_keychain_available() -> bool {
    false
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn keychain_get_secret(key: String) -> Result<Option<String>, String> {
    let valid_key = validate_secret_key(&key)?;
    tauri::async_runtime::spawn_blocking(move || {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, valid_key)
            .map_err(|e| format!("Không thể mở OS Keychain: {e}"))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Không thể đọc khóa bảo mật từ OS Keychain: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Tác vụ đọc OS Keychain thất bại: {e}"))?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn keychain_get_secret(key: String) -> Result<Option<String>, String> {
    let _ = validate_secret_key(&key)?;
    Ok(None)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn keychain_set_secret(key: String, value: String) -> Result<(), String> {
    let valid_key = validate_secret_key(&key)?;
    tauri::async_runtime::spawn_blocking(move || {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, valid_key)
            .map_err(|e| format!("Không thể mở OS Keychain: {e}"))?;
        if value.is_empty() {
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(format!("Không thể xóa khóa bảo mật khỏi OS Keychain: {e}")),
            }
        } else {
            entry
                .set_password(&value)
                .map_err(|e| format!("Không thể lưu khóa bảo mật vào OS Keychain: {e}"))
        }
    })
    .await
    .map_err(|e| format!("Tác vụ lưu OS Keychain thất bại: {e}"))?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn keychain_set_secret(key: String, _value: String) -> Result<(), String> {
    let _ = validate_secret_key(&key)?;
    Err("OS Keychain chỉ hỗ trợ trên Desktop".to_string())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn keychain_delete_secret(key: String) -> Result<(), String> {
    let valid_key = validate_secret_key(&key)?;
    tauri::async_runtime::spawn_blocking(move || {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, valid_key)
            .map_err(|e| format!("Không thể mở OS Keychain: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Không thể xóa khóa bảo mật khỏi OS Keychain: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Tác vụ xóa OS Keychain thất bại: {e}"))?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn keychain_delete_secret(key: String) -> Result<(), String> {
    let _ = validate_secret_key(&key)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_known_secret_keys() {
        assert_eq!(validate_secret_key("github_token"), Ok("github_token"));
        assert_eq!(
            validate_secret_key("github_e2ee_passphrase"),
            Ok("github_e2ee_passphrase")
        );
        assert_eq!(validate_secret_key("webdav_password"), Ok("webdav_password"));
        assert_eq!(
            validate_secret_key("webdav_e2ee_passphrase"),
            Ok("webdav_e2ee_passphrase")
        );
    }

    #[test]
    fn rejects_unknown_secret_keys() {
        assert!(validate_secret_key("").is_err());
        assert!(validate_secret_key("arbitrary_key").is_err());
        assert!(validate_secret_key("../github_token").is_err());
    }
}
