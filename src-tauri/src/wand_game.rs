use tauri::{AppHandle, WebviewWindow};

#[tauri::command]
pub async fn open_wand_game(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return mac::open(app, window);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, window);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub async fn wand_game_ready(window: WebviewWindow, session_id: u64) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || mac::ready(window, session_id))
        .await
        .map_err(|_| "unavailable".to_string())?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, session_id);
        Err("unsupported".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use crate::{macos_window, AppState};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

    const LABEL: &str = "wand-game";
    type ScreenFrame = (f64, f64, f64, f64);

    struct Session {
        id: u64,
        frame: ScreenFrame,
        hides_pet: bool,
    }

    static SESSION: Mutex<Option<Session>> = Mutex::new(None);
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);

    fn pet_can_play(app: &AppHandle) -> bool {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().unwrap();
        settings.render_mode == "3d"
            && settings.cat_breed == "black"
            && !crate::should_hide_desktop_pet(&settings)
            && !state.paused_guard.load(Ordering::Acquire)
            && !state.fishing_active.load(Ordering::Acquire)
            && !state.treat_active.load(Ordering::Acquire)
            && !state.dragging.load(Ordering::Acquire)
            && !crate::APP_SHUTTING_DOWN.load(Ordering::Acquire)
    }

    fn finish(app: &AppHandle, id: u64) {
        let Some(session) = ({
            let mut active = SESSION.lock().unwrap();
            if active.as_ref().map(|session| session.id) == Some(id) {
                active.take()
            } else {
                None
            }
        }) else {
            return;
        };
        if session.hides_pet && !crate::APP_SHUTTING_DOWN.load(Ordering::Acquire) {
            let state = app.state::<AppState>();
            let should_show = !state.paused_guard.load(Ordering::Acquire)
                && !crate::should_hide_desktop_pet(&state.settings.lock().unwrap());
            if should_show {
                crate::set_pet_visible(app, true);
            }
        }
    }

    pub(super) fn open(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
        if window.label() != "menu" || !pet_can_play(&app) {
            return Err("unavailable".into());
        }
        let main = app.get_webview_window("main").ok_or("unavailable")?;
        if !main.is_visible().unwrap_or(false) {
            return Err("unavailable".into());
        }
        let pet = macos_window::drag_snapshot(&app).ok_or("unavailable")?;
        let px = pet.origin_x + pet.width * 0.5;
        let py = pet.origin_y + pet.height * 0.5;
        let bounds: Vec<_> = pet
            .screens
            .iter()
            .map(|s| (s.frame, s.visible_frame))
            .collect();
        let frame = crate::macos_active_visible_frame(&bounds, px, py)
            .or_else(|| bounds.first().map(|(_, visible)| *visible))
            .ok_or("unavailable")?;
        let (x, y, width, height) = frame;
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        {
            let mut active = SESSION.lock().unwrap();
            if active.is_some() {
                return Err("busy".into());
            }
            *active = Some(Session {
                id,
                frame,
                hides_pet: false,
            });
        }

        let launch = serde_json::json!({
            "sessionId": id,
            "x": px - x,
            "y": y + height - py,
            "size": pet.width.min(pet.height).clamp(104.0, 290.0),
        });
        let overlay = match WebviewWindowBuilder::new(
            &app,
            LABEL,
            WebviewUrl::App("wand-game.html".into()),
        )
            .title("当当 · 逗猫棒")
            .initialization_script(format!("window.__kuroWandLaunch = {launch};"))
            .inner_size(width, height)
            .position(x, pet.primary_height - y - height)
            .decorations(false)
            .resizable(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false)
            .build()
        {
            Ok(overlay) => overlay,
            Err(error) => {
                finish(&app, id);
                eprintln!("[kurocat] wand game window: {error}");
                return Err("unavailable".into());
            }
        };
        let app_on_event = app.clone();
        let appeared = Arc::new(AtomicBool::new(false));
        overlay.on_window_event(move |event| match event {
            WindowEvent::Focused(true) => appeared.store(true, Ordering::Release),
            WindowEvent::Focused(false) if appeared.load(Ordering::Acquire) => {
                let app = app_on_event.clone();
                let handle = app.clone();
                let _ = handle.run_on_main_thread(move || {
                    if SESSION.lock().unwrap().as_ref().map(|s| s.id) == Some(id) {
                        if let Some(window) = app.get_webview_window(LABEL) {
                            let _ = window.close();
                        }
                    }
                });
            }
            WindowEvent::Destroyed => finish(&app_on_event, id),
            _ => {}
        });
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(10));
            let handle = app.clone();
            let _ = handle.run_on_main_thread(move || {
                let pending = SESSION
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|s| s.id == id && !s.hides_pet);
                if pending {
                    let _ = app.emit_to("menu", "kuro-wand-failed", ());
                    let _ = overlay.close();
                }
            });
        });
        Ok(())
    }

    pub(super) fn ready(window: WebviewWindow, id: u64) -> Result<(), String> {
        if window.label() != LABEL {
            return Err("unavailable".into());
        }
        let app = window.app_handle().clone();
        let handle = app.clone();
        macos_window::run_on_main_sync(&handle, move |mtm| {
            if !pet_can_play(&app) {
                return Err("unavailable".into());
            }
            let frame = {
                let mut active = SESSION.lock().unwrap();
                let session = active.as_mut().filter(|s| s.id == id).ok_or("unavailable")?;
                if session.hides_pet {
                    return Ok(());
                }
                session.hides_pet = true;
                session.frame
            };
            crate::close_context_menu_inner(&app);
            crate::set_pet_visible(&app, false);
            if !macos_window::show_wand_window(&window, mtm, frame) {
                finish(&app, id);
                return Err("unavailable".into());
            }
            Ok(())
        })
        .ok_or_else(|| "unavailable".to_string())?
    }
}
