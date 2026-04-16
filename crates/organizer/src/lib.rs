use std::path::PathBuf;

use anyhow::Context;
use chrono::{DateTime, Datelike, Utc};
use ghiaccio_core::domain::{
    AssetInstance, OrganizationActionKind, OrganizationJob, OrganizationJobId,
    OrganizationJobStatus, OrganizationPreset, ReviewStatus, VideoAsset,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedOrganization {
    pub source_path: PathBuf,
    pub destination_path: PathBuf,
    pub action: OrganizationActionKind,
}

fn render_template(asset: &VideoAsset, template: &str) -> String {
    let imported = DateTime::<Utc>::from_timestamp_millis(asset.imported_at_epoch_ms as i64)
        .unwrap_or_else(Utc::now);
    let category = asset
        .tags
        .first()
        .cloned()
        .unwrap_or_else(|| "uncategorized".into());
    let review = match asset.review_status {
        ReviewStatus::New => "new",
        ReviewStatus::Triaged => "triaged",
        ReviewStatus::Deferred => "deferred",
        ReviewStatus::Organized => "organized",
    };

    template
        .replace("{yyyy}", &format!("{:04}", imported.year()))
        .replace("{mm}", &format!("{:02}", imported.month()))
        .replace("{dd}", &format!("{:02}", imported.day()))
        .replace("{category}", &category)
        .replace("{review}", review)
}

pub fn plan_destination_relative_path(
    asset: &VideoAsset,
    source_instance: &AssetInstance,
    preset: &OrganizationPreset,
) -> anyhow::Result<PathBuf> {
    let file_name = source_instance.path.file_name().ok_or_else(|| {
        anyhow::anyhow!("asset path has no file name: {:?}", source_instance.path)
    })?;

    let folder = render_template(asset, &preset.target_path_template);
    Ok(PathBuf::from(folder).join(file_name))
}

pub fn plan_organization(
    asset: &VideoAsset,
    source_instance: &AssetInstance,
    preset: &OrganizationPreset,
    destination_root: PathBuf,
    requested_at_epoch_ms: u64,
) -> anyhow::Result<OrganizationJob> {
    let relative_path = plan_destination_relative_path(asset, source_instance, preset)
        .context("failed to build relative destination path")?;
    let destination_path = destination_root.join(relative_path);

    Ok(OrganizationJob {
        id: OrganizationJobId(format!("job-{}", requested_at_epoch_ms)),
        asset_id: asset.id.clone(),
        preset_id: Some(preset.id.clone()),
        status: OrganizationJobStatus::Queued,
        action: preset.action,
        source_path: source_instance.path.clone(),
        destination_path,
        source_storage_root_id: Some(source_instance.storage_root_id.clone()),
        destination_storage_root_id: Some(preset.target_storage_root_id.clone()),
        requested_at_epoch_ms,
        completed_at_epoch_ms: None,
        error_message: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ghiaccio_core::domain::{
        AssetArea, AssetInstanceId, AssetInstanceKind, AssetInstanceStatus, MediaHealthStatus,
        MetadataStatus, OrganizationPresetId, RetentionClass, StorageRootId, ThumbnailStatus,
        VideoAssetId,
    };

    fn sample_asset() -> VideoAsset {
        VideoAsset {
            id: VideoAssetId("asset-1".into()),
            area: AssetArea::Inbox,
            review_status: ReviewStatus::New,
            retention_class: RetentionClass::Normal,
            imported_at_epoch_ms: 1_744_292_400_000,
            play_count: 0,
            last_played_at_epoch_ms: None,
            last_reviewed_at_epoch_ms: None,
            metadata_status: MetadataStatus::Ready,
            thumbnail_status: ThumbnailStatus::Ready,
            media_health_status: MediaHealthStatus::Healthy,
            media_health_note: None,
            metadata: None,
            primary_thumbnail_id: None,
            tags: vec!["family".into()],
            rating: None,
            comment: None,
            deleted_at_epoch_ms: None,
        }
    }

    fn sample_instance() -> AssetInstance {
        AssetInstance {
            id: AssetInstanceId("instance-1".into()),
            asset_id: VideoAssetId("asset-1".into()),
            storage_root_id: StorageRootId("root-inbox".into()),
            watch_folder_id: None,
            path: PathBuf::from(r"C:\inbox\clip.mp4"),
            file_size_bytes: 10,
            kind: AssetInstanceKind::Primary,
            status: AssetInstanceStatus::Present,
            discovered_at_epoch_ms: 1,
            created_at_epoch_ms: 1,
            modified_at_epoch_ms: Some(1),
            content_signature: Some("fp1:10:full:0000000000000000".into()),
            last_seen_scan_session_id: None,
        }
    }

    fn sample_preset() -> OrganizationPreset {
        OrganizationPreset {
            id: OrganizationPresetId("preset-1".into()),
            name: "By date".into(),
            target_storage_root_id: StorageRootId("root-library".into()),
            target_path_template: "{category}/{yyyy}/{mm}".into(),
            default_tags: vec![],
            naming_pattern: None,
            action: OrganizationActionKind::Move,
            favorite_target_storage_root_id: None,
            favorite_copy_enabled: false,
        }
    }

    #[test]
    fn expands_template_with_category_and_date() -> anyhow::Result<()> {
        let path =
            plan_destination_relative_path(&sample_asset(), &sample_instance(), &sample_preset())?;
        assert_eq!(
            path,
            PathBuf::from("family")
                .join("2025")
                .join("04")
                .join("clip.mp4")
        );
        Ok(())
    }
}
