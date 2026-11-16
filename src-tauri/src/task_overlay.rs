use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const TASK_OVERLAY: &str = "task-overlay";
const COLLAPSED_WIDTH: f64 = 52.0;
const COLLAPSED_HEIGHT: f64 = 12.0;
const EXPANDED_WIDTH: f64 = 280.0;
const MIN_EXPANDED_HEIGHT: f64 = 90.0;
const MAX_EXPANDED_HEIGHT: f64 = 390.0;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Anchor {
    monitor_x: i32,
    monitor_y: i32,
    fraction: f64,
}

struct Placement {
    anchor: Option<Anchor>,
    drag_origin: Option<(f64, f64)>,
    expanded: bool,
    height: f64,
}

pub struct TaskOverlayState {
    placement: Mutex<Placement>,
    path: PathBuf,
}

pub fn setup(app: &AppHandle) -> Result<(), String> {
    let directory = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let path = directory.join("task-overlay.json");
    let anchor = fs::read(&path).ok().and_then(|bytes| serde_json::from_slice::<Anchor>(&bytes).ok())
        .filter(|anchor| anchor.fraction.is_finite() && (0.0..=1.0).contains(&anchor.fraction));
    app.manage(TaskOverlayState {
        placement: Mutex::new(Placement { anchor, drag_origin: None, expanded: false, height: 330.0 }),
        path,
    });
    let window = WebviewWindowBuilder::new(app, TASK_OVERLAY, WebviewUrl::App("index.html?view=tasks".into()))
        .title("1CE Tasks")
        .inner_size(COLLAPSED_WIDTH, COLLAPSED_HEIGHT)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focusable(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|error| error.to_string())?;
    let target = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = show_collapsed(target.app_handle());
        }
    });
    place_and_show(app)
}

fn task_overlay_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(TASK_OVERLAY).ok_or_else(|| "Tasks tray window is unavailable".into())
}

fn place_and_show(app: &AppHandle) -> Result<(), String> {
    let window = task_overlay_window(app)?;
    let state = app.state::<TaskOverlayState>();
    let mut placement = state.placement.lock().map_err(|error| error.to_string())?;
    let monitors = app.available_monitors().map_err(|error| error.to_string())?;
    let cursor = app.cursor_position().ok();
    let monitor = placement.anchor.as_ref().and_then(|anchor| monitors.iter().find(|monitor| {
        monitor.position().x == anchor.monitor_x && monitor.position().y == anchor.monitor_y
    })).or_else(|| {
        cursor.and_then(|point| monitors.iter().find(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            point.x >= position.x as f64 && point.x < (position.x + size.width as i32) as f64
                && point.y >= position.y as f64 && point.y < (position.y + size.height as i32) as f64
        }))
    }).or_else(|| monitors.first()).ok_or("No display is available for Tasks")?;
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = if placement.expanded { EXPANDED_WIDTH } else { COLLAPSED_WIDTH }
        .min(work.size.width as f64 / scale);
    let height = if placement.expanded { placement.height } else { COLLAPSED_HEIGHT }
        .min(work.size.height as f64 / scale);
    let width_px = (width * scale).round() as i32;
    let fraction = placement.anchor.as_ref().map_or(0.5, |anchor| anchor.fraction);
    // Reserve the expanded width while collapsed, so opening never shifts the center.
    let half_panel = (EXPANDED_WIDTH * scale / 2.0).min(work.size.width as f64 / 2.0);
    let center = (work.position.x as f64 + work.size.width as f64 * fraction)
        .clamp(work.position.x as f64 + half_panel, work.position.x as f64 + work.size.width as f64 - half_panel);
    placement.anchor = Some(Anchor {
        monitor_x: monitor.position().x,
        monitor_y: monitor.position().y,
        fraction: (center - work.position.x as f64) / work.size.width.max(1) as f64,
    });
    window.set_size(LogicalSize::new(width, height)).map_err(|error| error.to_string())?;
    window.set_position(PhysicalPosition::new((center - width_px as f64 / 2.0).round() as i32, work.position.y))
        .map_err(|error| error.to_string())?;
    // Hover and notifications never explicitly request focus. Typing can focus by user click.
    window.show().map_err(|error| error.to_string())
}

pub fn show_collapsed(app: &AppHandle) -> Result<(), String> {
    {
        let state = app.state::<TaskOverlayState>();
        let mut placement = state.placement.lock().map_err(|error| error.to_string())?;
        placement.expanded = false;
    }
    use tauri::Emitter;
    task_overlay_window(app)?.emit("task-overlay-collapsed", ()).map_err(|error| error.to_string())?;
    place_and_show(app)
}

#[tauri::command]
pub fn task_overlay_set_expanded(app: AppHandle, expanded: bool, height: Option<f64>) -> Result<(), String> {
    {
        let state = app.state::<TaskOverlayState>();
        let mut placement = state.placement.lock().map_err(|error| error.to_string())?;
        placement.expanded = expanded;
        if let Some(height) = height.filter(|value| value.is_finite()) {
            placement.height = height.clamp(MIN_EXPANDED_HEIGHT, MAX_EXPANDED_HEIGHT);
        }
    }
    place_and_show(&app)
}

#[tauri::command]
pub fn task_overlay_drag(app: AppHandle, phase: String) -> Result<(), String> {
    let cursor = app.cursor_position().map_err(|error| error.to_string())?;
    let state = app.state::<TaskOverlayState>();
    {
        let mut placement = state.placement.lock().map_err(|error| error.to_string())?;
        let anchor = placement.anchor.clone().ok_or("Tasks position is unavailable")?;
        let monitor = app.available_monitors().map_err(|error| error.to_string())?.into_iter()
            .find(|monitor| monitor.position().x == anchor.monitor_x && monitor.position().y == anchor.monitor_y)
            .ok_or("Tasks display is unavailable")?;
        let work = monitor.work_area();
        match phase.as_str() {
            "start" => placement.drag_origin = Some((cursor.x, anchor.fraction)),
            "move" | "end" => {
                if let Some((start_x, start_fraction)) = placement.drag_origin {
                    placement.anchor = Some(Anchor { fraction: (start_fraction + (cursor.x - start_x) / work.size.width.max(1) as f64).clamp(0.0, 1.0), ..anchor });
                }
                if phase == "end" { placement.drag_origin = None; }
            }
            _ => return Err("Unsupported Tasks drag action".into()),
        }
    }
    place_and_show(&app)?;
    if phase == "end" {
        let placement = state.placement.lock().map_err(|error| error.to_string())?;
        if let Some(anchor) = &placement.anchor {
            let bytes = serde_json::to_vec(anchor).map_err(|error| error.to_string())?;
            let temporary = state.path.with_extension("json.tmp");
            fs::write(&temporary, bytes).map_err(|error| error.to_string())?;
            fs::rename(&temporary, &state.path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}
