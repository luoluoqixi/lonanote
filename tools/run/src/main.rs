mod cmd;
mod config;
mod run;

use anyhow::{bail, Context, Result};
use clap::{Args, Parser};
use colored::Colorize;
use config::{CommandConfig, RUN_CONFIG};

#[derive(Parser)]
#[command(
    version,
    disable_help_subcommand = true,
    about = "执行项目命令，使用 sh run help 查看配置列表"
)]
enum Opt {
    /// 列出配置中的命令
    Help,
    /// 管理项目版本
    Release(Release),
    /// 配置命令之后的选项完全由子进程解析，包括 --help 和 --version。
    #[command(external_subcommand)]
    Configured(Vec<String>),
}

#[derive(Args)]
struct Release {
    #[arg(long)]
    major: bool,
    #[arg(long)]
    minor: bool,
    #[arg(long)]
    patch: bool,
    #[arg(long)]
    push: bool,
}

fn run_command(command: &CommandConfig, args: Vec<String>) -> Result<()> {
    let os = std::env::consts::OS;
    let mut cmds = match os {
        "windows" => command.cmds_windows.as_ref(),
        "macos" => command.cmds_macos.as_ref(),
        "linux" => command.cmds_linux.as_ref(),
        _ => None,
    }
    .or(command.cmds.as_ref())
    .with_context(|| format!("{} 没有适用于 {os} 的命令", command.name))?
    .clone();
    let last = cmds.last_mut().context("命令列表为空")?;
    last.args.get_or_insert_default().extend(args);
    run::run_cmds(&cmds)
}

fn main() -> Result<()> {
    utils::init_logger(&["run"]);
    let opt = Opt::parse();
    let config = &RUN_CONFIG;
    match opt {
        Opt::Help => {
            for command in &config.commands {
                println!(
                    "  {} - {}",
                    command.name.green(),
                    command.description.as_deref().unwrap_or("")
                );
            }
        }
        Opt::Release(r) => {
            cmd::release(r.major, r.minor, r.patch, r.push, &config.release_projects)?;
        }
        Opt::Configured(args) => {
            let (name, args) = args.split_first().context("缺少命令名")?;
            let args = if args.first().is_some_and(|s| s == "--") {
                &args[1..]
            } else {
                args
            };
            let Some(command) = config.commands.iter().find(|c| &c.name == name) else {
                bail!("未知命令 {name}，请运行 sh run help");
            };
            run_command(command, args.to_vec())?;
        }
    }
    Ok(())
}
