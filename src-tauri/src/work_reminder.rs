use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const BREAK_AFTER: Duration = Duration::from_secs(25 * 60);
const MAX_IDLE: Duration = Duration::from_secs(3 * 60);
const SAMPLE_INTERVAL: Duration = Duration::from_secs(1);

struct WorkSession {
    started_at: Duration,
    last_activity_at: Duration,
    reminded: bool,
}

impl WorkSession {
    fn observe(current: &mut Option<Self>, now: Duration, idle: Duration) -> Option<&mut Self> {
        let Some(activity_at) = now.checked_sub(idle).filter(|_| idle <= MAX_IDLE) else {
            *current = None;
            return None;
        };

        let session = current.get_or_insert(Self {
            started_at: activity_at,
            last_activity_at: activity_at,
            reminded: false,
        });
        // A new input can arrive just after the cutoff between two samples.
        if activity_at.saturating_sub(session.last_activity_at) > MAX_IDLE {
            session.started_at = activity_at;
            session.reminded = false;
        }
        session.last_activity_at = session.last_activity_at.max(activity_at);
        Some(session)
    }

    fn reminder_due(&self, now: Duration) -> bool {
        !self.reminded && now.saturating_sub(self.started_at) >= BREAK_AFTER
    }
}

pub(crate) fn start(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("dangdang-work-reminder".to_owned())
        .spawn(move || {
            let mut started_at = Instant::now();
            let mut current = None;
            loop {
                std::thread::sleep(SAMPLE_INTERVAL);
                let Some(idle) = crate::input_hook::work_activity_idle() else {
                    current = None;
                    started_at = Instant::now();
                    continue;
                };
                let now = started_at.elapsed();
                let Some(session) = WorkSession::observe(&mut current, now, idle) else {
                    continue;
                };
                if session.reminder_due(now)
                    && !crate::input_hook::input_reactions_suspended()
                    && crate::is_pet_visible(&app)
                    && app.emit_to("main", "kuro-work-break-reminder", ()).is_ok()
                {
                    session.reminded = true;
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(session: &mut Option<WorkSession>, now: u64, idle: u64) -> bool {
        let now = Duration::from_secs(now);
        WorkSession::observe(session, now, Duration::from_secs(idle))
            .is_some_and(|session| session.reminder_due(now))
    }

    #[test]
    fn reminds_once_after_25_minutes_with_short_gaps() {
        let mut session = None;
        for now in (1..=1501).step_by(150) {
            assert_eq!(sample(&mut session, now, 0), now == 1501);
        }
        session.as_mut().unwrap().reminded = true;
        assert!(!sample(&mut session, 1600, 0));
        assert!(!sample(&mut session, 1700, 0));
    }

    #[test]
    fn ignores_activity_before_startup_and_resets_after_idle() {
        let mut session = None;
        assert!(!sample(&mut session, 1, 2));
        assert!(session.is_none());
        assert!(!sample(&mut session, 10, 0));
        assert!(!sample(&mut session, 190, 180));
        assert!(session.is_some());
        assert!(!sample(&mut session, 191, 181));
        assert!(session.is_none());
        for now in (200..=1700).step_by(150) {
            assert_eq!(sample(&mut session, now, 0), now == 1700);
        }
    }

    #[test]
    fn a_gap_between_samples_starts_a_new_session() {
        let mut session = None;
        for now in (10..=1510).step_by(150) {
            sample(&mut session, now, 0);
        }
        session.as_mut().unwrap().reminded = true;
        assert!(!sample(&mut session, 1690, 180));
        assert!(!sample(&mut session, 1692, 0));
        assert_eq!(
            session.as_ref().unwrap().started_at,
            Duration::from_secs(1692)
        );
        assert!(!session.unwrap().reminded);
    }

    #[test]
    fn a_reminder_can_wait_for_the_pet_to_be_visible_during_the_same_session() {
        let mut session = None;
        for now in (0..1500).step_by(150) {
            sample(&mut session, now, 0);
        }
        assert!(sample(&mut session, 1500, 0));
        assert!(sample(&mut session, 1530, 30));
        assert!(!sample(&mut session, 1681, 181));
    }
}
