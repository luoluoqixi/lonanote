@echo off
cargo run --quiet --manifest-path "%~dp0tools\Cargo.toml" --package run -- %*
