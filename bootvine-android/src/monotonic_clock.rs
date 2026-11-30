use std::time::Duration;

use rustix::time::{ClockId, clock_gettime};

#[must_use]
pub fn monotonic_now() -> Duration {
    let timespec = clock_gettime(ClockId::Monotonic);
    let seconds = u64::try_from(timespec.tv_sec).expect("CLOCK_MONOTONIC seconds are non-negative");
    let nanoseconds =
        u32::try_from(timespec.tv_nsec).expect("CLOCK_MONOTONIC nanoseconds fit in u32");
    Duration::new(seconds, nanoseconds)
}
