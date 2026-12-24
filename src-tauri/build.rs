fn main() {
    // Tauri の既定のマニフェストに、管理者権限を求めないこと（asInvoker）を足したもの
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("windows-app-manifest.xml"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("ビルドの準備に失敗しました");
}
