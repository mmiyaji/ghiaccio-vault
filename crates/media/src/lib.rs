use std::path::{Path, PathBuf};

use ghiaccio_core::domain::{ThumbnailArtifact, VideoMetadata};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaBackend {
    Ffmpeg,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeRequest {
    pub input_path: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThumbnailRequest {
    pub input_path: PathBuf,
    pub output_path: PathBuf,
    pub position_ms: Option<u64>,
}

pub trait MediaInspector {
    fn backend(&self) -> MediaBackend;
    fn probe(&self, request: &ProbeRequest) -> anyhow::Result<VideoMetadata>;
    fn create_thumbnail(&self, request: &ThumbnailRequest) -> anyhow::Result<ThumbnailArtifact>;
}

#[derive(Debug, Default)]
pub struct FfmpegInspector;

impl FfmpegInspector {
    pub fn ffprobe_command(input_path: &Path) -> std::process::Command {
        let mut command = std::process::Command::new("ffprobe");
        command.args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ]);
        command.arg(input_path);
        command
    }
}

