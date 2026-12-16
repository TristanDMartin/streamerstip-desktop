// A canonical sidecar has exactly one running milestone. The job owner
// drops this gate on exit. Cancellation and watchdog polling are independent.
#[derive(Default)]
pub struct ProgressGate(bool);
impl ProgressGate {
    pub fn first_progress(&mut self, available: impl FnOnce() -> bool) -> bool {
        if self.0 || !available() {
            return false;
        }
        self.0 = true;
        true
    }
}

#[cfg(feature = "allocation-probe")]
pub mod probe {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::io::Write;
    use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
    struct Counter;
    #[global_allocator]
    static ALLOCATOR: Counter = Counter;
    static LIVE: AtomicUsize = AtomicUsize::new(0);
    static BLOCKS: AtomicUsize = AtomicUsize::new(0);
    static TOTAL: AtomicUsize = AtomicUsize::new(0);
    // Forward to the system allocator. No logging or allocations in these methods.
    unsafe impl GlobalAlloc for Counter {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            let p = unsafe { System.alloc(l) };
            if !p.is_null() {
                LIVE.fetch_add(l.size(), Relaxed);
                BLOCKS.fetch_add(1, Relaxed);
                TOTAL.fetch_add(l.size(), Relaxed);
            }
            p
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            LIVE.fetch_sub(l.size(), Relaxed);
            BLOCKS.fetch_sub(1, Relaxed);
            unsafe { System.dealloc(p, l) }
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
            let out = unsafe { System.realloc(p, l, n) };
            if !out.is_null() {
                LIVE.fetch_add(n.wrapping_sub(l.size()), Relaxed);
                TOTAL.fetch_add(n, Relaxed);
            }
            out
        }
    }
    pub fn sample(dir: &std::path::Path, phase: &str) -> std::io::Result<()> {
        let live = LIVE.load(Relaxed);
        let blocks = BLOCKS.load(Relaxed);
        let total = TOTAL.load(Relaxed);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("rust-allocations.csv"))?;
        writeln!(
            file,
            "{stamp},{},{phase},{live},{blocks},{total}",
            std::process::id()
        )
    }
    #[cfg(standalone_probe)]
    #[test]
    fn bounds() {
        let before = LIVE.load(Relaxed);
        let mut v = Vec::<u8>::with_capacity(4096);
        v.resize(8192, 7);
        assert!(LIVE.load(Relaxed) >= before + 8192);
        drop(v);
        assert_eq!(LIVE.load(Relaxed), before);
        let dir = std::env::temp_dir().join(format!("tippy-probe-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        sample(&dir, "unit").unwrap();
        let f = dir.join("rust-allocations.csv");
        assert!(std::fs::read_to_string(&f).unwrap().contains(",unit,"));
        std::fs::remove_file(f).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
#[test]
fn one_notification_per_job() {
    for windows in [84, 168, 336] {
        let mut gate = ProgressGate::default();
        assert!(!gate.first_progress(|| false));
        assert!(gate.first_progress(|| true));
        for _ in 0..windows * 360 {
            assert!(!gate.first_progress(|| panic!("redundant poll")));
        }
    }
}
