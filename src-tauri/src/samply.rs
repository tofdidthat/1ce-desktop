use reqwest::{Client, Response, Url};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{collections::HashMap, time::Duration};
use tauri::ipc::Response as IpcResponse;

pub(crate) const MAX_AUDIO: usize = 96 * 1024 * 1024;

pub(crate) struct Samply {
    http: Client,
    token: String,
    base: Url,
}

#[derive(Deserialize, Serialize)]
pub struct Project {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct Child {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    id: String,
    name: String,
    object: String,
    #[serde(default)]
    trashed: bool,
    duration: Option<f64>,
    time_created: Option<u64>,
    time_modified: Option<u64>,
    children: Option<Vec<Child>>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Track {
    pub id: String,
    pub group: String,
    pub name: String,
    pub path: String,
    pub parent_id: Option<String>,
    pub created: u64,
    pub modified: u64,
}

#[derive(Serialize)]
pub(crate) struct Folder {
    id: String,
    path: String,
}

#[derive(Serialize)]
pub struct Catalog {
    pub(crate) tracks: Vec<Track>,
    pub(crate) folders: Vec<Folder>,
}

impl Catalog {
    pub(crate) fn contains_folder(&self, folder: Option<&str>) -> bool {
        folder.is_none_or(|id| self.folders.iter().any(|entry| entry.id == id))
    }

    pub(crate) fn latest(&self, group: &str) -> Option<&Track> {
        self.tracks.iter().find(|track| track.group == group)
    }
}

fn catalog(nodes: Vec<Node>) -> Catalog {
    let by_id: HashMap<_, _> = nodes.iter().map(|node| (node.id.as_str(), node)).collect();
    let parents: HashMap<_, _> = nodes
        .iter()
        .flat_map(|node| {
            node.children
                .iter()
                .flatten()
                .map(|child| (child.id.as_str(), node.id.as_str()))
        })
        .collect();
    let mut tracks = Vec::new();
    let mut folders = Vec::new();
    for node in nodes.iter().filter(|node| !node.trashed) {
        let mut lineage = vec![node.name.as_str()];
        let mut parent = parents.get(node.id.as_str()).copied();
        let mut visible = true;
        let mut visited = vec![node.id.as_str()];
        while let Some(id) = parent {
            let Some(ancestor) = by_id.get(id) else {
                visible = false;
                break;
            };
            if ancestor.trashed || visited.contains(&id) {
                visible = false;
                break;
            }
            visited.push(id);
            lineage.push(ancestor.name.as_str());
            parent = parents.get(id).copied();
        }
        if !visible {
            continue;
        }
        lineage.reverse();
        let path = lineage.join(" / ");
        if node.object == "folder" {
            folders.push(Folder {
                id: node.id.clone(),
                path,
            });
        } else if node.object == "file" && node.duration.is_some_and(|value| value > 0.0) {
            let parent = parents.get(node.id.as_str()).and_then(|id| by_id.get(id));
            let stack = parent.filter(|item| item.object == "stack");
            let parent_id = if let Some(stack) = stack {
                parents.get(stack.id.as_str()).map(|id| (*id).to_owned())
            } else {
                parent.map(|item| item.id.clone())
            };
            tracks.push(Track {
                id: node.id.clone(),
                name: node.name.clone(),
                path,
                parent_id,
                group: stack.map_or_else(|| node.id.clone(), |item| item.id.clone()),
                created: node.time_created.unwrap_or(0),
                modified: node.time_modified.unwrap_or(0),
            });
        }
    }
    tracks.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.id.cmp(&b.id)));
    folders.sort_by(|a, b| a.path.cmp(&b.path));
    Catalog { tracks, folders }
}

fn safe_storage(url: &str) -> Result<Url, String> {
    let url = Url::parse(url).map_err(|_| "Samply returned an invalid storage URL")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url.host_str().is_some_and(|host| {
            host == "storage.googleapis.com" || host.ends_with(".storage.googleapis.com")
        })
    {
        return Err("Samply returned an unrecognized storage destination".into());
    }
    Ok(url)
}

