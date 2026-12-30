//! This computer's clock: the game's log and your days are in local time.

use windows_sys::Win32::Foundation::{FILETIME, SYSTEMTIME};
use windows_sys::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToFileTime, SystemTimeToTzSpecificLocalTime, TzSpecificLocalTimeToSystemTime};

/// Windows counts 100 ns steps from 1601.
const EPOCH: u64 = 11_644_473_600_000;

/// Year, month, day, hour, minute, second to milliseconds since 1970.
pub fn from_local(t: [u16; 6]) -> Option<u64> {
    let local = SYSTEMTIME { wYear: t[0], wMonth: t[1], wDay: t[2], wHour: t[3], wMinute: t[4], wSecond: t[5], wDayOfWeek: 0, wMilliseconds: 0 };
    let (mut utc, mut f) = (local, FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 });
    let ok = unsafe { TzSpecificLocalTimeToSystemTime(std::ptr::null(), &local, &mut utc) != 0 && SystemTimeToFileTime(&utc, &mut f) != 0 };
    (((f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64) / 10_000).checked_sub(EPOCH).filter(|_| ok)
}

/// The date where you are, like 20261229.
pub fn day(ms: u64) -> u32 {
    let steps = (ms + EPOCH) * 10_000;
    let f = FILETIME { dwLowDateTime: steps as u32, dwHighDateTime: (steps >> 32) as u32 };
    let mut utc = SYSTEMTIME { wYear: 0, wMonth: 0, wDay: 0, wHour: 0, wMinute: 0, wSecond: 0, wDayOfWeek: 0, wMilliseconds: 0 };
    let mut local = utc;
    unsafe {
        FileTimeToSystemTime(&f, &mut utc);
        SystemTimeToTzSpecificLocalTime(std::ptr::null(), &utc, &mut local);
    }
    local.wYear as u32 * 10_000 + local.wMonth as u32 * 100 + local.wDay as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn there_and_back() {
        for t in [[2026, 12, 29, 0, 0, 0], [2026, 7, 1, 23, 59, 59]] {
            let ms = from_local(t).unwrap();
            assert_eq!(day(ms), t[0] as u32 * 10_000 + t[1] as u32 * 100 + t[2] as u32);
        }
        assert_eq!(from_local([2026, 12, 29, 12, 0, 1]).unwrap() - from_local([2026, 12, 28, 12, 0, 0]).unwrap(), 86_401_000);
        assert_eq!(from_local([2026, 13, 1, 0, 0, 0]), None);
    }
}
