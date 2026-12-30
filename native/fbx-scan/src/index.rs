use super::{mtime_ms, skipped, utf8, Batch};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[cfg(windows)]
#[path = "watch.rs"]
mod watch;
#[cfg(windows)]
use watch::Watch;

// Other platforms keep the existing full scan.
#[cfg(not(windows))]
struct Watch;
#[cfg(not(windows))]
impl Watch {
    fn start(_: &Path) -> Option<Self> {
        None
    }
    fn changes(&mut self, _: &Path) -> Option<Vec<PathBuf>> {
        None
    }
}

#[derive(Default)]
struct Directory {
    children: Vec<PathBuf>,
    files: Vec<(String, f64)>,
    processed: usize,
}

struct Root {
    path: PathBuf,
    watch: Watch,
    created: Instant,
    dirs: HashMap<PathBuf, Directory>,
}

impl Root {
    fn refresh(&mut self) -> Option<()> {
        let changes = self.watch.changes(&self.path)?;
        let mut subtrees = HashSet::new();
        let mut parents = HashSet::new();
        let changed: HashSet<_> = changes.into_iter().collect();
        for path in &changed {
            // Re-read complete parent listings, not the event's guessed operation.
            // A removed and recreated directory may have an identical path.
            if self.dirs.contains_key(path) {
                subtrees.insert(path.clone());
            }
            let parent = path.parent()?;
            if !self.dirs.contains_key(parent) {
                // A moved-in subtree or non-canonical notification path. Skip
                // excluded subtrees; otherwise rebuild if we cannot map the event.
                if parent.iter().filter_map(|p| p.to_str()).any(skipped)
                    || parent.ancestors().any(|p| changed.contains(p))
                {
                    continue;
                }
                return None;
            }
            parents.insert(parent.to_owned());
        }
        for path in parents {
            self.dirs.remove(&path);
        }
        if !subtrees.is_empty() {
            self.dirs
                .retain(|p, _| !p.ancestors().any(|a| subtrees.contains(a)));
        }
        Some(())
    }
}

#[derive(Default)]
pub struct Index {
    roots: Vec<Root>,
}

impl Index {
    pub fn scan(
        &mut self,
        enabled: bool,
        id: u64,
        root: &Path,
        out: &mut impl Write,
    ) -> io::Result<()> {
        self.roots
            .retain(|r| r.created.elapsed() < Duration::from_secs(300));
        let previous = self
            .roots
            .iter()
            .position(|r| r.path == root)
            .map(|pos| self.roots.remove(pos))
            .and_then(|mut r| r.refresh().map(|_| r));
        let mut entry = previous.or_else(|| {
            if !enabled {
                return None;
            }
            Some(Root {
                path: root.to_owned(),
                watch: Watch::start(root)?,
                created: Instant::now(),
                dirs: HashMap::new(),
            })
        });
        let mut old = entry
            .as_mut()
            .map(|r| std::mem::take(&mut r.dirs))
            .unwrap_or_default();
        let mut batch = Batch {
            id,
            ..Batch::default()
        };
        let mut pending = vec![PathBuf::new()];
        let mut last = Instant::now();
        while let Some(dir) = pending.pop() {
            let record = if let Some(record) = old.remove(&dir) {
                batch.reused += 1;
                // Keep progress and partial cancellation responsive for flat directories too.
                for file in &record.files {
                    batch.processed += 1;
                    batch.files.push(file.clone());
                    batch.found += 1;
                    batch.progress(out, &dir, &mut last)?;
                }
                batch.processed += record.processed - record.files.len();
                record
            } else {
                batch.read += 1;
                let Ok(entries) = fs::read_dir(root.join(&dir)) else {
                    // Preserve the original skip-on-error behaviour, but never cache a partial tree.
                    entry = None;
                    continue;
                };
                let mut record = Directory::default();
                for item in entries {
                    let item = item?;
                    let name = item.file_name();
                    let name = utf8(Path::new(&name))?;
                    if skipped(name) {
                        continue;
                    }
                    batch.processed += 1;
                    record.processed += 1;
                    let kind = item.file_type()?;
                    if kind.is_dir() {
                        record.children.push(dir.join(name));
                    } else if kind.is_file()
                        && name
                            .as_bytes()
                            .last_chunk::<4>()
                            .is_some_and(|s| s.eq_ignore_ascii_case(b".fbx"))
                    {
                        let file = (
                            utf8(&dir.join(name))?.to_owned(),
                            mtime_ms(&item.metadata()?)?,
                        );
                        if entry.is_some() {
                            record.files.push(file.clone());
                        }
                        batch.files.push(file);
                        batch.found += 1;
                    }
                    batch.progress(out, &dir, &mut last)?;
                }
                record
            };
            // Preserve the original sibling order and stack traversal.
            pending.extend(record.children.iter().cloned());
            if batch.processed > 100_000 {
                entry = None;
            }
            if let Some(current) = &mut entry {
                current.dirs.insert(dir, record);
            }
        }
        batch.send(out, Path::new(""), true)?;
        if let Some(current) = entry {
            if self.roots.len() >= 4 {
                self.roots.remove(0);
            }
            self.roots.push(current);
        }
        Ok(())
    }
}
