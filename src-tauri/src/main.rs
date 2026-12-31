// リリース版の Windows で、余分なコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod folders;
mod history;
mod paths;

use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::{MenuItem, PredefinedMenuItem, Submenu};
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

/// 画像の上限（20 MB = 20 * 1024 * 1024 バイト）
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const OPEN_FILES_EVENT: &str = "markmaid://open-files";

/// 画面が取りに来るまで、開くファイルを貯めておく（画面の準備の前に届いた分を落とさない）
#[derive(Default)]
struct PendingFiles(Mutex<Vec<String>>);

/// 「一覧を出す・隠す」のメニュー項目。フォルダを開いたら有効化する
#[derive(Default)]
struct FolderMenuItem(Mutex<Option<MenuItem<tauri::Wry>>>);

/// フォルダの開閉状態に応じて「一覧を出す・隠す」メニュー項目の有効・無効を切り替える
#[tauri::command]
async fn set_folder_menu(app: tauri::AppHandle, open: bool) -> Result<(), String> {
    let state = app.state::<FolderMenuItem>();
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(item) = guard.as_ref() {
        item.set_enabled(open).map_err(|e| e.to_string())?;
    }
    Ok(())
}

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
const HISTORY_FILE: &str = "history.txt";
const RECENT_FOLDER_EVENT: &str = "markmaid://recent-folder";
const RECENT_MISSING_EVENT: &str = "markmaid://recent-missing";
const RECENT_FILE_PREFIX: &str = "recent-file:";
const RECENT_FOLDER_PREFIX: &str = "recent-folder:";
const CLEAR_RECENT_FILES_ID: &str = "clear-recent-files";
const CLEAR_RECENT_FOLDERS_ID: &str = "clear-recent-folders";

/// 「最近使ったファイル」「最近使ったフォルダ」のサブメニュー（作り直しに使う）
#[derive(Default)]
struct RecentMenus(Mutex<Option<(Submenu<tauri::Wry>, Submenu<tauri::Wry>)>>);

/// 最近使ったフォルダのメニューで選ばれ、画面が取りに来るのを待つフォルダ
#[derive(Default)]
struct PendingRecentFolder(Mutex<Option<PathBuf>>);

/// markmaid://recent-missing のペイロード
#[derive(Clone, serde::Serialize)]
struct MissingRecent {
    kind: &'static str,
    name: String,
}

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

/// folder.json に開いたフォルダを書き込む
fn save_folder_file(app: &tauri::AppHandle, text: &str) {
    if let Some(file) = folder_file(app) {
        if let Some(parent) = file.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let payload = serde_json::json!({ "path": text }).to_string();
        let _ = std::fs::write(&file, payload);
    }
}

/// 「最近使ったファイル」「最近使ったフォルダ」のサブメニューを作成し、状態に保持する
fn recent_submenus(
    app: &tauri::AppHandle,
) -> tauri::Result<(Submenu<tauri::Wry>, Submenu<tauri::Wry>)> {
    let files = Submenu::new(app, "最近使ったファイル", false)?;
    let folders = Submenu::new(app, "最近使ったフォルダ", false)?;
    if let Ok(mut slot) = app.state::<RecentMenus>().0.lock() {
        *slot = Some((files.clone(), folders.clone()));
    }
    Ok((files, folders))
}

/// サブメニューの中身を記録どおりに入れ替える（メインスレッドで呼ぶ）
fn fill_recent(
    app: &tauri::AppHandle,
    menu: &Submenu<tauri::Wry>,
    prefix: &str,
    clear_id: &str,
    list: &[String],
) -> tauri::Result<()> {
    for _ in 0..menu.items()?.len() {
        menu.remove_at(0)?;
    }
    for (path, label) in list.iter().zip(history::labels(list)) {
        let item = MenuItem::with_id(app, format!("{prefix}{path}"), label, true, None::<&str>)?;
        menu.append(&item)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(
        app,
        clear_id,
        "一覧を消去",
        true,
        None::<&str>,
    )?)?;
    menu.set_enabled(!list.is_empty())
}

