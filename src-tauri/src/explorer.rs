use serde::Serialize;
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, Manager, State};

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ExplorerAction {
    Export,
    Upload,
}

#[derive(Serialize)]
pub(crate) struct ExplorerRequest {
    action: ExplorerAction,
    path: String,
}

#[derive(Default)]
pub(crate) struct ExplorerState(Mutex<VecDeque<ExplorerRequest>>);

fn parse_request(mut args: impl Iterator<Item = String>) -> Option<ExplorerRequest> {
    let action = match args.next()?.as_str() {
        "--explorer-export" => ExplorerAction::Export,
        "--explorer-upload" => ExplorerAction::Upload,
        _ => return None,
    };
    let path = args.next()?;
    if args.next().is_some() || !Path::new(&path).is_absolute() {
        return None;
    }
    Some(ExplorerRequest { action, path })
}

pub(crate) fn submit(app: &tauri::AppHandle, args: impl Iterator<Item = String>) {
    let (Some(request), Some(state)) = (parse_request(args), app.try_state::<ExplorerState>())
    else {
        return;
    };
    if let Ok(mut queue) = state.0.lock() {
        if queue.len() < 250 {
            queue.push_back(request);
        }
    }
    let _ = app.emit_to("main", "explorer-request", ());
}

#[tauri::command]
pub(crate) fn take_explorer_requests(
    state: State<ExplorerState>,
) -> Result<Vec<ExplorerRequest>, String> {
    let mut pending = state.0.lock().map_err(|_| "Explorer queue unavailable")?;
    Ok(pending.drain(..).collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExplorerSelection {
    folder: PathBuf,
    project: String,
    audio: Option<PathBuf>,
}

#[tauri::command]
pub(crate) fn resolve_explorer_selection(path: String) -> Result<ExplorerSelection, String> {
    resolve(Path::new(&path))
}

fn resolve(path: &Path) -> Result<ExplorerSelection, String> {
    let selected = if path.is_dir() {
        None
    } else if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("flp"))
    {
        Some(crate::render::regular_path(path, false)?)
    } else {
        return Err("Choose an FL Studio project or a beat folder.".into());
    };
    let folder = match &selected {
        Some(file) => file.parent().ok_or("Project folder not found")?,
        None => path,
    };
    let folder = crate::render::regular_path(folder, true)?;
    let scan = crate::scanner::inspect_folder(&folder, crate::naming::DEFAULT_TEMPLATE);
    let project = scan.project_file.ok_or(scan.detail)?;
    if let Some(file) = selected {
        if file != crate::render::regular_path(&folder.join(&project), false)? {
            return Err(format!("This folder is set to use {project}. Select that FLP or put the intended project in its own beat folder."));
        }
    }
    let project_path = folder.join(&project);
    let audio = ["mp3", "wav"]
        .into_iter()
        .find_map(|ext| crate::render::regular_path(&project_path.with_extension(ext), false).ok());
    Ok(ExplorerSelection {
        folder,
        project,
        audio,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn both_verbs_accept_a_single_absolute_path() {
        let folder = tempfile::tempdir().unwrap();
        let project = folder.path().join("Fixture with spaces.FLP");
        for (flag, path) in [
            ("--explorer-upload", folder.path()),
            ("--explorer-export", project.as_path()),
        ] {
            let args = [flag.into(), path.to_string_lossy().into_owned()];
            assert!(parse_request(args.into_iter()).is_some());
            assert!(parse_request([flag.into(), "local.flp".into()].into_iter()).is_none());
        }
    }

    #[test]
    fn file_and_folder_resolve_the_same_beat_without_changing_it() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("Fixture with spaces");
        fs::create_dir(&folder).unwrap();
        let file = folder.join("Fixture.FLP");
        let audio = folder.join("Fixture.mp3");
        fs::write(&file, b"fixture").unwrap();
        fs::write(&audio, b"audio").unwrap();
        assert_eq!(resolve(&file).unwrap().project, "Fixture.FLP");
        let from_folder = resolve(&folder.join(".")).unwrap();
        assert_eq!(from_folder.project, "Fixture.FLP");
        assert_eq!(from_folder.audio, Some(fs::canonicalize(&audio).unwrap()));
        assert!(resolve(&audio).is_err());
        assert_eq!(fs::read(file).unwrap(), b"fixture");
    }
}
