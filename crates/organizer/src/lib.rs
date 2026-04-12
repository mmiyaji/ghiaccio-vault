use std::path::PathBuf;

use ghiaccio_core::domain::{
    AssetInstance, OrganizationActionKind, OrganizationJob, OrganizationJobId,
    OrganizationJobStatus, OrganizationPreset, VideoAsset,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedOrganization {
    pub source_path: PathBuf,
    pub destination_path: PathBuf,
    pub action: OrganizationActionKind,
}

pub fn plan_organization(
    asset: &VideoAsset,
    source_instance: &AssetInstance,
    preset: &OrganizationPreset,
    requested_at_epoch_ms: u64,
) -> anyhow::Result<OrganizationJob> {
    let file_name = source_instance
        .path
        .file_name()
        .ok_or_else(|| anyhow::anyhow!("asset path has no file name: {:?}", source_instance.path))?;

    // Placeholder until path template expansion is implemented.
    let destination_path = PathBuf::from(&preset.target_path_template).join(file_name);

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
