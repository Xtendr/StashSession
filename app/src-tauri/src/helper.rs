//! Opening together with the game. The helper is this same program started with `--helper`: no window,
//! no web page, nothing online. Every few seconds it asks Windows if the game's window exists.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::ptr::{null, null_mut};
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, WAIT_TIMEOUT};
use windows_sys::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, OpenEventW, SetEvent, WaitForSingleObject, CREATE_NO_WINDOW, EVENT_MODIFY_STATE,
};
use windows_sys::Win32::UI::Controls::Dialogs::{
    GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_HIDEREADONLY, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST, OPENFILENAMEW,
};
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, GetWindowTextW, SetWindowPos, HWND_BOTTOM, SW_SHOWNORMAL, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
};

/// Runs the helper instead of the app.
pub const HELPER: &str = "--helper";
/// The app itself started the helper, so a game that is already running doesn't count as a start.
const FROM_APP: &str = "--from-app";
/// The helper opened the app: stay behind the game.
pub const WITH_GAME: &str = "--with-game";

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Windows remembers that a program was switched off under "Startup apps".
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const EVERY: Duration = Duration::from_secs(3);

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

// ---------- the game ----------

/// Both games use the same kind of window, and only the second has a 2 in its title.
fn is_second_game(title: &str) -> bool {
    title.contains('2')
}

fn game_running() -> bool {
    #[cfg(debug_assertions)]
    if let Ok(title) = std::env::var("STASH_SESSION_GAME") {
        // tests open a window with this title
        return unsafe { !FindWindowExW(null_mut(), null_mut(), null(), wide(&title).as_ptr()).is_null() };
    }
    let class = wide("POEWindowClass");
    let mut w: HWND = null_mut();
    loop {
        w = unsafe { FindWindowExW(null_mut(), w, class.as_ptr(), null()) };
        if w.is_null() {
            return false;
        }
        let mut title = [0u16; 128];
        let n = unsafe { GetWindowTextW(w, title.as_mut_ptr(), title.len() as i32) };
        if is_second_game(&String::from_utf16_lossy(&title[..n.max(0) as usize])) {
            return true;
        }
    }
}

/// Show the window without taking the keyboard from the game or covering anything.
pub fn show_behind(w: HWND) {
    unsafe { SetWindowPos(w, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW) };
}

pub fn open_page(url: &str) {
    unsafe { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(url).as_ptr(), null(), null(), SW_SHOWNORMAL) };
}

/// The usual Windows dialog for choosing a file.
pub fn pick_file(owner: HWND, title: &str, name: &str) -> Option<PathBuf> {
    let (title, filter) = (wide(title), wide(&format!("{name}\0*{name}\0")));
    let mut buf = [0u16; 1024];
    let mut o: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    o.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    o.hwndOwner = owner;
    o.lpstrTitle = title.as_ptr();
    o.lpstrFilter = filter.as_ptr();
    o.lpstrFile = buf.as_mut_ptr();
    o.nMaxFile = buf.len() as u32;
    o.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_HIDEREADONLY;
    if unsafe { GetOpenFileNameW(&mut o) } == 0 {
        return None;
    }
    let end = buf.iter().position(|c| *c == 0)?;
    Some(PathBuf::from(String::from_utf16_lossy(&buf[..end])))
}

// ---------- the helper ----------

/// Shows that a helper runs, until it's dropped.
struct Sign(HANDLE);
impl Drop for Sign {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// `name` is what "Startup apps" in Windows shows, and what the uninstaller removes. `id` tells copies apart.
pub struct Helper {
    pub name: String,
    pub id: String,
}

impl Helper {
    /// Exists for as long as a helper runs. Setting it asks that helper to stop. The installer does this too.
    fn event(&self) -> Vec<u16> {
        wide(&format!("Local\\{}-helper", self.id))
    }

    /// The helper's whole life.
    pub fn run(&self) {
        let running = std::env::args().any(|a| a == FROM_APP) && game_running();
        let sign = self.watch(running, EVERY, game_running, || {
            let _ = start(&[WITH_GAME]);
        });
        // Left for Windows to take down when this process is gone: `stop` and the installer wait for that.
        std::mem::forget(sign);
    }

    /// Calls `opened` each time the game starts, until asked to stop.
    fn watch(&self, mut before: bool, every: Duration, game: impl Fn() -> bool, mut opened: impl FnMut()) -> Option<Sign> {
        let name = self.event();
        let stop = unsafe { CreateEventW(null(), 1, 0, name.as_ptr()) };
        let taken = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        if stop.is_null() {
            return None;
        }
        let sign = Sign(stop);
        // one helper is enough
        while !taken {
            let now = game();
            if now && !before {
                opened();
            }
            before = now;
            if unsafe { WaitForSingleObject(stop, every.as_millis() as u32) } != WAIT_TIMEOUT {
                break;
            }
        }
        Some(sign)
    }

