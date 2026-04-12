use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{bail, Context};
use ghiaccio_core::domain::{
    ThumbnailArtifact, ThumbnailKind, ThumbnailSource, VideoMetadata,
};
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
    pub fn ffprobe_command(input_path: &Path) -> Command {
        let mut command = Command::new("ffprobe");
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

    pub fn ffmpeg_thumbnail_command(request: &ThumbnailRequest) -> Command {
        let mut command = Command::new("ffmpeg");
        command.arg("-y");
        if let Some(position_ms) = request.position_ms {
            command.args(["-ss", &format_seconds(position_ms)]);
        }
        command.args(["-i", &request.input_path.to_string_lossy()]);
        command.args(["-frames:v", "1", "-q:v", "2"]);
        command.arg(&request.output_path);
        command
    }

    pub fn parse_ffprobe_output(output: &str) -> anyhow::Result<VideoMetadata> {
        let parsed: FfprobeResult =
            serde_json::from_str(output).context("failed to parse ffprobe json")?;

        let video_stream = parsed.streams.iter().find(|stream| stream.codec_type == Some("video".into()));
        let audio_stream = parsed.streams.iter().find(|stream| stream.codec_type == Some("audio".into()));

        let duration_ms = parsed
            .format
            .duration
            .as_deref()
            .and_then(parse_seconds_to_ms)
            .or_else(|| {
                parsed
                    .streams
                    .iter()
                    .filter_map(|stream| stream.duration.as_deref().and_then(parse_seconds_to_ms))
                    .max()
            });

        let bitrate = parsed
            .format
            .bit_rate
            .as_deref()
            .and_then(|value| value.parse::<u64>().ok());

        Ok(VideoMetadata {
            duration_ms,
            width: video_stream.and_then(|stream| stream.width),
            height: video_stream.and_then(|stream| stream.height),
            video_codec: video_stream.and_then(|stream| stream.codec_name.clone()),
            audio_codec: audio_stream.and_then(|stream| stream.codec_name.clone()),
            container_format: parsed.format.format_name,
            bitrate,
            raw_probe_json: Some(output.to_owned()),
        })
    }
}

impl MediaInspector for FfmpegInspector {
    fn backend(&self) -> MediaBackend {
        MediaBackend::Ffmpeg
    }

    fn probe(&self, request: &ProbeRequest) -> anyhow::Result<VideoMetadata> {
        let output = Self::ffprobe_command(&request.input_path)
            .output()
            .with_context(|| format!("failed to run ffprobe for {}", request.input_path.display()))?;

        if !output.status.success() {
            bail!(
                "ffprobe failed for {}: {}",
                request.input_path.display(),
                String::from_utf8_lossy(&output.stderr)
            );
        }

        Self::parse_ffprobe_output(&String::from_utf8_lossy(&output.stdout))
    }

    fn create_thumbnail(&self, request: &ThumbnailRequest) -> anyhow::Result<ThumbnailArtifact> {
        let output = Self::ffmpeg_thumbnail_command(request)
            .output()
            .with_context(|| format!("failed to run ffmpeg for {}", request.input_path.display()))?;

        if !output.status.success() {
            bail!(
                "ffmpeg thumbnail generation failed for {}: {}",
                request.input_path.display(),
                String::from_utf8_lossy(&output.stderr)
            );
        }

        Ok(ThumbnailArtifact {
            id: request.output_path.to_string_lossy().to_string(),
            path: request.output_path.clone(),
            kind: ThumbnailKind::Primary,
            time_ms: request.position_ms,
            source: ThumbnailSource::Auto,
            width: None,
            height: None,
            score: None,
            generated_at_epoch_ms: 0,
        })
    }
}

#[derive(Debug, Deserialize)]
struct FfprobeResult {
    #[serde(default)]
    streams: Vec<FfprobeStream>,
    format: FfprobeFormat,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    format_name: Option<String>,
    duration: Option<String>,
    bit_rate: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
}

fn parse_seconds_to_ms(value: &str) -> Option<u64> {
    let seconds = value.parse::<f64>().ok()?;
    Some((seconds * 1000.0).round() as u64)
}

fn format_seconds(position_ms: u64) -> String {
    format!("{:.3}", position_ms as f64 / 1000.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ffprobe_json_into_metadata() -> anyhow::Result<()> {
        let json = r#"{
          "streams": [
            { "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "duration": "12.345" },
            { "codec_type": "audio", "codec_name": "aac", "duration": "12.300" }
          ],
          "format": {
            "format_name": "mov,mp4,m4a,3gp,3g2,mj2",
            "duration": "12.345",
            "bit_rate": "3456789"
          }
        }"#;

        let metadata = FfmpegInspector::parse_ffprobe_output(json)?;
        assert_eq!(metadata.duration_ms, Some(12345));
        assert_eq!(metadata.width, Some(1920));
        assert_eq!(metadata.height, Some(1080));
        assert_eq!(metadata.video_codec.as_deref(), Some("h264"));
        assert_eq!(metadata.audio_codec.as_deref(), Some("aac"));
        assert_eq!(metadata.bitrate, Some(3_456_789));
        Ok(())
    }

    #[test]
    fn formats_thumbnail_seek_position() {
        assert_eq!(format_seconds(12345), "12.345");
    }
}
