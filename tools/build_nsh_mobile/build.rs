//! 把原生工程模板编入 CLI，使 init 不依赖启动目录或单独安装的模板。
use std::{env, fs, path::Path};

fn collect(root: &Path, path: &Path, list: &mut Vec<String>) {
    for item in fs::read_dir(path).unwrap() {
        let item = item.unwrap();
        let p = item.path();
        if matches!(
            item.file_name().to_str(),
            Some(
                ".DS_Store"
                    | ".gradle"
                    | ".kotlin"
                    | "build"
                    | "xcuserdata"
                    | ".idea"
                    | "Local.xcconfig"
                    | "local.properties"
            )
        ) || matches!(
            p.extension().and_then(|v| v.to_str()),
            Some("jks" | "keystore" | "p12" | "mobileprovision" | "xcuserstate")
        ) {
            continue;
        }
        if item.file_type().unwrap().is_dir() {
            collect(root, &p, list);
        } else if item.file_type().unwrap().is_file() {
            let name = p
                .strip_prefix(root)
                .unwrap()
                .to_str()
                .unwrap()
                .replace('\\', "/");
            list.push(format!("({name:?}, include_bytes!({p:?})),"));
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=templates");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("templates");
    let mut list = Vec::new();
    collect(&root, &root, &mut list);
    list.sort();
    fs::write(
        Path::new(&env::var_os("OUT_DIR").unwrap()).join("templates.rs"),
        format!("&[{}]", list.join("\n")),
    )
    .unwrap();
}
