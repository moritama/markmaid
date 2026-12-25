// リリース版の Windows で、余分なコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod paths;

use tauri::{DragDropEvent, WindowEvent};
use tauri_plugin_fs::FsExt;

fn main() {
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        show_webview2_missing();
        std::process::exit(1);
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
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
    // 終了だけを「窓を閉じる」操作に置き換えたメニューにする
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos_menu).on_menu_event(|app, event| {
        if event.id() == QUIT_ID {
            request_quit(app);
        }
    });

    builder
        .run(tauri::generate_context!())
        .expect("アプリを起動できませんでした");
}

#[cfg(target_os = "macos")]
const QUIT_ID: &str = "markmaid-quit";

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
    let file = Submenu::with_items(
        app,
        "ファイル",
        true,
        &[&PredefinedMenuItem::close_window(app, None)?],
    )?;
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
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

/// 終了の操作。窓があれば閉じる操作として送り（画面の確かめを通る）、無ければ終える
#[cfg(target_os = "macos")]
fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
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
