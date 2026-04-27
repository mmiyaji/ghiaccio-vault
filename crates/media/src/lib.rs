use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, bail};
use ghiaccio_core::domain::{ThumbnailArtifact, ThumbnailKind, ThumbnailSource, VideoMetadata};
use serde::{Deserialize, Serialize};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SceneThumbnailPlan {
    pub count: usize,
    pub positions_ms: Vec<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FfmpegPaths {
    pub ffmpeg_path: Option<PathBuf>,
    pub ffprobe_path: Option<PathBuf>,
}

pub trait MediaInspector {
    fn backend(&self) -> MediaBackend;
    fn probe(&self, request: &ProbeRequest) -> anyhow::Result<VideoMetadata>;
    fn create_thumbnail(&self, request: &ThumbnailRequest) -> anyhow::Result<ThumbnailArtifact>;
}

#[derive(Debug, Clone, Default)]
pub struct FfmpegInspector {
    paths: FfmpegPaths,
}

impl FfmpegInspector {
    pub fn new(paths: FfmpegPaths) -> Self {
        Self {
            paths: FfmpegPaths {
                ffmpeg_path: paths.ffmpeg_path.filter(|path| !path.as_os_str().is_empty()),
                ffprobe_path: paths.ffprobe_path.filter(|path| !path.as_os_str().is_empty()),
            },
        }
    }

    fn ffprobe_bin(&self) -> &Path {
        self.paths
            .ffprobe_path
            .as_deref()
            .unwrap_or_else(|| Path::new("ffprobe"))
    }

    fn ffmpeg_bin(&self) -> &Path {
        self.paths
            .ffmpeg_path
            .as_deref()
            .unwrap_or_else(|| Path::new("ffmpeg"))
    }

    pub fn ffprobe_command(&self, input_path: &Path) -> Command {
        let mut command = Command::new(self.ffprobe_bin());
        configure_background_command(&mut command);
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

    pub fn ffmpeg_thumbnail_command(&self, request: &ThumbnailRequest) -> Command {
        let mut command = Command::new(self.ffmpeg_bin());
        configure_background_command(&mut command);
        command.arg("-y");
        if let Some(position_ms) = request.position_ms {
            command.args(["-ss", &format_seconds(position_ms)]);
        }
        command.args(["-i", &request.input_path.to_string_lossy()]);
        command.args([
            "-frames:v",
            "1",
            "-threads",
            "1",
            "-c:v",
            "png",
        ]);
        command.arg(&request.output_path);
        command
    }

    pub fn parse_ffprobe_output(output: &str) -> anyhow::Result<VideoMetadata> {
        let parsed: FfprobeResult =
            serde_json::from_str(output).context("failed to parse ffprobe json")?;

        let video_stream = parsed
            .streams
            .iter()
            .find(|stream| stream.codec_type == Some("video".into()));
        let audio_stream = parsed
            .streams
            .iter()
            .find(|stream| stream.codec_type == Some("audio".into()));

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

    pub fn plan_scene_thumbnails(duration_ms: u64, count: usize) -> SceneThumbnailPlan {
        if duration_ms == 0 || count == 0 {
            return SceneThumbnailPlan {
                count: 0,
                positions_ms: Vec::new(),
            };
        }

        let slots = count as u64 + 1;
        let positions_ms = (1..=count)
            .map(|index| ((duration_ms as f64) * (index as f64 / slots as f64)).round() as u64)
            .collect::<Vec<_>>();

        SceneThumbnailPlan {
            count,
            positions_ms,
        }
    }

    pub fn build_scene_thumbnail_requests(
        input_path: &Path,
        output_dir: &Path,
        duration_ms: u64,
        count: usize,
    ) -> Vec<ThumbnailRequest> {
        Self::plan_scene_thumbnails(duration_ms, count)
            .positions_ms
            .into_iter()
            .enumerate()
            .map(|(index, position_ms)| ThumbnailRequest {
                input_path: input_path.to_path_buf(),
                output_path: output_dir.join(format!("scene-{index:02}.png")),
                position_ms: Some(position_ms),
            })
            .collect()
    }
}

fn configure_background_command(command: &mut Command) {
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

impl MediaInspector for FfmpegInspector {
    fn backend(&self) -> MediaBackend {
        MediaBackend::Ffmpeg
    }

    fn probe(&self, request: &ProbeRequest) -> anyhow::Result<VideoMetadata> {
        let output = self
            .ffprobe_command(&request.input_path)
            .output()
            .with_context(|| {
                format!("failed to run ffprobe for {}", request.input_path.display())
            })?;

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
        let output = self
            .ffmpeg_thumbnail_command(request)
            .output()
            .with_context(|| {
                format!("failed to run ffmpeg for {}", request.input_path.display())
            })?;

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
            pinned: false,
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

    #[test]
    fn thumbnail_command_uses_png_output() {
        let inspector = FfmpegInspector::default();
        let request = ThumbnailRequest {
            input_path: PathBuf::from("input.mp4"),
            output_path: PathBuf::from("thumb.png"),
            position_ms: Some(1500),
        };

        let command = inspector.ffmpeg_thumbnail_command(&request);
        let rendered = format!("{command:?}");

        assert!(rendered.contains("-threads"));
        assert!(rendered.contains("1"));
        assert!(rendered.contains("-c:v"));
        assert!(rendered.contains("png"));
    }

    #[test]
    fn plans_evenly_distributed_scene_thumbnails() {
        let plan = FfmpegInspector::plan_scene_thumbnails(12_000, 4);
        assert_eq!(plan.positions_ms, vec![2400, 4800, 7200, 9600]);
    }

    #[test]
    fn builds_scene_thumbnail_requests() {
        let requests = FfmpegInspector::build_scene_thumbnail_requests(
            Path::new("input.mp4"),
            Path::new("thumbs"),
            10_000,
            3,
        );

        assert_eq!(requests.len(), 3);
        assert_eq!(requests[0].position_ms, Some(2500));
        assert_eq!(
            requests[2].output_path,
            PathBuf::from("thumbs").join("scene-02.png")
        );
    }
}
