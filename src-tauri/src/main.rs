#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod packaged_runtime;

fn main() {
    packaged_runtime::configure();
    tippy_desktop_lib::run()
}