/// 記録の変化に応じてメインスレッドでサブメニューを再構築する
fn refresh_recent_menus(app: &tauri::AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        // State のロックは写しを取ってすぐ解放する
        let menus = handle
            .state::<RecentMenus>()
            .0
            .lock()
            .ok()
            .and_then(|m| m.clone());
        let Some((files, folders)) = menus else {
            return;
        };
        let saved = handle.state::<history::Store>().read();
        let _ = fill_recent(
            &handle,
            &files,
            RECENT_FILE_PREFIX,
            CLEAR_RECENT_FILES_ID,
            &saved.files,
        );
        let _ = fill_recent(
            &handle,
            &folders,
            RECENT_FOLDER_PREFIX,
            CLEAR_RECENT_FOLDERS_ID,
            &saved.folders,
        );
    });
}

/// 最近使ったファイルの先頭へ追加する。同一ファイル判定は Store のロック外で先に行う
fn push_recent_file(app: &tauri::AppHandle, text: &str) {
    let key = paths::file_key(std::path::Path::new(text));
    let saved = app.state::<history::Store>().read();
    let same: Vec<String> = match &key {
        Some(k) => saved
            .files
            .iter()
            .filter(|p| paths::file_key(std::path::Path::new(p)).as_ref() == Some(k))
            .cloned()
            .collect(),
        None => Vec::new(),
    };
    let text = text.to_string();
    if app
        .state::<history::Store>()
        .update(move |h| history::push_recent(&mut h.files, &text, |p| same.iter().any(|s| s == p)))
    {
        refresh_recent_menus(app);
    }
}

/// 最近使ったフォルダの先頭へ追加する
fn push_recent_folder(app: &tauri::AppHandle, text: &str) {
    let text = text.to_string();
    if app
        .state::<history::Store>()
        .update(move |h| history::push_recent(&mut h.folders, &text, |_| false))
    {
        refresh_recent_menus(app);
    }
}

/// 開いたファイルを最近使ったファイルへ追加する（すでに許可済みのパスのみ。H6）
#[tauri::command]
async fn remember_file(app: tauri::AppHandle, path: String) {
    if !app.fs_scope().is_allowed(&PathBuf::from(&path)) {
        return;
    }
    push_recent_file(&app, &path);
}

