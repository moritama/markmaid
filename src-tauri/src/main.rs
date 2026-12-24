// リリース版の Windows で、余分なコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        show_webview2_missing();
        std::process::exit(1);
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("アプリを起動できませんでした");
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
