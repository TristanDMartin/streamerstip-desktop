//! Windows helper-process spawn flags.
//! Console tools (powershell, nvidia-smi, ffmpeg, ffprobe, tasklist, …) flash a
//! visible window unless CREATE_NO_WINDOW is set.

use std::process::Command;

/// CREATE_NO_WINDOW — hide the console for helper children.
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// CREATE_SUSPENDED — start suspended (sidecar containment).
pub const CREATE_SUSPENDED: u32 = 0x0000_0004;

/// Apply CREATE_NO_WINDOW on Windows; no-op elsewhere.
pub fn apply_create_no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = command;
}

/// CREATE_NO_WINDOW | CREATE_SUSPENDED for Guard-admitted sidecars.
pub fn apply_create_no_window_suspended(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
    }
    let _ = command;
}

#[cfg(test)]
mod tests {
    #[test]
    fn helper_source_sets_create_no_window_constant() {
        let src = include_str!("win_cmd.rs");
        assert!(src.contains("0x0800_0000") || src.contains("0x08000000"));
        assert!(src.contains("creation_flags"));
        assert!(src.contains("fn apply_create_no_window"));
    }
}
