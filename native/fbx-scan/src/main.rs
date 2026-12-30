mod index;
#[cfg(windows)]
mod ntfs;
mod version;
use serde_json::json;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::time::{Duration, Instant, UNIX_EPOCH};

fn utf8(path: &Path) -> io::Result<&str> {
    path.to_str()
        .ok_or_else(|| io::Error::other("non-Unicode path"))
}

// Match Node's Stats.mtimeMs rounding, including sub-millisecond precision.
fn mtime_ms(metadata: &fs::Metadata) -> io::Result<f64> {
    let nanos = match metadata.modified()?.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_nanos() as i128,
        Err(e) => -(e.duration().as_nanos() as i128),
    };
    Ok(nanos.div_euclid(1_000_000_000) as f64 * 1000.0
        + nanos.rem_euclid(1_000_000_000) as f64 / 1_000_000.0)
}

#[derive(Default)]
struct Batch {
    id: u64,
    processed: usize,
    found: usize,
    read: usize,
    reused: usize,
    files: Vec<(String, f64)>,
}

impl Batch {
    fn progress(&mut self, out: &mut impl Write, dir: &Path, last: &mut Instant) -> io::Result<()> {
        if self.processed.is_multiple_of(100) || last.elapsed() >= Duration::from_millis(80) {
            self.send(out, dir, false)?;
            *last = Instant::now();
        }
        Ok(())
    }

    fn send(&mut self, out: &mut impl Write, dir: &Path, done: bool) -> io::Result<()> {
        let message = json!({
            "id": self.id, "processed": self.processed, "found": self.found,
            "dir": utf8(dir)?, "files": self.files, "done": done, "read": self.read, "reused": self.reused
        });
        serde_json::to_writer(&mut *out, &message)?;
        out.write_all(b"\n")?;
        out.flush()?;
        self.files.clear();
        Ok(())
    }
}

fn skipped(name: &str) -> bool {
    name.starts_with('.') || matches!(name, "node_modules" | "fbx_cache")
}

fn main() -> io::Result<()> {
    let root = std::env::args_os()
        .nth(1)
        .ok_or_else(|| io::Error::other("missing root"))?;
    let mut out = io::stdout().lock();
    let mut index = index::Index::default();
    if root != "--worker" {
        return index.scan(false, 0, Path::new(&root), &mut out);
    }
    let enabled = std::env::args_os()
        .nth(2)
        .is_some_and(|arg| arg == "--index");
    // EOF also releases an idle worker
    // when Electron exits without a chance to run its shutdown handler.
    for line in io::stdin().lock().lines() {
        let line = line?;
        if let Ok((id, path, op)) = serde_json::from_str::<(u64, String, String)>(&line) {
            if op != "version" {
                return Err(io::Error::other("unknown operation"));
            }
            let version = version::read(Path::new(&path));
            writeln!(out, "{}", json!({"id":id, "version":version}))?;
            out.flush()?;
            continue;
        }
        let (id, root): (u64, String) = serde_json::from_str(&line)?;
        index.scan(enabled, id, Path::new(&root), &mut out)?;
    }
    Ok(())
}