/// 最近使ったフォルダのメニューで選ばれたフォルダを取り出して開く
#[tauri::command]
async fn take_recent_folder(app: tauri::AppHandle) -> Option<FolderInfo> {
    let root = app.state::<PendingRecentFolder>().0.lock().ok()?.take()?;
    open_folder(&app, root)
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
    save_folder_file(&app, &text);
    push_recent_folder(&app, &text);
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

/// 前回のタブの復元の結果
#[derive(serde::Serialize)]
struct RestoredTabs {
    paths: Vec<String>,
    active: Option<String>,
    missing: usize,
}

/// 記録されている前回のタブのうち、開けるファイルだけを許可して返す（H6）
#[tauri::command]
async fn restore_tabs(app: tauri::AppHandle) -> RestoredTabs {
    // Store の鍵を外してからファイルシステムを確認する
    let saved = app.state::<history::Store>().read();
    let mut opened: Vec<String> = Vec::new();
    let mut missing = 0;
    for text in saved.tabs {
        let path = PathBuf::from(&text);
        if paths::is_openable_file(&path) && app.fs_scope().allow_file(&path).is_ok() {
            opened.push(text);
        } else {
            missing += 1;
        }
    }
    let active = saved.active.filter(|a| opened.contains(a));
    RestoredTabs {
        paths: opened,
        active,
        missing,
    }
}

/// 現在開いているタブを記録する。すでに許可されているパスだけを残す（H6）
#[tauri::command]
async fn remember_tabs(app: tauri::AppHandle, paths: Vec<String>, active: Option<String>) {
    // Store の鍵を持つ前に fs スコープの許可状態を確認する
    let mut kept: Vec<String> = Vec::new();
    for text in paths {
        if !kept.contains(&text) && app.fs_scope().is_allowed(&PathBuf::from(&text)) {
            kept.push(text);
        }
    }
    let active = active.filter(|a| kept.contains(a));
    app.state::<history::Store>().update(move |h| {
        h.tabs = kept;
        h.active = active;
    });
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
        .manage(FolderMenuItem::default())
        .manage(history::Store::default())
        .manage(RecentMenus::default())
        .manage(PendingRecentFolder::default())
        .invoke_handler(tauri::generate_handler![
            read_image,
            take_opened_files,
            file_key,
            choose_folder,
            restore_folder,
            list_folder,
            allow_folder_file,
            set_folder_menu,
            restore_tabs,
            remember_tabs,
            remember_file,
            take_recent_folder
        ])
        .setup(|app| {
            // 前回のタブと最近使ったものの記録を開く（起動の引数を読むより前に行う）
            if let Ok(dir) = app.path().app_config_dir() {
                app.state::<history::Store>().open(dir.join(HISTORY_FILE));
            }
            // メニュー構築は setup より前に走るため、記録読込後にサブメニューを作り直す
            refresh_recent_menus(app.handle());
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
    // 「タブを閉じる」（Cmd+W）を画面へ送り、終了は「窓を閉じる」操作として受ける。
    // Windows ではキーをメニューに登録せず（H11）、画面側のキー操作と共通経路へ流す
    #[cfg(windows)]
    let builder = builder
        .menu(windows_menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(macos_menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()));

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

const QUIT_ID: &str = "markmaid-quit";
const CLOSE_TAB_ID: &str = "markmaid-close-tab";
const CLOSE_TAB_EVENT: &str = "markmaid://close-tab";
const MENU_EVENT: &str = "markmaid://menu";

/// 最近使ったファイル・フォルダ関連のメニュー項目を処理した場合は true を返す
fn on_recent_menu(app: &tauri::AppHandle, id: &str) -> bool {
    if let Some(path) = id.strip_prefix(RECENT_FILE_PREFIX) {
        let app = app.clone();
        let path = PathBuf::from(path);
        // ファイル実体の確認はメニューのイベントスレッドで行わない
        std::thread::spawn(move || open_recent_file(&app, path));
    } else if let Some(path) = id.strip_prefix(RECENT_FOLDER_PREFIX) {
        let app = app.clone();
        let path = PathBuf::from(path);
        std::thread::spawn(move || open_recent_folder(&app, path));
    } else if id == CLEAR_RECENT_FILES_ID {
        if app.state::<history::Store>().update(|h| h.files.clear()) {
            refresh_recent_menus(app);
        }
    } else if id == CLEAR_RECENT_FOLDERS_ID {
        if app.state::<history::Store>().update(|h| h.folders.clear()) {
            refresh_recent_menus(app);
        }
    } else {
        return false;
    }
    true
}

/// 最近使ったファイルを開く。自分の記録にあるパスだけを許可対象として扱う（H6）
fn open_recent_file(app: &tauri::AppHandle, path: PathBuf) {
    let Some(text) = path.to_str().map(str::to_string) else {
        return;
    };
    if !app.state::<history::Store>().read().files.contains(&text) {
        return;
    }
    if paths::is_openable_file(&path) {
        queue_open(app, path);
    } else {
        forget_recent(app, "file", &text);
    }
}

/// 最近使ったフォルダを開く。自分の記録にあるパスだけを扱う（H6）
fn open_recent_folder(app: &tauri::AppHandle, path: PathBuf) {
    let Some(text) = path.to_str().map(str::to_string) else {
        return;
    };
    if !app.state::<history::Store>().read().folders.contains(&text) {
        return;
    }
    if path.is_dir() {
        save_folder_file(app, &text);
        push_recent_folder(app, &text);
        if let Ok(mut slot) = app.state::<PendingRecentFolder>().0.lock() {
            *slot = Some(path);
        }
        let _ = app.emit(RECENT_FOLDER_EVENT, ());
    } else {
        forget_recent(app, "folder", &text);
    }
}

/// 見つからなくなった項目を記録から外し、メニューを更新して画面へ通知する
fn forget_recent(app: &tauri::AppHandle, kind: &'static str, text: &str) {
    let gone = text.to_string();
    let changed = app.state::<history::Store>().update(move |h| {
        if kind == "file" {
            h.files.retain(|p| *p != gone);
        } else {
            h.folders.retain(|p| *p != gone);
        }
    });
    if changed {
        refresh_recent_menus(app);
    }
    let name = text.rsplit(['/', '\\']).next().unwrap_or(text).to_string();
    let _ = app.emit(RECENT_MISSING_EVENT, MissingRecent { kind, name });
}

/// メニュー項目の選択イベントを終了・タブ閉じ・最近使ったもの・一般コマンドへ振り分ける
fn on_menu(app: &tauri::AppHandle, id: &str) {
    if id == QUIT_ID {
        request_quit(app);
    } else if id == CLOSE_TAB_ID {
        let _ = app.emit(CLOSE_TAB_EVENT, ());
    } else if !on_recent_menu(app, id) {
        let _ = app.emit(MENU_EVENT, id);
    }
}

/// 「一覧を出す・隠す」のメニュー項目を状態に保持する
fn remember_folder_item(app: &tauri::AppHandle, item: &MenuItem<tauri::Wry>) {
    if let Ok(mut slot) = app.state::<FolderMenuItem>().0.lock() {
        *slot = Some(item.clone());
    }
}

/// Windows 向けメニュー（キーは登録せず、\t の後ろに文字として表示する。H11）
#[cfg_attr(not(windows), allow(dead_code))]
fn windows_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem, Submenu};
    let new_item = MenuItem::with_id(app, "new", "新規作成\tCtrl+N", true, None::<&str>)?;
    let open_item = MenuItem::with_id(app, "open", "開く...\tCtrl+O", true, None::<&str>)?;
    let open_folder_item =
        MenuItem::with_id(app, "open-folder", "フォルダを開く...", true, None::<&str>)?;
    let (recent_files, recent_folders) = recent_submenus(app)?;
    let save_item = MenuItem::with_id(app, "save", "保存\tCtrl+S", true, None::<&str>)?;
    let save_as_item = MenuItem::with_id(
        app,
        "save-as",
        "名前を付けて保存...\tCtrl+Shift+S",
        true,
        None::<&str>,
    )?;
    let close_tab = MenuItem::with_id(
        app,
        CLOSE_TAB_ID,
        "タブを閉じる\tCtrl+W",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, QUIT_ID, "終了\tAlt+F4", true, None::<&str>)?;
    let file = Submenu::with_items(
        app,
        "ファイル",
        true,
        &[
            &new_item,
            &open_item,
            &open_folder_item,
            &recent_files,
            &recent_folders,
            &PredefinedMenuItem::separator(app)?,
            &save_item,
            &save_as_item,
            &PredefinedMenuItem::separator(app)?,
            &close_tab,
            &quit,
        ],
    )?;

    let find_item = MenuItem::with_id(app, "find", "検索\tCtrl+F", true, None::<&str>)?;
    let edit = Submenu::with_items(
        app,
        "編集",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("元に戻す"))?,
            &PredefinedMenuItem::redo(app, Some("やり直す"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("切り取り"))?,
            &PredefinedMenuItem::copy(app, Some("コピー"))?,
            &PredefinedMenuItem::paste(app, Some("貼り付け"))?,
            &PredefinedMenuItem::select_all(app, Some("すべて選択"))?,
            &PredefinedMenuItem::separator(app)?,
            &find_item,
        ],
    )?;

    let toggle_mode = MenuItem::with_id(
        app,
        "toggle-mode",
        "閲覧と編集の切り替え\tCtrl+E",
        true,
        None::<&str>,
    )?;
    let toggle_sidebar = MenuItem::with_id(
        app,
        "toggle-sidebar",
        "一覧を出す・隠す\tCtrl+B",
        false,
        None::<&str>,
    )?;
    remember_folder_item(app, &toggle_sidebar);
    let toggle_outline = MenuItem::with_id(
        app,
        "toggle-outline",
        "目次を出す・隠す\tCtrl+Shift+O",
        true,
        None::<&str>,
    )?;
    let next_tab = MenuItem::with_id(app, "next-tab", "次のタブ\tCtrl+Tab", true, None::<&str>)?;
    let previous_tab = MenuItem::with_id(
        app,
        "previous-tab",
        "前のタブ\tCtrl+Shift+Tab",
        true,
        None::<&str>,
    )?;
    let view = Submenu::with_items(
        app,
        "表示",
        true,
        &[
            &toggle_mode,
            &toggle_sidebar,
            &toggle_outline,
            &PredefinedMenuItem::separator(app)?,
            &next_tab,
            &previous_tab,
        ],
    )?;

    let info = app.package_info();
    let about = PredefinedMenuItem::about(
        app,
        Some("バージョン情報"),
        Some(AboutMetadata {
            name: Some(info.name.clone()),
            version: Some(info.version.to_string()),
            ..Default::default()
        }),
    )?;
    let help = Submenu::with_items(app, "ヘルプ", true, &[&about])?;
    Menu::with_items(app, &[&file, &edit, &view, &help])
}

/// 既定のメニューと同じ項目で、操作と終了を自分の項目にしたもの
#[cfg(target_os = "macos")]
fn macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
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
    let new_item = MenuItem::with_id(app, "new", "新規作成", true, Some("CmdOrCtrl+N"))?;
    let open_item = MenuItem::with_id(app, "open", "開く...", true, Some("CmdOrCtrl+O"))?;
    let open_folder_item =
        MenuItem::with_id(app, "open-folder", "フォルダを開く...", true, None::<&str>)?;
    let (recent_files, recent_folders) = recent_submenus(app)?;
    let save_item = MenuItem::with_id(app, "save", "保存", true, Some("CmdOrCtrl+S"))?;
    let save_as_item = MenuItem::with_id(
        app,
        "save-as",
        "名前を付けて保存...",
        true,
        Some("CmdOrCtrl+Shift+S"),
    )?;
    let close_tab = MenuItem::with_id(app, CLOSE_TAB_ID, "タブを閉じる", true, Some("CmdOrCtrl+W"))?;
    let file = Submenu::with_items(
        app,
        "ファイル",
        true,
        &[
            &new_item,
            &open_item,
            &open_folder_item,
            &recent_files,
            &recent_folders,
            &PredefinedMenuItem::separator(app)?,
            &save_item,
            &save_as_item,
            &PredefinedMenuItem::separator(app)?,
            &close_tab,
        ],
    )?;
    let find_item = MenuItem::with_id(app, "find", "検索", true, Some("CmdOrCtrl+F"))?;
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
            &PredefinedMenuItem::separator(app)?,
            &find_item,
        ],
    )?;
    let toggle_mode = MenuItem::with_id(
        app,
        "toggle-mode",
        "閲覧と編集の切り替え",
        true,
        Some("CmdOrCtrl+E"),
    )?;
    let toggle_sidebar = MenuItem::with_id(
        app,
        "toggle-sidebar",
        "一覧を出す・隠す",
        false,
        Some("CmdOrCtrl+B"),
    )?;
    remember_folder_item(app, &toggle_sidebar);
    let toggle_outline = MenuItem::with_id(
        app,
        "toggle-outline",
        "目次を出す・隠す",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    let next_tab = MenuItem::with_id(app, "next-tab", "次のタブ", true, Some("Ctrl+Tab"))?;
    let previous_tab = MenuItem::with_id(
        app,
        "previous-tab",
        "前のタブ",
        true,
        Some("Ctrl+Shift+Tab"),
    )?;
    let view = Submenu::with_items(
        app,
        "表示",
        true,
        &[
            &toggle_mode,
            &toggle_sidebar,
            &toggle_outline,
            &PredefinedMenuItem::separator(app)?,
            &next_tab,
            &previous_tab,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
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
