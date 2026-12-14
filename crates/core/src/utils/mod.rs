pub mod fs_utils;
pub mod time_utils;

pub fn read_string(bytes: &[u8]) -> String {
    let encodings = [
        encoding_rs::UTF_8,
        encoding_rs::GBK,
        encoding_rs::SHIFT_JIS,
        encoding_rs::WINDOWS_1252,
        encoding_rs::EUC_JP,
    ];
    for encoding in encodings.iter() {
        let (decoded, _, had_errors) = encoding.decode(bytes);
        if !had_errors {
            return decoded.into_owned();
        }
    }
    let (fallback, _, _) = encoding_rs::UTF_8.decode(bytes);
    fallback.into_owned()
}
