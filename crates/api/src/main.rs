#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = ghiaccio_api::parse_config_from_env_and_args()?;
    ghiaccio_api::run_server(config).await
}
