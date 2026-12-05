#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "windows")]
mod packaged_runtime;

fn main() {
    #[cfg(target_os = "windows")]
    packaged_runtime::configure();
    tippy_desktop_lib::run()
}
