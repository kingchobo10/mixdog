//! MuseBot single-writer lock (F1, Q1).
//!
//! One file, `<dataDir>/.musebot-write.lock`, taken with
//! `OpenOptions::create_new(true)`: atomic on POSIX, so two writers cannot
//! both succeed. The guard holds the open `File` and removes the file on
//! `Drop`, so a panic still releases it (the file is deleted, not left
//! behind). Already held -> [`LockError::Busy`], fail fast, no retry, no
//! stale-lock removal: a human removes it by hand after checking.
//!
//! The lock is taken in `run_command` only for a MuseBot-routed run (one
//! carrying `--route-profile`), after the host data dir is resolved and
//! before any executor starts. A plain exec run takes no lock.

use std::fs::File;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;

/// The lock file name inside the host data dir. The JS core's
/// `single-writer-lock.js` uses the same name, so the CLI and the desktop
/// contend on one file.
pub const MUSEBOT_LOCK_FILE: &str = ".musebot-write.lock";

/// The message printed when a second writer is refused (patch 04).
pub const LOCK_BUSY_MESSAGE: &str = "another Mixdog writer is running";

#[derive(Debug)]
pub enum LockError {
    /// The lock file already exists: another MuseBot writer is running.
    Busy,
    /// Any other I/O failure while taking or releasing the lock.
    Io(std::io::Error),
}

impl std::fmt::Display for LockError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LockError::Busy => write!(f, "{LOCK_BUSY_MESSAGE}"),
            LockError::Io(error) => write!(f, "musebot lock I/O error: {error}"),
        }
    }
}

impl std::error::Error for LockError {}

/// A held MuseBot write lock. Dropping it closes the file handle first
/// and then removes the lock file: on Windows an open file cannot be
/// removed, so the handle must close before the remove is attempted.
/// The file is held in an `Option` exactly so `Drop` can close it first.
pub struct MusebotWriteLock {
    path: PathBuf,
    file: Option<File>,
}

impl Drop for MusebotWriteLock {
    fn drop(&mut self) {
        if let Some(file) = self.file.take() {
            drop(file);
        }
        // If the remove fails, the file is left for a human to remove;
        // it is never silently re-taken.
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Take the MuseBot write lock in `data_dir`. `create_new(true)` is the
/// atomic test-and-create: no two callers can both succeed.
pub fn acquire_musebot_write_lock(data_dir: &Path) -> Result<MusebotWriteLock, LockError> {
    let path = data_dir.join(MUSEBOT_LOCK_FILE);
    let mut file = OpenOptions::new().create_new(true).write(true).open(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            LockError::Busy
        } else {
            LockError::Io(error)
        }
    })?;
    // Diagnostics only: a pid inside the lock file, never a secret.
    let _ = writeln!(file, "pid={}", std::process::id());
    Ok(MusebotWriteLock { path, file: Some(file) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_acquire_is_busy_and_drop_releases() {
        let dir = std::env::temp_dir().join(format!("musebot-lock-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let first = acquire_musebot_write_lock(&dir).expect("first acquire succeeds");
        assert!(matches!(acquire_musebot_write_lock(&dir), Err(LockError::Busy)));
        drop(first);
        assert!(acquire_musebot_write_lock(&dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
