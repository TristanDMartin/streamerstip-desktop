#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tippy_desktop_lib::packaged_runtime::configure();
    tippy_desktop_lib::run()
}
