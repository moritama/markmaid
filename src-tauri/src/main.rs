// リリース版の Windows で、余分なコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod folders;
mod paths;

use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

/// 画像の上限（20 MB = 20 * 1024 * 1024 バイト）
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const OPEN_FILES_EVENT: &str = "markmaid://open-files";

/// 画面が取りに来るまで、開くファイルを貯めておく（画面の準備の前に届いた分を落とさない）
#[derive(Default)]
struct PendingFiles(Mutex<Vec<String>>);

/// 開けるファイルなら fs プラグインの範囲に 1 件だけ許可し、貯めて画面に知らせる
fn queue_open<R: tauri::Runtime>(app: &tauri::AppHandle<R>, path: PathBuf) {
    if !paths::is_openable_file(&path) {
        return;
    }
    if app.fs_scope().allow_file(&path).is_err() {
        return;
    }
    let Some(text) = path.to_str() else {
        return;
    };
    if let Ok(mut list) = app.state::<PendingFiles>().0.lock() {
        list.push(text.to_string());
    }
    let _ = app.emit(OPEN_FILES_EVENT, ());
}

#[tauri::command]
fn take_opened_files(state: tauri::State<'_, PendingFiles>) -> Vec<String> {
    state
        .0
        .lock()
        .map(|mut l| std::mem::take(&mut *l))
        .unwrap_or_default()
}

/// 開くことを許した文書（fs プラグインの範囲にある）と同じフォルダより下の画像だけを読む
#[tauri::command]
async fn read_image(
    app: tauri::AppHandle,
    document: String,
    relative: String,
) -> Result<tauri::ipc::Response, String> {
    let document = PathBuf::from(document);
    if !app.fs_scope().is_allowed(&document) {
        return Err("開いていない文書です".into());
    }
    let path = paths::resolve_image(&document, &relative).ok_or("画像がありません")?;
    let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("20 MB を超える画像は出しません".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// 開くことを許したファイル（fs プラグインの範囲）だけに答える
#[tauri::command]
async fn file_key(app: tauri::AppHandle, path: String) -> Option<String> {
    let path = PathBuf::from(path);
    if !app.fs_scope().is_allowed(&path) {
        return None;
    }
    paths::file_key(&path)
}

const FOLDER_FILE: &str = "folder.json";

/// 画面に返すフォルダ情報
#[derive(serde::Serialize)]
struct FolderInfo {
    id: u64,
    name: String,
}

/// 画面に返す一覧の 1 項目
#[derive(serde::Serialize)]
struct FolderEntryDto {
    name: String,
    relative: String,
    path: String,
    kind: &'static str,
}

/// 画面に返すフォルダ一覧の結果
#[derive(serde::Serialize)]
struct FolderListing {
    entries: Vec<FolderEntryDto>,
    truncated: bool,
}

fn folder_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FOLDER_FILE))
}

/// 開いたフォルダを覚え、画面に返す形にする。パスが UTF-8 でなければ None
fn open_folder(app: &tauri::AppHandle, root: PathBuf) -> Option<FolderInfo> {
    root.to_str()?;
    let name = folders::folder_name(&root);
    let id = app.state::<folders::OpenFolder>().open(root);
    Some(FolderInfo { id, name })
}