fn id(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("Invalid Samply selection".into());
    }
    Ok(value)
}

async fn check(response: Result<Response, reqwest::Error>) -> Result<Response, String> {
    let response = response.map_err(|_| "Could not reach Samply or its audio storage")?;
    if !response.status().is_success() {
        return Err(format!(
            "Samply request failed (HTTP {})",
            response.status().as_u16()
        ));
    }
    Ok(response)
}

impl Samply {
    pub(crate) fn connect() -> Result<Self, String> {
        let token = std::env::var("SAMPLY_API_TOKEN")
            .ok()
            .filter(|token| !token.trim().is_empty())
            .ok_or(
                "Samply is not connected. Set SAMPLY_API_TOKEN for 1CE Desktop and reopen the app.",
            )?;
        let http = Client::builder()
            .timeout(Duration::from_secs(90))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Could not initialize the Samply connection")?;
        Ok(Self {
            http,
            token: token.trim().to_owned(),
            base: Url::parse("https://samply.app/api/v0/").unwrap(),
        })
    }

    async fn api<T: DeserializeOwned>(
        &self,
        path: &str,
        body: Option<serde_json::Value>,
    ) -> Result<T, String> {
        let url = self
            .base
            .join(path)
            .map_err(|_| "Invalid Samply endpoint")?;
        let req = match body {
            Some(body) => self.http.post(url).json(&body),
            None => self.http.get(url),
        };
        let mut response = check(req.bearer_auth(&self.token).send().await).await?;
        let limit = 16 * 1024 * 1024;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Samply response was interrupted")?
        {
            if bytes.len().saturating_add(chunk.len()) > limit {
                return Err("Samply response exceeds the project size limit".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| "Samply returned an unexpected response".into())
    }

    async fn projects(&self) -> Result<Vec<Project>, String> {
        self.api("projects", None).await
    }

    pub(crate) async fn catalog(&self, project: &str) -> Result<Catalog, String> {
        self.api(&format!("projects/{}/all", id(project)?), None)
            .await
            .map(catalog)
    }

    pub(crate) async fn rename(
        &self,
        project: &str,
        reviewed: &Track,
        title: &str,
    ) -> Result<(), String> {
        let fresh = self.catalog(project).await?;
        if fresh.latest(&reviewed.group) != Some(reviewed) {
            return Err("The latest Samply version changed. Review the beat again.".into());
        }
        let path = format!("projects/{}/files/{}", id(project)?, id(&reviewed.id)?);
        let current: Node = self.api(&path, None).await?;
        if current.name != reviewed.name
            || current.trashed
            || current.object != "file"
            || current.id != reviewed.id
        {
            return Err("The Samply file changed. Review the beat again.".into());
        }
        let result: Result<Node, _> = self
            .api(&path, Some(serde_json::json!({ "name": title })))
            .await;
        match result {
            Ok(updated) if updated.id == reviewed.id && updated.name == title => Ok(()),
            _ => {
                let confirmed: Result<Node, _> = self.api(&path, None).await;
                if confirmed
                    .is_ok_and(|node| node.id == reviewed.id && node.name == title && !node.trashed)
                {
                    return Ok(());
                }
                Err("Samply rename could not be confirmed. Refresh the catalog before another action.".into())
            }
        }
    }

    pub(crate) async fn upload(&self, request: Upload<'_>) -> Result<(), String> {
        let Upload {
            project,
            parent,
            filename,
            mime,
            bytes,
        } = request;
        let mut body = serde_json::json!({"name": filename, "mimeType": mime, "size": bytes.len()});
        if let Some(parent) = parent {
            body["parentid"] = serde_json::Value::String(id(parent)?.to_owned());
        }
        let ticket: Ticket = self
            .api(&format!("projects/{}/files", id(project)?), Some(body))
            .await?;
        let url = safe_storage(&ticket.url)?;
        if ticket.metadata.projectid != project || ticket.content_type != mime {
            return Err("Samply returned inconsistent upload metadata".into());
        }
        check(
            self.http
                .put(url)
                .header("Content-Type", ticket.content_type)
                .header("x-goog-meta-destination", ticket.metadata.destination)
                .header("x-goog-meta-projectid", ticket.metadata.projectid)
                .header("x-goog-meta-boxpath", ticket.metadata.boxpath)
                .body(bytes)
                .send()
                .await,
        )
        .await?;
        Ok(())
    }

    async fn audio(&self, project: &str, file: &str) -> Result<Vec<u8>, String> {
        let ticket: Download = self
            .api(
                &format!("projects/{}/files/{}/download", id(project)?, id(file)?),
                None,
            )
            .await?;
        let mut response = check(self.http.get(safe_storage(&ticket.url)?).send().await).await?;
        if response
            .content_length()
            .is_some_and(|size| size > MAX_AUDIO as u64)
        {
            return Err("This track exceeds the review player size limit".into());
        }
        let mut audio = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Audio download was interrupted")?
        {
            if audio.len().saturating_add(chunk.len()) > MAX_AUDIO {
                return Err("This track exceeds the review player size limit".into());
            }
            audio.extend_from_slice(&chunk);
        }
        Ok(audio)
    }
}

pub(crate) struct Upload<'a> {
    pub project: &'a str,
    pub parent: Option<&'a str>,
    pub filename: &'a str,
    pub mime: &'a str,
    pub bytes: Vec<u8>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ticket {
    url: String,
    content_type: String,
    metadata: UploadMetadata,
}

#[derive(Deserialize)]
struct UploadMetadata {
    destination: String,
    projectid: String,
    boxpath: String,
}

#[derive(Deserialize)]
struct Download {
    url: String,
}

#[tauri::command]
pub async fn samply_projects() -> Result<Vec<Project>, String> {
    Samply::connect()?.projects().await
}

#[tauri::command]
pub async fn samply_catalog(project: String) -> Result<Catalog, String> {
    Samply::connect()?.catalog(&project).await
}

#[tauri::command]
pub async fn play_samply_audio(project: String, file: String) -> Result<IpcResponse, String> {
    let api = Samply::connect()?;
    if !api
        .catalog(&project)
        .await?
        .tracks
        .iter()
        .any(|track| track.id == file)
    {
        return Err("This Samply track is no longer available".into());
    }
    Ok(IpcResponse::new(api.audio(&project, &file).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    fn api_fixture(
        rows: Vec<(&'static str, Option<serde_json::Value>, serde_json::Value)>,
    ) -> (Samply, std::thread::JoinHandle<()>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        let thread = std::thread::spawn(move || {
            for (expected, body, result) in rows {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert_eq!(line.trim_end(), expected);
                let mut length = 0;
                let mut auth = false;
                loop {
                    line.clear();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    let header = line.to_ascii_lowercase();
                    if let Some(size) = header.strip_prefix("content-length:") {
                        length = size.trim().parse().unwrap();
                    }
                    if header.trim() == "authorization: bearer fake-fixture-token" {
                        auth = true;
                    }
                }
                assert!(auth);
                let mut content = vec![0; length];
                reader.read_exact(&mut content).unwrap();
                if let Some(expected) = body {
                    assert_eq!(
                        serde_json::from_slice::<serde_json::Value>(&content).unwrap(),
                        expected
                    );
                } else {
                    assert!(content.is_empty());
                }
                let reply = result.to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", reply.len(), reply).unwrap();
            }
        });
        let api = Samply {
            http: Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
            token: "fake-fixture-token".into(),
            base: Url::parse(&format!("http://{address}/api/v0/")).unwrap(),
        };
        (api, thread)
    }

    #[test]
    fn requests_rename_for_only_the_reviewed_samply_version() {
        use serde_json::json;
        let old = json!({"id":"current", "name":"Dawn 140 E", "object":"file", "duration":4, "timeCreated":2});
        let renamed = json!({"id":"current", "name":"Daybreak 140 E", "object":"file", "duration":4, "timeCreated":2});
        let (api, server) = api_fixture(vec![
            ("GET /api/v0/projects/beat/all HTTP/1.1", None, json!([old])),
            (
                "GET /api/v0/projects/beat/files/current HTTP/1.1",
                None,
                old.clone(),
            ),
            (
                "POST /api/v0/projects/beat/files/current HTTP/1.1",
                Some(json!({"name":"Daybreak 140 E"})),
                renamed,
            ),
        ]);
        tauri::async_runtime::block_on(api.rename(
            "beat",
            &Track {
                id: "current".into(),
                group: "current".into(),
                name: "Dawn 140 E".into(),
                path: "Dawn 140 E".into(),
                parent_id: None,
                created: 2,
                modified: 0,
            },
            "Daybreak 140 E",
        ))
        .unwrap();
        server.join().unwrap();
    }

    #[test]
    fn requests_upload_ticket_for_selected_folder_and_blocks_untrusted_storage() {
        use serde_json::json;
        let (api, server) = api_fixture(vec![(
            "POST /api/v0/projects/beat/files HTTP/1.1",
            Some(json!({
                "name":"Dawn.mp3", "mimeType":"audio/mpeg", "size":3, "parentid":"folder"
            })),
            json!({
                "url":"https://not-google.invalid/storage", "contentType":"audio/mpeg",
                "metadata":{"destination":"demo", "projectid":"beat", "boxpath":"demo"}
            }),
        )]);
        let error = tauri::async_runtime::block_on(api.upload(Upload {
            project: "beat",
            parent: Some("folder"),
            filename: "Dawn.mp3",
            mime: "audio/mpeg",
            bytes: vec![1, 2, 3],
        }))
        .unwrap_err();
        assert!(error.contains("unrecognized storage destination"));
        server.join().unwrap();
    }

    #[test]
    fn catalog_resolves_latest_version_and_ignores_trashed_ancestors() {
        let items = serde_json::from_value(serde_json::json!([
            {"id":"parent", "name":"Beats", "object":"folder", "children":[{"id":"stack"}]},
            {"id":"stack", "name":"Dawn", "object":"stack", "children":[{"id":"new"},{"id":"old"}]},
            {"id":"old", "name":"dawn", "object":"file", "duration":3.5, "timeCreated":1, "timeModified":3},
            {"id":"new", "name":"Dawn v2", "object":"file", "duration":3.0, "timeCreated":2},
            {"id":"trash", "name":"Trash", "object":"folder", "trashed":true, "children":[{"id":"hidden"}]},
            {"id":"hidden", "name":"Private", "object":"file", "duration":4}
        ])).unwrap();
        let result = catalog(items);
        assert_eq!(result.tracks.len(), 2);
        let latest = result.latest("stack").unwrap();
        assert_eq!(latest.id, "new");
        assert_eq!(latest.parent_id.as_deref(), Some("parent"));
        assert_eq!(latest.path, "Beats / Dawn / Dawn v2");
        assert!(!result.contains_folder(Some("trash")));
    }

    #[test]
    fn storage_urls_cannot_receive_bytes_on_other_hosts() {
        assert!(safe_storage("https://storage.googleapis.com/bucket/file?secret=token").is_ok());
        assert!(safe_storage("https://bucket.storage.googleapis.com/file").is_ok());
        for url in [
            "http://storage.googleapis.com/file",
            "https://storage.googleapis.com.example.org/file",
            "https://storage.googleapis.com@localhost/file",
            "https://a:secret@storage.googleapis.com/file",
            "https://storage.googleapis.com:8443/file",
        ] {
            assert!(safe_storage(url).is_err());
        }
    }
}