    fn open(&self) -> Option<HANDLE> {
        let h = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, self.event().as_ptr()) };
        (!h.is_null()).then_some(h)
    }

    fn running(&self) -> bool {
        self.open().map(|h| unsafe { CloseHandle(h) }).is_some()
    }

    fn stop(&self) {
        if let Some(h) = self.open() {
            unsafe {
                SetEvent(h);
                CloseHandle(h);
            }
        }
        for _ in 0..120 {
            if !self.running() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    pub fn turn_on(&self) -> Result<(), String> {
        let failed = |e: String| format!("Couldn't turn this on: {e}");
        let line = command_line().map_err(|e| failed(e.to_string()))?;
        remove(APPROVED, &self.name); // or Windows would keep skipping it
        write(RUN, &self.name, &line).map_err(|e| failed(e.to_string()))?;
        self.stop();
        start(&[HELPER, FROM_APP]).map_err(|e| failed(e.to_string()))
    }

    pub fn turn_off(&self) {
        remove(RUN, &self.name);
        self.stop();
    }

    /// Called when the app opens with the switch on. The program may have been moved or updated since.
    /// Returns false if the user switched it off in Windows, which counts.
    pub fn keep(&self) -> bool {
        if switched_off(&self.name) {
            self.turn_off();
            return false;
        }
        let same = command_line().is_ok_and(|l| read(RUN, &self.name).as_deref() == Some(&l));
        if !same || !self.running() {
            let _ = self.turn_on();
        }
        true
    }
}

fn command_line() -> std::io::Result<String> {
    Ok(format!("\"{}\" {HELPER}", std::env::current_exe()?.display()))
}

/// Start this program again. Not from its own folder, which would keep that folder from being removed.
fn start(args: &[&str]) -> std::io::Result<()> {
    Command::new(std::env::current_exe()?).args(args).current_dir(std::env::temp_dir()).creation_flags(CREATE_NO_WINDOW).spawn().map(|_| ())
}

// ---------- registry, for this Windows user only ----------

pub fn read(key: &str, name: &str) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut size = std::mem::size_of_val(&buf) as u32;
    let r = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_SZ, null_mut(), buf.as_mut_ptr().cast(), &mut size)
    };
    (r == 0).then(|| String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]))
}

fn write(key: &str, name: &str, value: &str) -> std::io::Result<()> {
    let v = wide(value);
    let r = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide(name).as_ptr(), REG_SZ, v.as_ptr().cast(), (v.len() * 2) as u32) };
    if r == 0 { Ok(()) } else { Err(std::io::Error::from_raw_os_error(r as i32)) }
}

fn remove(key: &str, name: &str) {
    unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide(name).as_ptr()) };
}

/// Windows marks a switched-off program with an odd first byte.
fn switched_off(name: &str) -> bool {
    let mut buf = [0u8; 64];
    let mut size = buf.len() as u32;
    let r = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, wide(APPROVED).as_ptr(), wide(name).as_ptr(), RRF_RT_REG_BINARY, null_mut(), buf.as_mut_ptr().cast(), &mut size)
    };
    r == 0 && size > 0 && buf[0] & 1 == 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_second_game_counts() {
        assert!(is_second_game("Path of Exile 2"));
        assert!(!is_second_game("Path of Exile"));
        assert!(!is_second_game(""));
    }

    #[test]
    fn one_helper_that_notices_each_start_and_stops_when_asked() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
        static GAME: AtomicBool = AtomicBool::new(true);
        static OPENED: AtomicUsize = AtomicUsize::new(0);
        let ms = Duration::from_millis;
        let h = || Helper { name: String::new(), id: format!("stash-session-unit-{}", std::process::id()) };
        let watch = move || h().watch(true, ms(5), || GAME.load(SeqCst), || { OPENED.fetch_add(1, SeqCst); }).is_some();
        let set = |on| {
            GAME.store(on, SeqCst);
            std::thread::sleep(ms(200));
            OPENED.load(SeqCst)
        };
        assert!(!h().running());
        let first = std::thread::spawn(watch);
        assert_eq!(set(true), 0); // it was running already
        assert!(h().running());
        watch(); // a second one leaves at once
        assert_eq!((set(false), set(true), set(true), set(false), set(true)), (0, 1, 1, 1, 2));
        h().stop();
        first.join().unwrap();
        assert!(!h().running());
    }
}
