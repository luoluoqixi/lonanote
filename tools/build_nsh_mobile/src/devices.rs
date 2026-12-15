use anyhow::{Result, bail, ensure};
use serde_json::Value;
use std::io::{BufRead, Write};

pub(crate) struct Device {
    pub id: String,
    pub label: String,
    pub simulator: bool,
    pub booted: bool,
}

pub(crate) fn choose<'a>(
    list: &'a [Device],
    input: &mut impl BufRead,
    out: &mut impl Write,
) -> Result<&'a Device> {
    ensure!(
        !list.is_empty(),
        "没有可用设备，请连接并授权真机或启动模拟器"
    );
    // 排序时已经把未启动的模拟器放在末尾。没有在线设备时直接展示全部。
    let active = list.iter().take_while(|d| d.booted).count();
    let mut visible = if active == 0 { list.len() } else { active };
    let mut displayed = 0;
    loop {
        for (i, device) in list.iter().enumerate().take(visible).skip(displayed) {
            writeln!(out, "{:>2}. {}", i + 1, device.label)?;
        }
        displayed = visible;
        write!(out, "请选择设备 [1-{visible}")?;
        if visible < list.len() {
            write!(out, "，a 展开其余 {} 台模拟器", list.len() - visible)?;
        }
        write!(out, "，q 取消] ▶ ")?;
        out.flush()?;
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 || line.trim().eq_ignore_ascii_case("q") {
            bail!("已取消，未安装应用");
        }
        if line.trim().eq_ignore_ascii_case("a") && visible < list.len() {
            visible = list.len();
            continue;
        }
        if let Ok(index) = line.trim().parse::<usize>()
            && (1..=visible).contains(&index)
        {
            return Ok(&list[index - 1]);
        }
        writeln!(out, "编号无效，请重新选择。")?;
    }
}

pub(crate) fn android(adb: &str) -> Vec<Device> {
    let mut devices = Vec::new();
    for line in adb.lines() {
        let mut fields = line.split_whitespace();
        let (Some(serial), Some("device")) = (fields.next(), fields.next()) else {
            continue;
        };
        let model = fields
            .find_map(|s| s.strip_prefix("model:"))
            .unwrap_or("Android")
            .replace('_', " ");
        let simulator = serial.starts_with("emulator-");
        let kind = if simulator { "模拟器" } else { "设备" };
        devices.push(Device {
            id: serial.to_owned(),
            label: format!("{model} · {kind} · {serial}"),
            simulator,
            booted: true,
        });
    }
    devices.sort_by_key(|d| d.simulator);
    devices
}

pub(crate) fn ios(phones: &str, simulators: &str) -> Result<Vec<Device>> {
    let mut devices = Vec::new();
    for item in serde_json::from_str::<Vec<Value>>(phones)? {
        if item["platform"] != "com.apple.platform.iphoneos"
            || item["available"] != true
            || item["simulator"] != false
            || item["ignored"] == true
        {
            continue;
        }
        let (Some(id), Some(name)) = (item["identifier"].as_str(), item["name"].as_str()) else {
            continue;
        };
        let version = item["operatingSystemVersion"].as_str().unwrap_or_default();
        devices.push(Device {
            id: id.into(),
            label: format!("{name} · 真机 · iOS {version} · {id}"),
            simulator: false,
            booted: true,
        });
    }
    let json: Value = serde_json::from_str(simulators)?;
    if let Some(groups) = json["devices"].as_object() {
        for (runtime, entries) in groups {
            let Some(version) = runtime.strip_prefix("com.apple.CoreSimulator.SimRuntime.iOS-")
            else {
                continue;
            };
            let version = version.replace('-', ".");
            for sim in entries.as_array().into_iter().flatten() {
                if sim["isAvailable"] != true {
                    continue;
                }
                let (Some(id), Some(name)) = (sim["udid"].as_str(), sim["name"].as_str()) else {
                    continue;
                };
                let booted = sim["state"] == "Booted";
                let state = if booted { " · 已启动" } else { "" };
                devices.push(Device {
                    id: id.into(),
                    label: format!(
                        "{name} · 模拟器 · iOS {version}{state} · {}",
                        &id[..id.len().min(8)]
                    ),
                    simulator: true,
                    booted,
                });
            }
        }
    }
    devices.sort_by_key(|d| (d.simulator, !d.booted));
    Ok(devices)
}