/// OS のダイアログでフォルダを選び、設定ファイルへ保存して開く
#[tauri::command]
async fn choose_folder(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<FolderInfo>, String> {
    let Some(picked) = app.dialog().file().set_parent(&window).blocking_pick_folder() else {
        return Ok(None);
    };
    let root = picked.simplified().into_path().map_err(|e| e.to_string())?;
    let Some(text) = root.to_str().map(str::to_string) else {
        return Err("このフォルダは開けません".into());
    };
    if let Some(file) = folder_file(&app) {
        if let Some(parent) = file.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let payload = serde_json::json!({ "path": text }).to_string();
        let _ = std::fs::write(&file, payload);
    }
    open_folder(&app, root)
        .map(Some)
        .ok_or_else(|| "このフォルダは開けません".into())
}

/// 前回開いていたフォルダを設定ファイルから復元する
#[tauri::command]
async fn restore_folder(app: tauri::AppHandle) -> Option<FolderInfo> {
    let file = folder_file(&app)?;
    let raw = std::fs::read_to_string(file).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let text = value.get("path")?.as_str()?;
    let root = PathBuf::from(text);
    if !root.is_absolute() || !root.is_dir() {
        return None;
    }
    open_folder(&app, root)
}

/// 指定されたフォルダの 1 段分の一覧を返す
#[tauri::command]
async fn list_folder(
    app: tauri::AppHandle,
    id: u64,
    relative: String,
) -> Result<FolderListing, String> {
    let root = app.state::<folders::OpenFolder>().root(id)?;
    let (list, truncated) = folders::list_folder(&root, &relative)?;
    let entries = list
        .into_iter()
        .filter_map(|entry| {
            let path = entry.path.to_str()?.to_string();
            Some(FolderEntryDto {
                name: entry.name,
                relative: entry.relative,
                path,
                kind: if entry.is_dir { "folder" } else { "file" },
            })
        })
        .collect();
    Ok(FolderListing { entries, truncated })
}

/// 開けるファイルであることを確かめた上で、1 件だけ fs スコープに許可してパスを返す
#[tauri::command]
async fn allow_folder_file(
    app: tauri::AppHandle,
    id: u64,
    relative: String,
) -> Result<String, String> {
    let root = app.state::<folders::OpenFolder>().root(id)?;
    let path = folders::resolve_file(&root, &relative).ok_or("開けないファイルです")?;
    let text = path.to_str().ok_or("開けないファイルです")?.to_string();
    app.fs_scope().allow_file(&path).map_err(|e| e.to_string())?;
    Ok(text)
}

fn main() {
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        show_webview2_missing();
        std::process::exit(1);
    }

    let builder = tauri::Builder::default();
    // 2 つ目の起動は、ここで 1 つ目に引数を渡して終わる。ほかのプラグインより先に登録する
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let args: Vec<std::ffi::OsString> = args.into_iter().map(Into::into).collect();
        for path in paths::files_from_args(&args, std::path::Path::new(&cwd)) {
            queue_open(app, path);
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PendingFiles::default())
        .manage(folders::OpenFolder::default())
        .invoke_handler(tauri::generate_handler![
            read_image,
            take_opened_files,
            file_key,
            choose_folder,
            restore_folder,
            list_folder,
            allow_folder_file
        ])
        .setup(|app| {
            // 相対パスは今のフォルダから見る。canonicalize は Windows で \\?\ になるため使わない
            let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            for path in paths::files_from_args(&args, &cwd) {
                queue_open(app.handle(), path);
            }
            Ok(())
        })
        // scopeDroppedPaths が false なので、落とされたものは自分で 1 件ずつ許可する（H5）
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths: dropped, .. }) = event {
                for path in dropped {
                    if paths::is_openable_file(path) {
                        let _ = window.fs_scope().allow_file(path);
                    }
                }
            }
        });

    // macOS の既定の「終了」は、閉じる前の確かめを通らずに終わる。
    // 「タブを閉じる」（Cmd+W）を画面へ送り、終了は「窓を閉じる」操作として受ける
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos_menu).on_menu_event(|app, event| {
        if event.id() == QUIT_ID {
            request_quit(app);
        } else if event.id() == CLOSE_TAB_ID {
            let _ = app.emit(CLOSE_TAB_EVENT, ());
        }
    });

    let app = builder
        .build(tauri::generate_context!())
        .expect("アプリを起動できませんでした");
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    queue_open(app, path);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

#[cfg(target_os = "macos")]
const QUIT_ID: &str = "markmaid-quit";
#[cfg(target_os = "macos")]
const CLOSE_TAB_ID: &str = "markmaid-close-tab";
#[cfg(target_os = "macos")]
const CLOSE_TAB_EVENT: &str = "markmaid://close-tab";

/// 既定のメニューと同じ項目で、終了だけを自分の項目にしたもの
#[cfg(target_os = "macos")]
fn macos_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let quit = MenuItem::with_id(app, QUIT_ID, "Markmaid を終了", true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        "Markmaid",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let close_tab = MenuItem::with_id(app, CLOSE_TAB_ID, "タブを閉じる", true, Some("CmdOrCtrl+W"))?;
    let file = Submenu::with_items(app, "ファイル", true, &[&close_tab])?;
    let edit = Submenu::with_items(
        app,
        "編集",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "表示",
        true,
        &[&PredefinedMenuItem::fullscreen(app, None)?],
    )?;
    let window = Submenu::with_items(
        app,
        "ウインドウ",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

/// 終了の操作。窓があれば閉じる操作として送り（画面の確かめを通る）、無ければ終える
#[cfg(target_os = "macos")]
fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    match app.get_webview_window("main") {
        Some(window) => {
            let _ = window.close();
        }
        None => app.exit(0),
    }
}

/// WebView2 が無い PC では画面を作れないので、OS のメッセージで理由と入手先を知らせる
#[cfg(windows)]
fn show_webview2_missing() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let text = wide(
        "Microsoft Edge WebView2 ランタイムが見つからないため、起動できません。\n\n\
         次のページから入手して、もう一度起動してください。\n\
         https://developer.microsoft.com/microsoft-edge/webview2/consumer/",
    );
    let title = wide("Markmaid");
    // SAFETY: どちらの文字列も NUL で終わり、呼び出しの間は生きている
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR);
    }
}
