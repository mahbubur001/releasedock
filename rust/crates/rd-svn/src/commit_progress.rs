//! Follows `svn commit` output as it streams in, for a progress bar. svn flushes after
//! every notification, so each path line and each file's dot arrives as it happens.

/// What a running `svn commit` has reported so far. svn prints one line per path
/// (`Adding`, `Sending`, `Deleting`, `Replacing`), then `Transmitting file data ` and a dot
/// for every file whose content it sends, then `done`.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct CommitProgress {
    /// Path lines seen.
    pub paths: usize,
    /// Files whose content has been sent (the dots).
    pub files_sent: usize,
    /// The latest path line: its action (`Sending`…) and path as svn printed it.
    pub last: Option<(String, String)>,
    /// svn has started sending file contents.
    pub transmitting: bool,
    in_dots: bool,
    pending: Vec<u8>,
}

const ACTIONS: [&str; 4] = ["Adding", "Sending", "Deleting", "Replacing"];
const TRANSMITTING: &[u8] = b"Transmitting file data ";

impl CommitProgress {
    pub fn new() -> Self {
        Self::default()
    }

    /// Takes the next chunk of standard output, which may end mid-line.
    pub fn feed(&mut self, chunk: &[u8]) {
        for &byte in chunk {
            if self.in_dots {
                match byte {
                    b'.' => self.files_sent += 1,
                    b'\n' => {
                        self.in_dots = false;
                        self.pending.clear();
                    }
                    _ => {}
                }
                continue;
            }
            if byte == b'\n' {
                let line = std::mem::take(&mut self.pending);
                self.line(&String::from_utf8_lossy(&line));
                continue;
            }
            self.pending.push(byte);
            if self.pending == TRANSMITTING {
                self.in_dots = true;
                self.transmitting = true;
                self.pending.clear();
            }
        }
    }

    fn line(&mut self, line: &str) {
        for action in ACTIONS {
            let Some(rest) = line.strip_prefix(action) else {
                continue;
            };
            if !rest.starts_with(char::is_whitespace) {
                continue;
            }
            let rest = rest.trim_start();
            let path = rest.strip_prefix("(bin)").map_or(rest, str::trim_start);
            self.paths += 1;
            self.last = Some((action.to_owned(), path.to_owned()));
            return;
        }
    }

    /// How far the commit got, from 0 to 1, given how many paths and file contents the
    /// preview expects. Never reports 1: only "Committed revision N." means done.
    pub fn fraction(&self, expected_paths: usize, expected_files: usize) -> f64 {
        let total = expected_paths + expected_files;
        if total == 0 {
            return 0.0;
        }
        let done = self.paths.min(expected_paths) + self.files_sent.min(expected_files);
        (done as f64 / total as f64).min(0.99)
    }
}
